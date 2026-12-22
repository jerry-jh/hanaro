"""API workflows through ABI-encoded synthetic RPC; no EVM execution."""
from dataclasses import replace
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete
from web3 import Web3

from app.models import AuditRecord, ChainJob
from tests.support_kit import support_application
from tests.test_read_api import PURPOSE
from tests.workflow_kit import action, activate, login, ready


@pytest.fixture
def support_workflow(db_factory, monkeypatch):
    app, gateway = support_application(db_factory, monkeypatch)
    with TestClient(app) as client:
        yield client, app, gateway


def key(gateway, program=0, period=202611):
    return dict(building_wallet=gateway.registry.address_for("SettlementVault"), program=program, period=period)


def fund(client, app, gateway, program, amount):
    approval = action(client, app, "district", "fund_budget_approve", dict(amount=amount))
    return action(client, app, "district", "fund_budget", dict(program=program, amount=amount, approval_job_id=approval["id"]))


def enroll(client, app, gateway, spaces=5):
    activate(client, app, gateway, limit=200000)
    action(client, app, "representative", "apply_for_support", {})
    return action(client, app, "district", "enroll", dict(building_wallet=gateway.registry.address_for("SettlementVault"),
        spaces=spaces, start=1793458800, end=1796050799))  # Full November 2026, UTC+9.


def record(client, app, gateway, program=0, first=5, second=5, period=202611):
    return action(client, app, "platform", "submit_record", dict(**key(gateway, program, period), first=first, second=second,
        evidence_reference="demo-utilization-202611"))


def issue(client, app, gateway, program=0):
    record(client, app, gateway, program, 5 if program == 0 else 4, 5)
    approval = action(client, app, "district", "approve_claim", key(gateway, program))
    assert approval["status"] == "CONFIRMED"
    before = client.get(f"/v1/buildings/building-1/claims/{program}/202611").json()
    assert before["status"] == "Approved" and before["issued_amount"] == 0 and before["voucher_balance"] == 0
    return action(client, app, "bankA", "issue_claim", key(gateway, program))


def exercise_support(client, app, gateway):
    enroll(client, app, gateway)
    fund(client, app, gateway, 0, 100000)
    fund(client, app, gateway, 1, 40000)
    issue(client, app, gateway, 0)
    issued = issue(client, app, gateway, 1)
    assert issued["status"] == "CONFIRMED"
    before = client.get("/v1/buildings/building-1/support").json()
    assert [b["amount"] for b in before["balances"]] == [93120, 100000, 40000]
    assert [p["unallocated_budget"] for p in before["programs"]] == [0, 0]
    requested = action(client, app, "representative", "request_payment", dict(amount=120000,
        recipient=gateway.registry.roles["vendor"], purpose=Web3.to_hex(PURPOSE), source=1))
    rid = int(requested["request_id"])
    ready(client, app, rid)
    paid = action(client, app, "bankA", "execute_payment", {"request_id": rid})
    assert paid["status"] == "CONFIRMED"
    spent = next(e["args"] for e in paid["events"] if e["event"] == "GrantSpent")
    assert spent["operatingAmount"] == 100000 and spent["incentiveAmount"] == 20000
    assert gateway.rpc.state["vouchers"] == [0, 20000] and gateway.rpc.state["parking"] == 93120
    assert client.get(f"/v1/buildings/building-1/requests/{rid}").json()["chain_status"] == "Paid"
    expiry = gateway.rpc.state["expiry"][1]
    action(client, app, "operator", "advance_clock", {"next_timestamp": expiry+1})
    returned = action(client, app, "district", "return_expired", {k: v for k, v in key(gateway, 1).items() if k != "period"}, key="return-once")
    assert returned["status"] == "CONFIRMED" and gateway.rpc.state["returned"] == 20000
    assert gateway.rpc.state["vouchers"] == [0, 0]
    count = gateway.sign_count
    assert action(client, app, "district", "return_expired", {k: v for k, v in key(gateway, 1).items() if k != "period"}, key="return-once")["id"] == returned["id"]
    assert count == gateway.sign_count
    login(app, "auditor")
    history = client.get("/v1/buildings/building-1/claims/1/202611/history")
    assert history.status_code == 200, history.text
    assert history.json()["state"]["status"] == "Issued"  # Issued remains issued after spending/returning.
    assert {j["action"] for j in history.json()["jobs"]} == {"submit_record", "approve_claim", "issue_claim"}
    audit = client.get(returned["audit_url"]).json()["entries"]
    receipt = next(a for a in audit if a["outcome"] == "CONFIRMED")
    assert receipt["details"]["evidence"]["before"]["balances"]["incentive_voucher"] == 20000
    assert receipt["details"]["evidence"]["after"]["balances"]["incentive_voucher"] == 0
    assert receipt["details"]["support_verification"]["event"]["args"]["amount"] == 20000
    return returned


