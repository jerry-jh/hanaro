import json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from threading import Event, current_thread

import pytest
from fastapi.testclient import TestClient
from web3 import Web3
from web3._utils.http_session_manager import HTTPSessionManager

from app import ledger
from app.chain import ChainUnavailable, Web3ChainGateway
from app.config import Settings
from app.main import create_app
from app.models import AuditRecord
from app.schemas import LedgerResponse
from tests.support_kit import SupportGateway
from tests.test_public_ledger import headers
from tests.test_read_api import MANIFEST, ReadRPC, seed_request_job


def test_configured_public_block_and_explicit_window(db_factory, monkeypatch):
    gateway = SupportGateway()
    anchor = gateway.rpc.head
    gateway.rpc.state["parking"] += 1
    gateway.rpc.mine()
    head = gateway.rpc.head
    monkeypatch.setenv("CHAIN_PUBLIC_LEDGER_TO_BLOCK", str(anchor))
    settings = Settings.from_env()
    assert settings.chain_public_ledger_to_block == anchor
    app = create_app(settings, ledger_reader=gateway, session_factory=db_factory)

    def read(client, params, auth=None):
        response = client.get("/v1/ledger/building-1", params=params, headers=auth)
        assert response.status_code == 200, response.text
        return response.json()

    with TestClient(app) as client:
        pinned = read(client, {"view": "public"})
        assert pinned["block_number"] == pinned["activity"]["event_window"]["to_block"] == anchor
        explicit_end = read(client, {"view": "public", "to_block": head})
        assert explicit_end["block_number"] == head
        assert pinned["balances"][0]["amount"] + 1 == explicit_end["balances"][0]["amount"]
        explicit_start = read(client, {"view": "public", "from_block": head})
        assert explicit_start["activity"]["event_window"]["from_block"] == head
        assert explicit_start["block_number"] == head
        member = read(client, {"include_activity": "true"}, headers(app, "owner1"))
        assert member["block_number"] == head


@pytest.fixture
def counted_gateway(monkeypatch):
    gateway = SupportGateway()
    calls = []
    request = gateway.rpc.make_request

    def count(method, params):
        calls.append(method)
        return request(method, params)

    monkeypatch.setattr(gateway.rpc, "make_request", count)
    return gateway, calls


def test_fixed_public_cache_hit_skips_rpc_and_keeps_page_scoped(db_factory, counted_gateway, monkeypatch):
    gateway, calls = counted_gateway
    monkeypatch.setattr(ledger, "monotonic", lambda: 0)
    app = create_app(Settings(), ledger_reader=gateway, session_factory=db_factory)
    path = "/v1/ledger/building-1"
    params = {"view": "public", "to_block": gateway.rpc.head}
    with TestClient(app) as client:
        first = client.get(path, params=params)
        assert first.status_code == 200 and calls
        calls.clear()
        hit = client.get(path, params=params)
        assert hit.content == first.content
        assert hit.headers["cache-control"] == "no-store"
        assert "Authorization" in {name.strip() for name in hit.headers["vary"].split(",")}
        assert client.get(path, params=params, headers={"Authorization": "Bearer invalid"}).status_code == 401
        assert calls == []

        for change in ({"offset": 1}, {"limit": 1}, {"from_block": gateway.rpc.head}):
            calls.clear()
            changed_page = client.get(path, params=params | change)
            assert changed_page.status_code == 200 and changed_page.content != first.content and calls


