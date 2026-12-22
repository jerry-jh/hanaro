"""Public disclosure and evidence tests through ABI-encoded synthetic RPC."""
import hashlib
import json
from dataclasses import replace
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from web3 import Web3

from app import ledger as ledger_module
from app.models import AuditRecord, ChainJob
from app.schemas import Principal, Role
from tests.support_kit import support_application
from tests.test_voucher_support import fund
from tests.workflow_kit import action, login, activate, ready, request_payment


def test_lighting_draw_projection_matches_public_response_schema():
    from app.ledger import _terms
    from app.schemas import LedgerActivityRead
    terms = _terms([{"event": "GrantSpent", "args": {"purpose": Web3.to_hex(b"lighting".ljust(32, b"\0")),
        "operatingAmount": 0, "incentiveAmount": 20000}}], None)
    entry = LedgerActivityRead(entry_key="lighting-payment", **terms, proof_status="confirmed",
        events=[], stage="receipt", source="chain")
    assert entry.purpose == "lighting" and entry.amount == 20000
    assert entry.funds[1].fund == "incentive_voucher" and entry.funds[1].amount == 20000


@pytest.fixture
def ledger_env(db_factory, monkeypatch):
    app, gateway = support_application(db_factory, monkeypatch)
    with TestClient(app) as client:
        yield client, app, gateway


def headers(app, role, *, user_id=None, buildings=None):
    token = uuid4().hex
    app.state.token_principals[hashlib.sha256(token.encode()).hexdigest()] = Principal(
        user_id=user_id or f"user-{role}", roles={Role(role)}, building_ids=buildings if buildings is not None else {"building-1"})
    return {"Authorization": "Bearer " + token}


def ledger(client, *, auth=None, **params):
    return client.get("/v1/ledger/building-1", headers=auth or {}, params=dict(include_activity=True, **params))


def test_public_minimal_projection_and_real_bearer_roles(ledger_env, db_factory):
    client, app, g = ledger_env
    funded = fund(client, app, g, 0, 100000)
    with db_factory() as s:
        s.add(AuditRecord(building_id="building-1", user_id="private-user", actor_role="owner4", action="request_payment",
            outcome="DENIED", reason_code="ROLE_FORBIDDEN", details={"private_key": "DO-NOT-LEAK", "evidence_reference": "PRIVATE-EVIDENCE",
                "demo_context": {"demo_timestamp": g.rpc.state["timestamp"]}}))
        s.commit()
    public = ledger(client, view="public", limit=100)
    assert public.status_code == 200, public.text
    data = public.json()
    assert data["settlements"] == [] and data["activity"]["audience"] == "public"
    assert all(e["job_id"] is None and e["business_id"] is None for e in data["activity"]["entries"])
    assert "DO-NOT-LEAK" not in public.text and "PRIVATE-EVIDENCE" not in public.text and "private-user" not in public.text
    assert g.registry.roles["district"] not in public.text and g.registry.address_for("GrantIssuer") not in public.text
    assert "owner4" not in public.text
    assert public.headers["cache-control"] == "no-store"
    # Vary is a case-insensitive field-name list; CORS may also add Origin.
    assert "authorization" in {name.strip().lower() for name in public.headers["vary"].split(",")}
    denied = next(e for e in data["activity"]["entries"] if e["category"] == "rejected_attempt")
    assert denied["source"] == "database" and denied["tx_hash"] is None and denied["receipt"] is None
    assert denied["requested_role"] == "resident" and denied["reason_code"] == "ROLE_FORBIDDEN"
    chain_rows = sum(bool(entry["tx_hash"]) for entry in data["activity"]["entries"])
    last_chain_page = ledger(client, view="public", limit=chain_rows).json()["activity"]
    assert last_chain_page["has_more"] and not last_chain_page["has_more_chain_entries"]
    assert ledger(client).status_code == 401
    assert ledger(client, view="public", auth={"Authorization": "Bearer invalid"}).status_code == 401
    owner = ledger(client, auth=headers(app, "owner1"), limit=100).json()
    assert owner["activity"]["audience"] == "resident" and all(e["job_id"] is None for e in owner["activity"]["entries"])
    district = ledger(client, auth=headers(app, "district"), limit=100).json()
    assert funded["id"] in {e["job_id"] for e in district["activity"]["entries"]}
    admin = ledger(client, auth=headers(app, "auditor"), limit=100).json()
    assert funded["id"] in {e["job_id"] for e in admin["activity"]["entries"]}
    assert ledger(client, auth=headers(app, "admin", buildings={"other-building"})).status_code == 403
    assert client.get("/v1/ledger/other-building?view=public").status_code == 404
    app.dependency_overrides.clear()
    assert client.get("/v1/buildings/building-1/audit").status_code == 401


