#!/usr/bin/env python3
"""Foundry + Python standard-library deployment kit. Run `python3 tools/local_kit.py --help`."""
import argparse
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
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
    'SettlementVault': 'VAULT_ADDRESS', 'VoucherIssuer': 'ISSUER_ADDRESS',
}
ADDRESS = re.compile(r'0x[0-9a-fA-F]{40}')
RPC_USER_AGENT = 'local-kit/1.0'


def command(argv, env=None, include_stderr=False):
    try:
        result = subprocess.run(argv, cwd=ROOT, env=env, check=True, text=True,
                                capture_output=True, timeout=1800)
        return (result.stdout + (result.stderr if include_stderr else "")).strip()
    except (subprocess.SubprocessError, OSError):
        # Foundry errors may include argv (private keys) or RPC credentials.
        raise RuntimeError(f'{argv[0]} failed; command output suppressed to protect keys') from None


def required_inputs():
    source = '\n'.join(p.read_text() for p in (ROOT / 'script').glob('*.sol'))
    names = set(re.findall(r'vm.env\w+\("([A-Z_0-9]+)"', source))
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


def keys(path):
    path = key_path(path)
    existing = path.exists()
    if existing:
        if not path.is_file():
            raise RuntimeError('key file must be a regular file')
        if os.name == 'posix':
            path.chmod(0o600)
        wallets = json.loads(path.read_text())
    else:
        generated = json.loads(command(['cast', 'wallet', 'new', '--number', str(len(ROLES)), '--json']))
        wallets = dict(zip(ROLES, generated))
    if (set(wallets) != set(ROLES) or any(not isinstance(w, dict) or
            set(w) != {'address', 'private_key'} or
            not re.fullmatch(r'0x[0-9a-fA-F]{64}', w.get('private_key', '')) for w in wallets.values())
            or not valid_addresses([w['address'] for w in wallets.values()])):
        raise RuntimeError('invalid role key file')
    if existing:
        for wallet in wallets.values():
            address = command(['cast', 'wallet', 'address', wallet['private_key']])
            if address.lower() != wallet['address'].lower():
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


def rpc_client(url, retries, interval):
    def rpc(method, params):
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
                    reason += ''.join(f' {name}={rpc_fragment(error[name], url)}'
                                      for name in ('code', 'message') if name in error)
            except urllib.error.HTTPError as error:
                reason = f'HTTP {error.code} {rpc_fragment(error.reason, url)}'
            except (OSError, ValueError, KeyError) as error:
                reason = type(error).__name__
                if isinstance(error, urllib.error.URLError) and isinstance(error.reason, BaseException):
                    reason += f' ({type(error.reason).__name__})'
            print(f'RPC {method} attempt {attempt + 1}/{retries + 1} failed: {reason}', file=sys.stderr)
            if attempt < retries:
                time.sleep(interval * (attempt + 1))
        raise RuntimeError(f'RPC {method} failed after retries: {reason}')
    return rpc


def wait_receipt(rpc, tx):
    for _ in range(120):
        receipt = rpc('eth_getTransactionReceipt', [tx])
        if receipt:
            if int(receipt['status'], 16) != 1:
                raise RuntimeError('funding transaction reverted')
            return
        time.sleep(1)
    raise RuntimeError('funding confirmation timed out; check chain before retrying')


def transfer(args, wallet, address, amount, rpc):
    raw = command(['cast', 'mktx', address, '--value', str(amount), '--rpc-url', args.rpc_url,
                   '--private-key', wallet['private_key']])
    tx = command(['cast', 'keccak', raw])
    try:
        rpc('eth_sendRawTransaction', [raw])  # Every retry submits the same signed transaction.
    except RuntimeError:
        # An accepted transaction can lose its response or return "already known" on retry.
        print('funding response unavailable; checking receipt', file=sys.stderr)
    wait_receipt(rpc, tx)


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


def signers(wallets):
    return [arg for role in ROLES for arg in ('--private-keys', wallets[role]['private_key'])]


def script(args, wallets, chain, scenario=False, contracts=None):
    target = 'Scenario' if scenario else 'Deploy'
    broadcast = ROOT / '.local-kit/broadcast' / secrets.token_hex(8)
    env = {**os.environ, **environment(wallets, chain, contracts), 'FOUNDRY_BROADCAST': str(broadcast)}
    command(['forge', 'script', f'script/{target}.s.sol:{target}', '--rpc-url', args.rpc_url,
             '--broadcast', '--slow', '--fork-retries', str(args.retries),
             '--fork-retry-backoff', str(int(args.interval * 1000)),
             '--compute-units-per-second', '40', *signers(wallets)], env=env)
    data = json.loads((broadcast / f'{target}.s.sol' / str(chain) / 'run-latest.json').read_text())
    if (not data['receipts'] or len(data['receipts']) != len(data['transactions'])
            or any(int(r['status'], 16) != 1 for r in data['receipts'])):
        raise RuntimeError('broadcast has missing or failed receipts')
    return created_contracts(data) if not scenario else None


