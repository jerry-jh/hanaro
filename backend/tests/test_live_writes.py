import hashlib
import json
from collections import Counter
from decimal import Decimal
from uuid import UUID

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from requests.exceptions import ConnectionError
from sqlalchemy import select
from web3 import Web3
from web3._utils.http_session_manager import HTTPSessionManager

from app.chain import ChainUnavailable, ReadPoint
from app.config import DEFAULT_CONTRACT_ROOT, Settings
from app.main import create_app
from app.models import AuditRecord, ChainJob, Settlement, SignerNonceState
from tests.test_read_api import PURPOSE, SCOPE
from tests.workflow_kit import application, login


GIWA_MANIFEST = DEFAULT_CONTRACT_ROOT / "deployments/giwa-sepolia-grant-integration.json"


def headers(role):
    return {"Authorization": f"Bearer demo-fixture-{role}"}


@pytest.fixture
def signer_recovery(db_factory, monkeypatch):
    app, gateway = application(db_factory, monkeypatch)
    sent = []
    send = gateway.send_raw_transaction

    def capture_send(raw, tx_hash):
        sent.append((int.from_bytes(raw[-8:], "big"), Web3.to_hex(tx_hash)))
        send(raw, tx_hash)

    monkeypatch.setattr(gateway, "send_raw_transaction", capture_send)
    login(app, "representative")
    with TestClient(app) as client:
        yield client, gateway, sent


def create_proposal(client, gateway, key):
    response = client.post("/v1/actions/propose_policy", headers={"Idempotency-Key": key}, json={
        "building_id": "building-1", "payload": {
            "rules": [{
                "purpose": Web3.to_hex(PURPOSE), "scope": Web3.to_hex(SCOPE),
                "recipients": [gateway.registry.roles["vendor"]], "limit": 80000, "approvalsRequired": 2,
            }],
            "mode": 1, "opening_terms": Web3.to_hex(bytes(32)),
        },
    })
    assert response.status_code == 202, response.text
    return f"/v1/jobs/{response.json()['id']}"


def test_acknowledged_dispatch_survives_receipt_outage(signer_recovery, db_factory, monkeypatch):
    client, gateway, sent = signer_recovery
    route = create_proposal(client, gateway, "receipt-outage")
    with monkeypatch.context() as patch:
        def offline(_):
            raise ChainUnavailable("synthetic receipt outage")

        patch.setattr(gateway, "get_receipt", offline)
        response = client.post(f"{route}/dispatch")
        assert response.status_code == 200, response.text
        submitted = response.json()
        assert submitted["status"] == "SUBMITTED"
        assert client.get(route).json()["error"]["code"] == "CHAIN_UNAVAILABLE"
        retry = client.post(f"{route}/dispatch")
        assert retry.status_code == 200 and retry.json() == submitted

    with db_factory() as session:
        rows = session.scalars(select(AuditRecord).where(AuditRecord.job_id == UUID(submitted["id"]))).all()
        assert any(row.outcome == "SUBMITTED" and row.reason_code == "RECEIPT_UNAVAILABLE"
                   and row.details["stage"] == "receipt" for row in rows)
        assert all(row.outcome != "DENIED" for row in rows)
    confirmed = client.get(route).json()
    assert confirmed["status"] == "CONFIRMED" and confirmed["tx_hash"] == submitted["tx_hash"]
    assert sent == [(submitted["nonce"], submitted["tx_hash"])]


@pytest.mark.parametrize("receipt_result", ["missing", "unavailable", "CONFIRMED", "REVERTED"])
def test_signer_recovery_probes_incumbent_once(receipt_result, signer_recovery, db_factory, monkeypatch):
    client, gateway, sent = signer_recovery
    first_route = create_proposal(client, gateway, "previous-proposal")
    gateway.hidden_receipt = True
    if receipt_result == "REVERTED":
        gateway.revert_once = "ProposalNotFound"
    first = client.post(f"{first_route}/dispatch").json()
    assert first["status"] == "SUBMITTED"
    gateway.hidden_receipt = False
    second_route = create_proposal(client, gateway, "new-proposal")
    receipt = gateway.get_receipt
    incumbent_probes = []

    def lookup(tx_hash):
        if Web3.to_hex(tx_hash) == first["tx_hash"]:
            incumbent_probes.append(tx_hash)
            if receipt_result == "missing":
                return None
            if receipt_result == "unavailable":
                raise ChainUnavailable("synthetic receipt outage")
        return receipt(tx_hash)

    monkeypatch.setattr(gateway, "get_receipt", lookup)
    response = client.post(f"{second_route}/dispatch")
    assert len(incumbent_probes) == 1
    with db_factory() as session:
        previous = session.get(ChainJob, UUID(first["id"]))
        nonce_state = session.scalar(select(SignerNonceState))
        if receipt_result in {"missing", "unavailable"}:
            assert response.status_code == 409
            error = response.json()["error"]
            assert error["code"] == "SIGNER_BUSY"
            assert error["details"] == {"active_job_id": first["id"], "tx_hash": first["tx_hash"]}
            assert previous.status == "SUBMITTED" and nonce_state.active_job_id == previous.id
            assert sent == [(first["nonce"], first["tx_hash"])]
        else:
            assert response.status_code == 200, response.text
            new = response.json()
            assert previous.status == receipt_result and nonce_state.active_job_id is None
            assert new["status"] == "CONFIRMED" and new["nonce"] == first["nonce"] + 1
            assert sent == [(first["nonce"], first["tx_hash"]), (new["nonce"], new["tx_hash"])]