@pytest.mark.parametrize("ttl", [300, 7])
def test_expired_public_request_returns_before_refresh_finishes(db_factory, monkeypatch, ttl):
    gateway = SupportGateway()
    now = 0
    monkeypatch.setattr(ledger, "monotonic", lambda: now)
    monkeypatch.setenv("PUBLIC_LEDGER_CACHE_TTL_SECONDS", str(ttl))
    app = create_app(Settings.from_env(), ledger_reader=gateway, session_factory=db_factory)
    params = {"view": "public", "to_block": gateway.rpc.head}
    path = "/v1/ledger/building-1"
    entered, release = Event(), Event()
    read = ledger.read_activity
    refresh_threads = []

    def blocked_read(*args, **kwargs):
        refresh_threads.append(current_thread())
        entered.set()
        assert release.wait(5)
        return read(*args, **kwargs)

    with TestClient(app) as client, ThreadPoolExecutor(max_workers=1) as requests:
        first = client.get(path, params=params)
        assert first.status_code == 200
        gateway.rpc.mine()
        now = ttl
        monkeypatch.setattr(ledger, "read_activity", blocked_read)
        stale = requests.submit(client.get, path, params=params)
        try:
            assert entered.wait(2), "configured TTL should trigger a refresh"
            assert stale.result(timeout=2).content == first.content
        finally:
            release.set()
        refresh_threads[0].join(2)
        assert not refresh_threads[0].is_alive()
        refreshed = client.get(path, params=params)
        assert refreshed.status_code == 200
        assert refreshed.json()["activity"]["confirmations"] == first.json()["activity"]["confirmations"] + 1


@pytest.fixture
def expired_cache(monkeypatch):
    cache = ledger.PublicLedgerCache()
    key = ("deployment", "building-1", None, 10, 0, 20)
    old = LedgerResponse(building_id="building-1", chain_id=91342, block_number=10,
                         balances=[], settlements=[], source="chain+database")
    monkeypatch.setattr(ledger, "monotonic", lambda: 0)
    assert cache.get_or_load(key, lambda: old) is old
    monkeypatch.setattr(ledger, "monotonic", lambda: 300)
    return cache, key, old


def test_expired_cache_refreshes_once_and_replaces_value(expired_cache):
    cache, key, old = expired_cache
    new = old.model_copy()
    entered, release = Event(), Event()
    refresh_threads = []

    def refresh():
        refresh_threads.append(current_thread())
        entered.set()
        assert release.wait(5)
        return new

    def request():
        return current_thread(), cache.get_or_load(key, refresh)

    with ThreadPoolExecutor(max_workers=1) as requests:
        first = requests.submit(request)
        try:
            assert entered.wait(2)
            caller, stale = first.result(timeout=2)
            assert stale is old
            assert refresh_threads[0] is not caller
            for _ in range(3):
                assert requests.submit(cache.get_or_load, key, refresh).result(timeout=2) is old
        finally:
            release.set()
        refresh_threads[0].join(2)
        assert not refresh_threads[0].is_alive()
        assert cache.get_or_load(key, refresh) is new
        assert len(refresh_threads) == 1


def test_failed_cache_refresh_preserves_stale_value(expired_cache, caplog):
    cache, key, old = expired_cache
    entered = Event()
    refresh_threads = []

    def fail():
        refresh_threads.append(current_thread())
        entered.set()
        raise ChainUnavailable("synthetic refresh failure")

    for attempt in (1, 2):
        entered.clear()
        assert cache.get_or_load(key, fail) is old
        assert entered.wait(2)
        refresh_threads[-1].join(2)
        assert not refresh_threads[-1].is_alive()
        assert len(refresh_threads) == attempt

    warnings = [record for record in caplog.records if record.name == ledger.__name__]
    assert [record.levelname for record in warnings] == ["WARNING", "WARNING"]


@pytest.mark.parametrize("raw,expected", [(None, 300), ("7", 7)])
def test_public_cache_ttl_from_env(monkeypatch, raw, expected):
    if raw is None:
        monkeypatch.delenv("PUBLIC_LEDGER_CACHE_TTL_SECONDS", raising=False)
    else:
        monkeypatch.setenv("PUBLIC_LEDGER_CACHE_TTL_SECONDS", raw)
    assert Settings.from_env().public_ledger_cache_ttl_seconds == expected


