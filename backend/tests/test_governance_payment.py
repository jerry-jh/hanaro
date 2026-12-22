from copy import deepcopy

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from web3 import Web3

from app.chain import ChainUnavailable
from app.models import AuditRecord, ChainJob
from tests.test_read_api import PURPOSE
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


def assert_precheck(client, app, role, name, payload, reason, *, key=None):
    result = action(client, app, role, name, payload, key=key)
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


@pytest.mark.parametrize("flags,reason,amount", [
    pytest.param({"allow_recipient_revert": True}, "UnregisteredRecipient", 40_000, id="allow-recipient"),
    pytest.param({}, "UnregisteredRecipient", 40_000, id="default-recipient"),
    pytest.param({"allow_recipient_revert": True}, "MonthlyLimit", 80_001, id="recipient-flag-monthly-limit"),
])
def test_payment_request_recipient_refusal_submission(workflow, monkeypatch, flags, reason, amount):
    client, app, gateway = workflow
    activate(client, app, gateway)
    recipient = "0x" + "9" * 40 if reason == "UnregisteredRecipient" else gateway.registry.roles["vendor"]
    source = int(reason == "UnregisteredRecipient")
    payload = dict(amount=amount, recipient=recipient, purpose=Web3.to_hex(PURPOSE), source=source, **flags)
    before = deepcopy(gateway.rpc.state)
    count = gateway.sign_count

    if not flags or reason != "UnregisteredRecipient":
        denied = assert_precheck(client, app, "representative", "request_payment", payload, reason, key="request-denied")
        assert denied["error_code"] == ("MONTHLY_LIMIT" if flags else "UNREGISTERED_RECIPIENT")
        assert denied["receipt_status"] is None and gateway.sign_count == count
        if not flags:
            explicit = action(client, app, "representative", "request_payment",
                              {**payload, "allow_recipient_revert": False}, key="request-denied")
            assert explicit["id"] == denied["id"]
        assert gateway.rpc.state == before
        return

    sign = gateway.sign_action

    def sign_action(job, **kwargs):
        assert kwargs["gas_limit_override"] == 500_000
        return sign(job, **kwargs)

    monkeypatch.setattr(gateway, "sign_action", sign_action)
    gateway.revert_once = reason
    denied = action(client, app, "representative", "request_payment", payload, key="recipient-denied")
    assert gateway.sign_count == count + 1
    assert denied["status"] == "REVERTED" and denied["receipt_status"] == 0
    assert denied["error_code"] == "UNREGISTERED_RECIPIENT"
    assert denied["tx_hash"] and denied["block_number"] and denied["request_id"] is None
    assert gateway.rpc.state == before


def test_payment_request_refusal_history_is_scoped_to_the_current_deployment(workflow, db_factory):
    client, app, gateway = workflow
    reason = "UNREGISTERED_RECIPIENT"
    selector = bytes(Web3.keccak(text="UnregisteredRecipient()")[:4])
    payload = dict(amount=40_000, recipient="0x" + "9" * 40, purpose=Web3.to_hex(PURPOSE), source=1,
                   allow_recipient_revert=True)
    block = gateway.rpc.head
    current = dict(building_id="building-1", user_id="user-representative", actor_role="representative",
                   action="request_payment", contract_name="SettlementVault", function_name="requestPayment",
                   request_digest=bytes(32), chain_id=gateway.settings.chain_id, request_payload=payload,
                   contract_address=gateway.registry.wallet_for_building("building-1"), status="REVERTED",
                   receipt_status=0, error_code=reason, precheck_selector=selector, block_number=block,
                   block_hash=bytes.fromhex(gateway.rpc.block_hash(block)[2:]))
    with db_factory() as session:
        for index, overrides in enumerate(({}, {"contract_address": "0x" + "8" * 40},
                                           {"precheck_selector": bytes(4)})):
            session.add(ChainJob(**(current | overrides), idempotency_key=f"history-{index}", tx_hash=bytes([index + 1]) * 32))
        session.commit()
    login(app, "bankA")
    response = client.get("/v1/buildings/building-1/requests")
    assert response.status_code == 200, response.text
    assert response.json()["items"] == []
    assert response.json()["request_refusals"] == [dict(
        tx_hash="0x" + "01" * 32, block=block, block_timestamp=gateway.rpc.block_timestamp(block),
        reason_code=reason, amount=payload["amount"], recipient=payload["recipient"], purpose=payload["purpose"],
        payment_source=payload["source"],
    )]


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


