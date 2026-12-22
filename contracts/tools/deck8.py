#!/usr/bin/env python3
"""Deploy the eight-bank demo and record its funding flows and refusals."""
import argparse
from collections import defaultdict
import json
import os
from pathlib import Path
import sys
import tempfile
import time
from urllib.parse import urlsplit

from deck8_transactions import attempt
import local_kit as kit

CHAIN_ID = 91342
CLOCK_START = 1795489200
LOCAL_FUND_WEI = 10**18
GIWA_FUND_WEI = 5 * 10**13
# The measured deck8 deployment used 36.52M gas across all signers.
DEPLOYMENT_GAS_RESERVE = 50_000_000
DEFAULT_MANIFEST = kit.ROOT / 'deployments/giwa-sepolia-deck8.json'
TEMPLATE = DEFAULT_MANIFEST.with_suffix('.template.json')
CAMERA_MANIFEST = kit.ROOT / 'deployments/giwa-sepolia-live-s2.json'
CAMERA_DEPLOYMENT_TRANSACTIONS = 66
CAMERA_PREPARATION_TRANSACTIONS = 33
# Rounded receipt gas measurements from the unforked local rehearsal.
CAMERA_DEPLOYMENT_GAS = 36_520_000
CAMERA_PREPARATION_GAS = 4_800_000
BALANCE = 'balanceOf(address)'
REQUESTED = 'PaymentRequested(uint256,address,address,uint256,bytes32,uint8,uint32)'
CLAIM_WORDS = ('first', 'second', 'amount', 'status', 'reason')
REFUSAL_GAS = 300_000
REFUSAL_PROGRAMS = {
    'parking': (80_000, 'cleaning', 0),
    'operating': (100_000, 'painting', 1),
    'incentive': (40_000, 'lighting', 1),
}


def roles(config):
    return [
        'deployer', 'centralBank', 'district', 'platform', 'operator',
        *config['banks'], *config['vendorBanks'],
        *(role for representative, owners in building_signers(config).values()
          for role in [representative, *owners]),
    ]


def building_signers(config):
    return {
        building: ('representative', kit.OWNER_ROLES) if building == config['defaultBuilding']
        else (f'{building.replace("-", "")}Representative',
              [f'{building.replace("-", "")}Owner{i}' for i in (1, 2)])
        for building in config['buildings']
    }


def load_wallets(args, config):
    required = roles(config)
    if args.local:
        if args.keys is None:
            raise RuntimeError('--local requires --keys for disposable role wallets')
        return kit.keys(args.keys, required)
    if args.keys is not None:
        raise RuntimeError(f'GIWA signers must be supplied through {kit.DECK8_SIGNER_ENV}')
    values = json.loads(os.getenv(kit.DECK8_SIGNER_ENV, '{}'))
    if not isinstance(values, dict) or set(values) != set(required):
        raise RuntimeError(f'{kit.DECK8_SIGNER_ENV} must contain exactly the deck8 signer roles')
    if any(not kit.valid_private_key(value) for value in values.values()):
        raise RuntimeError(f'{kit.DECK8_SIGNER_ENV} contains an invalid role private key')
    wallets = {role: {'private_key': values[role]} for role in required}
    output = kit.signer_helper(wallets.values(), 'addresses()')
    addresses = output['accounts'].strip('[]').split(', ')
    if len(addresses) != len(wallets) or not kit.valid_addresses(addresses):
        raise RuntimeError('deck8 signers must have distinct nonzero addresses')
    for wallet, address in zip(wallets.values(), addresses, strict=True):
        wallet['address'] = address
    return wallets


def script_environment(config, wallets, manifest):
    def address(role):
        return wallets[role]['address']

    def addresses(names):
        return ','.join(address(role) for role in names)

    bank_roles = list(config['banks'])
    signers = building_signers(config)
    env = {
        'DECK8_CHAIN_ID': str(CHAIN_ID),
        'DECK8_DEPLOYER': address('deployer'),
        'DECK8_CENTRAL_BANK': address('centralBank'),
        'DECK8_DISTRICT': address('district'),
        'DECK8_PLATFORM': address('platform'),
        'DECK8_OPERATOR': address('operator'),
        'DECK8_BANKS': addresses(bank_roles),
        'DECK8_VENDORS': addresses(config['vendorBanks']),
        'DECK8_REPRESENTATIVES': addresses([rep for rep, _ in signers.values()]),
        'DECK8_DISTRICT_BANK': str(bank_roles.index(config['districtBank'])),
        'DECK8_BUILDING_BANKS': ','.join(str(bank_roles.index(item['bank']))
                                         for item in config['buildings'].values()),
        'DECK8_VENDOR_BANKS': ','.join(str(bank_roles.index(bank)) for bank in config['vendorBanks'].values()),
        'DECK8_REJECTED_RECIPIENT': config['rejectedRecipient'],
    }
    for index, (_, owners) in enumerate(signers.values(), 1):
        env[f'DECK8_OWNERS_{index}'] = addresses(owners)
    if manifest:
        for index, building in enumerate(config['buildings'], 1):
            env[f'DECK8_VAULT_{index}'] = manifest['buildings'][building]['wallet']
    if config['rejectedRecipient'].lower() in {address(role).lower() for role in wallets}:
        raise RuntimeError('the unregistered demo recipient must be distinct from every signer')
    return env


