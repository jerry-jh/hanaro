"""Exercise deck8 funding and transaction submission on loopback Anvil."""
from collections import Counter
from contextlib import suppress
from hashlib import sha256
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from types import SimpleNamespace
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[1] / 'tools'
sys.path.insert(0, str(TOOLS))
import deck8
import local_kit as kit


class Deck8WalletTest(unittest.TestCase):
    def test_invalid_role_key_is_rejected_before_signing(self):
        config = json.loads(deck8.TEMPLATE.read_text())
        anvil_key = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
        values = dict.fromkeys(deck8.roles(config), anvil_key)
        args = SimpleNamespace(local=False, keys=None)
        cases = {'zero': '0x' + '0' * 64, 'curve order': f'0x{kit.SECP256K1_ORDER:064x}',
                 'above order': f'0x{kit.SECP256K1_ORDER + 1:064x}', 'short key': anvil_key[:-1]}
        with patch.object(kit, 'signer_helper') as sign:
            for name, key in cases.items():
                with self.subTest(name=name), patch.dict(
                        os.environ, {kit.DECK8_SIGNER_ENV: json.dumps({**values, 'deployer': key})}):
                    with self.assertRaisesRegex(RuntimeError, rf'\A{kit.DECK8_SIGNER_ENV} contains an invalid role private key\Z'):
                        deck8.load_wallets(args, config)
            sign.assert_not_called()


class RpcProxy(ThreadingHTTPServer):
    def __init__(self, upstream_port, lose_send_response=False, *, lag_nonces=True):
        super().__init__(('127.0.0.1', 0), RpcHandler)
        self.upstream_port = upstream_port
        self.lag_nonces = lag_nonces
        self.stale_reads = Counter()
        self.stale_nonces = {}
        self.send_attempts = Counter()
        self.nonce_errors = []
        self.lose_send_response = lose_send_response
        self.lost_response = None
        self.reply_override = None


class RpcHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers['Content-Length']))
        requests = json.loads(body)
        batch = isinstance(requests, list)
        requests = requests if batch else [requests]
        responses, pending = [], []
        for request in requests:
            override = self.server.reply_override(request) if self.server.reply_override else None
            if override is None:
                pending.append(request)
            else:
                responses.append(override)
        if pending:
            payload = json.dumps(pending if batch else pending[0]).encode()
            upstream = HTTPConnection('127.0.0.1', self.server.upstream_port, timeout=30)
            try:
                upstream.request('POST', '/', payload, {'Content-Type': 'application/json'})
                upstream_response = json.load(upstream.getresponse())
            finally:
                upstream.close()
            responses.extend(upstream_response if batch else [upstream_response])

        by_id = {request['id']: request for request in requests}
        for item in responses:
            self.apply_nonce_lag(by_id[item['id']], item)

        data = json.dumps(responses if batch else responses[0]).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        with suppress(BrokenPipeError, ConnectionResetError):
            self.end_headers()
            self.wfile.write(data)

    def apply_nonce_lag(self, request, response):
        if request['method'] == 'eth_sendRawTransaction':
            digest = sha256(request['params'][0].encode()).hexdigest()
            self.server.send_attempts[digest] += 1
            if 'nonce too low' in response.get('error', {}).get('message', '').lower():
                self.server.nonce_errors.append(digest)
            if self.server.lose_send_response and self.server.lost_response is None and 'result' in response:
                self.server.lost_response = digest
                del response['result']
                response['error'] = {'code': -32000, 'message': 'nonce too low'}
        if not self.server.lag_nonces or request['method'] != 'eth_getTransactionCount' or 'result' not in response:
            return
        address, block = request['params']
        count = int(response['result'], 16)
        # Named reads can hit a lagging node. Fixed historical blocks remain coherent.
        if block in {'latest', 'pending'} and count and self.server.stale_reads[address.lower()] < 12:
            address = address.lower()
            self.server.stale_reads[address] += 1
            response['result'] = self.server.stale_nonces.setdefault(address, hex(count - 1))

    def log_message(self, *_):
        pass