@pytest.mark.parametrize("mode", ["default", "allow", "other_reason"])
def test_payment_approval_refusal_and_execute_again(workflow, monkeypatch, mode):
    client, app, gateway = workflow
    activate(client, app, gateway)
    request_payment(client, app, gateway)
    if mode != "other_reason":
        action(client, app, "owner1", "confirm_service", {"request_id": 1})
        action(client, app, "owner1", "approve_payment", {"request_id": 1})
    payload = {"request_id": 1}
    if mode != "default":
        payload["allow_approval_revert"] = True
    count = gateway.sign_count
    if mode != "allow":
        denied = assert_precheck(client, app, "bankA", "execute_payment", payload,
                                 "ApprovalsMissing" if mode == "default" else "ServiceIncomplete",
                                 key="unchanged-precheck")
        assert denied["receipt_status"] is None and gateway.sign_count == count
        if mode == "default":
            explicit = action(client, app, "bankA", "execute_payment", {**payload, "allow_approval_revert": False},
                              key="unchanged-precheck")
            assert explicit["id"] == denied["id"] and explicit["tx_hash"] is None
        return

    sign = gateway.sign_action

    def sign_action(job, **kwargs):
        assert kwargs["gas_limit_override"] == 500_000
        return sign(job, **kwargs)

    gateway.revert_once = "ApprovalsMissing"
    with monkeypatch.context() as patch:
        patch.setattr(gateway, "sign_action", sign_action)
        denied = action(client, app, "bankA", "execute_payment", payload, key="approval-denied")
    assert gateway.sign_count == count + 1
    assert denied["status"] == "REVERTED" and denied["receipt_status"] == 0
    assert denied["error_code"] == "APPROVALS_MISSING" and denied["block_number"]
    assert denied["error_selector"] == Web3.to_hex(Web3.keccak(text="ApprovalsMissing()")[:4])
    signed = next(row for row in client.get(denied["audit_url"]).json()["entries"] if row["outcome"] == "SIGNED")
    assert signed["reason_code"] == "APPROVAL_REFUSAL_SUBMISSION"
    failed_attempt = dict(tx_hash=denied["tx_hash"], block=denied["block_number"],
                          result="reverted", reason_code="APPROVALS_MISSING",
                          block_timestamp=gateway.rpc.block_timestamp(denied["block_number"]),
                          approval_count=1, approvals_required=2, funded_programs=None)
    path = "/v1/buildings/building-1/requests"
    unpaid = client.get(f"{path}/1").json()
    assert unpaid["paid"] is False and unpaid["execution_attempts"] == [failed_attempt]
    assert gateway.rpc.state["parking"] == 93_120 and gateway.rpc.state["payee"] == 0
    assert action(client, app, "bankA", "execute_payment", payload, key="approval-denied")["id"] == denied["id"]
    action(client, app, "owner2", "approve_payment", {"request_id": 1})
    paid = action(client, app, "bankA", "execute_payment", {"request_id": 1}, key="after-approval")
    assert paid["status"] == "CONFIRMED" and paid["id"] != denied["id"]
    attempts = [failed_attempt, dict(tx_hash=paid["tx_hash"], block=paid["block_number"],
                                      result="succeeded", reason_code=None,
                                      block_timestamp=gateway.rpc.block_timestamp(paid["block_number"]),
                                      approval_count=2, approvals_required=2, funded_programs=None)]
    activate(client, app, gateway, required=3)
    current = client.get(f"{path}/1").json()
    assert current["approvals_required"] == 3 and current["execution_attempts"] == attempts
    directory = client.get(path)
    assert directory.status_code == 200, directory.text
    item, = directory.json()["items"]
    assert item["execution_attempts"] == attempts

    read_call = gateway._read_call

    def read_without_old_state(point, *call):
        if point.block_number == denied["block_number"]:
            raise ChainUnavailable("historical state unavailable")
        return read_call(point, *call)

    monkeypatch.setattr(gateway, "_read_call", read_without_old_state)
    old_attempt, new_attempt = client.get(f"{path}/1").json()["execution_attempts"]
    assert old_attempt == dict(failed_attempt, approval_count=None, approvals_required=None)
    assert new_attempt == attempts[1]