def remap_inputs(transaction, addresses):
    request = transaction['transaction']
    target, data = request['to'], request['input']
    if not addresses:
        return target, data
    if target is None:
        name = transaction['contractName']
        artifact = kit.ROOT / 'out' / f'{name}.sol' / f'{name}.json'
        prefix = json.loads(artifact.read_text())['bytecode']['object']
        if not data.startswith(prefix):
            raise RuntimeError(f'unexpected deck8 creation bytecode for {name}')
    else:
        target = addresses.get(target, target)
        prefix = data[:10]

    # Deck8 scripts only encode addresses, integer values, fixed literals and
    # arrays/tuples of those types. Keep bytecode and selectors out of the scan.
    words = {address_topic(old)[2:]: address_topic(new)[2:] for old, new in addresses.items()}
    arguments = data[len(prefix):]
    if len(arguments) % 64:
        raise RuntimeError('unexpected deck8 ABI argument length')
    return target, prefix + ''.join(words.get(arguments[i:i + 64], arguments[i:i + 64])
                                    for i in range(0, len(arguments), 64))


def simulate_script(args, wallets, config, sender, contract, entry, manifest):
    block = sender.head()
    if not args.dry_run:
        sender.record('simulate', contract=contract, entry=entry, block=block)
    with tempfile.TemporaryDirectory(prefix='hanaro-deck8-forge-') as cache:
        broadcast_dir = Path(cache) / 'broadcast' if args.dry_run else sender.directory
        env = {**os.environ, **script_environment(config, wallets, manifest),
               'FOUNDRY_BROADCAST': str(broadcast_dir), 'FOUNDRY_CACHE_PATH': cache}
        env.pop('LOCAL_KIT_SIGNERS', None)
        env.pop(kit.DECK8_SIGNER_ENV, None)
        kit.rpc_command(['forge', 'script', f'script/{contract}.s.sol:{contract}',
                         '--sig', f'{entry}()', '--rpc-url', args.rpc_url, '--fork-block-number', str(block), '--slow',
                         '--fork-retries', str(args.retries), '--fork-retry-backoff', str(int(args.interval * 1000)),
                         '--compute-units-per-second', kit.FOUNDRY_CUPS, '--non-interactive'], args, env=env)
        report = broadcast_dir / f'{contract}.s.sol' / str(CHAIN_ID) / 'dry-run' / f'{entry}-latest.json'
        transactions = json.loads(report.read_text())['transactions']
    if not transactions or any(item['transactionType'] not in {'CALL', 'CREATE'} for item in transactions):
        raise RuntimeError(f'{contract}.{entry} returned an unsupported transaction plan')
    return transactions


def broadcast_script(args, wallets, config, sender, contract, entry, manifest=None):
    transactions = simulate_script(args, wallets, config, sender, contract, entry, manifest)
    by_address = {wallet['address'].lower(): wallet for wallet in wallets.values()}
    addresses, confirmed = {}, []
    for transaction in transactions:
        request = transaction['transaction']
        target, data = remap_inputs(transaction, addresses)
        receipt = sender.send(by_address[request['from'].lower()], target, data,
                              int(request['gas'], 16), int(request['value'], 16))
        if transaction['transactionType'] == 'CREATE':
            planned, actual = transaction['contractAddress'].lower(), receipt['contractAddress'].lower()
            if planned != actual:
                addresses[planned] = actual
            transaction['contractAddress'] = actual
        confirmed.append((transaction, receipt))
    return confirmed


def token_key(config, role):
    return f'MockDepositToken (은행 {config["banks"][role]["letter"]})'


def created_manifest(args, config, wallets, transactions):
    creations = defaultdict(list)
    for transaction, _ in transactions:
        if transaction['transactionType'] in {'CREATE', 'CREATE2'}:
            creations[transaction['contractName']].append(transaction['contractAddress'])

    counts = {'DemoClock': 1, 'MockWholesaleCBDC': 1, 'InterbankSettlement': 1, 'GrantIssuer': 1,
              'MockDepositToken': len(config['banks']),
              'SettlementVault': len(config['buildings']), 'BuildingGovernance': len(config['buildings'])}
    if counts != {name: len(addresses) for name, addresses in creations.items()}:
        raise RuntimeError('deck8 broadcast has unexpected contract creations')

    contracts = {name: creations[name][0] for name in counts if counts[name] == 1}
    banks = {}
    for role, token in zip(config['banks'], creations['MockDepositToken'], strict=True):
        banks[role] = {**config['banks'][role], 'token': token}
        contracts[token_key(config, role)] = token

    addresses = {role: wallet['address'] for role, wallet in wallets.items()}
    if not kit.valid_addresses([*addresses.values(), *(address for batch in creations.values() for address in batch)]):
        raise RuntimeError('deck8 broadcast has invalid or duplicate addresses')
    buildings = {}
    for building, wallet, governance in zip(config['buildings'], creations['SettlementVault'],
                                             creations['BuildingGovernance'], strict=True):
        item = config['buildings'][building]
        buildings[building] = {**item, 'wallet': wallet, 'governance': governance}
        suffix = '' if building == config['defaultBuilding'] else f' ({item["name"]})'
        contracts['SettlementVault' + suffix] = wallet
        contracts['BuildingGovernance' + suffix] = governance
        addresses[building.replace('-', '')] = wallet

    return {
        'network': 'anvil-deck8' if args.local else 'giwa-sepolia-deck8',
        'chainId': CHAIN_ID,
        'deploymentBlock': min(int(receipt['blockNumber'], 16) for _, receipt in transactions),
        'deploymentTransactions': len(transactions),
        'deploymentGasUsed': sum(int(receipt['gasUsed'], 16) for _, receipt in transactions),
        'writeEnabled': True,
        'contracts': contracts, 'roles': addresses, 'banks': banks, 'buildings': buildings,
        **{name: config[name] for name in ('vendorBanks', 'defaultBuilding', 'districtBank',
                                           'platformBank', 'scenarioPeriod', 'rejectedRecipient')},
    }