@pytest.fixture
def live_writes(db_factory, monkeypatch):
    principals = {
        hashlib.sha256(f"demo-fixture-{role}".encode()).hexdigest(): dict(
            user_id=f"demo-{role}", roles=[role], building_ids=[building],
        )
        for role, building in (("bankH", "building-1"), ("bankA", "building-1"),
                               ("platform", "building-1"), ("viewer", "other-building"))
    }
    app = create_app(Settings(
        database_url="sqlite://",
        chain_rpc_url="http://127.0.0.1:1",
        chain_deployment_file=GIWA_MANIFEST,
        auth_token_hashes_json=json.dumps(principals),
    ), session_factory=db_factory)
    gateway = app.state.chain_gateway
    point = ReadPoint("building-1", 123, b"a" * 32, 1, 1790812800, 202610)
    monkeypatch.setattr(gateway, "assert_ready", lambda: None)
    monkeypatch.setattr(gateway.web3.eth, "get_block", lambda number: {
        "number": point.block_number, "hash": point.block_hash,
    })
    monkeypatch.setattr(gateway, "business_snapshot", lambda *args, **kwargs: {})
    with TestClient(app) as client:
        yield client, gateway, point


@pytest.fixture
def live_http(db_factory, monkeypatch):
    token_hash = hashlib.sha256(b"demo-fixture-bankH").hexdigest()
    app = create_app(Settings(
        database_url="sqlite://",
        chain_rpc_url="http://synthetic",
        chain_deployment_file=GIWA_MANIFEST,
        chain_rpc_min_interval=0,
        chain_rpc_read_retries=0,
        auth_token_hashes_json=json.dumps({token_hash: dict(
            user_id="demo-bankH", roles=["bankH"], building_ids=["building-1"],
        )}),
    ), session_factory=db_factory)
    gateway = app.state.chain_gateway
    vault = gateway.registry.address_for("SettlementVault")
    vendor = gateway.registry.roles["vendor"]
    anchor = {"number": 123, "hash": "0x" + "12" * 32}
    state = {"vault_balance": 93120, "recipient_balance": 0, "paid": 0, "available": True}
    requests = []

    getters = {}
    for contract, function, args, abi_type, value in (
        ("DemoClock", "timestamp", (), "uint256", lambda: 1790812800),
        ("DemoClock", "period", (), "uint32", lambda: 202610),
        ("SettlementVault", "parkingScope", (), "bytes32", lambda: SCOPE),
        ("SettlementVault", "paidByPeriod", (PURPOSE, 202610), "uint256", lambda: state["paid"]),
        ("MockWholesaleCBDC", "customerBank", (vendor,), "address", lambda: gateway.registry.roles["bankB"]),
        ("MockDepositTokenH", "balanceOf", (vault,), "uint256", lambda: state["vault_balance"]),
        ("MockDepositTokenB", "balanceOf", (vendor,), "uint256", lambda: state["recipient_balance"]),
    ):
        bound = gateway.contracts[contract]
        getters[bound.address, bound.encode_abi(function, args=args)] = abi_type, value

    def reply(item):
        method, params = item["method"], item["params"]
        if method == "web3_clientVersion":
            result = "synthetic"
        elif method == "eth_chainId":
            result = hex(91342)
        elif method == "eth_blockNumber":
            result = hex(anchor["number"])
        elif method == "eth_getBlockByNumber":
            assert params[0] in ("latest", hex(anchor["number"]))
            result = {**anchor, "number": hex(anchor["number"])}
        elif method == "eth_getCode":
            result = "0x01"
        else:
            assert method == "eth_call"
            call, block = params
            assert block == hex(anchor["number"])
            abi_type, getter = getters[call["to"], call["data"]]
            result = Web3.to_hex(gateway.web3.codec.encode([abi_type], [getter()]))
        return {"jsonrpc": "2.0", "id": item["id"], "result": result}

    def post(self, endpoint, data, **kwargs):
        assert endpoint == "http://synthetic"
        if not state["available"]:
            raise ConnectionError("synthetic outage")
        payload = json.loads(data)
        requests.append(payload)
        result = [reply(item) for item in reversed(payload)] if isinstance(payload, list) else reply(payload)
        return json.dumps(result).encode()

    monkeypatch.setattr(HTTPSessionManager, "make_post_request", post)
    monkeypatch.setattr(gateway, "_validate_links", lambda *args: None)
    with TestClient(app) as client:
        yield client, requests, anchor, state