def test_full_support_to_voucher_payment_and_expiry(support_workflow):
    exercise_support(*support_workflow)


@pytest.mark.parametrize("scenario", ["prepared", "missing_receipt", "other_network"])
def test_camera_prepared_claim_dependencies(support_workflow, db_factory, scenario):
    client, app, gateway = support_workflow
    enroll(client, app, gateway)
    funding = fund(client, app, gateway, 1, 200_000)
    submission = record(client, app, gateway, 1, 4, 5)
    assert funding["status"] == submission["status"] == "CONFIRMED"
    # Keep the mined transactions. The setup tool did not use API jobs.
    ids = [UUID(job["id"]) for job in (funding, submission)]
    with db_factory.begin() as session:
        session.execute(delete(AuditRecord).where(AuditRecord.job_id.in_(ids)))
        session.execute(delete(ChainJob).where(ChainJob.id.in_(ids)))
    if scenario != "other_network":
        gateway.registry = replace(gateway.registry, network="anvil-live-s2")
    if scenario == "missing_receipt":
        gateway.rpc.receipts.pop(submission["tx_hash"])

    approved = action(client, app, "district", "approve_claim", key(gateway, 1))
    if scenario != "prepared":
        assert approved["status"] == "PRECHECK_FAILED" and approved["tx_hash"] is None
        assert approved["error_code"] == "SUPPORT_PREREQUISITE_NOT_CONFIRMED"
        return

    assert approved["status"] == "CONFIRMED"
    issued = action(client, app, "bankA", "issue_claim", key(gateway, 1))
    assert issued["status"] == "CONFIRMED"
    assert gateway.rpc.state["vouchers"] == [0, 40_000]
    login(app, "auditor")
    for job, prerequisite, receipt in ((approved, "submit_record", submission), (issued, "fund_budget", funding)):
        audits = client.get(job["audit_url"]).json()["entries"]
        dependencies = next(audit for audit in audits if audit["outcome"] == "SIGNED")["details"]["support_dependencies"]
        assert {"action": prerequisite, "tx_hash": receipt["tx_hash"]} in dependencies


@pytest.mark.parametrize("program,spaces,first,second,review,reason,error", [
    (0, 5, 5, 3, "hold_claim", "CAPACITY_REDUCED", "MinimumOpenSpacesNotMet"),
    (1, 10, 6, 10, "reject_claim", "USAGE_BELOW_THRESHOLD", "UsageBelowThreshold"),
])
def test_explicit_hold_and_reject(support_workflow, program, spaces, first, second, review, reason, error):
    client, app, g = support_workflow
    enroll(client, app, g, spaces)
    record(client, app, g, program, first, second)
    refused = action(client, app, "district", "approve_claim", key(g, program))
    assert refused["status"] == "PRECHECK_FAILED" and refused["tx_hash"] is None
    assert refused["error_name"] == error
    assert client.get(f"/v1/buildings/building-1/claims/{program}/202611").json()["status"] == "Recorded"
    reviewed = action(client, app, "district", review, dict(**key(g, program), reason=Web3.to_hex(reason.encode().ljust(32, b"\0"))))
    assert reviewed["status"] == "CONFIRMED"
    state = client.get(f"/v1/buildings/building-1/claims/{program}/202611").json()
    assert state["status"] == ("Held" if review == "hold_claim" else "Rejected") and state["reason_code"] == reason
    assert state["voucher_balance"] == 0


def test_funding_requires_confirmed_unique_approval_and_exact_allowance(support_workflow):
    client, app, g = support_workflow
    login(app, "district")
    body = dict(building_id="building-1", payload=dict(program=0, amount=100000))
    assert client.post("/v1/actions/fund_budget", headers={"Idempotency-Key": "missing"}, json=body).status_code == 409
    g.hidden_receipt = True
    approval = action(client, app, "district", "fund_budget_approve", {"amount": 100000})
    assert approval["status"] == "SUBMITTED"
    body["payload"]["approval_job_id"] = approval["id"]
    assert client.post("/v1/actions/fund_budget", headers={"Idempotency-Key": "pending"}, json=body).status_code == 409
    g.hidden_receipt = False
    assert client.get(f"/v1/jobs/{approval['id']}").json()["status"] == "CONFIRMED"
    funded = action(client, app, "district", "fund_budget", body["payload"], key="fund-once")
    assert funded["status"] == "CONFIRMED"
    assert client.post("/v1/actions/fund_budget", headers={"Idempotency-Key": "fund-once"}, json=body).json()["id"] == funded["id"]
    body["payload"]["program"] = 1
    conflict = client.post("/v1/actions/fund_budget", headers={"Idempotency-Key": "second-program"}, json=body)
    assert conflict.status_code == 409 and "BUDGET_APPROVAL_ALREADY_RESERVED" in conflict.text