def verify(result, url):
    c, r = result['contracts'], result['roles']
    vault = c['SettlementVault']
    issuer, wholesale = c['VoucherIssuer'], c['MockWholesaleCBDC']
    balance = 'balanceOf(address)(uint256)'
    voucher = 'voucherBalance(address,uint8)(uint256)'
    spent = 'cumulativeSpent(uint8)(uint256)'
    checks = [(c[DEPOSIT_TOKENS['H']], balance, [vault], 13120),
              (c[DEPOSIT_TOKENS['A']], balance, [r['district']], 520000),
              (c[DEPOSIT_TOKENS['A']], balance, [issuer], 360000),
              (c[DEPOSIT_TOKENS['B']], balance, [r['vendor']], 0),
              (c[DEPOSIT_TOKENS['B']], 'depositBalance(address)(uint256)', [r['vendor']], 80000),
              (c[DEPOSIT_TOKENS['C']], balance, [r['paintingVendor']], 100000),
              (c[DEPOSIT_TOKENS['D']], balance, [r['lightingVendor']], 20000),
              (wholesale, balance, [r['bankH']], 420000),
              (wholesale, balance, [r['bankA']], 380000),
              (wholesale, balance, [r['bankB']], 80000),
              (wholesale, balance, [r['bankC']], 100000),
              (wholesale, balance, [r['bankD']], 20000),
              (issuer, voucher, [vault, '0'], 0),
              (issuer, voucher, [vault, '1'], 0),
              (issuer, spent, ['0'], 100000),
              (issuer, spent, ['1'], 20000),
              (issuer, 'cumulativeReturned(uint8)(uint256)', ['1'], 20000),
              (c['DemoClock'], 'timestamp()(uint256)', [], 1798761600)]
    for address, signature, params, expected in checks:
        actual = int(command(['cast', 'call', address, signature, *params, '--rpc-url', url]).split()[0])
        if actual != expected:
            raise RuntimeError(f'final state mismatch: {signature}, expected {expected}, got {actual}')
    print(f'final state: {len(checks)} checks passed')


def export_abi():
    command(['forge', 'build'])
    (ROOT / 'abi').mkdir(exist_ok=True)
    for name in sorted({name.split(' (')[0] for name in CONTRACTS}):
        path = ROOT / 'abi' / (name + '.json')
        artifact = ROOT / 'out' / (name + '.sol') / path.name
        abi = json.loads(artifact.read_text())['abi']
        if not path.exists() or json.loads(path.read_text()) != abi:
            path.write_text(json.dumps(abi, indent=2) + '\n')
    print('exported 7 ABIs')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['keys', 'fund', 'deploy', 'scenario', 'abi', 'check'])
    parser.add_argument('--keys', type=Path, default=os.getenv('LOCAL_KIT_KEYS', ROOT / '.local-kit/roles.json'))
    parser.add_argument('--rpc-url', default=os.getenv('RPC_URL'))
    parser.add_argument('--name', default='demo', help='deployment filename stem and network label')
    parser.add_argument('--local', action='store_true', help='use anvil_setBalance and ignored *.local.json')
    parser.add_argument('--deployment', type=Path, help='scenario input file; default follows --name/--local')
    parser.add_argument('--balance-wei', type=int, default=10**17, help='minimum per-role gas balance')
    parser.add_argument('--interval', type=float, default=2.5, help='funding interval and RPC retry backoff seconds')
    parser.add_argument('--retries', type=int, default=8)
    args = parser.parse_args()
    if not re.fullmatch(r'[a-zA-Z0-9_-]+', args.name) or args.balance_wei <= 0 or args.interval < 0 or args.retries < 0:
        parser.error('invalid name, balance, interval or retry count')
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
    if args.command == 'scenario':
        result = json.loads((args.deployment or result_path).read_text())
        deployment(result['network'], result['chainId'], result['contracts'], wallets)
        if result['chainId'] != chain or result['roles'] != {r: w['address'] for r, w in wallets.items()}:
            raise RuntimeError('deployment chain or roles do not match RPC/key file')
        start = int(command(['cast', 'call', result['contracts']['DemoClock'], 'timestamp()(uint256)',
                             '--rpc-url', args.rpc_url]).split()[0])
        if start != int(settings()['CLOCK_START']):
            raise RuntimeError('scenario requires a fresh deployment; clock has already advanced')
        fund(args, wallets, rpc)
        script(args, wallets, chain, True, result['contracts'])
        verify(result, args.rpc_url)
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