@pytest.mark.parametrize("raw", ["0", "-1", "1.5", "invalid", ""])
def test_invalid_public_cache_ttl_names_setting(monkeypatch, raw):
    monkeypatch.setenv("PUBLIC_LEDGER_CACHE_TTL_SECONDS", raw)
    with pytest.raises(ValueError, match="PUBLIC_LEDGER_CACHE_TTL_SECONDS must be a positive integer"):
        Settings.from_env()


def test_latest_public_window_reuses_snapshot_until_short_ttl(db_factory, counted_gateway, monkeypatch):
    gateway, calls = counted_gateway
    now = 0
    monkeypatch.setattr(ledger, "monotonic", lambda: now)
    client = TestClient(create_app(Settings(), ledger_reader=gateway, session_factory=db_factory))
    path = "/v1/ledger/building-1?view=public"
    first = client.get(path)
    assert first.status_code == 200 and calls

    calls.clear()
    gateway.rpc.mine()
    now = 9
    assert client.get(path).content == first.content
    assert calls == []

    now = 10
    gateway.rpc.fail = True
    assert client.get(path).json()["error"]["code"] == "CHAIN_UNAVAILABLE"
    gateway.rpc.fail = False
    calls.clear()
    refreshed = client.get(path)
    assert refreshed.status_code == 200 and calls
    assert refreshed.json()["block_number"] == gateway.rpc.head > first.json()["block_number"]


@pytest.mark.parametrize("configured_anchor", [False, True])
def test_explicit_start_without_end_always_reads_rpc(db_factory, counted_gateway, configured_anchor):
    gateway, calls = counted_gateway
    start = gateway.rpc.head
    settings = Settings(chain_public_ledger_to_block=start if configured_anchor else None)
    app = create_app(settings, ledger_reader=gateway, session_factory=db_factory)
    query = {"view": "public", "from_block": start}
    # No lifespan here: isolate an unpinned request from the separate warmup read.
    client = TestClient(app)
    response = client.get("/v1/ledger/building-1", params=query)
    assert response.status_code == 200 and calls
    calls.clear()
    gateway.rpc.mine()
    response = client.get("/v1/ledger/building-1", params=query)
    assert response.status_code == 200 and calls
    assert response.json()["block_number"] == gateway.rpc.head > start


@pytest.fixture
def ledger_http_rpc(monkeypatch):
    rpc = ReadRPC()
    requests = []
    for label in ("request", "proposal-2"):
        tx_hash = Web3.to_hex(Web3.keccak(text=label))
        logs = [log for log in rpc.logs if log["transactionHash"] == tx_hash]
        rpc.receipts[tx_hash] = dict(status="0x1", blockNumber=logs[0]["blockNumber"],
            blockHash=logs[0]["blockHash"], transactionHash=tx_hash, transactionIndex="0x0",
            gasUsed="0x5208", cumulativeGasUsed="0x5208", logs=logs)

    def reply(request):
        method, params = request["method"], request["params"]
        if method == "eth_getCode":
            assert params[0] in rpc.addresses.values()
            return dict(jsonrpc="2.0", id=request["id"], result="0x01")
        if method == "eth_call" and isinstance(params[1], dict):
            assert params[1]["requireCanonical"] is True
            block_hash = params[1]["blockHash"]
            number = next((n for n in range(rpc.head + 1) if rpc.block_hash(n) == block_hash), None)
            if number is None:
                return dict(jsonrpc="2.0", id=request["id"],
                            error={"code": -32000, "message": "synthetic noncanonical block"})
            params = [params[0], hex(number)]
        response = ({"result": "synthetic-rpc"} if method == "web3_clientVersion"
                    else rpc.make_request(method, params))
        return dict(response, jsonrpc="2.0", id=request["id"])

    def post(self, endpoint, data, **kwargs):
        assert endpoint == "http://synthetic"
        assert kwargs["headers"]["User-Agent"]
        payload = json.loads(data)
        requests.append(payload)
        # JSON-RPC batches can arrive in any order.
        return json.dumps([reply(item) for item in reversed(payload)] if isinstance(payload, list)
                          else reply(payload)).encode()

    monkeypatch.setattr(HTTPSessionManager, "make_post_request", post)
    # The synthetic history does not implement deployment link getters.
    monkeypatch.setattr(Web3ChainGateway, "_validate_links", lambda *args: None)
    return rpc, requests