def require_rpc(args):
    if not args.rpc_url:
        raise RuntimeError('--rpc-url or DECK8_RPC_URL is required')
    if args.local and urlsplit(args.rpc_url).hostname not in {'127.0.0.1', 'localhost', '::1'}:
        raise RuntimeError('--local requires a loopback anvil RPC')
    rpc = kit.rpc_client(args.rpc_url, args.retries, args.interval)
    if int(rpc('eth_chainId', []), 16) != CHAIN_ID:
        raise RuntimeError(f'deck8 requires chain ID {CHAIN_ID}')
    if args.local:
        node = rpc('anvil_nodeInfo', [])
        if not isinstance(node, dict) or any(value for value in node.get('forkConfig', {}).values()):
            raise RuntimeError('--local requires an unforked anvil node')
    return rpc


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('x', encoding='utf-8') as output:
        json.dump(data, output, ensure_ascii=False, indent=2)
        output.write('\n')


def funding_plan(args, wallets, rpc, block='latest'):
    gas_price = int(rpc('eth_gasPrice', []), 16)
    balances = {}
    for role, wallet in wallets.items():
        address = wallet['address']
        balance_block = 'pending' if role == 'deployer' and not args.local else block
        balance = int(rpc('eth_getBalance', [address, balance_block]), 16)
        top_up = max(args.fund_wei - balance, 0) if args.local or role != 'deployer' else 0
        balances[role] = {'address': address, 'balanceWei': balance, 'topUpWei': top_up}

    top_ups = [row['topUpWei'] for row in balances.values() if row['topUpWei']]
    funding_fees = 0 if args.local else len(top_ups) * kit.TRANSFER_GAS * gas_price
    deployment_reserve = DEPLOYMENT_GAS_RESERVE * gas_price
    return {
        'fundWei': args.fund_wei,
        'gasPriceWei': gas_price,
        'fundingFeesWei': funding_fees,
        'deploymentFeeReserveWei': deployment_reserve,
        'deployerRequiredWei': deployment_reserve + funding_fees + (0 if args.local else sum(top_ups)),
        'roles': balances,
    }


def fund(args, wallets, rpc, plan, sender):
    deployer = plan['roles']['deployer']
    available = deployer['balanceWei'] + deployer['topUpWei']
    required = plan['deployerRequiredWei']
    if available < required:
        basis = ' after planned Anvil top-up' if args.local else ''
        raise RuntimeError(f'insufficient deployer balance: {available} wei available{basis}, {required} wei required '
                           'for role top-ups, transfer fees and the deployment fee reserve')

    for row in plan['roles'].values():
        if not row['topUpWei']:
            continue
        if args.local:
            rpc('anvil_setBalance', [row['address'], hex(args.fund_wei)])
        elif sender.send(wallets['deployer'], row['address'], gas=kit.TRANSFER_GAS,
                         gas_price=plan['gasPriceWei'], fund_target=args.fund_wei):
            time.sleep(args.interval)


def deploy(args, config, wallets, rpc, sender=None):
    if not args.dry_run and args.manifest.exists():
        raise RuntimeError('deployment manifest already exists')
    if sender is not None and not args.local and args.fund_wei:
        sender.resolve_funding()
    plan = funding_plan(args, wallets, rpc, hex(sender.head()) if sender else 'latest')
    camera = args.command == 'camera'
    if camera:
        previous_roles = json.loads(DEFAULT_MANIFEST.read_text())['roles']
        changed = [role for role, wallet in wallets.items()
                   if wallet['address'].lower() != previous_roles[role].lower()]
    if args.dry_run:
        if camera:
            funding = sum(bool(row['topUpWei']) for row in plan['roles'].values()) if not args.local else 0
            plan.update(deploymentTransactions=CAMERA_DEPLOYMENT_TRANSACTIONS,
                        preparationTransactions=CAMERA_PREPARATION_TRANSACTIONS,
                        fundingTransactions=funding,
                        totalTransactions=CAMERA_DEPLOYMENT_TRANSACTIONS + CAMERA_PREPARATION_TRANSACTIONS + funding,
                        estimatedGas=CAMERA_DEPLOYMENT_GAS + CAMERA_PREPARATION_GAS + funding * kit.TRANSFER_GAS,
                        gasReserve=DEPLOYMENT_GAS_RESERVE, changedDeck8SignerRoles=changed)
        print(json.dumps(plan, indent=2))
        return
    fund(args, wallets, rpc, plan, sender)
    data = broadcast_script(args, wallets, config, sender, 'Deploy8', 'run')
    manifest = created_manifest(args, config, wallets, data)
    if camera:
        manifest['network'] = 'anvil-live-s2' if args.local else 'giwa-sepolia-live-s2'
        staged = broadcast_script(args, wallets, config, sender, 'Deck8Scenario', 'camera', manifest)
        preparation_gas = sum(int(receipt['gasUsed'], 16) for _, receipt in staged)
        print(f'live-s2: {len(staged)} preparation transactions, {preparation_gas} gas')
        print('Different signer addresses from deck8: ' + (', '.join(changed) if changed else 'none'))
    write_json(args.manifest, manifest)
    print(f'deck8: {len(manifest["contracts"])} contracts, {manifest["deploymentTransactions"]} deployment transactions, '
          f'{manifest["deploymentGasUsed"]} gas')
    print(args.manifest)


