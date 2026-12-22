#!/usr/bin/env python3
"""Foundry + Python standard-library deployment kit. Run `python3 tools/local_kit.py --help`."""
import argparse
import csv
import fcntl
from functools import lru_cache
from http.client import HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
ROLES = dict(zip(
    'deployer centralBank bankH bankA bankB bankC bankD platform representative operator vendor district '
    'paintingVendor lightingVendor rentalVendor building2 building3'.split(),
    'DEPLOYER CENTRAL_BANK BANK_H BANK_A BANK_B BANK_C BANK_D PLATFORM REPRESENTATIVE OPERATOR VENDOR DISTRICT '
    'PAINTING_VENDOR LIGHTING_VENDOR RENTAL_VENDOR BUILDING_2 BUILDING_3'.split()))
OWNER_ROLES = [f'owner{i}' for i in range(1, 9)]
ROLES.update(dict.fromkeys(OWNER_ROLES))
DEPOSIT_TOKENS = {bank: f'MockDepositToken (은행 {bank})' for bank in 'HABCD'}
CONTRACTS = {
    'DemoClock': 'CLOCK_ADDRESS', 'MockWholesaleCBDC': None,
    DEPOSIT_TOKENS['H']: 'TOKEN_H_ADDRESS', DEPOSIT_TOKENS['A']: None,
    DEPOSIT_TOKENS['B']: 'TOKEN_B_ADDRESS', DEPOSIT_TOKENS['C']: None, DEPOSIT_TOKENS['D']: None,
    'InterbankSettlement': None, 'BuildingGovernance': 'GOVERNANCE_ADDRESS',
    'SettlementVault': 'VAULT_ADDRESS', 'GrantIssuer': 'ISSUER_ADDRESS',
}
ADDRESS = re.compile(r'0x[0-9a-fA-F]{40}')
RPC_USER_AGENT = 'local-kit/1.0'
FOUNDRY_RPC_SPACING = 0.05
FOUNDRY_CUPS = '40'
TRANSFER_GAS = 21_000
EXECUTE = 'executePayment(uint256)'
REQUEST = 'requestPayment(uint256,address,bytes32,uint8)'
BALANCE = 'balanceOf(address)'
HOLD = 'setIssuanceHold(bool)'
ISSUANCE_TRACE = ['settlementBurn', 'settle', 'settlementMint', 'IssuanceHeld']
ZERO_SELECTOR = '0x00000000'
ANSI_ESCAPE = re.compile(r'\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\r\n]*?(?:\x07|\x1b\\))')
PRIVATE_KEY_HEX = re.compile(r'(?<![0-9a-f])(?:0x)?[0-9a-f]{64}(?![0-9a-f])', re.IGNORECASE)
RPC_URL = re.compile(r'''(?:https?|wss?):(?:\\?/){2}[^\s<>"'`]+''', re.IGNORECASE)
SECP256K1_ORDER = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
DECK8_SIGNER_ENV = 'DECK8_ROLE_SIGNER_PRIVATE_KEYS_JSON'
FOUNDRY_SIGNER_ENV = {'LOCAL_KIT_SIGNERS', 'ETH_KEYSTORE', 'ETH_KEYSTORE_ACCOUNT', 'ETH_PASSWORD',
                      'TEMPO_ACCESS_KEY', 'TURNKEY_API_PRIVATE_KEY'}
FOUNDRY_SIGNER_OPTIONS = {
    '--private-key', '--private-keys', '--interactive', '--interactives', '-i', '--mnemonic', '--mnemonics',
    '--mnemonic-path', '--mnemonic-passphrase', '--mnemonic-passphrases', '--keystore', '--keystores',
    '--account', '--accounts', '--password', '--password-file', '--tempo.access-key', '--keys',
}


def redact_foundry_output(value, env):
    value = ANSI_ESCAPE.sub('', value)
    value = ''.join(ch for ch in value if ch in '\n\t' or not unicodedata.category(ch).startswith('C'))
    # Explicit child environments can omit keys that are still known to the parent.
    keys = {key.lower().removeprefix('0x') for source in (os.environ, env)
            for name in ('LOCAL_KIT_SIGNERS', DECK8_SIGNER_ENV)
            for key in PRIVATE_KEY_HEX.findall(source.get(name, ''))}
    if keys:
        forms = {form for key in keys for form in (f'(?:0x)?{key}', str(int(key, 16)))}
        value = re.sub('|'.join(sorted(forms, key=len, reverse=True)), '[redacted]', value, flags=re.IGNORECASE)
    value = RPC_URL.sub('[redacted]', value)
    return PRIVATE_KEY_HEX.sub('[redacted]', value)


def foundry_subcommand(argv):
    args = iter(argv[1:])
    for arg in args:
        if arg in {'--color', '-j', '--threads', '--jobs'}:
            next(args, None)
        elif not arg.startswith('-'):
            return arg if re.fullmatch(r'[a-z][a-z-]{0,31}', arg) else ''
    return ''


def command(argv, env=None, include_stderr=False):
    binary = Path(argv[0]).name
    foundry = binary in {'forge', 'cast'}
    effective_env = os.environ if env is None else env
    child_env = env
    if foundry and DECK8_SIGNER_ENV in effective_env:
        # Only the Python entry point consumes the role map.
        child_env = {key: value for key, value in effective_env.items() if key != DECK8_SIGNER_ENV}
    try:
        result = subprocess.run(argv, cwd=ROOT, env=child_env, check=True, text=True,
                                capture_output=True, timeout=1800)
        return (result.stdout + (result.stderr if include_stderr else "")).strip()
    except (subprocess.SubprocessError, OSError) as error:
        if not foundry:
            raise RuntimeError(f'{binary} failed; command output suppressed to protect keys') from None
        subcommand = foundry_subcommand(argv)
        name = ' '.join(filter(None, (binary, subcommand)))
        streams = [getattr(error, stream, None) or '' for stream in ('stdout', 'stderr')]
        message = f'{name} failed'
        if (FOUNDRY_SIGNER_ENV.intersection(effective_env) or (binary == 'cast' and subcommand in {'wallet', 'w'})
                or any(arg.partition('=')[0] in FOUNDRY_SIGNER_OPTIONS for arg in argv[1:])):
            # Failed signer traces may contain secrets embedded in ABI data or formatted by Foundry.
            lines = sum(len(stream.splitlines()) for stream in streams)
            message += f' (exit {getattr(error, "returncode", "unavailable")}, {lines} output lines)'
            print(message, file=sys.stderr)
        else:
            output = []
            for stream in streams:
                if isinstance(stream, bytes):
                    stream = stream.decode(errors='replace')
                output.extend(redact_foundry_output(stream, effective_env).splitlines())
            print(message, *(line[:400] for line in output[-40:]), sep='\n', file=sys.stderr)
        raise RuntimeError(message) from None


