"""Cache finalized deployment logs across requests and backend instances."""
import hashlib
import json
import time
from collections import OrderedDict
from concurrent.futures import Future
from contextlib import contextmanager
from threading import Lock

from eth_utils import event_abi_to_log_topic
from sqlalchemy import select, text
from web3 import Web3
from web3._utils.method_formatters import log_entry_formatter

from app.models import ChainLogChunk, ChainReadDeployment

DEPLOYMENT_LOG_BLOCKS = 10_001  # GIWA allows a difference of 10,000 inclusive.
FINALIZED_PREFIX_STEP = 2_000
MEMORY_CHUNKS = 512
VALIDATION_TTL_SECONDS = 300


class DeploymentLogCache:
    def __init__(self, gateway, session_factory, *, streams=None):
        self.session_factory = session_factory
        self.chain_id = gateway.settings.chain_id
        self.confirmations = gateway.settings.chain_log_cache_confirmations
        contracts = (gateway.contracts if streams is None
                     else {name: gateway.contracts[name] for name in streams})
        self.addresses = sorted({contract.address for contract in contracts.values()}, key=str.lower)
        self.topics = sorted({Web3.to_hex(event_abi_to_log_topic(item))
                              for name, contract in contracts.items() for item in contract.abi
                              if item["type"] == "event" and not item.get("anonymous", False)
                              and (streams is None or item["name"] in streams[name])})
        # The sets are canonicalized before hashing to keep the DB key small.
        identity = ([address.lower() for address in self.addresses], self.topics)
        self.filter_hash = hashlib.sha256(json.dumps(identity).encode()).digest()
        self.log_key = hashlib.sha256(self.chain_id.to_bytes(8, "big") + self.filter_hash).digest()
        # Include the RPC URL in the digest so a change of provider forces a new check.
        self.validation_key = hashlib.sha256(json.dumps(
            [self.chain_id, gateway.registry.deployment_hash, gateway.settings.chain_rpc_url],
        ).encode()).digest()
        self.lock = Lock()
        self.memory = OrderedDict()
        self.inflight = {}

    def load(self, start, end, head, fetch):
        ranges = [(first, min(first + DEPLOYMENT_LOG_BLOCKS - 1, end))
                  for first in range(start, end + 1, DEPLOYMENT_LOG_BLOCKS)]
        finalized = head - self.confirmations
        if len(ranges) == 1 and ranges[0][1] > finalized:
            # Cache a finalized prefix even before the deployment has a full chunk.
            # Align its end so nearby head heights reuse the same persisted range.
            first, last = ranges[0]
            prefix_blocks = (finalized - first + 1) // FINALIZED_PREFIX_STEP * FINALIZED_PREFIX_STEP
            if prefix_blocks > 0:
                boundary = first + prefix_blocks
                ranges = [(first, boundary - 1), (boundary, last)]
        stable = {key for key in ranges if key[1] <= finalized}
        results, futures, owned = {}, {}, {}
        with self.lock:
            for key in ranges:
                if key in stable and key in self.memory:
                    results[key] = self.memory[key]
                    self.memory.move_to_end(key)
                elif key in self.inflight:
                    futures[key] = self.inflight[key]
                else:
                    futures[key] = owned[key] = self.inflight[key] = Future()

        if owned:
            try:
                confirmed = [key for key in owned if key in stable]
                historical = self._load_stable(confirmed, fetch) if confirmed else {}
                tip = [key for key in owned if key not in stable]
                fresh = historical | (self._fetch(tip, fetch) if tip else {})
            except BaseException as exc:
                with self.lock:
                    for key, future in owned.items():
                        future.set_exception(exc)
                        del self.inflight[key]
                raise
            with self.lock:
                for key, future in owned.items():
                    if key in stable:
                        self.memory[key] = fresh[key]
                        if len(self.memory) > MEMORY_CHUNKS:
                            self.memory.popitem(last=False)
                    future.set_result(fresh[key])
                    del self.inflight[key]
        results.update((key, future.result()) for key, future in futures.items())
        return [results[key] for key in ranges]

    def verified_deployment_hash(self, validate):
        def recent(row):
            return row is not None and 0 <= time.time() - row.checked_at < VALIDATION_TTL_SECONDS

        with self.session_factory() as session:
            row = session.get(ChainReadDeployment, self.validation_key)
            if recent(row):
                return row.deployment_block_hash
        with self._locked_session(self.validation_key) as session:
            row = session.get(ChainReadDeployment, self.validation_key)
            if recent(row):
                return row.deployment_block_hash
            block_hash = validate()
            if row is None:
                row = ChainReadDeployment(cache_key=self.validation_key)
                session.add(row)
            row.deployment_block_hash = block_hash
            row.checked_at = int(time.time())
            return block_hash

    def _query(self, key):
        first, last = key
        return dict(address=self.addresses, topics=[self.topics], fromBlock=first, toBlock=last)

    def _fetch(self, keys, fetch):
        return dict(zip(keys, fetch([self._query(key) for key in keys]), strict=True))

    def _read(self, session, keys):
        rows = session.scalars(select(ChainLogChunk).where(
            ChainLogChunk.chain_id == self.chain_id,
            ChainLogChunk.filter_hash == self.filter_hash,
            ChainLogChunk.from_block.between(keys[0][0], keys[-1][0]),
            ChainLogChunk.to_block <= keys[-1][1],
        ))
        wanted = set(keys)
        return {(row.from_block, row.to_block): [log_entry_formatter(log) for log in row.logs]
                for row in rows if (row.from_block, row.to_block) in wanted}

    def _load_stable(self, keys, fetch):
        with self.session_factory() as session:
            rows = self._read(session, keys)
        missing = [key for key in keys if key not in rows]
        if not missing:
            return rows

        # Only cache misses hold a DB lock. Recheck after another instance fills
        # the same deployment, and release the lock on commit or RPC failure.
        with self._locked_session(self.log_key) as session:
            rows.update(self._read(session, missing))
            missing = [key for key in missing if key not in rows]
            if missing:
                fetched = self._fetch(missing, fetch)
                session.add_all(ChainLogChunk(
                    chain_id=self.chain_id, filter_hash=self.filter_hash, from_block=first, to_block=last,
                    logs=json.loads(Web3.to_json(logs)),
                ) for (first, last), logs in fetched.items())
                rows.update(fetched)
        return rows

    @contextmanager
    def _locked_session(self, key):
        with self.session_factory.begin() as session:
            if session.get_bind().dialect.name == "postgresql":
                lock_id = int.from_bytes(key[:8], "big", signed=True)
                session.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": lock_id})
            else:
                session.execute(text("PRAGMA busy_timeout = 60000"))
                session.execute(text("BEGIN IMMEDIATE"))
            yield session