def selector(signature):
    return kit.command(['cast', 'sig', signature])


def event_topic(signature):
    return kit.command(['cast', 'keccak', signature])


def event_rows(pairs, address, signature):
    topic = event_topic(signature)
    return [(receipt, event) for _, receipt in pairs for event in receipt['logs']
            if event['address'].lower() == address.lower() and event['topics'][0] == topic]


def single(rows, description):
    if len(rows) != 1:
        raise RuntimeError(f'expected exactly one {description}, received {len(rows)}')
    return rows[0]


def event_words(data):
    return [int(data[index:index + 64], 16) for index in range(2, len(data), 64)]


def address_topic(address):
    return f'0x{int(address, 16):064x}'


def receipt_data(receipt):
    return {
        'hash': receipt['transactionHash'],
        'block': int(receipt['blockNumber'], 16),
        'status': int(receipt['status'], 16),
        'gasUsed': int(receipt['gasUsed'], 16),
    }


def tx_records(pairs, manifest):
    by_address = {address.lower(): role for role, address in manifest['roles'].items()}
    return [{**receipt_data(receipt), 'contract': tx['contractName'], 'function': tx['function'],
             'signerRole': by_address[receipt['from'].lower()]} for tx, receipt in pairs]


def number(rpc, block, address, signature, *parameters):
    return int(kit.read_at(rpc, address, signature, parameters, hex(block)), 16)


def claim(rpc, manifest, block, wallet, program):
    encoded = kit.read_at(rpc, manifest['contracts']['GrantIssuer'], 'getClaim(address,uint8,uint32)',
                          [wallet, program, manifest['scenarioPeriod']], hex(block))
    decoded = dict(zip(CLAIM_WORDS, event_words(encoded), strict=True))
    decoded['reason'] = f'0x{decoded["reason"]:064x}'
    return decoded


def allocation_evidence(rpc, manifest, staged, building, program):
    wallet = manifest['buildings'][building]['wallet']
    issuer = manifest['contracts']['GrantIssuer']
    status = ('ClaimHeld', 'ClaimRejected')[program] if building == 'building-1' else 'GrantIssued'
    data_type = 'uint256' if status == 'GrantIssued' else 'bytes32'
    receipt, _ = single(
        [(receipt, event) for receipt, event in event_rows(
            staged, issuer, f'{status}(address,uint8,uint32,{data_type})')
         if event['topics'][1:] == [address_topic(wallet), f'0x{program:064x}', f'0x{manifest["scenarioPeriod"]:064x}']],
        f'{status} event for {building}',
    )
    block = int(receipt['blockNumber'], 16)
    before = number(rpc, block - 1, issuer, 'grantBalance(address,uint8)', wallet, program)
    after = number(rpc, block, issuer, 'grantBalance(address,uint8)', wallet, program)
    state = claim(rpc, manifest, block, wallet, program)
    if building == 'building-1':
        expected = ((5, 0, 0, 2), (3, 5, 0, 3))[program]
    else:
        expected = ((5, 5, 100_000, 5), (4, 5, 40_000, 5))[program]
    if tuple(state[key] for key in CLAIM_WORDS[:4]) != expected or before != 0 or after != expected[2]:
        raise RuntimeError(f'wrong allocation for {building} program {program}')
    return {**receipt_data(receipt), 'claim': state, 'before': before, 'after': after}


def route(manifest, building, vendor, purpose, amount, program=None):
    building_data = manifest['buildings'][building]
    issuer = manifest['contracts']['GrantIssuer']
    wallet = building_data['wallet']
    return {
        'building': building, 'wallet': wallet, 'vendorRole': vendor,
        'purpose': '0x' + purpose.encode().hex().ljust(64, '0'),
        'amount': amount, 'program': program, 'payer': wallet if program is None else issuer,
        'fromBank': building_data['bank'] if program is None else manifest['districtBank'],
        'toBank': manifest['vendorBanks'][vendor],
    }