def test_receipt_missing_and_event_missing_do_not_reuse_cached_success(ledger_env, monkeypatch):
    client, app, g = ledger_env
    now = 0
    monkeypatch.setattr(ledger_module, "monotonic", lambda: now)
    funded = fund(client, app, g, 0, 100000)
    original = g.get_receipt
    monkeypatch.setattr(g, "get_receipt", lambda tx: None)
    page = ledger(client, view="public", limit=100).json()["activity"]
    entry = next(e for e in page["entries"] if e["tx_hash"] == funded["tx_hash"])
    assert entry["proof_status"] == "missing_receipt" and entry["receipt"] is None and entry["chain_status"] is None
    def missing(tx):
        value = original(tx)
        return replace(value, events=[e for e in value.events if e["event"] != "BudgetFunded"]) if value else None
    monkeypatch.setattr(g, "get_receipt", missing)
    now = 10
    entry = next(e for e in ledger(client, view="public", limit=100).json()["activity"]["entries"] if e["tx_hash"] == funded["tx_hash"])
    assert entry["proof_status"] == "missing_event" and entry["chain_status"] is None


def test_chain_failure_has_no_database_balance_fallback(ledger_env):
    client, app, g = ledger_env
    g.rpc.fail = True
    response = ledger(client, view="public")
    assert response.status_code == 503 and "CHAIN_UNAVAILABLE" in response.text


def test_rpc_failure_during_pinned_block_lookup_is_sanitized(ledger_env, monkeypatch):
    client, app, g = ledger_env
    original = g._read_point
    def failing_after_point(building):
        point = original(building)
        g.rpc.fail = True
        return point
    monkeypatch.setattr(g, "_read_point", failing_after_point)
    response = ledger(client, view="public", to_block=g.rpc.head)
    assert response.status_code == 503 and "CHAIN_UNAVAILABLE" in response.text


def test_database_failure_does_not_disclose_exception_text(ledger_env, monkeypatch):
    from sqlalchemy.exc import OperationalError
    client, app, g = ledger_env
    class UnavailableSession:
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def scalars(self, *args): raise OperationalError("SELECT", {}, Exception("PRIVATE-DB-ERROR"))
    monkeypatch.setattr(app.state, "session_factory", UnavailableSession)
    response = ledger(client, view="public")
    assert response.status_code == 503 and "DATABASE_UNAVAILABLE" in response.text
    assert "PRIVATE-DB-ERROR" not in response.text


def test_fixed_block_window_pagination_and_read_only_jobs(ledger_env, db_factory):
    client, app, g = ledger_env
    funded = fund(client, app, g, 1, 40000)
    with db_factory() as s:
        job = s.get(ChainJob, UUID(funded["id"]))
        job.status = "SUBMITTED"
        s.commit()
        count = s.scalar(select(func.count()).select_from(AuditRecord))
    first = ledger(client, view="public", limit=1).json()["activity"]
    assert first["has_more"] and len(first["entries"]) == 1
    block = first["block_number"]
    second = ledger(client, view="public", limit=1, offset=1, to_block=block).json()["activity"]
    assert second["entries"][0]["entry_key"] != first["entries"][0]["entry_key"]
    assert second["block_number"] == block
    assert ledger(client, view="public", from_block=block+1).status_code == 422
    assert ledger(client, view="public", to_block=block+1).status_code == 422
    assert ledger(client, view="public", limit=101).status_code == 422
    with db_factory() as s:
        assert s.get(ChainJob, UUID(funded["id"])).status == "SUBMITTED"
        assert s.scalar(select(func.count()).select_from(AuditRecord)) == count