@pytest.mark.parametrize("action_name,role,payload", [
    ("enroll", "district", dict(spaces=5, start=0, end=1796050799)),
    ("submit_record", "platform", dict(program=0, period=202611, first=5, second=5)),
    ("approve_claim", "district", dict(program=0, period=202611)),
    ("issue_claim", "bankA", dict(program=0, period=202611)),
])
def test_missing_predecessor_is_unsigned_rejection(support_workflow, action_name, role, payload):
    client, app, g = support_workflow
    result = action(client, app, role, action_name, dict(building_wallet=g.registry.address_for("SettlementVault"), **payload))
    assert result["status"] == "PRECHECK_FAILED" and result["tx_hash"] is None and g.sign_count == 0


def test_support_policy_scope_and_roles(support_workflow):
    client, app, g = support_workflow
    result = action(client, app, "representative", "apply_for_support", {})
    assert result["status"] == "PRECHECK_FAILED"
    login(app, "owner1")
    assert client.post("/v1/actions/approve_claim", headers={"Idempotency-Key": "unauthorized"}, json=dict(building_id="building-1", payload=key(g))).status_code == 403
    login(app, "district")
    assert client.post("/v1/actions/enroll", headers={"Idempotency-Key": "wrong-wallet"}, json=dict(building_id="building-1", payload=dict(building_wallet="0x"+"1"*40, spaces=5, start=0, end=1796050799))).status_code == 403


@pytest.mark.parametrize("case", ["duplicate_record", "future_period", "insufficient_budget", "duplicate_issue", "expired_issue"])
def test_claim_failure_paths(support_workflow, case):
    client, app, g = support_workflow
    enroll(client, app, g)
    if case == "future_period":
        result = record(client, app, g, period=202701)
    else:
        record(client, app, g)
        if case == "duplicate_record": result = record(client, app, g)
        else:
            fund(client, app, g, 0, 1 if case == "insufficient_budget" else 100000)
            action(client, app, "district", "approve_claim", key(g))
            if case == "duplicate_issue": action(client, app, "bankA", "issue_claim", key(g))
            if case == "expired_issue": g.rpc.advance(g.rpc.state["expiry"][0]+1)
            result = action(client, app, "bankA", "issue_claim", key(g))
    assert result["status"] == "PRECHECK_FAILED" and result["tx_hash"] is None


def test_return_budget_is_not_assigned_voucher_return(support_workflow):
    client, app, g = support_workflow
    funded = fund(client, app, g, 1, 20000)
    assert funded["status"] == "CONFIRMED" and g.rpc.state["vouchers"] == [0, 0]
    g.rpc.advance(g.rpc.state["expiry"][1])
    boundary = action(client, app, "operator", "return_budget_expired", {"program": 1})
    assert boundary["status"] == "PRECHECK_FAILED"
    g.rpc.advance(g.rpc.state["expiry"][1]+1)
    returned = action(client, app, "operator", "return_budget_expired", {"program": 1})
    assert returned["status"] == "CONFIRMED" and g.rpc.state["budget_returned"] == [0, 20000]
    assert g.rpc.state["voucher_returned"] == [0, 0]
    duplicate = action(client, app, "operator", "return_budget_expired", {"program": 1})
    assert duplicate["status"] == "PRECHECK_FAILED"


@pytest.mark.parametrize("failure", ["timeout", "revert"])
def test_submission_failures_keep_hash_and_nonce(support_workflow, db_factory, failure):
    client, app, g = support_workflow
    if failure == "timeout": g.timeout_once = True
    else: g.revert_once = "ForbiddenRole"
    result = action(client, app, "district", "fund_budget_approve", {"amount": 100000}, key="recover")
    assert result["status"] == ("SUBMISSION_UNKNOWN" if failure == "timeout" else "REVERTED")
    assert result["tx_hash"] and g.rpc.state["budgets"] == [0, 0]
    if failure == "timeout":
        retry = client.post(f"/v1/jobs/{result['id']}/dispatch").json()
        assert retry["status"] == "CONFIRMED" and retry["tx_hash"] == result["tx_hash"] and g.sign_count == 1
    with db_factory() as s:
        job = s.get(ChainJob, UUID(result["id"]))
        assert job.signed_tx_ciphertext and b"phase4-test-only:" not in job.signed_tx_ciphertext


