from concurrent.futures import Future, ThreadPoolExecutor
from threading import Event

import pytest
from sqlalchemy import select
from web3 import Web3

from app.chain import Web3ChainGateway
from app.chain_log_cache import DeploymentLogCache
from app.config import Settings
from app.models import ChainLogChunk
from tests.test_read_api import MANIFEST, ReadRPC


def test_one_process_flights_share_chunks_but_refresh_tip(db_factory, monkeypatch):
    rpc = ReadRPC()
    settings = Settings(chain_rpc_url="http://unused", chain_deployment_file=MANIFEST,
                        chain_log_cache_confirmations=25)
    gateway = Web3ChainGateway(settings, web3=Web3(rpc))
    cache = DeploymentLogCache(gateway, db_factory)
    fetching_tip, joined, complete = Event(), Event(), Event()
    calls = []

    class ObservedFuture(Future):
        def result(self):
            if not self.done():
                joined.set()
            return super().result(timeout=5)

    monkeypatch.setattr("app.chain_log_cache.Future", ObservedFuture)

    def fetch(queries):
        calls.extend((query["fromBlock"], query["toBlock"]) for query in queries)
        if queries[0]["fromBlock"] == 10001:
            fetching_tip.set()
            assert complete.wait(5)
        return [[] for _ in queries]

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(cache.load, 0, 10025, 10025, fetch)
        assert fetching_tip.wait(5)
        second = pool.submit(cache.load, 0, 10025, 10025, fetch)
        try:
            assert joined.wait(5)
        finally:
            complete.set()
        assert first.result() == second.result() == [[], []]
    assert calls == [(0, 10000), (10001, 10025)]
    with db_factory() as session:
        assert session.scalars(select(ChainLogChunk.to_block)).all() == [10000]

    def unexpected_db_read(*args):
        pytest.fail("confirmed chunk should come from process memory")

    monkeypatch.setattr(cache, "_load_stable", unexpected_db_read)
    assert cache.load(0, 10025, 10025, fetch) == [[], []]
    assert calls == [(0, 10000), (10001, 10025), (10001, 10025)]


def test_failed_fill_is_retryable_and_does_not_persist(db_factory):
    settings = Settings(chain_rpc_url="http://unused", chain_deployment_file=MANIFEST)
    gateway = Web3ChainGateway(settings, web3=Web3(ReadRPC()))
    cache = DeploymentLogCache(gateway, db_factory)

    def unavailable(_):
        raise OSError("provider unavailable")

    with pytest.raises(OSError, match="provider unavailable"):
        cache.load(0, 10000, 10100, unavailable)
    with db_factory() as session:
        assert session.scalars(select(ChainLogChunk)).all() == []
    assert cache.load(0, 10000, 10100, lambda _: [[]]) == [[]]
    with db_factory() as session:
        assert session.scalars(select(ChainLogChunk.to_block)).all() == [10000]


def test_recent_deployment_caches_finalized_prefix_before_first_full_chunk(db_factory):
    settings = Settings(chain_rpc_url="http://unused", chain_deployment_file=MANIFEST)
    gateway = Web3ChainGateway(settings, web3=Web3(ReadRPC()))
    calls = []

    def fetch(queries):
        calls.extend((query["fromBlock"], query["toBlock"]) for query in queries)
        return [[] for _ in queries]

    DeploymentLogCache(gateway, db_factory).load(100, 6330, 6330, fetch)
    assert calls == [(100, 6099), (6100, 6330)]
    calls.clear()
    DeploymentLogCache(gateway, db_factory).load(100, 6350, 6350, fetch)
    assert calls == [(6100, 6350)]