@pytest.fixture
def latest_ledger_http_app(db_factory, ledger_http_rpc):
    settings = Settings(chain_rpc_url="http://synthetic", chain_deployment_file=MANIFEST,
                        chain_rpc_min_interval=0)
    return create_app(settings, session_factory=db_factory)


@pytest.mark.parametrize(("fixed", "confirmations"), [(False, 1), (True, 1), (False, 2)],
                         ids=["latest", "fixed", "confirmed"])
def test_cold_public_ledger_reads_each_rpc_key_once(db_factory, ledger_http_rpc, fixed, confirmations):
    rpc, requests = ledger_http_rpc
    settings = Settings(chain_rpc_url="http://synthetic", chain_deployment_file=MANIFEST,
                        chain_rpc_min_interval=0, chain_confirmations=confirmations,
                        chain_public_ledger_to_block=rpc.head - 1 if fixed else None)
    app = create_app(settings, session_factory=db_factory)
    # No lifespan so a separate warmup cannot populate the fixed-block cache.
    response = TestClient(app).get("/v1/ledger/building-1?view=public")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["block_number"] == rpc.head - max(int(fixed), confirmations - 1)
    assert [balance["amount"] for balance in body["balances"]] == [13120, 100000, 40000]
    confirmed = [entry for entry in body["activity"]["entries"] if entry["proof_status"] == "confirmed"]
    assert len(confirmed) == len(rpc.receipts) == 2

    serial_gateway = Web3ChainGateway(settings, web3=Web3(rpc))
    serial_gateway.assert_ready = lambda: None
    reference_app = create_app(Settings(chain_public_ledger_to_block=settings.chain_public_ledger_to_block),
                               ledger_reader=serial_gateway, session_factory=db_factory)
    reference = TestClient(reference_app).get("/v1/ledger/building-1?view=public")
    assert reference.status_code == 200, reference.text
    assert response.content == reference.content

    methods = Counter()
    blocks = Counter()
    receipts = Counter()
    for payload in requests:
        for request in payload if isinstance(payload, list) else [payload]:
            method = request["method"]
            methods[method] += 1
            if method == "eth_getBlockByNumber":
                blocks[request["params"][0]] += 1
            if method == "eth_getTransactionReceipt":
                receipts[request["params"][0]] += 1
    assert methods["eth_chainId"] == 1
    latest_header_only = not fixed and confirmations == 1
    assert methods["eth_blockNumber"] == int(not latest_header_only)
    assert blocks["latest"] == int(latest_header_only)
    assert methods["web3_clientVersion"] == 0
    assert blocks and all(count == 1 for count in blocks.values())
    assert receipts and all(count == 1 for count in receipts.values())
    batched_methods = {request["method"] for payload in requests if isinstance(payload, list) and len(payload) > 1
                       for request in payload}
    assert {"eth_call", "eth_getBlockByNumber", "eth_getTransactionReceipt"} <= batched_methods