def snapshot(rpc, manifest, payment, request, block):
    banks, roles, contracts = (manifest[key] for key in ('banks', 'roles', 'contracts'))
    issuer, wholesale = contracts['GrantIssuer'], contracts['MockWholesaleCBDC']
    source, destination = (banks[payment[key]]['token'] for key in ('fromBank', 'toBank'))
    recipient = roles[payment['vendorRole']]
    wallet = payment['wallet']
    return {
        'block': block,
        'depositTokens': {
            'payer': number(rpc, block, source, BALANCE, payment['payer']),
            'recipient': number(rpc, block, destination, BALANCE, recipient),
            'payerSupply': number(rpc, block, source, 'totalSupply()'),
            'recipientSupply': number(rpc, block, destination, 'totalSupply()'),
            'payerCumulativeSent': number(rpc, block, source, 'cumulativeSent()'),
            'recipientCumulativeReceived': number(rpc, block, destination, 'cumulativeReceived()'),
        },
        'wholesale': {bank: number(rpc, block, wholesale, BALANCE, roles[bank]) for bank in banks},
        'buildingGrants': [number(rpc, block, issuer, 'grantBalance(address,uint8)', wallet, program)
                           for program in (0, 1)],
        'grantOutstanding': [number(rpc, block, issuer, 'outstanding(uint8)', program) for program in (0, 1)],
        'grantCumulativeSpent': [number(rpc, block, issuer, 'cumulativeSpent(uint8)', program) for program in (0, 1)],
        'requestStatus': number(rpc, block, wallet, 'requestStatus(uint256)', request),
        'monthlyPaid': number(rpc, block, wallet, 'paidByPeriod(bytes32,uint32)', payment['purpose'],
                              manifest['scenarioPeriod']),
    }


def payment_legs(manifest, payment, receipt):
    banks, roles = (manifest[name] for name in ('banks', 'roles'))
    source, destination = (payment[name] for name in ('fromBank', 'toBank'))
    wholesale = manifest['contracts']['MockWholesaleCBDC']
    recipient = roles[payment['vendorRole']]
    zero = '0x' + '0' * 40
    transfer = event_topic('Transfer(address,address,uint256)')
    transfers = [(event['address'].lower(), *event['topics'][1:], int(event['data'], 16))
                 for event in receipt['logs'] if event['topics'][0] == transfer]
    legs = [(banks[source]['token'], payment['payer'], zero),
            (wholesale, roles[source], roles[destination]),
            (banks[destination]['token'], zero, recipient)]
    try:
        indices = [transfers.index((address.lower(), address_topic(sender), address_topic(receiver), payment['amount']))
                   for address, sender, receiver in legs]
    except ValueError:
        raise RuntimeError(f'payment receipt lacks settlement legs for {receipt["transactionHash"]}') from None
    if indices != sorted(indices):
        raise RuntimeError('payment receipt has out-of-order settlement legs')
    return dict(zip(('settlementBurn', 'wholesaleTransfer', 'settlementMint'), indices, strict=True))


def payment_record(rpc, manifest, payment, request, receipt, reason=None):
    roles = manifest['roles']
    source, destination = (payment[key] for key in ('fromBank', 'toBank'))
    wallet, amount = payment['wallet'], payment['amount']
    status, block = kit.receipt_status(receipt, wallet, roles[source], int(reason is None))
    precheck = kit.precheck(rpc, wallet, roles[source], request, hex(block - 1))
    if precheck != kit.ZERO_SELECTOR:
        raise RuntimeError(f'unexpected execution precheck {precheck}')
    before = snapshot(rpc, manifest, payment, request, block - 1)
    after = snapshot(rpc, manifest, payment, request, block)
    record = {
        **receipt_data(receipt), 'contract': 'SettlementVault', 'address': wallet,
        'function': kit.EXECUTE, 'signerRole': source, 'recipientRole': payment['vendorRole'],
        'route': f'{manifest["banks"][source]["letter"]}→{manifest["banks"][destination]["letter"]}',
        'amount': amount, 'requestId': request, 'expectedReason': reason,
        'precheckExecution': {'block': block - 1, 'selector': precheck}, 'before': before, 'after': after,
        'receipt': receipt,
    }
    if status == 0:
        kit.validate_rollback(before, after, receipt)
        return record

    expected = {
        **before, 'block': block, 'requestStatus': 2, 'monthlyPaid': before['monthlyPaid'] + amount,
        'depositTokens': {**before['depositTokens']}, 'wholesale': {**before['wholesale']},
        'buildingGrants': before['buildingGrants'][:], 'grantOutstanding': before['grantOutstanding'][:],
        'grantCumulativeSpent': before['grantCumulativeSpent'][:],
    }
    for key in ('payer', 'payerSupply'):
        expected['depositTokens'][key] -= amount
    for key in ('recipient', 'recipientSupply', 'payerCumulativeSent', 'recipientCumulativeReceived'):
        expected['depositTokens'][key] += amount
    expected['wholesale'][source] -= amount
    expected['wholesale'][destination] += amount
    program = payment['program']
    if program is not None:
        expected['buildingGrants'][program] -= amount
        expected['grantOutstanding'][program] -= amount
        expected['grantCumulativeSpent'][program] += amount
    if before['requestStatus'] != 1 or after != expected:
        raise RuntimeError(f'unexpected payment balance changes for {record["hash"]}')
    record['receiptLegs'] = payment_legs(manifest, payment, receipt)
    return record


def known_payment(rpc, manifest, staged, payment):
    receipt, event = single(
        event_rows(staged, payment['wallet'],
                   'PaymentExecuted(uint256,address,uint256,address,address,bytes32,uint32,uint256)'),
        'PaymentExecuted',
    )
    request = int(event['topics'][1], 16)
    return payment_record(rpc, manifest, payment, request, receipt)


