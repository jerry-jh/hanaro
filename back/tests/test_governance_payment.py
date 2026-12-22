import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from web3 import Web3

from app.models import AuditRecord, ChainJob
from tests.workflow_kit import action, activate, application, login, propose, ready, request_payment


@pytest.fixture
def workflow(db_factory, monkeypatch):
    app, gateway = application(db_factory, monkeypatch)
    with TestClient(app) as client:
        yield client, app, gateway


def exercise_success(client, app, gateway):
    proposal = activate(client, app, gateway)
    assert proposal["proposal_id"] == "1" and proposal["id"] != "1"
    request = request_payment(client, app, gateway, key="cleaning-once")
    assert request["request_id"] == "1" and request["id"] != "1"
    count = gateway.sign_count
    assert request_payment(client, app, gateway, key="cleaning-once")["id"] == request["id"]
    assert gateway.sign_count == count and len(gateway.rpc.state["requests"]) == 1
    assert client.get("/v1/buildings/building-1/requests/1").json()["chain_status"] == "AwaitingApproval"
    ready(client, app, 1)
    assert client.get("/v1/buildings/building-1/requests/1").json()["chain_status"] == "Ready"
    paid = action(client, app, "bankA", "execute_payment", {"request_id": 1}, key="execute-once")
    assert paid["status"] == "CONFIRMED" and paid["target_request_id"] == "1" and paid["request_id"] is None
    assert {e["contract"] for e in paid["events"] if e["event"] == "Transfer"} == {"MockDepositToken", "MockDepositTokenB", "MockWholesaleCBDC"}
    assert {e["event"] for e in paid["events"]} >= {"InterbankSettled", "PaymentExecuted"}
    count = gateway.sign_count
    assert action(client, app, "bankA", "execute_payment", {"request_id": 1}, key="execute-once")["id"] == paid["id"]
    assert gateway.sign_count == count
    login(app, "auditor")
    history = client.get("/v1/buildings/building-1/requests/1/history")
    assert history.status_code == 200, history.text
    data = history.json()
    assert data["state"]["chain_status"] == "Paid"
    assert {j["action"] for j in data["jobs"]} == {"request_payment", "confirm_service", "approve_payment", "execute_payment"}
    assert gateway.rpc.state["parking"] == 13120 and gateway.rpc.state["payee"] == 80000
    proposal_history = client.get("/v1/buildings/building-1/proposals/1/history").json()
    assert proposal_history["state"]["proposal"]["passed"] and proposal_history["state"]["active_policy_id"] == "1"
    assert len(proposal_history["jobs"]) == 9
    audit = client.get(paid["audit_url"]).json()["entries"]
    final = next(a for a in audit if a["outcome"] == "CONFIRMED")
    assert final["details"]["evidence"]["after"]["business_state"]["chain_status"] == "Paid"
    assert final["details"]["evidence"]["before"]["balances"]["parking_revenue"] == 93120
    assert final["details"]["evidence"]["after"]["balances"]["parking_revenue"] == 13120
    assert not final["details"]["evidence"]["transaction_isolation_proven"]


def test_full_governance_to_atomic_payment_api_flow(workflow):
    exercise_success(*workflow)


@pytest.mark.parametrize("yes,weights,expected", [(6, None, True), (4, None, False), (5, (1, 1, 1, 1, 1, 10, 10, 10), False)])
def test_headcount_and_weight_majorities_and_clock_boundary(workflow, yes, weights, expected):
    client, app, g = workflow
    if weights:
        g.rpc.state["weights"] = {g.registry.roles[f"owner{i}"].lower(): weight for i, weight in enumerate(weights, 1)}
        g.rpc.mine()
    created = propose(client, app, g)
    for i in range(1, 8): action(client, app, f"owner{i}", "vote", {"proposal_id": 1, "support": i <= yes})
    early = action(client, app, "operator", "close_proposal", {"proposal_id": 1})
    assert early["status"] == "PRECHECK_FAILED" and early["error_name"] == "VotingOpen"
    g.rpc.advance(g.rpc.state["proposals"][1]["deadline"])
    late_vote = action(client, app, "owner8", "vote", {"proposal_id": 1, "support": True})
    assert late_vote["error_name"] == "VotingClosed"
    closed = action(client, app, "operator", "close_proposal", {"proposal_id": 1})
    assert closed["status"] == "CONFIRMED" and closed["target_proposal_id"] == "1"
    state = client.get("/v1/buildings/building-1/proposals/1").json()
    assert state["proposal"]["passed"] == expected
    assert state["active_policy_id"] == ("1" if expected else None)
    assert action(client, app, "operator", "close_proposal", {"proposal_id": 1})["error_name"] == "ProposalClosed"