def test_history_privacy_and_pagination(support_workflow):
    client, app, g = support_workflow
    fund(client, app, g, 0, 100000)
    login(app, "owner1")
    assert client.get("/v1/buildings/building-1/support/history").json()["jobs"] == []
    login(app, "auditor")
    page = client.get("/v1/buildings/building-1/support/history?limit=1").json()
    assert page["has_more"] and len(page["jobs"]) == 1
    assert client.get("/v1/buildings/building-1/claims/0/202613/history").status_code == 422


@pytest.mark.parametrize("case,error", [("scope", "ScopeNotAllowed"), ("approvals", "ApprovalsMissing"),
    ("service", "ServiceIncomplete"), ("expired", "GrantExpired"), ("balance", "InsufficientGrantBalance")])
def test_voucher_execution_rechecks_conditions_and_preserves_balances(support_workflow, case, error):
    client, app, g = support_workflow
    enroll(client, app, g)
    fund(client, app, g, 0, 100000)
    issue(client, app, g)
    request = action(client, app, "representative", "request_payment", dict(amount=80000,
        recipient=g.registry.roles["vendor"], purpose=Web3.to_hex(PURPOSE), source=1))
    if case not in {"service", "approvals"}: ready(client, app, 1)
    if case == "approvals": action(client, app, "owner1", "confirm_service", {"request_id": 1})
    if case == "scope":
        # Different deployment fixture program restrictions, not a new contract setter.
        g.rpc.state["scopes"] = [set(), set()]; g.rpc.mine()
    if case == "expired": g.rpc.advance(g.rpc.state["expiry"][0]+1)
    if case == "balance":
        # Spend existing vouchers via the same payment path; never fake a DB balance.
        action(client, app, "bankA", "execute_payment", {"request_id": 1})
        second = action(client, app, "representative", "request_payment", dict(amount=10000,
            recipient=g.registry.roles["vendor"], purpose=Web3.to_hex(PURPOSE), source=1))
        ready(client, app, 2)
        # Another legitimate payment consumes the remaining vouchers first.
        third = action(client, app, "representative", "request_payment", dict(amount=20000,
            recipient=g.registry.roles["vendor"], purpose=Web3.to_hex(PURPOSE), source=1))
        ready(client, app, 3)
        action(client, app, "bankA", "execute_payment", {"request_id": 3})
    before = (list(g.rpc.state["vouchers"]), g.rpc.state["reserve"], g.rpc.state["payee"])
    refused = action(client, app, "bankA", "execute_payment", {"request_id": 2 if case == "balance" else 1})
    assert refused["status"] == "PRECHECK_FAILED" and refused["error_name"] == error
    assert refused["tx_hash"] is None
    assert before == (g.rpc.state["vouchers"], g.rpc.state["reserve"], g.rpc.state["payee"])
    audit = client.get(refused["audit_url"]).json()["entries"]
    denial = next(a for a in audit if a["outcome"] == "PRECHECK_FAILED")
    assert denial["details"]["evidence"]["balances_equal"] is True


def test_issue_without_budget_and_duplicate_enrollment(support_workflow):
    client, app, g = support_workflow
    enroll(client, app, g)
    duplicate = action(client, app, "district", "enroll", dict(building_wallet=g.registry.address_for("SettlementVault"), spaces=5, start=1793458800, end=1796050799))
    assert duplicate["error_name"] == "AlreadyEnrolled"
    record(client, app, g)
    action(client, app, "district", "approve_claim", key(g))
    issue_result = action(client, app, "bankA", "issue_claim", key(g))
    assert issue_result["status"] == "PRECHECK_FAILED" and issue_result["tx_hash"] is None
    assert g.rpc.state["vouchers"] == [0, 0]