def rejected_payment(rpc, manifest, role, payment, block):
    wallet = payment['wallet']
    params = [manifest['roles'][role], payment['amount'], manifest['rejectedRecipient'], payment['purpose'],
              0 if payment['program'] is None else 1]
    result = kit.read_at(rpc, wallet, 'precheckRequest(address,uint256,address,bytes32,uint8)',
                         params, hex(block))[:10]
    if result != selector('UnregisteredRecipient()'):
        raise RuntimeError(f'unexpected request precheck {result}')
    return {
        'block': block, 'hash': None, 'address': wallet, 'function': kit.REQUEST,
        'signerRole': role, 'amount': payment['amount'], 'expectedReason': 'UnregisteredRecipient',
        'selector': result, 'nextRequestId': number(rpc, block, wallet, 'nextRequestId()'),
    }


def require_request_revert(rpc, call, block, expected, context):
    try:
        rpc('eth_call', [call, block], capture_revert=True)
    except kit.CallReverted as error:
        if error.selector == expected:
            return
        actual = error.selector or 'unavailable revert selector'
    else:
        actual = 'call succeeded'
    raise RuntimeError(f'{context}: expected UnregisteredRecipient ({expected}), got {actual}')


def refusal_balances(rpc, manifest, vault, recipient, block):
    banks, roles, contracts = (manifest[key] for key in ('banks', 'roles', 'contracts'))
    token = banks[manifest['buildings']['building-2']['bank']]['token']
    wholesale = contracts['MockWholesaleCBDC']
    return {
        'block': block,
        'buildingDepositToken': number(rpc, block, token, BALANCE, vault),
        'vaultGrants': {
            name: number(rpc, block, contracts['GrantIssuer'], 'grantBalance(address,uint8)', vault, index)
            for index, name in enumerate(('operating', 'incentive'))
        },
        'recipientDepositTokens': {bank: number(rpc, block, entry['token'], BALANCE, recipient)
                                   for bank, entry in banks.items()},
        'recipientRegistered': bool(number(rpc, block, wholesale, 'customerBank(address)', recipient)),
        'bankDWholesale': number(rpc, block, wholesale, BALANCE, roles['bankD']),
    }


def refusal_proof(args, wallets, rpc, sender):
    if not args.dry_run and args.evidence.exists():
        raise RuntimeError('evidence file already exists')
    manifest = json.loads(args.manifest.read_text())
    role = 'representative'
    wallet = wallets[role]
    signer = wallet['address'].lower()
    if manifest['chainId'] != CHAIN_ID or manifest['roles'][role].lower() != signer:
        raise RuntimeError('deployment chain or representative does not match')
    vault = manifest['buildings']['building-2']['wallet']
    recipient = manifest['rejectedRecipient']
    amount, purpose, source = REFUSAL_PROGRAMS[args.program]
    data = kit.calldata(kit.REQUEST, amount, recipient, '0x' + purpose.encode().hex().ljust(64, '0'), source)
    call = {'from': signer, 'to': vault, 'data': data, 'gas': hex(REFUSAL_GAS), 'value': '0x0'}
    preflight = sender.head()
    expected = selector('UnregisteredRecipient()')
    require_request_revert(rpc, call, hex(preflight), expected, 'request preflight')
    wholesale = manifest['contracts']['MockWholesaleCBDC']
    if number(rpc, preflight, wholesale, 'customerBank(address)', recipient):
        raise RuntimeError('the rejected recipient is already registered with a bank')

    reason = {'name': 'UnregisteredRecipient', 'selector': expected}
    if args.dry_run:
        nonce = sender.next_nonce(signer)
        print(json.dumps({'revert': reason, 'signer': signer, 'nonce': nonce, 'gas': REFUSAL_GAS}, indent=2))
        return

    args.evidence.parent.mkdir(parents=True, exist_ok=True)
    receipt = sender.send(wallet, vault, data, gas=REFUSAL_GAS, expected_status=0)
    _, block = kit.receipt_status(receipt, vault, signer, 0)
    record = receipt_data(receipt)
    require_request_revert(rpc, call, hex(block), expected, f'request replay for {record["hash"]}')
    before, after = (refusal_balances(rpc, manifest, vault, recipient, height) for height in (block - 1, block))
    kit.validate_rollback(before, after, receipt)
    if after['recipientRegistered']:
        raise RuntimeError(f'the rejected recipient was registered at block {block}')
    write_json(args.evidence, {
        **record, 'network': manifest['network'], 'chainId': CHAIN_ID, 'program': args.program,
        'address': vault, 'function': kit.REQUEST, 'revert': reason, 'signerRole': role, 'signer': signer,
        'recipient': recipient, 'amount': amount, 'before': before, 'after': after,
        'explorerUrl': f'https://sepolia-explorer.giwa.io/tx/{record["hash"]}',
    })
    print(args.evidence)


def control(sender, wallets, role, target, function, *parameters, expected_status=1):
    return sender.send(wallets[role], target, kit.calldata(function, *parameters), expected_status=expected_status)