def test_live_context_rpc_budget_and_health_after_validation(live_http):
    client, requests, _, state = live_http
    assert client.get("/health").json()["ready"] is True
    checks = [item["method"] for request in requests for item in (request if isinstance(request, list) else [request])]
    assert checks.count("eth_chainId") == 1
    assert checks.count("eth_getCode") == 11
    assert len(requests) <= 4
    requests.clear()

    assert client.get("/v1/demo/live-writes", headers=headers("bankH")).status_code == 200
    counts = Counter(item["method"] for request in requests
                     for item in (request if isinstance(request, list) else [request]))
    assert counts["eth_call"] == 7
    assert counts["eth_chainId"] == counts["eth_getCode"] == 0
    assert len(requests) <= 4

    state["available"] = False
    assert client.get("/health").json()["chain"] == "unavailable"
    response = client.get("/v1/demo/live-writes", headers=headers("bankH"))
    assert response.json()["error"]["code"] == "CHAIN_UNAVAILABLE"


def test_live_context_cache_refreshes_after_mined_write_and_reorg(live_http):
    client, requests, anchor, state = live_http
    assert client.get("/health").json()["ready"] is True

    def read():
        response = client.get("/v1/demo/live-writes", headers=headers("bankH"))
        assert response.status_code == 200, response.text
        return response.json()

    before = read()
    requests.clear()
    assert read() == before
    assert len(requests) == 1

    # The write is now confirmed in a new block.
    anchor.update(number=124, hash="0x" + "34" * 32)
    state.update(vault_balance=13120, recipient_balance=80000, paid=80000)
    after = read()
    assert after["block_number"] == 124 and after["block_hash"] == anchor["hash"]
    assert (after["vault_balance"], after["recipient_balance"], after["paid_this_period"]) == (13120, 80000, 80000)
    requests.clear()
    assert read() == after
    assert len(requests) == 1

    # A replacement of the same height can roll back the write.
    anchor["hash"] = "0x" + "56" * 32
    state.update(vault_balance=93120, recipient_balance=0, paid=0)
    replacement = read()
    assert replacement["block_number"] == 124 and replacement["block_hash"] == anchor["hash"]
    assert replacement["vault_balance"] == before["vault_balance"]


@pytest.mark.parametrize("database_url", [
    "postgres://localhost/hanaro",
    "postgresql://localhost/hanaro",
    "postgresql+psycopg://localhost/hanaro",
    "sqlite://",
])
@pytest.mark.parametrize("missing_gate", [None, "flag", "confirmation", "manifest"])
def test_actions_reports_write_gates(database_url, missing_gate, db_factory, tmp_path):
    manifest = json.loads(GIWA_MANIFEST.read_text(encoding="utf-8"))
    manifest["writeEnabled"] = missing_gate != "manifest"
    deployment_file = tmp_path / "deployment.json"
    deployment_file.write_text(json.dumps(manifest), encoding="utf-8")
    token_hash = hashlib.sha256(b"demo-fixture-platform").hexdigest()
    app = create_app(Settings(
        database_url=database_url,
        chain_rpc_url="http://127.0.0.1:1",
        chain_deployment_file=deployment_file,
        chain_writes_enabled=missing_gate != "flag",
        chain_write_confirmation="" if missing_gate == "confirmation" else "I_ACKNOWLEDGE_GIWA_SEPOLIA_WRITES",
        transaction_encryption_key=Fernet.generate_key().decode("ascii"),
        role_signer_private_keys_json='{"platform":"fixture-signer-key"}',
        auth_token_hashes_json=json.dumps({token_hash: dict(
            user_id="demo-platform", roles=["platform"], building_ids=["building-1"],
        )}),
    ), session_factory=db_factory)

    with TestClient(app) as client:
        response = client.get("/v1/actions", headers=headers("platform"))
    assert response.status_code == 200
    assert response.json()["chain_writes_enabled"] is (database_url != "sqlite://" and missing_gate is None)