def test_default_public_ledger_scans_deployment_in_inclusive_rpc_ranges(
    db_factory, ledger_http_rpc, tmp_path,
):
    rpc, requests = ledger_http_rpc
    rpc.head = 25005
    manifest = tmp_path / "deployment.json"
    manifest.write_text(json.dumps(rpc.manifest | {"deploymentBlock": 9}), encoding="utf-8")
    settings = Settings(chain_rpc_url="http://synthetic", chain_deployment_file=manifest,
                        chain_rpc_min_interval=0)
    client = TestClient(create_app(settings, session_factory=db_factory))
    with db_factory() as session:
        session.add(AuditRecord(building_id="building-1", user_id="test-user", actor_role="owner1",
                                action="request_payment", outcome="DENIED", reason_code="ROLE_FORBIDDEN"))
        session.commit()

    response = client.get("/v1/ledger/building-1?view=public")
    assert response.status_code == 200, response.text
    activity = response.json()["activity"]
    assert activity["event_window"] == {"from_block": 9, "to_block": 25005, "full_history": False}
    assert [row["block_number"] for row in activity["entries"] if row["proof_status"] == "confirmed"] == [20, 10]
    assert activity["entries"][0]["proof_status"] == "confirmed"
    assert activity["entries"][-1]["proof_status"] == "database_only"
    log_requests = [item["params"][0] for request in requests
                    for item in (request if isinstance(request, list) else [request])
                    if item["method"] == "eth_getLogs"]
    assert [(int(query["fromBlock"], 16), int(query["toBlock"], 16)) for query in log_requests] == [
        (9, 10009), (10010, 20010), (20011, 25005),
    ]
    assert all(len(query["address"]) > 1 for query in log_requests)

    pinned = client.get("/v1/ledger/building-1?view=public&to_block=25005&offset=1&limit=1")
    assert pinned.status_code == 200, pinned.text
    assert pinned.json()["activity"]["entries"] == activity["entries"][1:2]
    explicit = client.get("/v1/ledger/building-1?view=public&from_block=9")
    assert explicit.status_code == 422
    member = client.get("/v1/ledger/building-1?include_activity=true", headers=headers(client.app, "owner1"))
    assert member.status_code == 200, member.text
    assert member.json()["activity"]["event_window"]["from_block"] == 23006


def _log_ranges(requests):
    return [(int(item["params"][0]["fromBlock"], 16), int(item["params"][0]["toBlock"], 16))
            for request in requests for item in (request if isinstance(request, list) else [request])
            if item["method"] == "eth_getLogs"]


def _rpc_methods(requests):
    return Counter(item["method"] for request in requests
                   for item in (request if isinstance(request, list) else [request]))


def test_deployment_log_chunks_survive_a_fresh_app_and_refresh_tip(db_factory, ledger_http_rpc, tmp_path):
    rpc, requests = ledger_http_rpc
    rpc.head = 20030  # The second full chunk is only 20 blocks deep.
    manifest = tmp_path / "deployment.json"
    manifest.write_text(json.dumps(rpc.manifest | {"deploymentBlock": 9}), encoding="utf-8")
    settings = Settings(chain_rpc_url="http://synthetic", chain_deployment_file=manifest, chain_rpc_min_interval=0)
    path = "/v1/ledger/building-1?view=public"

    cold = TestClient(create_app(settings, session_factory=db_factory)).get(path)
    assert cold.status_code == 200, cold.text
    assert _rpc_methods(requests)["eth_getCode"] > 0
    assert _log_ranges(requests) == [(9, 10009), (10010, 20010), (20011, 20030)]
    requests.clear()

    warm = TestClient(create_app(settings, session_factory=db_factory)).get(path)
    assert warm.content == cold.content
    assert _rpc_methods(requests)["eth_getCode"] == 0
    assert _rpc_methods(requests)["eth_chainId"] == 1
    assert _log_ranges(requests) == [(10010, 20010), (20011, 20030)]
    requests.clear()

    rpc.head = 20080
    app = create_app(settings, session_factory=db_factory)
    later = TestClient(app).get(path)
    assert later.json()["block_number"] == 20080
    assert _log_ranges(requests) == [(10010, 20010), (20011, 20080)]
    requests.clear()

    page = TestClient(app).get("/v1/buildings/building-1/requests", headers=headers(app, "bankA"))
    assert page.status_code == 200, page.text
    assert page.json()["items"][0]["creation_event"]["tx_hash"] == rpc.logs[8]["transactionHash"]
    assert _log_ranges(requests) == [(20011, 20080)]