def expiry_evidence(rpc, manifest, finished):
    issuer = manifest['contracts']['GrantIssuer']
    receipt, event = single(event_rows(finished, issuer, 'GrantReturned(address,uint8,address,uint256)'),
                            'GrantReturned')
    villa = manifest['contracts']['SettlementVault']
    district = manifest['roles']['district']
    token = manifest['banks'][manifest['districtBank']]['token']
    if event['topics'][1] != address_topic(villa) or event['topics'][2] != f'0x{1:064x}' or event['topics'][3] != address_topic(district):
        raise RuntimeError('unexpected grant return recipient or program')
    if int(event['data'], 16) != 40_000:
        raise RuntimeError('unexpected grant return amount')
    record = receipt_data(receipt)

    def balances(block):
        return {
            'grant': number(rpc, block, issuer, 'grantBalance(address,uint8)', villa, 1),
            'districtToken': number(rpc, block, token, BALANCE, district),
            'issuerToken': number(rpc, block, token, BALANCE, issuer),
        }
    before, after = (balances(block) for block in (record['block'] - 1, record['block']))
    if before != {'grant': 40_000, 'districtToken': 500_000, 'issuerToken': 360_000} or after != {
        'grant': 0, 'districtToken': 540_000, 'issuerToken': 320_000,
    }:
        raise RuntimeError('unexpected grant return balances')
    return {**record, 'amount': 40_000, 'before': before, 'after': after, 'receipt': receipt}


def scenario_manifest(args, wallets):
    manifest = json.loads(args.manifest.read_text())
    if manifest['chainId'] != CHAIN_ID or any(
        manifest['roles'][role].lower() != wallet['address'].lower() for role, wallet in wallets.items()
    ):
        raise RuntimeError('deployment chain or signers do not match')
    return manifest


def lighting3(args, config, wallets, sender):
    manifest = scenario_manifest(args, wallets)
    if args.dry_run:
        plan = simulate_script(args, wallets, config, sender, 'Deck8Scenario', 'lighting3', manifest)
        by_address = {wallet['address'].lower(): role for role, wallet in wallets.items()}
        transactions = [{'function': row['function'], 'signerRole': by_address[row['transaction']['from'].lower()],
                         'gas': int(row['transaction']['gas'], 16)} for row in plan]
        print(json.dumps({'transactions': transactions}, indent=2))
        return

    staged = broadcast_script(args, wallets, config, sender, 'Deck8Scenario', 'lighting3', manifest)
    vault = manifest['buildings']['building-3']['wallet']
    _, event = single(event_rows(staged, vault, REQUESTED), 'PaymentRequested for building 3')
    print(json.dumps({'requestId': int(event['topics'][1], 16), 'transactions': tx_records(staged, manifest)}, indent=2))