def test_live_writes_snapshot_uses_confirmed_h_and_b_balances_and_current_month(live_writes, monkeypatch):
    client, gateway, point = live_writes
    vendor = gateway.registry.roles["vendor"]
    vault = gateway.registry.address_for("SettlementVault")
    scope = b"building".ljust(32, b"\0")
    purpose = b"cleaning".ljust(32, b"\0")
    expected_reads = {
        ("DemoClock", "timestamp", ()): point.timestamp,
        ("DemoClock", "period", ()): point.period,
        ("SettlementVault", "parkingScope", ()): scope,
        ("SettlementVault", "paidByPeriod", (purpose, 202610)): 80000,
        ("MockWholesaleCBDC", "customerBank", (vendor,)): gateway.registry.roles["bankB"],
        ("MockDepositTokenH", "balanceOf", (vault,)): 13120,
        ("MockDepositTokenB", "balanceOf", (vendor,)): 80000,
    }

    monkeypatch.setattr(gateway, "_read_many", lambda _at, calls: [
        expected_reads[contract, function, tuple(args)] for contract, function, *args in calls
    ])
    route = "/v1/demo/live-writes"
    assert client.get(route).status_code == 401
    assert client.get(route, headers=headers("viewer")).status_code == 403
    response = client.get(route, headers=headers("bankH"))
    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"
    payload = response.json()
    assert payload["building_id"] == "building-1"
    assert payload["chain_id"] == 91342
    assert payload["block_number"] == 123
    assert payload["demo_period"] == 202610
    assert payload["demo_timestamp"] == point.timestamp
    assert payload["vault_address"] == vault
    assert payload["recipient"] == vendor
    assert payload["parking_scope"] == Web3.to_hex(scope)
    assert payload["paid_this_period"] == 80000
    assert payload["vault_balance"] == 13120
    assert payload["recipient_balance"] == 80000
    expected_reads["MockWholesaleCBDC", "customerBank", (vendor,)] = gateway.registry.roles["bankA"]
    monkeypatch.setattr(gateway.web3.eth, "get_block", lambda number: {"number": 124, "hash": b"b" * 32})
    assert client.get(route, headers=headers("bankH")).json()["error"]["code"] == "CHAIN_MISCONFIGURED"


def test_disabled_dispatch_and_deposit_banks_use_authenticated_role(live_writes, db_factory):
    client, _, _ = live_writes
    assert client.get("/v1/actions", headers=headers("bankH")).json()["chain_writes_enabled"] is False
    created = client.post(
        "/v1/actions/submit_settlement",
        headers={**headers("platform"), "Idempotency-Key": "live-writes-deposit"},
        json={"building_id": "building-1", "payload": {
            "settlement_id": "live-writes-new", "period": 202610, "gross_amount": 160000,
        }},
    )
    assert created.status_code == 202 and created.json()["status"] == "CREATED"
    job_id = created.json()["id"]
    route = f"/v1/jobs/{job_id}/dispatch"
    assert client.post(route, headers=headers("bankH")).status_code == 404
    result = client.post(route, headers=headers("platform"))
    assert result.status_code == 503 and result.json()["error"]["code"] == "CHAIN_WRITES_DISABLED"
    # Simulate a submission that was confirmed before writes were disabled.
    with db_factory.begin() as session:
        job = session.get(ChainJob, UUID(job_id))
        assert job.status == "CREATED" and job.tx_hash is None
        settlement = session.scalars(select(Settlement).where(Settlement.submit_job_id == job.id)).one()
        assert settlement.building_share == Decimal(93120)
        settlement.state = "SUBMITTED"
    route = "/v1/buildings/building-1/settlement/deposit-confirmation"
    body = {"settlement_id": "live-writes-new", "amount": 93120, "reference": "demo-proof", "simulation_only": True}
    assert client.post(route, headers=headers("bankA"), json=body).status_code == 403
    result = client.post(route, headers=headers("bankH"), json=body)
    assert result.status_code == 200 and result.json()["actor_role"] == "bankH"
    assert client.post(route, headers=headers("bankH"), json=body).json() == result.json()