def test_reused_deployment_validation_checks_rpc_block_hash(db_factory, ledger_http_rpc, tmp_path, monkeypatch):
    rpc, requests = ledger_http_rpc
    manifest = tmp_path / "deployment.json"
    manifest.write_text(json.dumps(rpc.manifest | {"deploymentBlock": 9}), encoding="utf-8")
    settings = Settings(chain_rpc_url="http://synthetic", chain_deployment_file=manifest, chain_rpc_min_interval=0)
    path = "/v1/buildings"
    app = create_app(settings, session_factory=db_factory)
    assert TestClient(app).get(path, headers=headers(app, "bankA")).status_code == 200
    requests.clear()

    original = rpc.block_hash
    monkeypatch.setattr(rpc, "block_hash", lambda number: "0x" + "ff" * 32 if number == 9 else original(number))
    app = create_app(settings, session_factory=db_factory)
    rejected = TestClient(app).get(path, headers=headers(app, "bankA"))
    assert rejected.status_code == 503
    assert rejected.json()["error"]["code"] == "CHAIN_UNAVAILABLE"
    assert _log_ranges(requests) == []


def test_building_index_uses_manifest_without_scanning_logs(db_factory, ledger_http_rpc, tmp_path):
    rpc, requests = ledger_http_rpc
    rpc.head = 25005
    manifest = tmp_path / "deployment.json"
    manifest.write_text(json.dumps(rpc.manifest | {"deploymentBlock": 9}), encoding="utf-8")
    settings = Settings(chain_rpc_url="http://synthetic", chain_deployment_file=manifest, chain_rpc_min_interval=0)
    app = create_app(settings, session_factory=db_factory)

    response = TestClient(app).get("/v1/buildings", headers=headers(app, "bankA"))
    assert response.status_code == 200, response.text
    page = response.json()
    assert page["from_block"] == 9 and page["deployment_history"]
    assert page["items"][0]["building_wallet"] == rpc.addresses["SettlementVault"]
    assert _log_ranges(requests) == []


@pytest.mark.parametrize("reorg_after", ["eth_call", "eth_getTransactionReceipt"],
                         ids=["during-state-read", "during-receipt-read"])
def test_public_ledger_rejects_anchor_reorg_without_refetching_block(
    latest_ledger_http_app, ledger_http_rpc, monkeypatch, reorg_after,
):
    rpc, requests = ledger_http_rpc
    original_request, original_block_hash = rpc.make_request, rpc.block_hash
    anchor_hash = original_block_hash(rpc.head)
    reorg = False

    def request(method, params):
        nonlocal reorg
        response = original_request(method, params)
        if method == reorg_after:
            reorg = True
        return response

    monkeypatch.setattr(rpc, "make_request", request)
    monkeypatch.setattr(rpc, "block_hash", lambda n: "0x" + "ff" * 32 if reorg and n == rpc.head else original_block_hash(n))
    response = TestClient(latest_ledger_http_app).get("/v1/ledger/building-1?view=public")
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "CHAIN_UNAVAILABLE"
    assert "synthetic noncanonical block" not in response.text
    calls = [call for payload in requests for call in (payload if isinstance(payload, list) else [payload])]
    assert sum(call["method"] == "eth_getBlockByNumber" and call["params"][0] == "latest" for call in calls) == 1
    assert not any(call["method"] == "eth_getBlockByNumber" and call["params"][0] == hex(rpc.head) for call in calls)
    assert calls[-1]["method"] == "eth_call"
    assert calls[-1]["params"][1] == {"blockHash": anchor_hash, "requireCanonical": True}