class Deck8FundingTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        cls.keys = Path(directory.name) / 'roles.json'
        cls.manifest = Path(directory.name) / 'deployment.json'
        cls.wallets = kit.keys(cls.keys, deck8.roles(json.loads(deck8.TEMPLATE.read_text())))

    def setUp(self):
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0))
            port = listener.getsockname()[1]
        anvil = subprocess.Popen(
            ['anvil', '--host', '127.0.0.1', '--port', str(port), '--chain-id', str(deck8.CHAIN_ID), '--silent'],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        self.addCleanup(anvil.wait, 10)
        self.addCleanup(anvil.terminate)
        for _ in range(100):
            self.assertIsNone(anvil.poll(), 'Anvil exited before serving RPC')
            try:
                with socket.create_connection(('127.0.0.1', port), timeout=0.1):
                    break
            except OSError:
                time.sleep(0.05)
        else:
            self.fail('Anvil did not start')
        self.url = f'http://127.0.0.1:{port}'
        self.rpc = kit.rpc_client(self.url, 0, 0)
        self.anvil_port = port

    def set_balance(self, role, value):
        self.rpc('anvil_setBalance', [self.wallets[role]['address'], hex(value)])

    def balances(self):
        return self.role_values('eth_getBalance')

    def role_values(self, method):
        return {role: int(self.rpc(method, [wallet['address'], 'latest']), 16)
                for role, wallet in self.wallets.items()}

    def deck8_command(self, command, *flags, local=True, retries=0, timeout=90):
        env = os.environ.copy()
        if local:
            flags = ('--local', '--keys', str(self.keys), *flags)
        else:
            env['DECK8_ROLE_SIGNER_PRIVATE_KEYS_JSON'] = json.dumps(
                {role: wallet['private_key'] for role, wallet in self.wallets.items()})
        return subprocess.run(
            [sys.executable, str(TOOLS / 'deck8.py'), command, '--rpc-url', self.url,
             '--manifest', str(self.manifest), '--interval', '0.01', '--retries', str(retries), *flags],
            env=env, text=True, capture_output=True, timeout=timeout,
        )

    def deploy(self, *flags, local=True, retries=0, timeout=90):
        return self.deck8_command('deploy', *flags, local=local, retries=retries, timeout=timeout)

    def start_proxy(self, *, lose_send_response=False, lag_nonces=True):
        proxy = RpcProxy(self.anvil_port, lose_send_response, lag_nonces=lag_nonces)
        self.addCleanup(proxy.server_close)
        threading.Thread(target=proxy.serve_forever, daemon=True).start()
        self.addCleanup(proxy.shutdown)
        self.url = f'http://127.0.0.1:{proxy.server_port}'
        return proxy

    def prepare_topups(self, target):
        for role in self.wallets:
            self.set_balance(role, target)
        self.set_balance('deployer', 10**18)
        topups = {'owner7': 37, 'owner8': 52}
        for role, shortfall in topups.items():
            self.set_balance(role, target - shortfall)
        return topups

    def mined_transactions(self):
        blocks = range(1, int(self.rpc('eth_blockNumber', []), 16) + 1)
        return [tx for block in blocks for tx in self.rpc('eth_getBlockByNumber', [hex(block), True])['transactions']]

    def assert_exact_funding(self, mined, topups, target):
        deployer = self.wallets['deployer']['address'].lower()
        funding = [(tx['to'].lower(), int(tx['value'], 16)) for tx in mined
                   if tx['from'].lower() == deployer and tx['input'] == '0x']
        self.assertCountEqual(funding, [(self.wallets[role]['address'].lower(), value)
                                        for role, value in topups.items()])
        balances = self.balances()
        self.assertEqual({role: balances[role] for role in topups}, dict.fromkeys(topups, target))

    def send_competing_transfer(self, role):
        deployer = self.wallets['deployer']['address']
        recipient = self.wallets[role]['address']
        self.rpc('anvil_impersonateAccount', [deployer])
        try:
            tx = self.rpc('eth_sendTransaction', [
                {'from': deployer, 'to': recipient, 'value': '0x1', 'gas': hex(21_000)},
            ])
            kit.wait_receipt(self.rpc, tx)
            return tx
        finally:
            self.rpc('anvil_stopImpersonatingAccount', [deployer])

    def test_refusal_proof_requires_the_expected_revert_and_mines_once(self):
        self.addCleanup(self.manifest.unlink, missing_ok=True)
        self.assertEqual(self.deploy().returncode, 0)
        scenario_path = self.manifest.with_name('refusal-scenario.json')
        proof_path = self.manifest.with_name('refusal-proof.json')
        for path in (scenario_path, proof_path):
            self.addCleanup(path.unlink, missing_ok=True)

        proxy = self.start_proxy(lose_send_response=True, lag_nonces=False)
        methods, request_calls = [], []
        request_selector = kit.command(['cast', 'sig', kit.REQUEST])

        def observe(request):
            method = request['method']
            methods.append(method)
            if method == 'eth_call' and request['params'][0].get('data', '').startswith(request_selector):
                request_calls.append(request['params'])

        proxy.reply_override = observe
        flags = ('--evidence', str(proof_path))
        refused = self.deck8_command('refusal-proof', *flags)
        self.assertEqual(refused.returncode, 1, refused.stderr)
        self.assertIn(kit.command(['cast', 'sig', 'PolicyMissing()']), refused.stderr)
        self.assertFalse(proof_path.exists())
        self.assertNotIn('eth_sendRawTransaction', methods)

        self.url = f'http://127.0.0.1:{self.anvil_port}'
        staged = self.deck8_command('scenario', '--evidence', str(scenario_path), timeout=180)
        self.assertEqual(staged.returncode, 0, staged.stderr)
        self.url = f'http://127.0.0.1:{proxy.server_port}'
        proxy.lag_nonces = True
        methods.clear()
        request_calls.clear()
        manifest = json.loads(self.manifest.read_text())
        signer = manifest['roles']['representative'].lower()
        nonce = int(self.rpc('eth_getTransactionCount', [signer, 'pending']), 16)
        vault = manifest['buildings']['building-2']['wallet']
        recipient = manifest['rejectedRecipient']
        expected_selector = kit.command(['cast', 'sig', 'UnregisteredRecipient()'])
        for program, amount, purpose, source in (
            ('parking', 80_000, b'cleaning', 0), ('operating', 100_000, b'painting', 1),
            ('incentive', 40_000, b'lighting', 1),
        ):
            with self.subTest(program=program):
                preview = self.deck8_command('refusal-proof', *flags, '--dry-run', '--program', program)
                self.assertEqual(preview.returncode, 0, preview.stderr)
                plan = json.loads(preview.stdout)
                self.assertEqual(plan['revert'], {'name': 'UnregisteredRecipient', 'selector': expected_selector})
                self.assertEqual(plan['signer'].lower(), signer)
                self.assertEqual(plan['nonce'], nonce)
                self.assertEqual(plan['gas'], 300_000)
                self.assertEqual(request_calls[-1][0]['data'], kit.calldata(
                    kit.REQUEST, amount, recipient, '0x' + purpose.hex().ljust(64, '0'), source))
        self.assertEqual(len(request_calls), 3)
        self.assertEqual(proxy.stale_reads[signer], 3)
        self.assertFalse(proof_path.exists())
        self.assertNotIn('eth_sendRawTransaction', methods)

        before = len(self.mined_transactions())
        request_calls.clear()
        result = self.deck8_command('refusal-proof', *flags)
        self.assertEqual(result.returncode, 0, result.stderr)
        mined = self.mined_transactions()[before:]
        self.assertEqual(len(mined), 1)
        self.assertIsNotNone(proxy.lost_response)
        self.assertEqual(list(proxy.send_attempts.values()), [1])
        self.assertNotIn('eth_estimateGas', methods)
        tx = mined[0]
        self.assertEqual(tx['from'].lower(), signer)
        self.assertEqual(tx['to'].lower(), vault.lower())
        self.assertEqual(int(tx['gas'], 16), 300_000)
        self.assertEqual(int(tx['nonce'], 16), nonce)
        self.assertEqual(tx['input'], kit.calldata(kit.REQUEST, 80_000, recipient,
                                                 '0x' + b'cleaning'.hex().ljust(64, '0'), 0))

        receipt = self.rpc('eth_getTransactionReceipt', [tx['hash']])
        proof = json.loads(proof_path.read_text())
        block = int(receipt['blockNumber'], 16)
        self.assertEqual(len(request_calls), 2)
        preflight, replay = request_calls
        self.assertEqual(preflight[0], replay[0])
        self.assertEqual(replay[0]['data'], tx['input'])
        self.assertEqual(replay[1], hex(block))
        self.assertEqual(receipt['status'], '0x0')
        self.assertEqual((proof['hash'], proof['block'], proof['status'], proof['gasUsed']),
                         (tx['hash'], block, 0, int(receipt['gasUsed'], 16)))
        self.assertEqual(proof['explorerUrl'], f'https://sepolia-explorer.giwa.io/tx/{tx["hash"]}')
        self.assertEqual(proof['revert'], {'name': 'UnregisteredRecipient', 'selector': expected_selector})
        self.assertEqual((proof['signerRole'], proof['signer'].lower(), proof['recipient'], proof['amount']),
                         ('representative', signer, recipient, 80_000))
        self.assertEqual(proof['before']['block'], block - 1)
        self.assertEqual(proof['after']['block'], block)
        self.assertEqual({**proof['before'], 'block': block}, proof['after'])
        self.assertEqual(proof['after']['buildingDepositToken'], 13_120)
        self.assertEqual(proof['after']['vaultGrants'], {'operating': 100_000, 'incentive': 0})
        self.assertEqual(proof['after']['recipientDepositTokens'], dict.fromkeys(manifest['banks'], 0))
        self.assertFalse(proof['after']['recipientRegistered'])
        wholesale = manifest['contracts']['MockWholesaleCBDC']
        self.assertEqual(proof['after']['bankDWholesale'], int(kit.read_at(
            self.rpc, wholesale, 'balanceOf(address)', [manifest['roles']['bankD']], hex(block)), 16))
        self.assertFalse(any(wallet['private_key'] in preview.stdout + preview.stderr + refused.stderr
                             + result.stdout + result.stderr + proof_path.read_text()
                             for wallet in self.wallets.values()))

    def test_local_deploy_tops_up_to_override_and_preserves_higher_balances(self):
        target = 2 * 10**17
        self.set_balance('owner1', 37)
        self.set_balance('owner2', target + 1)
        self.set_balance('owner3', target)

        result = self.deploy('--fund-wei', str(target))

        self.assertEqual(result.returncode, 0, 'Local deploy failed')
        self.assertTrue(self.manifest.exists())
        self.addCleanup(self.manifest.unlink)
        balances = self.balances()
        self.assertEqual([balances[f'owner{i}'] for i in (1, 2, 3, 4)],
                         [target, target + 1, target, target])

    def test_remote_mode_transfers_only_the_shortfall_on_anvil(self):
        target = 10**17
        for role in self.wallets:
            self.set_balance(role, target)
        self.set_balance('deployer', 10**18)
        self.set_balance('owner1', target - 37)
        self.set_balance('owner2', target + 1)

        result = self.deploy('--fund-wei', str(target), local=False)

        self.assertEqual(result.returncode, 0, 'Deploy with signed top-ups failed')
        self.assertTrue(self.manifest.exists())
        self.addCleanup(self.manifest.unlink)
        balances = self.balances()
        self.assertEqual([balances[f'owner{i}'] for i in (1, 2, 3)], [target, target + 1, target])

    def test_stale_nonce_rpc_completes_funding_deployment_and_scenario(self):
        target = 10**17
        topups = self.prepare_topups(target)
        proxy = self.start_proxy()
        self.addCleanup(self.manifest.unlink, missing_ok=True)
        evidence_path = self.manifest.with_name('nonce-evidence.json')
        self.addCleanup(evidence_path.unlink, missing_ok=True)

        deployed = self.deploy('--fund-wei', str(target), local=False, timeout=180)
        deployer = self.wallets['deployer']['address'].lower()
        self.assertGreater(proxy.stale_reads[deployer], 0, 'deployer never received a stale nonce')
        self.assertEqual(deployed.returncode, 0,
                         f'Deploy failed (nonce too low responses: {len(proxy.nonce_errors)})')
        deployment = json.loads(self.manifest.read_text())
        self.assertEqual(deployment['deploymentTransactions'], 66)

        before_scenario = proxy.stale_reads.total()
        simulated = self.deck8_command('scenario', '--evidence', str(evidence_path), local=False, timeout=180)
        self.assertEqual(simulated.returncode, 0,
                         f'Scenario failed (nonce too low responses: {len(proxy.nonce_errors)})')
        self.assertGreater(proxy.stale_reads.total(), before_scenario, 'scenario never received a stale nonce')
        evidence = json.loads(evidence_path.read_text())
        self.assertTrue(evidence['complete'])
        self.assertEqual(evidence['scenario']['transactions'], 60)

        # Query upstream Anvil directly to count mined transactions and check for repeated intents.
        mined = self.mined_transactions()
        self.assertEqual(len(mined), 2 + 66 + 60)
        self.assert_exact_funding(mined, topups, target)

        expected_revert = evidence['payments']['issuanceHeld']['hash']
        settled_intents = [(tx['from'], tx['to'], tx['input'], tx['value']) for tx in mined
                           if tx['hash'] != expected_revert]
        self.assertEqual(len(settled_intents), len(set(settled_intents)))

    def test_rate_limited_rpc_completes_funding_deployment_and_scenario(self):
        target = 10**17
        topups = self.prepare_topups(target)
        proxy = self.start_proxy(lag_nonces=False)
        self.addCleanup(self.manifest.unlink, missing_ok=True)
        evidence_path = self.manifest.with_name('rate-limit-evidence.json')
        self.addCleanup(evidence_path.unlink, missing_ok=True)
        calls, limited = Counter(), Counter()
        block_reads = block_errors = 0
        lock = threading.Lock()

        def throttle(request):
            nonlocal block_reads, block_errors
            method, params = request['method'], request.get('params', [])
            with lock:
                calls[method] += 1
                if (method in {'eth_getBalance', 'eth_call'} and isinstance(params[1], str)
                        and params[1].startswith('0x')):
                    block_reads += 1
                    if block_reads % 31 == 1:
                        block_errors += 1
                        return {'jsonrpc': '2.0', 'id': request['id'],
                                'error': {'code': -32001, 'message': 'block not found'}}
                if calls[method] % 11 == 1:
                    limited[method] += 1
                    return {'jsonrpc': '2.0', 'id': request['id'],
                            'error': {'code': -32016, 'message': 'over rate limit'}}

        proxy.reply_override = throttle
        deployed = self.deploy('--fund-wei', str(target), local=False, retries=6, timeout=180)

        self.assertGreater(block_errors, 0, 'deployment never queried a temporarily unavailable block')
        self.assertGreater(limited['eth_sendRawTransaction'], 0, 'funding never hit a rate limit')
        self.assertEqual(deployed.returncode, 0, f'Deploy failed after RPC errors (methods: {sorted(limited)})')
        self.assertGreater(limited['eth_getCode'], 0, 'Forge fork never hit a rate limit')
        manifest = json.loads(self.manifest.read_text())
        self.assertEqual(manifest['deploymentTransactions'], 66)
        self.assert_exact_funding(self.mined_transactions(), topups, target)

        before_scenario = limited.copy()
        blocks_before_scenario = block_errors
        simulated = self.deck8_command('scenario', '--evidence', str(evidence_path), local=False, retries=6, timeout=180)

        self.assertEqual(simulated.returncode, 0, 'Scenario failed after RPC errors')
        self.assertGreater(block_errors, blocks_before_scenario, 'scenario never queried a temporarily unavailable block')
        self.assertGreater(limited['eth_sendRawTransaction'], before_scenario['eth_sendRawTransaction'])
        self.assertGreater(limited['eth_getTransactionByHash'], before_scenario['eth_getTransactionByHash'],
                           'Cast replay never hit a rate limit')
        evidence = json.loads(evidence_path.read_text())
        self.assertTrue(evidence['complete'])
        self.assertEqual(evidence['scenario']['transactions'], 60)
        self.assertEqual(evidence['payments']['issuanceHeld']['trace']['source'], 'cast run')
        self.assertEqual(len(self.mined_transactions()), len(topups) + 66 + 60)

    def test_nonce_too_low_resolves_existing_transaction_before_one_retry(self):
        target = 10**17
        topups = self.prepare_topups(target)
        occupied = self.send_competing_transfer('owner6')
        proxy = self.start_proxy(lose_send_response=True)
        self.addCleanup(self.manifest.unlink, missing_ok=True)
        partial_topup = None

        def add_partial_topup(request):
            nonlocal partial_topup
            if request['method'] == 'eth_sendRawTransaction' and partial_topup is None:
                partial_topup = self.send_competing_transfer('owner7')

        # The nonce is now two behind, and the recipient gains a wei after the
        # funding pass measured its balance but before the first attempt fails.
        proxy.reply_override = add_partial_topup

        deployed = self.deploy('--fund-wei', str(target), local=False, retries=6, timeout=180)

        self.assertEqual(deployed.returncode, 0, 'Deployment failed during nonce conflict recovery')
        self.assertEqual(len(proxy.nonce_errors), 1, 'Only the stale candidate should be rejected')
        self.assertIsNotNone(proxy.lost_response, 'Proxy did not substitute a low-nonce error for a mined send')
        self.assertEqual(proxy.send_attempts[proxy.nonce_errors[0]], 1)
        self.assertEqual(proxy.send_attempts[proxy.lost_response], 1)
        mined = self.mined_transactions()
        self.assertEqual([tx['hash'] for tx in mined[:2]], [occupied, partial_topup])
        self.assertEqual(len(mined), 2 + 2 + 66)
        topups['owner7'] -= 1
        self.assert_exact_funding(mined[2:], topups, target)

    def test_restart_preserves_partial_deployment_log_and_skips_confirmed_topups(self):
        target = 10**17
        topups = self.prepare_topups(target)
        proxy = self.start_proxy()
        self.addCleanup(self.manifest.unlink, missing_ok=True)

        sends = 0

        def interrupt(request):
            nonlocal sends
            if request['method'] == 'eth_sendRawTransaction':
                sends += 1
            if sends == 4 and request['method'] in {'eth_sendRawTransaction', 'eth_getTransactionReceipt'}:
                return {'jsonrpc': '2.0', 'id': request['id'],
                        'error': {'code': -32000, 'message': 'test RPC interruption'}}

        proxy.reply_override = interrupt
        interrupted = self.deploy('--fund-wei', str(target), local=False)
        self.assertEqual(interrupted.returncode, 1)
        self.assertIn('test RPC interruption', interrupted.stderr)
        self.assertFalse(self.manifest.exists())
        mined_before_retry = self.mined_transactions()
        self.assertEqual(len(mined_before_retry), 3)
        partial = self.rpc('eth_getTransactionReceipt', [mined_before_retry[-1]['hash']])['contractAddress']
        self.assertIsNotNone(partial)
        log_line = next(line for line in interrupted.stderr.splitlines() if line.startswith('deck8 attempt log: '))
        log = Path(log_line.removeprefix('deck8 attempt log: ')) / 'transactions.jsonl'
        previous_log = log.read_text()
        logged = [json.loads(line) for line in previous_log.splitlines()]
        self.assertIn(mined_before_retry[-1]['hash'], {row['hash'] for row in logged if row['event'] == 'confirmed'})
        self.assertFalse(log.resolve().is_relative_to((kit.ROOT / 'deployments').resolve()))

        occupied = None

        def compete_with_creation(request):
            nonlocal occupied
            if request['method'] == 'eth_sendRawTransaction' and occupied is None:
                occupied = self.send_competing_transfer('owner6')

        proxy.reply_override = compete_with_creation
        deployed = self.deploy('--fund-wei', str(target), local=False)
        self.assertEqual(deployed.returncode, 0, 'Deployment failed after retrying a conflicting creation nonce')
        self.assertEqual(len(proxy.nonce_errors), 1)
        self.assertEqual(proxy.send_attempts[proxy.nonce_errors[0]], 1)
        self.assertIsNotNone(occupied)
        self.assertEqual(log.read_text(), previous_log)

        deployment = json.loads(self.manifest.read_text())
        self.assertEqual(deployment['deploymentTransactions'], 66)
        self.assertNotIn(partial.lower(), {address.lower() for address in deployment['contracts'].values()})
        mined = self.mined_transactions()
        self.assertEqual(len(mined), 3 + 1 + 66)
        self.assert_exact_funding([tx for tx in mined if tx['hash'] != occupied], topups, target)

    def test_restart_does_not_replay_a_signed_topup_after_recipient_is_funded(self):
        target = 10**17
        topups = self.prepare_topups(target)
        proxy = self.start_proxy()
        self.addCleanup(self.manifest.unlink, missing_ok=True)

        def interrupt(request):
            if request['method'] in {'eth_sendRawTransaction', 'eth_getTransactionReceipt'}:
                return {'jsonrpc': '2.0', 'id': request['id'],
                        'error': {'code': -32000, 'message': 'test RPC interruption'}}

        proxy.reply_override = interrupt
        interrupted = self.deploy('--fund-wei', str(target), local=False)
        self.assertEqual(interrupted.returncode, 1)
        self.assertIn('test RPC interruption', interrupted.stderr)
        self.assertEqual(self.mined_transactions(), [])
        self.assertEqual(list(proxy.send_attempts.values()), [1])
        signed = next(iter(proxy.send_attempts))

        external = self.rpc('eth_sendTransaction', [{
            'from': self.rpc('eth_accounts', [])[0], 'to': self.wallets['owner7']['address'],
            'value': hex(topups.pop('owner7')), 'gas': hex(21_000),
        }])
        kit.wait_receipt(self.rpc, external)
        proxy.reply_override = None
        deployed = self.deploy('--fund-wei', str(target), local=False)

        self.assertEqual(deployed.returncode, 0, 'Deployment failed after externally funded top-up')
        self.assertEqual(proxy.send_attempts[signed], 1)
        mined = self.mined_transactions()
        self.assertEqual(len(mined), 1 + 1 + 66)
        self.assert_exact_funding(mined, topups, target)
        self.assertEqual(self.balances()['owner7'], target)

    def test_dry_run_reports_public_balances_without_transactions_or_topups(self):
        target = 5 * 10**13
        self.set_balance('owner1', 37)
        self.set_balance('owner2', target + 1)
        balances = self.balances()
        nonces = self.role_values('eth_getTransactionCount')
        gas_price = int(self.rpc('eth_gasPrice', []), 16)

        for local, expected_target in ((True, 10**18), (False, target)):
            with self.subTest(local=local):
                result = self.deploy('--dry-run', local=local)
                self.assertEqual(result.returncode, 0, 'Dry run failed')
                self.assertFalse(any(wallet['private_key'] in result.stdout + result.stderr
                                     for wallet in self.wallets.values()), 'Dry run leaked a signer key')
                plan = json.loads(result.stdout)
                self.assertEqual(plan['gasPriceWei'], gas_price)
                self.assertEqual(plan['fundWei'], expected_target)
                self.assertEqual(set(plan['roles']), set(self.wallets))
                for role, wallet in self.wallets.items():
                    self.assertEqual(plan['roles'][role], {
                        'address': wallet['address'], 'balanceWei': balances[role],
                        'topUpWei': 0 if role == 'deployer' and not local else max(expected_target - balances[role], 0),
                    })
                role_total = sum(row['topUpWei'] for row in plan['roles'].values())
                self.assertEqual(plan['deploymentFeeReserveWei'], gas_price * 50_000_000)
                transfer_count = sum(row['topUpWei'] > 0 for row in plan['roles'].values())
                self.assertEqual(plan['fundingFeesWei'], 0 if local else transfer_count * 21_000 * gas_price)
                fees = plan['deploymentFeeReserveWei'] + plan['fundingFeesWei']
                self.assertEqual(plan['deployerRequiredWei'], fees if local else fees + role_total)

        camera = self.deck8_command('camera', '--dry-run')
        self.assertEqual(camera.returncode, 0, camera.stderr)
        plan = json.loads(camera.stdout)
        self.assertEqual(plan['preparationTransactions'], 33)
        self.assertEqual(plan['totalTransactions'], 99)
        self.assertEqual(plan['estimatedGas'], 41_320_000)
        self.assertEqual(self.role_values('eth_getTransactionCount'), nonces)
        self.assertEqual(self.balances(), balances)
        self.assertFalse(self.manifest.exists())

    def test_insufficient_deployer_balance_sends_no_transactions(self):
        for local, balance, flags in (
            (False, 10**15, ()),  # Enough for several transfers, below the total role shortfall.
            (False, 10**16, ()),  # Covers funding and transfer fees with no room for deployment.
            (True, 0, ('--fund-wei', '1')),
        ):
            with self.subTest(local=local, balance=balance):
                self.set_balance('deployer', balance)
                balances = self.balances()
                nonces = self.role_values('eth_getTransactionCount')

                result = self.deploy(*flags, local=local)

                self.assertEqual(self.role_values('eth_getTransactionCount'), nonces)
                self.assertEqual(self.balances(), balances)
                self.assertEqual(result.returncode, 1)
                self.assertTrue('insufficient deployer balance' in result.stderr)
                self.assertFalse(self.manifest.exists())