def assert_precheck(client, app, role, name, payload, reason):
    result = action(client, app, role, name, payload)
    assert result["status"] == "PRECHECK_FAILED" and result["error_name"] == reason
    assert result["tx_hash"] is None and result["nonce"] is None
    rows = client.get(result["audit_url"]).json()["entries"]
    denied = next(a for a in rows if a["outcome"] == "PRECHECK_FAILED")
    assert denied["tx_hash"] is None and denied["details"]["stage"] == "precheck"
    assert denied["details"]["evidence"]["balances_equal"] is True
    assert denied["details"]["evidence"]["after"]["demo_timestamp"] > 0
    return result


def test_denials_duplicates_and_current_policy_rechecks(workflow):
    client, app, g = workflow
    activate(client, app, g)
    assert_precheck(client, app, "owner1", "vote", {"proposal_id": 1, "support": True}, "ProposalClosed")
    rid = int(request_payment(client, app, g)["request_id"])
    assert_precheck(client, app, "bankA", "execute_payment", {"request_id": rid}, "ServiceIncomplete")
    assert_precheck(client, app, "owner1", "approve_payment", {"request_id": rid}, "ServiceIncomplete")
    action(client, app, "owner1", "confirm_service", {"request_id": rid})
    assert_precheck(client, app, "owner2", "confirm_service", {"request_id": rid}, "DuplicateServiceConfirmation")
    action(client, app, "owner1", "approve_payment", {"request_id": rid})
    assert_precheck(client, app, "owner1", "approve_payment", {"request_id": rid}, "DuplicateApproval")
    assert_precheck(client, app, "bankA", "execute_payment", {"request_id": rid}, "ApprovalsMissing")
    action(client, app, "owner2", "approve_payment", {"request_id": rid})
    # A newly activated policy changes the execution requirements of an old request.
    activate(client, app, g, required=3)
    assert_precheck(client, app, "bankA", "execute_payment", {"request_id": rid}, "ApprovalsMissing")
    action(client, app, "owner3", "approve_payment", {"request_id": rid})
    g.rpc.state["parking"] = 79999
    g.rpc.mine()
    assert_precheck(client, app, "bankA", "execute_payment", {"request_id": rid}, "InsufficientBalance")
    g.rpc.state["parking"] = 93120
    g.rpc.state["paid"][next(iter(g.rpc.state["proposals"][2]["rules"])), g.rpc.period_of(g.rpc.state)] = 1
    g.rpc.mine()
    assert_precheck(client, app, "bankA", "execute_payment", {"request_id": rid}, "MonthlyLimit")
    # The next demo month has its own allowance; the old request is not pinned to its creation month.
    g.rpc.advance(g.rpc.state["timestamp"] + 40*86400)
    assert action(client, app, "bankA", "execute_payment", {"request_id": rid})["status"] == "CONFIRMED"
    assert_precheck(client, app, "bankA", "execute_payment", {"request_id": rid}, "AlreadyPaid")


def test_unregistered_recipient_and_duplicate_vote(workflow):
    client, app, g = workflow
    propose(client, app, g)
    action(client, app, "owner1", "vote", {"proposal_id": 1, "support": True})
    assert_precheck(client, app, "owner1", "vote", {"proposal_id": 1, "support": False}, "DuplicateVote")
    for i in range(2, 8): action(client, app, f"owner{i}", "vote", {"proposal_id": 1, "support": True})
    g.rpc.advance(g.rpc.state["proposals"][1]["deadline"])
    action(client, app, "operator", "close_proposal", {"proposal_id": 1})
    assert_precheck(client, app, "representative", "request_payment", dict(amount=1, recipient="0x"+"9"*40, purpose=Web3.to_hex(next(iter(g.rpc.state["proposals"][1]["rules"]))), source=0), "UnregisteredRecipient")


def test_authorization_denial_and_unregistered_owner_audit(workflow):
    client, app, g = workflow
    login(app, "viewer")
    response = client.post("/v1/actions/propose_policy", headers={"Idempotency-Key": "deny"}, json={"building_id": "building-1", "payload": {}})
    assert response.status_code == 403
    row = client.get("/v1/buildings/building-1/audit").json()["entries"][0]
    assert row["job_id"] is None and row["tx_hash"] is None and row["details"]["demo_context"]["available"]
    propose(client, app, g)
    g.rpc.state["weights"].pop(g.registry.roles["owner8"].lower())
    g.rpc.mine()
    login(app, "owner8")
    created = client.post("/v1/actions/vote", headers={"Idempotency-Key": "unregistered"}, json={"building_id": "building-1", "payload": {"proposal_id": 1, "support": True}}).json()
    response = client.post(f"/v1/jobs/{created['id']}/dispatch")
    assert response.status_code == 503 and response.json()["error"]["code"] == "SIGNER_MISCONFIGURED"
    assert client.get(created["audit_url"]).json()["entries"][0]["details"]["demo_context"]["available"]