def test_public_ledger_decodes_reverted_receipt_with_one_chain_id(
    latest_ledger_http_app, ledger_http_rpc, monkeypatch,
):
    rpc, requests = ledger_http_rpc
    seed_request_job(latest_ledger_http_app, rpc, status="REVERTED")
    tx_hash = Web3.to_hex(Web3.keccak(text="request"))
    rpc.logs = [log for log in rpc.logs if log["transactionHash"] != tx_hash]
    receipt = rpc.receipts[tx_hash]
    receipt.update(status="0x0", logs=[])
    selector = Web3.to_hex(Web3.keccak(text="ForbiddenRole()")[:4])
    original_request = rpc.make_request

    def request(method, params):
        if method == "eth_getTransactionByHash":
            assert params == [tx_hash]
            return {"result": {"to": rpc.addresses["SettlementVault"], "input": "0xdeadbeef"}}
        if method == "eth_call" and params[0].get("input") == "0xdeadbeef":
            assert int(params[1], 16) == int(receipt["blockNumber"], 16) - 1
            return {"error": {"code": 3, "message": "execution reverted", "data": selector}}
        return original_request(method, params)

    monkeypatch.setattr(rpc, "make_request", request)
    response = TestClient(latest_ledger_http_app).get("/v1/ledger/building-1?view=public")
    assert response.status_code == 200, response.text
    entry = next(row for row in response.json()["activity"]["entries"] if row["tx_hash"] == tx_hash)
    assert (entry["proof_status"], entry["receipt"]["status"], entry["reason_code"]) == ("reverted", 0, "FORBIDDEN_ROLE")
    methods = Counter(call["method"] for payload in requests for call in (payload if isinstance(payload, list) else [payload]))
    assert methods["eth_chainId"] == methods["eth_getTransactionByHash"] == 1


def test_public_ledger_preserves_missing_receipt_reported_as_rpc_error(
    latest_ledger_http_app, ledger_http_rpc, monkeypatch,
):
    rpc, _ = ledger_http_rpc
    missing_hash = Web3.to_hex(Web3.keccak(text="request"))
    original_request = rpc.make_request

    def request(method, params):
        if method == "eth_getTransactionReceipt" and params == [missing_hash]:
            return {"error": {"code": -32000, "message": "transaction not found"}}
        return original_request(method, params)

    monkeypatch.setattr(rpc, "make_request", request)
    response = TestClient(latest_ledger_http_app).get("/v1/ledger/building-1?view=public")
    assert response.status_code == 200, response.text
    entries = response.json()["activity"]["entries"]
    missing = next(row for row in entries if row["tx_hash"] == missing_hash)
    assert missing["proof_status"] == "missing_receipt" and missing["receipt"] is None
    assert any(row["proof_status"] == "confirmed" for row in entries)


def test_public_cache_warmup_failure_does_not_block_startup(db_factory, counted_gateway, monkeypatch):
    gateway, calls = counted_gateway
    entered, release = Event(), Event()
    read = ledger.read_activity
    attempts = []

    def fail_once(*args, **kwargs):
        attempts.append(current_thread())
        if len(attempts) == 1:
            entered.set()
            assert release.wait(5)
            raise ChainUnavailable("synthetic warmup failure")
        return read(*args, **kwargs)

    monkeypatch.setattr(ledger, "read_activity", fail_once)
    app = create_app(Settings(chain_public_ledger_to_block=gateway.rpc.head),
                     ledger_reader=gateway, session_factory=db_factory)
    try:
        with TestClient(app) as client:
            assert entered.wait(2)
            assert client.get("/openapi.json").status_code == 200
            assert attempts[0].is_alive()
            release.set()
            attempts[0].join(2)
            assert not attempts[0].is_alive()
            # A failed warmup leaves no cached error. A request can fill the same key.
            path = "/v1/ledger/building-1?view=public"
            retried = client.get(path)
            assert retried.status_code == 200 and calls
            calls.clear()
            assert client.get(path).content == retried.content and calls == []
    finally:
        release.set()