def test_actual_failed_receipt_is_distinct_from_precheck_rejection(ledger_env):
    client, app, g = ledger_env
    g.revert_once = "ForbiddenRole"
    reverted = action(client, app, "district", "fund_budget_approve", {"amount": 100000})
    rejected = action(client, app, "representative", "apply_for_support", {})
    page = ledger(client, view="public", limit=100).json()["activity"]
    chain = next(e for e in page["entries"] if e["tx_hash"] == reverted["tx_hash"])
    precheck = next(e for e in page["entries"] if e["job_status"] == "PRECHECK_FAILED")
    assert chain["proof_status"] == "reverted" and chain["receipt"]["status"] == 0 and chain["events"] == []
    assert chain["receipt"]["gas_used"] > 0
    assert precheck["source"] == "database" and precheck["tx_hash"] is None and precheck["proof_status"] == "database_only"


def test_chain_events_without_backend_jobs_are_identified_as_chain_observations(ledger_env, monkeypatch):
    client, app, g = ledger_env
    now = 0
    monkeypatch.setattr(ledger_module, "monotonic", lambda: now)
    encoded, tx_hash = b"external".ljust(32, b"\0"), Web3.to_hex(Web3.keccak(text="external"))
    start = len(g.rpc.logs)
    g.rpc.perform("submit_settlement", (encoded, 93120), g.registry.roles["platform"], commit=True, label="external")
    g.rpc.mine()
    logs = g.rpc.logs[start:]
    g.rpc.receipts[tx_hash] = dict(status="0x1", blockNumber=hex(g.rpc.head), blockHash=g.rpc.block_hash(g.rpc.head),
        transactionHash=tx_hash, transactionIndex="0x0", gasUsed="0x5208", cumulativeGasUsed="0x5208", logs=logs)
    response = ledger(client, view="public")
    assert response.status_code == 200, response.text
    entry = next(e for e in response.json()["activity"]["entries"] if e["tx_hash"] == tx_hash)
    assert entry["source"] == "chain" and entry["job_id"] is None and entry["job_status"] is None
    assert entry["chain_status"] == "Submitted" and entry["effect"] == "none"
    assert entry["amount"] == 93120
    # A provider missing the receipt cannot turn known canonical chain logs into
    # database evidence: this external transaction has no database Job at all.
    g.hidden_receipt = True
    now = 10
    partial = next(e for e in ledger(client, view="public").json()["activity"]["entries"] if e["tx_hash"] == tx_hash)
    assert partial["source"] == "chain" and partial["proof_status"] == "missing_receipt"
    assert partial["chain_status"] is None


def test_missing_atomic_payment_leg_is_not_confirmed_by_database_status(ledger_env, monkeypatch):
    client, app, g = ledger_env
    activate(client, app, g)
    request = request_payment(client, app, g)
    ready(client, app, int(request["request_id"]))
    paid = action(client, app, "bankA", "execute_payment", {"request_id": int(request["request_id"])})
    original = g.get_receipt
    def missing_leg(tx):
        value = original(tx)
        return replace(value, events=[e for e in value.events if not (e["contract"] == "MockWholesaleCBDC" and e["event"] == "Transfer")]) if value else None
    monkeypatch.setattr(g, "get_receipt", missing_leg)
    entry = next(e for e in ledger(client, view="public", limit=100).json()["activity"]["entries"] if e["tx_hash"] == paid["tx_hash"])
    assert entry["job_status"] == "CONFIRMED" and entry["proof_status"] == "missing_event"
    assert entry["effect"] == "none" and entry["chain_status"] is None