def test_revert_after_precheck_and_unknown_submission_recovery(workflow):
    client, app, g = workflow
    activate(client, app, g)
    request_payment(client, app, g)
    ready(client, app, 1)
    g.revert_once = "InsufficientWholesale"
    failed = action(client, app, "bankA", "execute_payment", {"request_id": 1})
    assert failed["status"] == "REVERTED" and failed["receipt_status"] == 0 and failed["tx_hash"]
    final = next(a for a in client.get(failed["audit_url"]).json()["entries"] if a["outcome"] == "REVERTED")
    assert final["details"]["evidence"]["balances_equal"] and final["details"]["stage"] == "receipt"
    assert client.get("/v1/buildings/building-1/requests/1").json()["chain_status"] == "Ready"
    g.timeout_once = True
    unknown = action(client, app, "bankA", "execute_payment", {"request_id": 1}, key="timeout")
    assert unknown["status"] == "SUBMISSION_UNKNOWN"
    count = g.sign_count
    retried = client.post(f"/v1/jobs/{unknown['id']}/dispatch").json()
    assert retried["status"] == "CONFIRMED" and retried["tx_hash"] == unknown["tx_hash"]
    assert retried["nonce"] == unknown["nonce"] and g.sign_count == count
    assert g.rpc.state["payee"] == 80000


def test_confirmation_id_and_history_visibility(workflow):
    client, app, g = workflow
    g.hidden_receipt = True
    pending = propose(client, app, g)
    assert pending["status"] == "SUBMITTED" and pending["proposal_id"] is None
    g.hidden_receipt = False
    confirmed = client.get(f"/v1/jobs/{pending['id']}").json()
    assert confirmed["status"] == "CONFIRMED" and confirmed["proposal_id"] == "1"
    login(app, "owner1")
    assert client.get(confirmed["audit_url"]).status_code == 404
    data = client.get("/v1/buildings/building-1/proposals/1/history").json()
    assert data["jobs"] == [] and data["state"]["proposal"]["proposal_id"] == "1"
    login(app, "auditor")
    data = client.get("/v1/buildings/building-1/proposals/1/history?limit=1").json()
    assert data["jobs"][0]["id"] == pending["id"] and not data["has_more"]
    g.rpc.fail = True
    # Persisted audit remains readable during RPC outage; chain state does not.
    assert client.get(confirmed["audit_url"]).status_code == 200
    assert client.get("/v1/buildings/building-1/proposals/1/history").status_code == 503


def test_all_eight_votes_allow_early_close_and_history_pagination(workflow):
    client, app, g = workflow
    propose(client, app, g)
    for i in range(1, 9): action(client, app, f"owner{i}", "vote", {"proposal_id": 1, "support": i <= 6})
    assert action(client, app, "operator", "close_proposal", {"proposal_id": 1})["status"] == "CONFIRMED"
    login(app, "auditor")
    first = client.get("/v1/buildings/building-1/proposals/1/history?limit=3").json()
    second = client.get("/v1/buildings/building-1/proposals/1/history?limit=3&offset=3").json()
    assert first["has_more"] and not {j["id"] for j in first["jobs"]}.intersection(j["id"] for j in second["jobs"])
    serialized = client.get("/v1/buildings/building-1/audit").text
    assert "synthetic-key-never-used" not in serialized and g.settings.transaction_encryption_key not in serialized


def test_current_recipient_policy_can_reject_previously_ready_request(workflow):
    client, app, g = workflow
    activate(client, app, g)
    request_payment(client, app, g)
    ready(client, app, 1)
    activate(client, app, g, recipient="0x" + "9"*40)
    assert_precheck(client, app, "bankA", "execute_payment", {"request_id": 1}, "UnregisteredRecipient")


def test_success_receipt_without_creation_event_is_not_accepted(workflow):
    client, app, g = workflow
    g.hidden_receipt = True
    created = propose(client, app, g)
    g.hidden_receipt = False
    g.rpc.receipts[created["tx_hash"]]["logs"] = []
    response = client.get(f"/v1/jobs/{created['id']}")
    assert response.status_code == 503
    with app.state.session_factory() as session:
        from uuid import UUID
        assert session.get(ChainJob, UUID(created["id"])).status == "SUBMITTED"


def test_optional_audit_rpc_failure_is_explicit_and_does_not_leak_provider_text(workflow, monkeypatch):
    client, app, g = workflow
    from app.chain import ChainUnavailable
    def unavailable(*args, **kwargs):
        raise ChainUnavailable("credential-bearing-provider-canary")
    monkeypatch.setattr(g, "business_snapshot", unavailable)
    result = propose(client, app, g)
    assert result["status"] == "CONFIRMED"
    response = client.get(result["audit_url"])
    assert "credential-bearing-provider-canary" not in response.text
    final = next(a for a in response.json()["entries"] if a["outcome"] == "CONFIRMED")
    assert final["details"]["evidence"]["balances_equal"] is None
    assert not final["details"]["evidence"]["after"]["available"]
