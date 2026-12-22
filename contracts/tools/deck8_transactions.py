"""Sequential deck8 broadcasts and their on-disk attempt log."""
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import time

import local_kit as kit


@contextmanager
def attempt(args, wallets, rpc):
    genesis = rpc('eth_getBlockByNumber', ['0x0', False])['hash']
    if not isinstance(genesis, str) or not re.fullmatch(r'0x[0-9a-fA-F]{64}', genesis):
        raise RuntimeError('invalid deck8 RPC genesis hash')
    root = kit.ROOT / '.local-kit/deck8' / genesis.lower() / wallets['deployer']['address'].lower()
    if args.dry_run:
        sender = Transactions(args, rpc, root, log=None)
        sender.restore(sorted(root.glob('*/transactions.jsonl')))
        yield sender
        return
    root.mkdir(parents=True, exist_ok=True)
    with (root / 'lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        history = sorted(root.glob('*/transactions.jsonl'))
        directory = Path(tempfile.mkdtemp(prefix=f'{args.command}-', dir=root))
        with (directory / 'transactions.jsonl').open('x') as log:
            sender = Transactions(args, rpc, directory, log)
            print(f'deck8 attempt log: {directory}', file=sys.stderr)
            try:
                sender.restore(history)
                yield sender
            except (Exception, KeyboardInterrupt) as error:
                sender.record('failed', error=type(error).__name__)
                raise


class Transactions:
    def __init__(self, args, rpc, directory, log):
        self.args = args
        self.rpc = rpc
        self.directory = directory
        self.log = log
        self.confirmed = {}
        self.read_block = 0

    def record(self, event, **fields):
        self.log.write(json.dumps(dict(event=event, **fields)) + '\n')
        self.log.flush()
        os.fsync(self.log.fileno())

    def head(self):
        self.read_block = max(self.read_block, int(self.rpc('eth_blockNumber', []), 16))
        return self.read_block

    def balance(self, address):
        return int(self.rpc('eth_getBalance', [address, hex(self.head())]), 16)

    def remember(self, entry):
        address, nonce = entry['sender'], entry['nonce']
        self.confirmed[address] = max(nonce, self.confirmed.get(address, -1))
        self.read_block = max(self.read_block, int(entry['block'], 16))

    def restore(self, history):
        confirmed, funding, resolutions = {}, {}, {}
        for path in history:
            with path.open() as source:
                for line in source:
                    if not line.endswith('\n'):
                        break  # A stopped process can leave a partial final line.
                    row = json.loads(line)
                    if row['event'] == 'confirmed':
                        sender = row['sender']
                        if sender not in confirmed or row['nonce'] > confirmed[sender]['nonce']:
                            confirmed[sender] = row
                        resolutions[row['hash']] = row
                    elif row['event'] == 'replaced':
                        resolutions[row['hash']] = row
                    elif row['event'] == 'signed' and 'fundingRaw' in row:
                        funding[row['hash']] = row

        blocks = {}

        def canonical(row):
            number = row['block']
            if number not in blocks:
                blocks[number] = self.rpc('eth_getBlockByNumber', [number, False])
            block = blocks[number]
            if block is None:
                raise RuntimeError(f'deck8 RPC has not reached recorded confirmation block {number}')
            return block['hash'].lower() == row['blockHash'].lower()

        for row in confirmed.values():
            if canonical(row):
                self.remember(row)

        self.pending_funds = [row for tx, row in funding.items()
                              if tx not in resolutions or not canonical(resolutions[tx])]

    def resolve_funding(self):
        # A stopped run may have submitted its last signed top-up. Resolve that
        # exact hash before deciding what shortfall a new funding pass covers.
        for row in self.pending_funds:
            address, nonce, tx = row['sender'], row['nonce'], row['hash']
            receipt = self.rpc('eth_getTransactionReceipt', [tx])
            if receipt:
                self.record_receipt(address, nonce, tx, receipt)
                continue
            shortfall = max(self.args.fund_wei - self.balance(row['to']), 0)
            if row['value'] <= shortfall:
                self.confirm(address, nonce, row['fundingRaw'], tx)
            elif shortfall:
                receipt = self.resolve_nonce(address, nonce, tx)
                if receipt:
                    self.record_receipt(address, nonce, tx, receipt)

    def next_nonce(self, address):
        pending = int(self.rpc('eth_getTransactionCount', [address, 'pending']), 16)
        return max(pending, self.confirmed.get(address, -1) + 1)

    def occupant(self, address, nonce):
        def count(block):
            return int(self.rpc('eth_getTransactionCount', [address, hex(block)]), 16)

        head = last = self.head()
        next_nonce = count(head)
        if next_nonce <= nonce:
            return None, next_nonce
        # Search recent state first so recent conflicts need no archive RPC.
        distance = 1
        while True:
            earlier = max(0, head - distance)
            if earlier == 0 or count(earlier) <= nonce:
                break
            last = earlier
            distance *= 2
        first = earlier + 1
        while first < last:
            middle = (first + last) // 2
            if count(middle) > nonce:
                last = middle
            else:
                first = middle + 1
        block = self.rpc('eth_getBlockByNumber', [hex(last), True])
        occupant = next((tx for tx in (block or {}).get('transactions', [])
                         if tx['from'].lower() == address and int(tx['nonce'], 16) == nonce), None)
        return occupant, next_nonce

    def resolve_nonce(self, address, nonce, tx):
        # A lagging endpoint can omit our receipt even after accepting the
        # transaction. Require positive evidence before using another nonce.
        for _ in range(120):
            receipt = self.rpc('eth_getTransactionReceipt', [tx])
            if receipt:
                return receipt
            occupant, next_nonce = self.occupant(address, nonce)
            if occupant:
                if occupant['hash'].lower() == tx.lower():
                    return kit.wait_receipt(self.rpc, tx, expected_status=None)
                self.record('replaced', hash=tx, occupant=occupant['hash'], sender=address, nonce=nonce,
                            block=occupant['blockNumber'], blockHash=occupant['blockHash'])
                self.confirmed[address] = max(next_nonce - 1, self.confirmed.get(address, -1))
                return None
            time.sleep(1)
        raise RuntimeError(f'could not verify transaction {tx} at nonce {nonce} for {address}')

    def record_receipt(self, address, nonce, tx, receipt):
        entry = dict(sender=address, nonce=nonce, hash=tx, block=receipt['blockNumber'],
                     blockHash=receipt['blockHash'], status=receipt['status'])
        self.record('confirmed', **entry)
        self.remember(entry)

    def confirm(self, address, nonce, raw, tx):
        receipt = None
        try:
            self.rpc('eth_sendRawTransaction', [raw])
        except kit.NonceTooLow:
            receipt = self.resolve_nonce(address, nonce, tx)
            if receipt is None:
                return None
        except RuntimeError:
            print('send response unavailable; checking receipt', file=sys.stderr)
        if receipt is None:
            receipt = kit.wait_receipt(self.rpc, tx, expected_status=None)
        self.record_receipt(address, nonce, tx, receipt)
        return receipt

    def send(self, wallet, to, data='0x', gas=500_000, value=0, *,
             gas_price=None, expected_status=1, fund_target=None):
        address = wallet['address'].lower()
        for _ in range(2):
            if fund_target is not None:
                value = max(fund_target - self.balance(to), 0)
                if not value:
                    return None
            nonce = self.next_nonce(address)
            raw = kit.signed_transaction(self.args, wallet, to, data, gas, value, nonce, gas_price=gas_price)
            tx = kit.command(['cast', 'keccak', raw])
            funding = {} if fund_target is None else {'fundingRaw': raw}
            self.record('signed', sender=address, nonce=nonce, hash=tx, to=to, value=value, **funding)
            receipt = self.confirm(address, nonce, raw, tx)
            if receipt:
                if int(receipt['status'], 16) != expected_status:
                    raise RuntimeError(f'unexpected receipt status for {tx}')
                return receipt
        raise RuntimeError(f'{address} nonce is still occupied after re-signing once')