def transient_rpc_response(query, body):
    error = body.get('error')
    if isinstance(error, dict):
        return (str(error.get('code')) in {'-32016', '-32005', '429'}
                or 'block not found' in str(error.get('message', '')).lower())
    # A lagging node can return null for an explicitly requested fork block.
    params = query.get('params', [])
    return (body.get('result') is None and query['method'] == 'eth_getBlockByNumber'
            and params and isinstance(params[0], str) and re.fullmatch(r'0x[0-9a-f]+', params[0], re.IGNORECASE))


def rpc_command(argv, args, env=None):
    """Retry individual Foundry requests, including requests in a JSON-RPC batch."""
    path = '/' + secrets.token_hex(16)
    lock = threading.Lock()
    stopped = threading.Event()
    next_request = time.monotonic() + FOUNDRY_RPC_SPACING

    def forward(query, headers):
        nonlocal next_request
        request = urllib.request.Request(args.rpc_url, json.dumps(query).encode(), headers)
        for attempt in range(args.retries + 1):
            with lock:
                delay = max(0, next_request - time.monotonic())
                if stopped.wait(delay):
                    raise ConnectionAbortedError
                next_request = time.monotonic() + FOUNDRY_RPC_SPACING
            try:
                with urllib.request.urlopen(request, timeout=30) as response:
                    body = json.load(response)
                if not isinstance(body, dict):
                    raise ValueError('expected JSON-RPC object')
                if not transient_rpc_response(query, body):
                    return body
            except urllib.error.HTTPError as error:
                error.close()
                body = dict(jsonrpc='2.0', id=query['id'],
                            error=dict(code=error.code, message=f'Upstream HTTP {error.code}'))
                if error.code != 429:
                    return body
            except (OSError, HTTPException, ValueError):
                return dict(jsonrpc='2.0', id=query['id'],
                            error=dict(code=-32603, message='Upstream RPC transport failed'))
            if attempt < args.retries and stopped.wait(args.interval * (attempt + 1)):
                raise ConnectionAbortedError
        return body

    class Relay(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            if self.path != path:
                self.send_error(404)
                return
            headers = {key: value for key, value in self.headers.items()
                       if key.lower() not in {'host', 'content-length', 'connection', 'accept-encoding'}}
            try:
                query = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                body = ([forward(item, headers) for item in query] if isinstance(query, list)
                        else forward(query, headers))
                data = json.dumps(body).encode()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            except (OSError, ValueError, KeyError, TypeError):
                self.close_connection = True

    with ThreadingHTTPServer(('127.0.0.1', 0), Relay) as server:
        thread = threading.Thread(target=server.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True)
        thread.start()
        try:
            forwarded = list(argv)
            forwarded[forwarded.index('--rpc-url') + 1] = f'http://127.0.0.1:{server.server_port}{path}'
            return command(forwarded) if env is None else command(forwarded, env=env)
        finally:
            stopped.set()
            server.shutdown()
            thread.join()


def required_inputs():
    source = '\n'.join(
        (ROOT / 'script' / f'{name}.s.sol').read_text()
        for name in ('Deploy', 'Scenario', 'GrantScenario', 'LocalKitSigners')
    )
    names = set(re.findall(r'vm.env(?!Or\b)\w+\("([A-Z_0-9]+)"', source))
    suffixes = re.findall(r'vm.env\w+\(string.concat\(prefix, "([A-Z_]+)"', source)
    names.update(prefix + suffix for prefix in ('OPERATING_', 'INCENTIVE_') for suffix in suffixes)
    return names


def settings():
    values = json.loads((ROOT / 'config/local-kit.json').read_text())
    dynamic = {v for v in ROLES.values() if v} | {v for v in CONTRACTS.values() if v}
    dynamic |= {'OWNERS', 'RETURN_WALLET', 'DEPLOY_CHAIN_ID'}
    if set(values) != required_inputs() - dynamic:
        raise RuntimeError('baseline settings do not cover script inputs exactly')
    if any(not isinstance(v, str) or not re.fullmatch(r'[0-9a-fx,]+', v) for v in values.values()):
        raise RuntimeError('baseline settings must contain numeric or bytes32 strings')
    return values


def key_path(path):
    path = Path(path).absolute()
    if path.is_symlink():
        raise RuntimeError('key file must not be a symlink')
    for candidate in (path, path.resolve()):
        parent = next(p for p in candidate.parents if p.exists())
        probe = subprocess.run(['git', '-C', str(parent), 'ls-files', '--error-unmatch',
                                '--', str(candidate)], capture_output=True)
        if probe.returncode == 0:
            raise RuntimeError('key file is tracked by git')
    path = path.resolve()
    if path.is_relative_to(ROOT):
        ignored = subprocess.run(['git', 'check-ignore', '-q', '--', str(path)], cwd=ROOT)
        if ignored.returncode != 0:
            raise RuntimeError('key file inside repository must be git-ignored')
    return path


def valid_addresses(values):
    return (all(isinstance(v, str) and ADDRESS.fullmatch(v) and int(v, 16) for v in values)
            and len({v.lower() for v in values}) == len(values))


def valid_private_key(value):
    return (isinstance(value, str) and re.fullmatch(r'0x[0-9a-fA-F]{64}', value)
            and 0 < int(value, 16) < SECP256K1_ORDER)


def keys(path, roles=ROLES):
    path = key_path(path)
    existing = path.exists()
    if existing:
        if not path.is_file():
            raise RuntimeError('key file must be a regular file')
        if os.name == 'posix':
            path.chmod(0o600)
        wallets = json.loads(path.read_text())
    else:
        generated = json.loads(command(['cast', 'wallet', 'new', '--number', str(len(roles)), '--json']))
        wallets = dict(zip(roles, generated))
    if (set(wallets) != set(roles) or any(not isinstance(w, dict) or
            set(w) != {'address', 'private_key'} or
            not valid_private_key(w.get('private_key')) for w in wallets.values())
            or not valid_addresses([w['address'] for w in wallets.values()])):
        raise RuntimeError('invalid role key file')
    if existing:
        addresses = signer_helper(wallets.values(), 'addresses()')['accounts'].strip('[]').split(', ')
        if [address.lower() for address in addresses] != [w['address'].lower() for w in wallets.values()]:
            raise RuntimeError('role address does not match its key')
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as handle:
            json.dump(wallets, handle, indent=2)
            handle.write('\n')
    return wallets


def environment(wallets, chain, contracts=None):
    env = settings()
    env.update({name: wallets[role]['address'] for role, name in ROLES.items() if name})
    env.update(DEPLOY_CHAIN_ID=str(chain), RETURN_WALLET=env['DISTRICT'],
               OWNERS=','.join(wallets[role]['address'] for role in OWNER_ROLES))
    env.update({name: contracts[contract] for contract, name in CONTRACTS.items() if name}
               if contracts else {})
    return env


def rpc_fragment(value, url):
    text = ''.join(ch for ch in str(value).replace(url, '[redacted]')
                   if not unicodedata.category(ch).startswith('C') and ch not in '\u2028\u2029')
    return text.replace(url, '[redacted]')[:120]


class NonceTooLow(RuntimeError):
    pass


class CallReverted(RuntimeError):
    def __init__(self, data):
        super().__init__('eth_call reverted')
        self.selector = (data.lower() if isinstance(data, str)
                         and re.fullmatch(r'0x[0-9a-fA-F]{8}', data) else None)


def rpc_client(url, retries, interval):
    def rpc(method, params, *, capture_revert=False):
        request = urllib.request.Request(url, json.dumps(
            dict(jsonrpc='2.0', id=1, method=method, params=params)).encode(),
            {'Content-Type': 'application/json', 'User-Agent': RPC_USER_AGENT})
        for attempt in range(retries + 1):
            try:
                with urllib.request.urlopen(request, timeout=30) as response:
                    body = json.load(response)
                if 'error' not in body:
                    return body['result']
                error = body['error'] if isinstance(body, dict) else None
                reason = 'JSON-RPC error'
                if isinstance(error, dict):
                    if capture_revert and method == 'eth_call' and (
                        error.get('code') == 3 or str(error.get('message', '')).lower().startswith('execution reverted')
                    ):
                        raise CallReverted(error.get('data'))
                    if (method == 'eth_sendRawTransaction'
                            and 'nonce too low' in str(error.get('message', '')).lower()):
                        raise NonceTooLow('transaction nonce too low')
                    if capture_revert:
                        code = error.get('code')
                        if type(code) is int:
                            reason += f' code={code}'
                    else:
                        reason += ''.join(f' {name}={rpc_fragment(error[name], url)}'
                                          for name in ('code', 'message') if name in error)
            except urllib.error.HTTPError as error:
                error.close()
                reason = f'HTTP {error.code}'
                if not capture_revert:
                    reason += f' {rpc_fragment(error.reason, url)}'
            except (OSError, ValueError, KeyError) as error:
                reason = type(error).__name__
                if isinstance(error, urllib.error.URLError) and isinstance(error.reason, BaseException):
                    reason += f' ({type(error.reason).__name__})'
            print(f'RPC {method} attempt {attempt + 1}/{retries + 1} failed: {reason}', file=sys.stderr)
            if attempt < retries:
                time.sleep(interval * (attempt + 1))
        raise RuntimeError(f'RPC {method} failed after retries: {reason}')
    return rpc


def wait_receipt(rpc, tx, expected_status=1):
    for _ in range(120):
        receipt = rpc('eth_getTransactionReceipt', [tx])
        if receipt:
            if expected_status is not None and int(receipt['status'], 16) != expected_status:
                raise RuntimeError(f'unexpected receipt status for {tx}')
            return receipt
        time.sleep(1)
    raise RuntimeError(f'transaction confirmation timed out for {tx}')


def signer_env(wallets):
    return {**os.environ, 'LOCAL_KIT_SIGNERS': ','.join(w['private_key'] for w in wallets)}


def signer_helper(wallets, signature, *params):
    output = command(['forge', 'script', 'script/LocalKitSigners.s.sol:LocalKitSigners',
                      '--offline', '--json', '--sig', signature, *params], env=signer_env(wallets))
    return {name: item['value'] for name, item in json.loads(output)['returns'].items()}


def signed_transaction(args, wallet, address, data='0x', gas=500_000, value=0, nonce=None, *, gas_price=None):
    nonce_args = ['--nonce', str(nonce)] if nonce is not None else []
    price_args = ['--gas-price', str(gas_price)] if gas_price is not None else []
    target = [address, data] if address is not None else []
    creation = ['--create', data] if address is None else []
    unsigned = rpc_command(['cast', 'mktx', *target, '--legacy', '--raw-unsigned',
                            '--from', wallet['address'], '--rpc-url', args.rpc_url,
                            '--gas-limit', str(gas), '--value', str(value), *nonce_args, *price_args, *creation],
                           args)
    fields = json.loads(command(['cast', 'from-rlp', unsigned]))
    if len(fields) != 9 or fields[7:] != ['0x', '0x']:
        raise RuntimeError('expected a legacy EIP-155 unsigned transaction')
    digest = command(['cast', 'keccak', unsigned])
    signed = signer_helper([wallet], 'sign(bytes32)', digest)
    # EIP-155 protects legacy signatures with the chain ID in the unsigned envelope.
    chain = int(fields[6], 16)
    signature = [int(signed['v']) + 2 * chain + 8, int(signed['r'], 16), int(signed['s'], 16)]
    encoded = [f'0x{number:0{(number.bit_length() + 7) // 8 * 2}x}' for number in signature]
    return command(['cast', 'to-rlp', json.dumps(fields[:6] + encoded)])


def submit(rpc, raw, expected_status=1):
    tx = command(['cast', 'keccak', raw])
    return broadcast_signed(rpc, raw, tx, expected_status)


def broadcast_signed(rpc, raw, tx, expected_status):
    try:
        rpc('eth_sendRawTransaction', [raw])  # Every retry submits the same signed transaction.
    except RuntimeError:
        # An accepted transaction can lose its response or return "already known" on retry.
        print('send response unavailable; checking receipt', file=sys.stderr)
    return wait_receipt(rpc, tx, expected_status)


def transfer(args, wallet, address, amount, rpc, *, gas_price=None):
    submit(rpc, signed_transaction(args, wallet, address, gas=TRANSFER_GAS, value=amount, gas_price=gas_price))


def fund(args, wallets, rpc):
    for role, wallet in wallets.items():
        balance = int(rpc('eth_getBalance', [wallet['address'], 'latest']), 16)
        if balance >= args.balance_wei:
            continue
        if args.local:
            rpc('anvil_setBalance', [wallet['address'], hex(args.balance_wei)])
        elif role != 'deployer':
            transfer(args, wallets['deployer'], wallet['address'], args.balance_wei - balance, rpc)
            time.sleep(args.interval)
        else:
            raise RuntimeError('fund deployer address from a testnet faucet before continuing')


def deployment(network, chain, contracts, wallets):
    roles = {role: w['address'] for role, w in wallets.items()}
    if (not isinstance(network, str) or not network or type(chain) is not int or chain <= 0 or set(contracts) != set(CONTRACTS)
            or set(roles) != set(ROLES) or not valid_addresses(list(contracts.values()) + list(roles.values()))):
        raise RuntimeError('invalid deployment result')
    return dict(network=network, chainId=chain, contracts=contracts, roles=roles)


def created_contracts(broadcast):
    contracts = {}
    tokens = iter(DEPOSIT_TOKENS.values())
    for tx in broadcast['transactions']:
        if tx['transactionType'] not in ('CREATE', 'CREATE2'):
            continue
        name = tx['contractName']
        if name == 'MockDepositToken':
            name = next(tokens, None)
            if name is None:
                raise RuntimeError('unexpected extra deposit token creation in broadcast')
        if name in contracts:
            raise RuntimeError('duplicate contract creation in broadcast')
        contracts[name] = tx['contractAddress']
    return contracts


def scenario_broadcast(chain, contracts):
    return ROOT / '.local-kit/broadcast' / f'evidence-{chain}-{contracts["SettlementVault"].lower()}'


def script(args, wallets, chain, scenario=False, contracts=None):
    target = 'Scenario' if scenario else 'Deploy'
    staged = scenario and args.prepare_evidence
    broadcast = (scenario_broadcast(chain, contracts) if staged
                 else ROOT / '.local-kit/broadcast' / secrets.token_hex(8))
    env = {**signer_env(wallets.values()), **environment(wallets, chain, contracts),
           'FOUNDRY_BROADCAST': str(broadcast)}
    sig = ['--sig', 'runForEvidence()'] if staged else []
    rpc_command(['forge', 'script', f'script/{target}.s.sol:{target}', '--rpc-url', args.rpc_url,
                 '--broadcast', '--slow', '--fork-retries', str(args.retries),
                 '--fork-retry-backoff', str(int(args.interval * 1000)),
                 '--compute-units-per-second', FOUNDRY_CUPS, *sig], args, env=env)
    entry = 'runForEvidence' if staged else 'run'
    data = json.loads((broadcast / f'{target}.s.sol' / str(chain) / f'{entry}-latest.json').read_text())
    if (not data['receipts'] or len(data['receipts']) != len(data['transactions'])
            or any(int(r['status'], 16) != 1 for r in data['receipts'])):
        raise RuntimeError('broadcast has missing or failed receipts')
    return created_contracts(data) if not scenario else max(int(r['blockNumber'], 16) for r in data['receipts'])


def verify(result, rpc, block):
    c, r = result['contracts'], result['roles']
    vault = c['SettlementVault']
    issuer, wholesale = c['GrantIssuer'], c['MockWholesaleCBDC']
    balance = BALANCE
    grant = 'grantBalance(address,uint8)'
    spent = 'cumulativeSpent(uint8)'
    checks = [(c[DEPOSIT_TOKENS['H']], balance, [vault], 13120),
              (c[DEPOSIT_TOKENS['A']], balance, [r['district']], 520000),
              (c[DEPOSIT_TOKENS['A']], balance, [issuer], 360000),
              (c[DEPOSIT_TOKENS['B']], balance, [r['vendor']], 0),
              (c[DEPOSIT_TOKENS['B']], 'depositBalance(address)', [r['vendor']], 80000),
              (c[DEPOSIT_TOKENS['C']], balance, [r['paintingVendor']], 100000),
              (c[DEPOSIT_TOKENS['D']], balance, [r['lightingVendor']], 20000),
              (wholesale, balance, [r['bankH']], 420000),
              (wholesale, balance, [r['bankA']], 380000),
              (wholesale, balance, [r['bankB']], 80000),
              (wholesale, balance, [r['bankC']], 100000),
              (wholesale, balance, [r['bankD']], 20000),
              (issuer, grant, [vault, '0'], 0),
              (issuer, grant, [vault, '1'], 0),
              (issuer, spent, ['0'], 100000),
              (issuer, spent, ['1'], 20000),
              (issuer, 'cumulativeReturned(uint8)', ['1'], 20000),
              (c['DemoClock'], 'timestamp()', [], 1798761600)]
    for address, signature, params, expected in checks:
        actual = int(read_at(rpc, address, signature, params, block), 16)
        if actual != expected:
            raise RuntimeError(f'final state mismatch: {signature}, expected {expected}, got {actual}')
    print(f'final state: {len(checks)} checks passed')


@lru_cache(maxsize=128)
def calldata(signature, *params):
    return command(['cast', 'calldata', signature, *map(str, params)])


def read_at(rpc, address, signature, params=(), block='latest'):
    return rpc('eth_call', [{'to': address, 'data': calldata(signature, *params)}, block])


def precheck(rpc, vault, caller, request, block):
    return read_at(rpc, vault, 'precheckExecution(address,uint256)', (caller, request), block)[:10]


def staged_broadcast(result):
    chain = result['chainId']
    path = scenario_broadcast(chain, result['contracts']) / 'Scenario.s.sol' / str(chain) / 'runForEvidence-latest.json'
    if not path.is_file():
        raise RuntimeError('evidence requires scenario --prepare-evidence on this deployment')
    return json.loads(path.read_text())


def evidence_scenario(result, config, data):
    vault = result['contracts']['SettlementVault'].lower()
    receipts = {row['transactionHash']: row for row in data['receipts']}
    requested_topic = command(['cast', 'keccak', 'PaymentRequested(uint256,address,address,uint256,bytes32,uint8,uint32)'])
    by_purpose = {config[key]: [] for key in ('PURPOSE', 'LIGHTING_PURPOSE', 'RENTAL_PURPOSE')}
    requests, paid = {}, {}
    approval_actions = {'confirmService(uint256)': 'confirm_service', 'approvePayment(uint256)': 'approve_payment'}
    for tx in data['transactions']:
        if tx['contractAddress'] is None or tx['contractAddress'].lower() != vault:
            continue
        function, arguments = tx['function'], tx['arguments']
        if function == EXECUTE:
            paid[int(arguments[0])] = tx['hash']
        if function == REQUEST and arguments[2] in by_purpose:
            logs = receipts[tx['hash']]['logs']
            ids = [int(log['topics'][1], 16) for log in logs
                   if log['address'].lower() == vault and log['topics'][0] == requested_topic]
            if len(ids) != 1:
                raise RuntimeError('staged request lacks a unique PaymentRequested log')
            amount, recipient, purpose, source = arguments
            by_purpose[purpose].append(ids[0])
            requests[ids[0]] = dict(amount=int(amount), recipient=recipient, purpose=purpose,
                                    payment_source=int(source), approval_ref=[])
        if function in approval_actions and int(arguments[0]) in requests:
            requests[int(arguments[0])]['approval_ref'].append(
                dict(action=approval_actions[function], signer=receipts[tx['hash']]['from'], tx_hash=tx['hash']))
    cleaning, lighting, rental = (by_purpose[config[key]] for key in ('PURPOSE', 'LIGHTING_PURPOSE', 'RENTAL_PURPOSE'))
    if len(cleaning) != 1 or len(lighting) != 3 or len(rental) != 1 or cleaning[0] not in paid:
        raise RuntimeError('staged broadcast is missing the expected payment requests')
    return (cleaning[0], paid[cleaning[0]]), (*lighting, rental[0]), requests


def payment_snapshot(rpc, result, route, request, block):
    contracts, roles = result['contracts'], result['roles']
    vault, issuer, wholesale = (contracts[key] for key in ('SettlementVault', 'GrantIssuer', 'MockWholesaleCBDC'))
    source, destination, recipient = route
    payer = issuer if source == 'A' else vault

    def number(address, signature, *params):
        return int(read_at(rpc, address, signature, params, block), 16)

    deposit_tokens = {'payer': number(contracts[DEPOSIT_TOKENS[source]], BALANCE, payer)}
    if destination is None:
        deposit_tokens['recipientByBank'] = {
            bank: number(contracts[token], BALANCE, roles[recipient]) for bank, token in DEPOSIT_TOKENS.items()
        }
    else:
        deposit_tokens['recipient'] = number(contracts[DEPOSIT_TOKENS[destination]], BALANCE, roles[recipient])
    snapshot = {
        'block': int(block, 16),
        'depositTokens': deposit_tokens,
        'wholesale': {bank: number(wholesale, BALANCE, roles['bank' + bank]) for bank in DEPOSIT_TOKENS},
        'buildingGrants': [number(issuer, 'grantBalance(address,uint8)', vault, index) for index in (0, 1)],
    }
    if request is None:
        snapshot['nextRequestId'] = number(vault, 'nextRequestId()')
    else:
        snapshot['requestStatus'] = number(vault, 'requestStatus(uint256)', request)
    return snapshot


def successful_legs(receipt, result, route, amount):
    source, destination, recipient = route
    contracts, roles = result['contracts'], result['roles']
    payer = contracts['GrantIssuer' if source == 'A' else 'SettlementVault']
    zero = '0x' + '0' * 40
    transfer_topic = command(['cast', 'keccak', 'Transfer(address,address,uint256)'])
    transfers = [(log['address'].lower(), *(topic[-40:].lower() for topic in log['topics'][1:]),
                  int(log['data'], 16)) for log in receipt['logs'] if log['topics'][0] == transfer_topic]
    legs = [(contracts[DEPOSIT_TOKENS[source]], payer, zero),
            (contracts['MockWholesaleCBDC'], roles['bank' + source], roles['bank' + destination]),
            (contracts[DEPOSIT_TOKENS[destination]], zero, roles[recipient])]
    try:
        positions = [transfers.index((contract.lower(), sender[2:].lower(), payee[2:].lower(), amount))
                     for contract, sender, payee in legs]
    except ValueError:
        raise RuntimeError(f'payment receipt lacks settlement legs for {receipt["transactionHash"]}') from None
    if positions != sorted(positions):
        raise RuntimeError('payment receipt has out-of-order settlement legs')
    return dict(zip(('settlementBurn', 'wholesaleTransfer', 'settlementMint'), positions))


def receipt_status(receipt, vault, sender, expected_status):
    tx = receipt['transactionHash']
    status = int(receipt['status'], 16)
    if (status != expected_status or receipt['to'].lower() != vault.lower()
            or receipt['from'].lower() != sender.lower()):
        raise RuntimeError(f'unexpected payment receipt for {tx}')
    return status, int(receipt['blockNumber'], 16)


def validate_rollback(before, after, receipt):
    if {**before, 'block': after['block']} != after or receipt['logs']:
        raise RuntimeError(f'payment state changed on revert for {receipt["transactionHash"]}')


def payment_record(rpc, result, route, request, receipt, amount, reason=None, blocked=False):
    vault = result['contracts']['SettlementVault']
    source, destination, recipient = route
    role, tx = 'bank' + source, receipt['transactionHash']
    sender = result['roles'][role]
    status, block = receipt_status(receipt, vault, sender, int(reason is None))
    pre_block, post_block = hex(block - 1), hex(block)
    selector = precheck(rpc, vault, sender, request, pre_block)
    expected = command(['cast', 'sig', reason + '()']) if reason and not blocked else ZERO_SELECTOR
    if selector != expected:
        raise RuntimeError(f'unexpected execution precheck for {tx}: {selector}')
    before = payment_snapshot(rpc, result, route, request, pre_block)
    after = payment_snapshot(rpc, result, route, request, post_block)
    record = dict(hash=tx, signerRole=role, contract='SettlementVault', address=vault, function=EXECUTE,
                  route=f'{source}→{destination}', recipientRole=recipient, amount=amount, requestId=request,
                  expectedReason=reason, status=status, block=block,
                  precheckExecution={'block': block - 1, 'selector': selector}, before=before, after=after)
    if status:
        expected_wholesale = {**before['wholesale'], source: before['wholesale'][source] - amount,
                              destination: before['wholesale'][destination] + amount}
        expected_grants = before['buildingGrants'][:]
        if source == 'A':
            expected_grants[1] -= amount
        if (before['requestStatus'] != 1 or after['requestStatus'] != 2
                or after['depositTokens'] != {'payer': before['depositTokens']['payer'] - amount,
                                             'recipient': before['depositTokens']['recipient'] + amount}
                or after['wholesale'] != expected_wholesale or after['buildingGrants'] != expected_grants):
            raise RuntimeError(f'unexpected balance changes for {tx}')
        record['receiptLegs'] = successful_legs(receipt, result, route, amount)
    else:
        validate_rollback(before, after, receipt)
    return record


def unregistered_record(rpc, result, route, receipt, amount, purpose):
    vault, roles = result['contracts']['SettlementVault'], result['roles']
    role, tx = 'representative', receipt['transactionHash']
    recipient = roles[route[2]]
    status, block = receipt_status(receipt, vault, roles[role], 0)
    pre_block, post_block = hex(block - 1), hex(block)
    reason = 'UnregisteredRecipient'
    selector = read_at(rpc, vault, 'precheckRequest(address,uint256,address,bytes32,uint8)',
                       (roles[role], amount, recipient, purpose, 0), pre_block)[:10]
    if selector != command(['cast', 'sig', reason + '()']):
        raise RuntimeError(f'unexpected request precheck for {tx}: {selector}')
    before = payment_snapshot(rpc, result, route, None, pre_block)
    after = payment_snapshot(rpc, result, route, None, post_block)
    validate_rollback(before, after, receipt)
    return dict(hash=tx, signerRole=role, contract='SettlementVault', address=vault, function=REQUEST,
                route='H→unregistered', recipientRole=route[2], amount=amount, requestId=None,
                expectedReason=reason, status=status, block=block,
                precheckRequest={'block': block - 1, 'selector': selector}, before=before, after=after)


def call_frames(frame):
    yield frame
    for child in frame.get('calls', []):
        yield from call_frames(child)


def validate_issuance_trace(trace, tx):
    signatures = ('settlementBurn(address,uint256)', 'settle(address,address,uint256)',
                  'settlementMint(address,uint256)', 'IssuanceHeld()')
    burn, settle, mint, held = (command(['cast', 'sig', signature]) for signature in signatures)
    if isinstance(trace, dict) and trace.get('error') and trace.get('output', '')[:10] == held:
        frames = iter(call_frames(trace))
        if (any(frame.get('input', '')[:10] == burn and not frame.get('error') for frame in frames)
                and any(frame.get('input', '')[:10] == settle and not frame.get('error') for frame in frames)
                and any(frame.get('input', '')[:10] == mint and frame.get('error')
                        and frame.get('output', '')[:10] == held for frame in frames)):
            return
    raise RuntimeError(f'callTracer did not show burn, wholesale settlement and rejected issuance for {tx}')


def trace_hold(args, rpc, tx):
    try:
        output = rpc_command(['cast', 'run', tx, '--rpc-url', args.rpc_url, '--with-local-artifacts',
                              '--color', 'never', '--compute-units-per-second', FOUNDRY_CUPS], args)
    except RuntimeError:
        try:
            trace = rpc('debug_traceTransaction', [tx, {'tracer': 'callTracer'}])
        except RuntimeError:
            if args.local:
                raise RuntimeError(f'local trace replay unavailable for {tx}') from None
            fallback = {'available': False, 'reason': 'cast replay and RPC callTracer unavailable'}
            if args.local_evidence:
                local = json.loads(args.local_evidence.read_text())
                row = local['payments']['issuanceHeld']
                if (not local['local'] or row['status'] != 0 or not row['trace']['available']
                        or row['trace']['calls'] != ISSUANCE_TRACE):
                    raise RuntimeError('fallback report lacks a local issuance failure trace')
                fallback['source'] = 'local rehearsal'
                fallback['localRehearsal'] = {'hash': row['hash'], 'trace': row['trace']}
            return fallback, None
        validate_issuance_trace(trace, tx)
        return {'available': True, 'source': 'debug_traceTransaction (callTracer)', 'calls': ISSUANCE_TRACE}, trace
    burn = output.find('::settlementBurn(')
    settle = output.find('::settle(', burn + 1)
    mint = output.find('::settlementMint(', settle + 1)
    revert = output.find('[Revert] IssuanceHeld()', mint + 1)
    if not 0 <= burn < settle < mint < revert:
        raise RuntimeError(f'trace replay did not show burn, wholesale settlement and rejected issuance for {tx}')
    return {'available': True, 'source': 'cast run', 'calls': ISSUANCE_TRACE}, output


def balance_rows(result, route, record):
    c, r = result['contracts'], result['roles']
    source, destination, recipient = route
    vault, issuer, wholesale = (c[key] for key in ('SettlementVault', 'GrantIssuer', 'MockWholesaleCBDC'))
    recipient_address = r[recipient]
    request = record['requestId']
    for phase in ('before', 'after'):
        state = record[phase]
        prefix = (phase, state['block'])
        tokens = state['depositTokens']
        payer = issuer if source == 'A' else vault
        yield (*prefix, 'payer_deposit_token', source, c[DEPOSIT_TOKENS[source]], payer, request, None, tokens['payer'])
        recipient_balances = tokens['recipientByBank'] if destination is None else {destination: tokens['recipient']}
        for bank, value in recipient_balances.items():
            yield (*prefix, 'recipient_deposit_token', bank, c[DEPOSIT_TOKENS[bank]], recipient_address,
                   request, None, value)
        for bank, value in state['wholesale'].items():
            yield (*prefix, 'wholesale', bank, wholesale, r['bank' + bank], request, None, value)
        for program, value in enumerate(state['buildingGrants']):
            yield (*prefix, 'building_grant', 'A', issuer, vault, request, program, value)
        if request is None:
            yield (*prefix, 'next_request_id', None, vault, None, None, None, state['nextRequestId'])
            yield (*prefix, 'request_count', None, vault, None, None, None, state['nextRequestId'] - 1)
        else:
            yield (*prefix, 'request_status', None, vault, None, request, None, state['requestStatus'])


def write_case(path, result, route, record, receipt, payment_input, raw_trace=None):
    request = record['requestId']
    tx = record['hash']
    receipt_output = dict(chain_id=result['chainId'], tx_hash=tx, block_number=record['block'],
                          status=record['status'], gas_used=int(receipt['gasUsed'], 16),
                          **{key: receipt[key] for key in ('from', 'to')})
    if 'receiptLegs' in record:
        receipt_output['settlement_legs'] = record['receiptLegs']
    if 'trace' in record:
        receipt_output['trace'] = record['trace']
    path.mkdir(exist_ok=True)
    for name, data in (('evidence_01_input.json', payment_input), ('evidence_02_receipt.json', receipt_output)):
        (path / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    with (path / 'evidence_03_balances.csv').open('w', encoding='utf-8', newline='') as handle:
        writer = csv.writer(handle)
        writer.writerow(('phase', 'block_number', 'metric', 'bank', 'contract', 'account', 'request_id',
                         'program_id', 'value'))
        writer.writerows(balance_rows(result, route, record))
    with (path / 'evidence_05_offchain.csv').open('w', encoding='utf-8', newline='') as handle:
        writer = csv.writer(handle)
        business_id = f'demo-payment-{request}' if request is not None else 'demo-unregistered-attempt'
        writer.writerow(('record_type', 'business_id', 'scenario_id', 'request_id', 'settlement_id', 'invoice_id',
                         'chain_id', 'vault', 'tx_hash', 'status'))
        writer.writerow(('demo_operating_record', business_id, path.name, request, payment_input['settlement_id'],
                         payment_input['invoice_id'], result['chainId'], record['address'], tx, record['status']))
    if raw_trace is not None:
        (path / 'evidence_06_trace.json').write_text(json.dumps(raw_trace, indent=2) + '\n', encoding='utf-8')


class EvidenceProgress:
    def __init__(self, path, identity, resume):
        self.path = path
        self.case_root = path.with_suffix('')
        if resume:
            if not path.is_file():
                raise RuntimeError('no evidence report to resume')
            self.report = json.loads(path.read_text())
            if any(self.report.get(key) != value for key, value in identity.items()):
                raise RuntimeError('evidence report does not match this deployment')
        else:
            if path.exists() or self.case_root.exists():
                raise RuntimeError('evidence output already exists; use --resume or choose a new --name')
            self.report = dict(identity, complete=False, payments={}, controls={})
        self.payments = self.report['payments']
        self.controls = self.report['controls']
        self.pending = self.report.get('pending', {})
        self.block = max((row['block'] for row in (*self.payments.values(), *self.controls.values())), default=0)

    def save(self, create=False):
        if create:
            with self.path.open('x') as handle:
                json.dump(self.report, handle, ensure_ascii=False, indent=2)
                handle.write('\n')
            return
        with tempfile.NamedTemporaryFile(mode='w', dir=self.path.parent, encoding='utf-8', delete=False) as handle:
            temporary = Path(handle.name)
            try:
                json.dump(self.report, handle, ensure_ascii=False, indent=2)
                handle.write('\n')
                handle.flush()
                os.fsync(handle.fileno())
                temporary.replace(self.path)
            finally:
                temporary.unlink(missing_ok=True)

    def send(self, rpc, key, sign, status):
        receipt = None
        if key in self.pending:
            tx = self.pending[key]
            receipt = rpc('eth_getTransactionReceipt', [tx['hash']])
            if receipt and int(receipt['status'], 16) != status:
                raise RuntimeError(f'unexpected receipt status for {tx["hash"]}')
        else:
            raw = sign()
            tx = self.pending[key] = dict(hash=command(['cast', 'keccak', raw]), raw=raw)
            self.report['pending'] = self.pending
            # Persist the signed transaction before sending so a lost response cannot lead to a new nonce.
            self.save()
        if not receipt:
            receipt = broadcast_signed(rpc, tx['raw'], tx['hash'], status)
        self.block = max(self.block, int(receipt['blockNumber'], 16))
        return receipt

    def record(self, rows, key, record):
        rows[key] = record
        self.pending.pop(key, None)
        if not self.pending:
            self.report.pop('pending', None)
        self.save()


def evidence(args, wallets, rpc, result, report_path):
    vault = result['contracts']['SettlementVault']
    identity = dict(network=result['network'], chainId=result['chainId'], local=args.local, deployment=vault)
    lock_dir = ROOT / '.local-kit/evidence'
    lock_dir.mkdir(parents=True, exist_ok=True)
    lock_path = lock_dir / f'{result["chainId"]}-{vault.lower()}.lock'
    with lock_path.open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError('evidence is already running for this deployment') from None
        progress = EvidenceProgress(report_path, identity, args.resume)
        if not progress.report['complete']:
            collect_evidence(args, wallets, rpc, result, progress)
    print(report_path.relative_to(ROOT))
    print(progress.case_root.relative_to(ROOT))


def collect_evidence(args, wallets, rpc, result, progress):
    c, r, config = result['contracts'], result['roles'], settings()
    vault, wholesale, clock = (c[key] for key in ('SettlementVault', 'MockWholesaleCBDC', 'DemoClock'))
    staged = staged_broadcast(result)
    (cleaning, cleaning_tx), (lighting, held_request, expired, rental), requests = evidence_scenario(result, config, staged)
    progress.block = max(progress.block, max(int(receipt['blockNumber'], 16) for receipt in staged['receipts']))
    token_d = DEPOSIT_TOKENS['D']
    payments, controls = progress.payments, progress.controls
    case_root = progress.case_root

    def read(address, signature, *params):
        return read_at(rpc, address, signature, params, hex(progress.block))

    def check_execution(signer, request):
        return precheck(rpc, vault, r[signer], request, hex(progress.block))

    if not args.resume:
        progress.block = max(progress.block, int(rpc('eth_blockNumber', []), 16))
        if (int(read(clock, 'timestamp()'), 16) != int(config['PAYMENT_TIME'])
                or int(read(c[token_d], 'issuanceHeld()'), 16)
                or any(check_execution('bankA', req) != ZERO_SELECTOR for req in (lighting, held_request))):
            raise RuntimeError('evidence requires the staged scenario with both lighting requests ready and no D hold')
        progress.save(create=True)
    case_root.mkdir(exist_ok=True)

    def send(key, role, address, signature, *params, status=1):
        def sign():
            wallet = wallets[role]
            nonce = int(rpc('eth_getTransactionCount', [wallet['address'], hex(progress.block)]), 16)
            return signed_transaction(args, wallet, address, calldata(signature, *params), nonce=nonce)
        return progress.send(rpc, key, sign, status)

    def control(key, role, contract, signature, *params):
        if key in controls:
            return
        address = c[contract]
        receipt = send(key, role, address, signature, *params)
        status, block = receipt_status(receipt, address, r[role], 1)
        progress.record(controls, key, dict(hash=receipt['transactionHash'], signerRole=role, contract=contract,
                                            address=address, function=signature, status=status, block=block))

    def start_payment(key, route, request, reason, blocked=False):
        signer = 'bank' + route[0]
        if key not in progress.pending:
            expected = command(['cast', 'sig', reason + '()']) if reason and not blocked else ZERO_SELECTOR
            if check_execution(signer, request) != expected:
                raise RuntimeError(f'unexpected execution precheck for request {request}')
        return send(key, signer, vault, EXECUTE, request, status=int(reason is None))

    def case_done(case_id, key):
        if key not in payments:
            return False
        names = ['evidence_01_input.json', 'evidence_02_receipt.json', 'evidence_03_balances.csv',
                 'evidence_05_offchain.csv']
        if key == 'issuanceHeld':
            trace = payments[key].get('trace')
            if not trace:
                return False
            if trace['available']:
                names.append('evidence_06_trace.json')
        return all((case_root / case_id / name).is_file() for name in names)

    def export_case(case_id, key, route, build, raw_trace=None):
        if key in payments:
            record = payments[key]
            receipt = wait_receipt(rpc, record['hash'], record['status'])
        else:
            record, receipt = build()
        request = record['requestId']
        if request is None:
            details = dict(amount=record['amount'], recipient=r[route[2]], purpose=config['PURPOSE'],
                           payment_source=0, approval_ref=[])
            precheck_result = record['precheckRequest']
        else:
            details = requests[request]
            precheck_result = record['precheckExecution']
        governance = c['BuildingGovernance']
        policy = int(read_at(rpc, governance, 'activePolicy()', block=hex(record['before']['block'])), 16)
        payment_input = dict(scenario_id=case_id, request_id=request,
                             settlement_id=config['SETTLEMENT_ID'] if details['payment_source'] == 0 else None,
                             invoice_id=None, policy_contract=governance, policy_version=policy,
                             precheck=precheck_result, expected_reason=record['expectedReason'], **details)
        write_case(case_root / case_id, result, route, record, receipt, payment_input, raw_trace)
        progress.record(payments, key, record)

    def payment(case_id, key, route, request, reason=None):
        def build():
            receipt = start_payment(key, route, request, reason)
            return payment_record(rpc, result, route, request, receipt, requests[request]['amount'], reason), receipt

        if not case_done(case_id, key):
            export_case(case_id, key, route, build)

    def cleaning_case():
        receipt = wait_receipt(rpc, cleaning_tx)
        return payment_record(rpc, result, cleaning_route, cleaning, receipt, requests[cleaning]['amount']), receipt

    def unregistered_case():
        unregistered = r[unregistered_route[2]]
        if ('unregisteredRecipient' not in progress.pending
                and int(read(wholesale, 'customerBank(address)', unregistered), 16) != 0):
            raise RuntimeError('expected a mock recipient without a registered bank for G4')
        amount, purpose = int(config['PAYMENT_AMOUNT']), config['PURPOSE']
        receipt = send('unregisteredRecipient', 'representative', vault, REQUEST,
                       amount, unregistered, purpose, 0, status=0)
        return unregistered_record(rpc, result, unregistered_route, receipt, amount, purpose), receipt

    cleaning_route = ('H', 'B', 'vendor')
    lighting_route = ('A', 'D', 'lightingVendor')
    unregistered_route = ('H', None, 'operator')
    if not case_done('g5-h-to-b', 'cleaning'):
        export_case('g5-h-to-b', 'cleaning', cleaning_route, cleaning_case)
    if not case_done('g4-unregistered-recipient', 'unregisteredRecipient'):
        export_case('g4-unregistered-recipient', 'unregisteredRecipient', unregistered_route, unregistered_case)
    if not case_done('g4-out-of-scope', 'scopeNotAllowed'):
        rental_bank = read(wholesale, 'customerBank(address)', r['rentalVendor'])[-40:]
        bank = next((bank for bank in DEPOSIT_TOKENS if r['bank' + bank][2:].lower() == rental_bank), None)
        if bank is None:
            raise RuntimeError('staged rental recipient has no bank in the deployment')
        payment('g4-out-of-scope', 'scopeNotAllowed', ('A', bank, 'rentalVendor'), rental, 'ScopeNotAllowed')
    payment('g5-a-to-d', 'lighting', lighting_route, lighting)

    control('hold', 'bankD', token_d, HOLD, 'true')
    held_key, held_case = 'issuanceHeld', 'g6-issuance-held'
    held = payments.get(held_key)
    if held is None:
        if 'release' in controls and held_key not in progress.pending:
            raise RuntimeError('report has released the issuance hold but lacks the failure transaction')
        held_receipt = start_payment(held_key, lighting_route, held_request, 'IssuanceHeld', blocked=True)
    control('release', 'bankD', token_d, HOLD, 'false')
    if not case_done(held_case, held_key):
        if held is None:
            held = payment_record(rpc, result, lighting_route, held_request, held_receipt,
                                  requests[held_request]['amount'], 'IssuanceHeld', blocked=True)
        trace, raw_trace = trace_hold(args, rpc, held['hash'])
        if not trace['available'] and 'localRehearsal' not in trace:
            raise RuntimeError('issuance trace unavailable; supply a local rehearsal report with --local-evidence')
        held['trace'] = trace
        export_case(held_case, held_key, lighting_route, lambda: (held, held_receipt), raw_trace)
    payment('g6-retry', 'lightingRetry', lighting_route, held_request)
    control('advance', 'operator', 'DemoClock', 'advance(uint256)', config['AFTER_EXPIRY_TIME'])
    payment('g-expired', 'grantExpired', lighting_route, expired, 'GrantExpired')
    control('returnExpired', 'district', 'GrantIssuer', 'returnExpired(address,uint8)', vault, 1)
    verify(result, rpc, hex(progress.block))
    progress.report['complete'] = True
    progress.save()


def export_abi():
    command(['forge', 'build'])
    (ROOT / 'abi').mkdir(exist_ok=True)
    contract_names = sorted({name.split(' (')[0] for name in CONTRACTS})
    for name in contract_names:
        path = ROOT / 'abi' / (name + '.json')
        artifact = ROOT / 'out' / (name + '.sol') / path.name
        abi = json.loads(artifact.read_text())['abi']
        if not path.exists() or json.loads(path.read_text()) != abi:
            path.write_text(json.dumps(abi, indent=2) + '\n')

    # File-level errors whose selectors are returned by a precheck can be absent from contract ABIs.
    source = (ROOT / 'src' / 'Errors.sol').read_text()
    errors = []
    for name, signature in sorted(re.findall(r'^\s*error\s+(\w+)\s*([^;]+);', source, re.MULTILINE)):
        if not re.fullmatch(r'\(\s*\)\s*', signature):
            raise RuntimeError(f'cannot export ABI for parameterized error {name}')
        errors.append({'type': 'error', 'name': name, 'inputs': []})
    (ROOT / 'abi' / 'Errors.json').write_text(json.dumps(errors, indent=2) + '\n')
    print(f'exported {len(contract_names)} contract ABIs and Errors.json')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['keys', 'fund', 'deploy', 'scenario', 'evidence', 'abi', 'check'])
    parser.add_argument('--keys', type=Path, default=os.getenv('LOCAL_KIT_KEYS', ROOT / '.local-kit/roles.json'))
    parser.add_argument('--rpc-url', default=os.getenv('RPC_URL'))
    parser.add_argument('--name', default='demo', help='deployment filename stem and network label')
    parser.add_argument('--local', action='store_true', help='use anvil_setBalance and ignored *.local.json')
    parser.add_argument('--deployment', type=Path, help='scenario or evidence input; default follows --name/--local')
    parser.add_argument('--prepare-evidence', action='store_true',
                        help='stage the scenario before the lighting payment and expiration')
    parser.add_argument('--resume', action='store_true', help='continue an existing evidence report')
    parser.add_argument('--local-evidence', type=Path, help='local report to cite if trace replay is unavailable')
    parser.add_argument('--balance-wei', type=int, default=10**17, help='minimum per-role gas balance')
    parser.add_argument('--interval', type=float, default=2.5, help='funding interval and RPC retry backoff seconds')
    parser.add_argument('--retries', type=int, default=8)
    args = parser.parse_args()
    if not re.fullmatch(r'[a-zA-Z0-9_-]+', args.name) or args.balance_wei <= 0 or args.interval < 0 or args.retries < 0:
        parser.error('invalid name, balance, interval or retry count')
    if args.prepare_evidence and args.command != 'scenario':
        parser.error('--prepare-evidence requires scenario')
    if args.resume and args.command != 'evidence':
        parser.error('--resume requires evidence')
    if args.command == 'check':
        values = settings()
        report = command([sys.executable, '-m', 'unittest', 'discover', '-s', 'test', '-p', 'test_local_kit.py'],
                         include_stderr=True)
        print(report)
        print(f'offline: {len(required_inputs())} script inputs, {len(values)} shared settings')
        return
    if args.command == 'abi':
        export_abi()
        return
    wallets = keys(args.keys)
    if args.command == 'keys':
        print(json.dumps({r: w['address'] for r, w in wallets.items()}, indent=2))
        return
    if not args.rpc_url:
        parser.error('--rpc-url or RPC_URL is required')
    rpc = rpc_client(args.rpc_url, args.retries, args.interval)
    chain = int(rpc('eth_chainId', []), 16)
    result_path = ROOT / 'deployments' / (args.name + ('.local.json' if args.local else '.json'))
    if args.command in ('scenario', 'evidence'):
        result = json.loads((args.deployment or result_path).read_text())
        deployment(result['network'], result['chainId'], result['contracts'], wallets)
        if result['chainId'] != chain or result['roles'] != {r: w['address'] for r, w in wallets.items()}:
            raise RuntimeError('deployment chain or roles do not match RPC/key file')
        if args.command == 'evidence':
            report_path = ROOT / 'deployments' / (args.name + ('-evidence.local.json' if args.local else '-evidence.json'))
            if not args.local and args.local_evidence is None:
                candidate = report_path.with_suffix('.local.json')
                if candidate.is_file():
                    args.local_evidence = candidate
            evidence(args, wallets, rpc, result, report_path)
            return
        start = int(read_at(rpc, result['contracts']['DemoClock'], 'timestamp()'), 16)
        if start != int(settings()['CLOCK_START']):
            raise RuntimeError('scenario requires a fresh deployment; clock has already advanced')
        fund(args, wallets, rpc)
        final_block = script(args, wallets, chain, True, result['contracts'])
        if args.prepare_evidence:
            print('scenario staged for evidence')
        else:
            verify(result, rpc, hex(final_block))
    else:
        if args.command == 'deploy' and result_path.exists():
            raise RuntimeError('deployment file already exists; choose a new --name')
        fund(args, wallets, rpc)
        if args.command == 'deploy':
            contracts = script(args, wallets, chain)
            result = deployment(args.name, chain, contracts, wallets)
            with result_path.open('x') as handle:
                json.dump(result, handle, ensure_ascii=False, indent=2)
                handle.write('\n')
            print(result_path.relative_to(ROOT))
        else:
            print('funding complete')


if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, OSError, ValueError, KeyError, TypeError):
        # Only our deliberately secret-free RuntimeErrors are safe to display.
        error = sys.exc_info()[1]
        print(str(error) if isinstance(error, RuntimeError) else 'invalid input or unavailable file/tool', file=sys.stderr)
        sys.exit(1)