@pytest.mark.parametrize("flags,reason,code", [
    pytest.param({"allow_scope_revert": True}, "ScopeNotAllowed", "SCOPE_NOT_ALLOWED", id="allow-scope"),
    pytest.param({}, "ScopeNotAllowed", "SCOPE_NOT_ALLOWED", id="default-scope"),
    pytest.param({"allow_scope_revert": True}, "ApprovalsMissing", "APPROVALS_MISSING", id="scope-flag-approval"),
    pytest.param({"allow_approval_revert": True}, "ScopeNotAllowed", "SCOPE_NOT_ALLOWED", id="approval-flag-scope"),
    pytest.param({"allow_scope_revert": True}, "ServiceIncomplete", "SERVICE_INCOMPLETE", id="scope-flag-service"),
])
def test_payment_scope_refusal_and_attempt_history(workflow, monkeypatch, flags, reason, code):
    client, app, gateway = workflow
    activate(client, app, gateway)
    request = action(client, app, "representative", "request_payment", {
        "amount": 40000, "recipient": gateway.registry.roles["vendor"], "purpose": Web3.to_hex(PURPOSE), "source": 1,
    })
    rid = int(request["request_id"])
    if reason == "ScopeNotAllowed":
        ready(client, app, rid)
        perform = gateway.rpc.perform

        def perform_with_scope_mismatch(name, args, signer, **kwargs):
            if name == "execute_payment":
                gateway.rpc.fail_with("ScopeNotAllowed")
            return perform(name, args, signer, **kwargs)

        monkeypatch.setattr(gateway.rpc, "perform", perform_with_scope_mismatch)
    elif reason == "ApprovalsMissing":
        action(client, app, "owner1", "confirm_service", {"request_id": rid})
        action(client, app, "owner1", "approve_payment", {"request_id": rid})

    payload = {"request_id": rid, **flags}
    count = gateway.sign_count
    if reason != "ScopeNotAllowed" or not flags.get("allow_scope_revert"):
        denied = assert_precheck(client, app, "bankA", "execute_payment", payload, reason)
        assert denied["error_code"] == code and denied["receipt_status"] is None
        assert gateway.sign_count == count
        return

    sign = gateway.sign_action
    value = gateway.rpc.value
    gateway.rpc.state["grant_balances"] = {0: 40_000, 1: 40_000}
    first_expiry = gateway.rpc.state["timestamp"] - 1
    second_expiry = gateway.rpc.state["timestamp"] + 86_400

    def value_with_historical_grants(contract, name, args):
        if contract == "GrantIssuer" and name == "grantBalance":
            return gateway.rpc.current["grant_balances"][args[1]]
        if contract == "GrantIssuer" and name == "expiry":
            return (first_expiry, second_expiry)[args[0]]
        return value(contract, name, args)

    def sign_action(job, **kwargs):
        assert kwargs["gas_limit_override"] == 500_000
        return sign(job, **kwargs)

    monkeypatch.setattr(gateway.rpc, "value", value_with_historical_grants)
    gateway.rpc.mine()
    with monkeypatch.context() as patch:
        patch.setattr(gateway, "sign_action", sign_action)
        gateway.revert_once = "ScopeNotAllowed"
        denied = action(client, app, "bankA", "execute_payment", payload)
    assert gateway.sign_count == count + 1
    assert denied["status"] == "REVERTED" and denied["receipt_status"] == 0
    assert denied["error_code"] == code and denied["error_selector"] == "0x0c61d685"
    assert denied["tx_hash"] and denied["block_number"]
    audit = client.get(denied["audit_url"]).json()["entries"]
    signed = next(row for row in audit if row["outcome"] == "SIGNED")
    assert signed["reason_code"] == "SCOPE_REFUSAL_SUBMISSION"
    reverted = next(row for row in audit if row["outcome"] == "REVERTED")
    assert reverted["details"]["evidence"]["balances_equal"] is True

    path = "/v1/buildings/building-1/requests"
    unpaid = client.get(f"{path}/{rid}").json()
    assert unpaid["paid"] is False and unpaid["chain_status"] == "Ready"
    attempt = dict(tx_hash=denied["tx_hash"], block=denied["block_number"], result="reverted", reason_code=code,
                   block_timestamp=gateway.rpc.block_timestamp(denied["block_number"]),
                   approval_count=2, approvals_required=2, funded_programs=[1])
    gateway.rpc.state["grant_balances"][1] = 0
    gateway.rpc.mine()
    activate(client, app, gateway, required=3)
    current = client.get(f"{path}/{rid}").json()
    assert current["approvals_required"] == 3 and current["execution_attempts"] == [attempt]
    item, = client.get(path).json()["items"]
    assert item["execution_attempts"] == [attempt]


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