def scenario(args, config, wallets, rpc, sender):
    if args.evidence.exists():
        raise RuntimeError('evidence file already exists')
    manifest = scenario_manifest(args, wallets)
    if int(kit.read_at(rpc, manifest['contracts']['DemoClock'], 'timestamp()'), 16) != CLOCK_START:
        raise RuntimeError('scenario requires a fresh deployment')
    for building in manifest['buildings'].values():
        if int(kit.read_at(rpc, building['governance'], 'activePolicy()'), 16):
            raise RuntimeError('scenario requires fresh building policies')

    staged = broadcast_script(args, wallets, config, sender, 'Deck8Scenario', 'prepare', manifest)
    parking = route(manifest, 'building-2', 'vendor', 'cleaning', 80_000)
    operating = route(manifest, 'building-3', 'paintingVendor', 'painting', 100_000, 0)
    lighting = route(manifest, 'building-3', 'lightingVendor', 'lighting', 40_000, 1)
    parking_record = known_payment(rpc, manifest, staged, parking)
    operating_record = known_payment(rpc, manifest, staged, operating)
    if parking_record['before']['depositTokens']['payer'] != 93_120 or parking_record['after']['depositTokens']['payer'] != 13_120:
        raise RuntimeError('unexpected parking settlement funding or remainder')

    allocations = {
        program: {building: allocation_evidence(rpc, manifest, staged, building, index)
                  for building in manifest['buildings']}
        for index, program in enumerate(('operating', 'incentive'))
    }
    conversion, _ = single(event_rows(
        staged, parking['wallet'], 'SettlementConverted(bytes32,address,address,uint256)'), 'SettlementConverted')
    rejections = {
        'parking': rejected_payment(rpc, manifest, 'representative', parking, int(conversion['blockNumber'], 16)),
        'operating': rejected_payment(
            rpc, manifest, 'representative', {**operating, 'wallet': parking['wallet']},
            allocations['operating']['building-2']['block']),
        'incentive': rejected_payment(
            rpc, manifest, 'representative', {**lighting, 'wallet': parking['wallet']},
            allocations['incentive']['building-2']['block']),
    }

    recipient_topic = address_topic(manifest['roles'][lighting['vendorRole']])
    _, request_event = single(
        [(receipt, event) for receipt, event in event_rows(staged, lighting['wallet'], REQUESTED)
         if event['topics'][3] == recipient_topic], 'lighting payment request',
    )
    request = int(request_event['topics'][1], 16)
    receiving_bank = lighting['toBank']
    receiving_token = manifest['banks'][receiving_bank]['token']
    hold = control(sender, wallets, receiving_bank, receiving_token, kit.HOLD, 'true')
    try:
        failed = control(sender, wallets, lighting['fromBank'], lighting['wallet'], kit.EXECUTE,
                         request, expected_status=0)
        failed_record = payment_record(rpc, manifest, lighting, request, failed, 'IssuanceHeld')
    finally:
        release = control(sender, wallets, receiving_bank, receiving_token, kit.HOLD, 'false')
    failed_record['trace'], raw_trace = kit.trace_hold(args, rpc, failed_record['hash'])
    if not failed_record['trace']['available'] and 'localRehearsal' not in failed_record['trace']:
        raise RuntimeError('rollback trace unavailable; provide a verified --local-evidence report')
    if raw_trace is not None:
        failed_record['traceData'] = raw_trace
    retried = control(sender, wallets, lighting['fromBank'], lighting['wallet'], kit.EXECUTE,
                      request)
    lighting_record = payment_record(rpc, manifest, lighting, request, retried)
    finished = broadcast_script(args, wallets, config, sender, 'Deck8Scenario', 'finish', manifest)
    expired = expiry_evidence(rpc, manifest, finished)
    gas = [int(receipt['gasUsed'], 16) for _, receipt in [*staged, *finished]]
    gas.extend(int(receipt['gasUsed'], 16) for receipt in (hold, failed, release, retried))
    report = {
        'network': manifest['network'], 'chainId': manifest['chainId'], 'local': args.local, 'complete': True,
        'deploymentBlock': manifest['deploymentBlock'], 'scenarioPeriod': manifest['scenarioPeriod'],
        'contracts': manifest['contracts'],
        'scenario': {
            'transactions': len(gas), 'gasUsed': sum(gas), 'lastBlock': expired['block'],
            'staged': tx_records(staged, manifest), 'finished': tx_records(finished, manifest),
        },
        'parkingSettlement': {
            'gross': 160_000, 'pgFee': 4_800, 'settled': 155_200, 'platformShare': 62_080,
            'buildingShare': 93_120, 'conversion': receipt_data(conversion),
        },
        'allocations': allocations, 'rejections': rejections,
        'payments': {
            'parking': parking_record, 'operating': operating_record,
            'issuanceHeld': failed_record, 'lightingRetry': lighting_record,
        },
        'controls': {'hold': receipt_data(hold), 'release': receipt_data(release), 'returnExpired': expired},
    }
    write_json(args.evidence, report)
    print(f'deck8: {len(gas)} scenario transactions, {sum(gas)} gas; verified rollback, retry, return and three refusals')
    print(args.evidence)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['deploy', 'camera', 'scenario', 'refusal-proof', 'lighting3'],
                        help='camera prepares the video opening; lighting3 stages building 3 lighting')
    parser.add_argument('--local', action='store_true')
    parser.add_argument('--fund-wei', type=int, help='deploy gas balance target in wei (0 skips top-ups)')
    parser.add_argument('--dry-run', action='store_true', help='preview without sending transactions')
    parser.add_argument('--program', choices=REFUSAL_PROGRAMS, help='refusal-proof payment program (default: parking)')
    parser.add_argument('--rpc-url', default=os.getenv('DECK8_RPC_URL'))
    parser.add_argument('--keys', type=Path, help='disposable local anvil role keys')
    parser.add_argument('--manifest', type=Path)
    parser.add_argument('--evidence', type=Path)
    parser.add_argument('--local-evidence', type=Path, help='local rollback trace fallback for GIWA')
    parser.add_argument('--interval', type=float, default=0.5)
    parser.add_argument('--retries', type=int, default=6)
    args = parser.parse_args()
    if args.local and args.manifest is None and not args.dry_run:
        parser.error('--local requires an explicit --manifest path')
    if args.local and args.manifest is not None and args.manifest.resolve() in {DEFAULT_MANIFEST, CAMERA_MANIFEST}:
        parser.error('--local requires a separate manifest path from GIWA')
    args.manifest = args.manifest or (CAMERA_MANIFEST if args.command in {'camera', 'lighting3'} else DEFAULT_MANIFEST)
    deploying = args.command in {'deploy', 'camera'}
    if not deploying and args.fund_wei is not None:
        parser.error('--fund-wei requires deploy or camera')
    if args.command == 'scenario' and args.dry_run:
        parser.error('--dry-run requires deploy, camera, refusal-proof or lighting3')
    if args.command != 'refusal-proof' and args.program is not None:
        parser.error('--program requires refusal-proof')
    if args.command in {'scenario', 'refusal-proof'} and args.evidence is None:
        parser.error(f'{args.command} requires --evidence')
    args.program = args.program or 'parking'
    if args.retries < 0 or args.interval <= 0:
        parser.error('retries must be non-negative and interval positive')
    if args.fund_wei is None:
        args.fund_wei = LOCAL_FUND_WEI if args.local else GIWA_FUND_WEI
    if args.fund_wei < 0:
        parser.error('--fund-wei must be non-negative')

    config = json.loads(TEMPLATE.read_text())
    rpc = require_rpc(args)
    wallets = load_wallets(args, config)
    if deploying and args.dry_run:
        deploy(args, config, wallets, rpc)
        return
    with attempt(args, wallets, rpc) as sender:
        if deploying:
            deploy(args, config, wallets, rpc, sender)
        elif args.command == 'scenario':
            scenario(args, config, wallets, rpc, sender)
        elif args.command == 'lighting3':
            lighting3(args, config, wallets, sender)
        else:
            refusal_proof(args, wallets, rpc, sender)
        if not args.dry_run:
            sender.record('complete')


if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, OSError, ValueError, KeyError, TypeError):
        error = sys.exc_info()[1]
        print(str(error) if isinstance(error, RuntimeError) else 'invalid input or unavailable file/tool',
              file=sys.stderr)
        sys.exit(1)