def test_changed_allowance_and_forged_dependency_receipt(support_workflow):
    client, app, g = support_workflow
    approval = action(client, app, "district", "fund_budget_approve", {"amount": 100000})
    action(client, app, "district", "fund_budget_approve", {"amount": 40000})
    rejected = action(client, app, "district", "fund_budget", dict(program=0, amount=100000, approval_job_id=approval["id"]))
    assert rejected["status"] == "PRECHECK_FAILED" and rejected["error_code"] == "ExactAllowanceRequired"
    approval = action(client, app, "district", "fund_budget_approve", {"amount": 100000})
    login(app, "district")
    created = client.post("/v1/actions/fund_budget", headers={"Idempotency-Key": "bad-proof"}, json=dict(building_id="building-1",
        payload=dict(program=0, amount=100000, approval_job_id=approval["id"]))).json()
    g.rpc.receipts[approval["tx_hash"]]["logs"] = []
    result = client.post(f"/v1/jobs/{created['id']}/dispatch")
    assert result.status_code == 503
    assert g.rpc.state["budgets"] == [0, 0]


def test_funding_timeout_replays_identical_signed_transaction(support_workflow):
    client, app, g = support_workflow
    approval = action(client, app, "district", "fund_budget_approve", {"amount": 100000})
    g.timeout_once = True
    funded = action(client, app, "district", "fund_budget", dict(program=0, amount=100000, approval_job_id=approval["id"]))
    assert funded["status"] == "SUBMISSION_UNKNOWN" and g.rpc.state["budgets"] == [0, 0]
    count = g.sign_count
    retried = client.post(f"/v1/jobs/{funded['id']}/dispatch").json()
    assert retried["status"] == "CONFIRMED" and retried["tx_hash"] == funded["tx_hash"]
    assert retried["nonce"] == funded["nonce"] and g.sign_count == count and g.rpc.state["budgets"] == [100000, 0]


def test_assigned_voucher_return_expiry_boundary_and_roles(support_workflow):
    client, app, g = support_workflow
    enroll(client, app, g)
    fund(client, app, g, 1, 40000)
    issue(client, app, g, 1)
    payload = dict(building_wallet=g.registry.address_for("SettlementVault"), program=1)
    login(app, "owner1")
    assert client.post("/v1/actions/return_expired", headers={"Idempotency-Key": "resident-return"},
        json=dict(building_id="building-1", payload=payload)).status_code == 403
    g.rpc.advance(g.rpc.state["expiry"][1])
    before = action(client, app, "operator", "return_expired", payload)
    assert before["status"] == "PRECHECK_FAILED" and before["error_name"] == "NotExpired"
    g.rpc.advance(g.rpc.state["expiry"][1]+1)
    assert action(client, app, "operator", "return_expired", payload)["status"] == "CONFIRMED"
    duplicate = action(client, app, "operator", "return_expired", payload)
    assert duplicate["status"] == "PRECHECK_FAILED" and duplicate["error_name"] == "EmptyGrantBalance"
    after = action(client, app, "representative", "request_payment", dict(amount=1,
        recipient=g.registry.roles["vendor"], purpose=Web3.to_hex(PURPOSE), source=1))
    assert after["status"] == "PRECHECK_FAILED" and after["error_name"] == "GrantExpired"


def test_openapi_exposes_compatible_support_contract(support_workflow):
    client, app, g = support_workflow
    schema = client.get("/openapi.json").json()
    assert "/v1/buildings/{building_id}/support/history" in schema["paths"]
    assert "/v1/buildings/{building_id}/claims/{program}/{period}/history" in schema["paths"]
    properties = schema["components"]["schemas"]["JobResponse"]["properties"]
    assert {"id", "request_id", "claim_id", "claim_period", "approval_job_id"} <= properties.keys()


def test_success_receipt_with_inconsistent_claim_getter_is_not_confirmed(support_workflow, db_factory, monkeypatch):
    client, app, g = support_workflow
    enroll(client, app, g)
    fund(client, app, g, 0, 100000)
    record(client, app, g)
    action(client, app, "district", "approve_claim", key(g))
    original = g.rpc.value
    def inconsistent(contract, name, args):
        value = original(contract, name, args)
        if contract == "GrantIssuer" and name == "getClaim" and value[3] == 5:
            return (*value[:3], 4, value[4])
        return value
    monkeypatch.setattr(g.rpc, "value", inconsistent)
    login(app, "bankA")
    created = client.post("/v1/actions/issue_claim", headers={"Idempotency-Key": "inconsistent"},
        json=dict(building_id="building-1", payload=key(g))).json()
    response = client.post(f"/v1/jobs/{created['id']}/dispatch")
    assert response.status_code == 503
    count = g.sign_count
    with db_factory() as s:
        assert s.get(ChainJob, UUID(created["id"])).status == "SUBMITTED"
    monkeypatch.setattr(g.rpc, "value", original)
    assert client.get(f"/v1/jobs/{created['id']}").json()["status"] == "CONFIRMED"
    assert g.sign_count == count
