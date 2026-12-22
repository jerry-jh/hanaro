"""Support workflow evidence; balances and decisions remain authoritative on chain."""
from __future__ import annotations

from uuid import UUID

from sqlalchemy import func, select
from web3 import Web3

from app.chain import ChainMisconfigured, PrecheckFailed, ReadPoint
from app.models import ChainJob
from app.operations import read_snapshot

SUPPORT_ACTIONS = frozenset({"fund_budget_approve", "fund_budget", "apply_for_support", "enroll",
    "submit_record", "approve_claim", "hold_claim", "reject_claim", "issue_claim",
    "return_expired", "return_budget_expired"})
CLAIM_ACTIONS = frozenset({"submit_record", "approve_claim", "hold_claim", "reject_claim", "issue_claim"})
CAMERA_DEPLOYMENTS = frozenset({"anvil-live-s2", "giwa-sepolia-live-s2"})


def claim_key(wallet: str, program: int, period: int) -> str:
    return f"{wallet.lower()}:{program}:{period}"


def funding_approval(session, payload, *, building_id, user_id, chain_id, registry):
    """Lock the one-use approval before reserving it in a funding Job's JSON."""
    value = payload.get("approval_job_id")
    if value is None:
        raise PrecheckFailed(code="BUDGET_APPROVAL_JOB_REQUIRED")
    approval = session.scalar(select(ChainJob).where(ChainJob.id == UUID(value)).with_for_update()
                              .execution_options(populate_existing=True))
    if (approval is None or approval.action != "fund_budget_approve" or approval.building_id != building_id
            or approval.user_id != user_id or approval.chain_id != chain_id
            or approval.actor_role != "district" or approval.status != "CONFIRMED" or approval.receipt_status != 1
            or approval.contract_address != registry.address_for("MockDepositToken")
            or approval.request_payload.get("amount") != payload["amount"]):
        raise PrecheckFailed(code="BUDGET_APPROVAL_NOT_CONFIRMED")
    return approval


def _job_dependency(job):
    return {"job_id": str(job.id), "action": job.action, "tx_hash": Web3.to_hex(job.tx_hash)}


def _prepared_dependency(gateway, building_id, action, event_name, matching):
    _, events, _, _, _ = read_snapshot(gateway, building_id, {"GrantIssuer": (event_name,)})
    for event in reversed(events):
        args = event["args"]
        if not all(str(args.get(key)).lower() == str(value).lower() for key, value in matching.items()):
            continue
        receipt = gateway.get_receipt(Web3.to_bytes(hexstr=event["tx_hash"]))
        if (receipt is None or receipt.status != 1 or receipt.confirmations < gateway.settings.chain_confirmations
                or receipt.block_number != event["block_number"] or Web3.to_hex(receipt.block_hash) != event["block_hash"]):
            raise PrecheckFailed(code="SUPPORT_PREREQUISITE_NOT_CONFIRMED")
        gateway._settlement_log(receipt, event_name, "GrantIssuer", args)
        return {"action": action, "tx_hash": event["tx_hash"]}
    raise PrecheckFailed(code="SUPPORT_PREREQUISITE_NOT_CONFIRMED")


def _predecessor(session, gateway, job, action, matching):
    query = select(ChainJob).where(ChainJob.building_id == job.building_id, ChainJob.chain_id == job.chain_id,
        ChainJob.action == action, ChainJob.status == "CONFIRMED", ChainJob.receipt_status == 1,
        func.lower(ChainJob.contract_address) == gateway.registry.address_for(
            "SettlementVault" if action == "apply_for_support" else "GrantIssuer").lower())
    # Match in SQL, so pagination/volume cannot hide the relevant predecessor.
    for key, value in matching.items():
        field = ChainJob.request_payload[key]
        query = query.where(func.lower(field.as_string()) == value.lower() if isinstance(value, str)
                            else field.as_integer() == value)
    predecessor = session.scalar(query.order_by(ChainJob.created_at.desc()).limit(1))
    if predecessor is not None:
        _receipt(gateway, predecessor)
        return _job_dependency(predecessor)
    # The camera prep script records these two prerequisites before the API starts.
    if gateway.registry.network in CAMERA_DEPLOYMENTS:
        if job.action == "approve_claim" and action == "submit_record":
            terms = dict(building=matching["building_wallet"], program=matching["program"], period=matching["period"])
            return _prepared_dependency(gateway, job.building_id, action, "MonthRecorded", terms)
        if job.action == "issue_claim" and action == "fund_budget":
            terms = dict(program=matching["program"], district=gateway.registry.roles["district"])
            return _prepared_dependency(gateway, job.building_id, action, "BudgetFunded", terms)
    raise PrecheckFailed(code="SUPPORT_PREREQUISITE_NOT_CONFIRMED")


def _receipt(gateway, job):
    receipt = gateway.get_receipt(job.tx_hash) if job.tx_hash else None
    if receipt is None or receipt.status != 1 or receipt.confirmations < gateway.settings.chain_confirmations:
        raise PrecheckFailed(code="SUPPORT_PREREQUISITE_NOT_CONFIRMED")
    verify_receipt(gateway, job, receipt)
    return receipt


def dependencies(session, gateway, job):
    if job.action not in SUPPORT_ACTIONS:
        return []
    p = job.request_payload
    vault = gateway.registry.wallet_for_building(job.building_id)
    if "building_wallet" in p and p["building_wallet"].lower() != vault.lower():
        raise PrecheckFailed(code="BUILDING_WALLET_FORBIDDEN")
    found = []
    if job.action == "fund_budget":
        approval = funding_approval(session, p, building_id=job.building_id, user_id=job.user_id,
                                    chain_id=job.chain_id, registry=gateway.registry)
        _receipt(gateway, approval)
        point = gateway._read_point(job.building_id)
        allowance = gateway._read_call(point, "MockDepositToken", "allowance", gateway.registry.roles["district"],
                                       gateway.registry.address_for("GrantIssuer"))
        gateway._read_result(point)
        if int(allowance) != p["amount"]:
            raise PrecheckFailed(code="ExactAllowanceRequired")
        found.append(_job_dependency(approval))
    elif job.action == "enroll":
        found.append(_predecessor(session, gateway, job, "apply_for_support", {}))
    elif job.action == "submit_record":
        found.append(_predecessor(session, gateway, job, "enroll", {"building_wallet": vault}))
    elif job.action in {"approve_claim", "hold_claim", "reject_claim", "issue_claim"}:
        terms = {k: p[k] for k in ("building_wallet", "program", "period")}
        found.append(_predecessor(session, gateway, job,
                                  "approve_claim" if job.action == "issue_claim" else "submit_record", terms))
        if job.action == "issue_claim":
            found.append(_predecessor(session, gateway, job, "fund_budget", {"program": p["program"]}))
    return found


def verify_receipt(gateway, job, snapshot):
    """Require the expected ABI-decoded event, and read state at the receipt block."""
    if job.action == "record_agreement":
        p = job.request_payload
        agreement = gateway._settlement_log(snapshot, "AgreementRecorded", "BuildingGovernance", {
            "id": p["proposal_id"], "yesCount": p["yes_count"], "yesWeight": p["yes_weight"], "evidence": p["evidence"]})
        point = ReadPoint(job.building_id, snapshot.block_number, snapshot.block_hash, snapshot.confirmations, 0, 0)
        entry = gateway._read_call(point, "BuildingGovernance", "proposals", p["proposal_id"])
        if not entry[6] or entry[1] != 0 or (int(entry[2]), int(entry[3])) != (p["yes_count"], p["yes_weight"]):
            raise ChainMisconfigured("agreement receipt and proposal getter disagree")
        gateway._settlement_log(snapshot, "ProposalClosedEvent", "BuildingGovernance", {
            "proposalId": p["proposal_id"], "passed": bool(entry[7]), "yesCount": p["yes_count"], "yesWeight": p["yes_weight"]})
        return {"verified": True, "decision_method": "representative_reported_agreement", "agreement": agreement}
    if job.action == "execute_payment":
        point = ReadPoint(job.building_id, snapshot.block_number, snapshot.block_hash, snapshot.confirmations, 0, 0)
        amount, recipient, purpose, source, period, count, service, paid = gateway._read_call(
            point, "SettlementVault", "getRequest", job.request_payload["request_id"])
        atomic = gateway.payment_proof(point, job.request_payload["request_id"], snapshot.events) if getattr(
            gateway.registry, "supports_agreement", False) else None
        if source != 1:
            return atomic
        point = ReadPoint(job.building_id, snapshot.block_number, snapshot.block_hash, snapshot.confirmations,
            int(gateway._read_call(point, "DemoClock", "timestamp")), int(gateway._read_call(point, "DemoClock", "period")))
        if not paid:
            raise ChainMisconfigured("voucher execution receipt and request getter disagree")
        vault = gateway.registry.wallet_for_building(job.building_id)
        event = gateway._settlement_log(snapshot, "GrantSpent", "GrantIssuer", {
            "building": vault, "recipient": recipient,
            "purpose": "0x" + bytes(purpose).hex()})
        if int(event["args"]["operatingAmount"]) + int(event["args"]["incentiveAmount"]) != amount:
            raise ChainMisconfigured("voucher draw events do not match payment amount")
        bank = gateway.registry.roles["bankA"]
        execution = gateway._settlement_log(snapshot, "PaymentExecuted", job.contract_name, {
            "requestId": job.request_payload["request_id"], "amount": amount, "recipient": recipient, "payerBank": bank})
        payee_bank = execution["args"]["payeeBank"]
        expected = {"payer": gateway.registry.address_for("GrantIssuer"), "payee": recipient, "amount": amount}
        same_bank = payee_bank.lower() == bank.lower()
        expected.update({"bank": bank} if same_bank else {"payerBank": bank, "payeeBank": payee_bank})
        gateway._settlement_log(snapshot, "SameBankSettled" if same_bank else "InterbankSettled", "InterbankSettlement", expected)
        return gateway._read_result(point, voucher_spent=event, paid=True,
            operating_balance=int(gateway._read_call(point, "GrantIssuer", "grantBalance", vault, 0)),
            incentive_balance=int(gateway._read_call(point, "GrantIssuer", "grantBalance", vault, 1)))
    if job.action not in SUPPORT_ACTIONS:
        return None
    p = job.request_payload
    vault = gateway.registry.wallet_for_building(job.building_id)
    issuer = gateway.registry.address_for("GrantIssuer")
    event, contract, terms = "", "GrantIssuer", {}
    if job.action == "fund_budget_approve":
        event, contract = "Approval", "MockDepositToken"
        terms = dict(owner=gateway.registry.roles["district"], spender=issuer, value=p["amount"])
    elif job.action == "fund_budget":
        event, terms = "BudgetFunded", dict(program=p["program"], district=gateway.registry.roles["district"], amount=p["amount"])
    elif job.action == "apply_for_support":
        event, contract = "SupportApplicationSent", "SettlementVault"
    elif job.action == "enroll":
        event, terms = "BuildingEnrolled", dict(building=vault, spaces=p["spaces"], start=p["start"], end=p["end"])
    elif job.action in CLAIM_ACTIONS:
        event = {"submit_record": "MonthRecorded", "approve_claim": "ClaimApproved", "hold_claim": "ClaimHeld",
                 "reject_claim": "ClaimRejected", "issue_claim": "GrantIssued"}[job.action]
        terms = dict(building=vault, program=p["program"], period=p["period"])
        if job.action == "submit_record": terms.update(first=p["first"], second=p["second"])
        if job.action in {"hold_claim", "reject_claim"}: terms["reason"] = p["reason"]
    elif job.action == "return_expired":
        event, terms = "GrantReturned", dict(building=vault, program=p["program"])
    elif job.action == "return_budget_expired":
        event, terms = "BudgetReturned", dict(program=p["program"])
    proof = gateway._settlement_log(snapshot, event, contract, terms)
    point = ReadPoint(job.building_id, snapshot.block_number, snapshot.block_hash, snapshot.confirmations, 0, 0)
    point = ReadPoint(job.building_id, snapshot.block_number, snapshot.block_hash, snapshot.confirmations,
        int(gateway._read_call(point, "DemoClock", "timestamp")), int(gateway._read_call(point, "DemoClock", "period")))
    result = dict(event=proof)
    if job.action == "apply_for_support":
        application = int(gateway._read_call(point, "GrantIssuer", "application", vault))
        gateway._settlement_log(snapshot, "SupportApplied", "GrantIssuer", {"building": vault, "mode": application})
        if application == 0 or application != proof["args"]["mode"]:
            raise ChainMisconfigured("support application event and getter disagree")
        result["application_mode"] = application
    if job.action == "enroll":
        mode, spaces, start, end, enrolled = gateway._read_call(point, "GrantIssuer", "enrollment", vault)
        if not enrolled or (spaces, start, end) != (p["spaces"], p["start"], p["end"]) or mode != proof["args"]["mode"]:
            raise ChainMisconfigured("enrollment event and getter disagree")
        result["enrolled"] = bool(enrolled)
    if job.action in CLAIM_ACTIONS:
        first, second, amount, status, reason = gateway._read_call(point, "GrantIssuer", "getClaim", vault, p["program"], p["period"])
        expected = {"submit_record": 1, "approve_claim": 4, "hold_claim": 2, "reject_claim": 3, "issue_claim": 5}[job.action]
        # Later transactions in this same block may advance the state. The event
        # is transaction-specific; the getter is a block-end observation.
        allowed = {"submit_record": {1, 2, 3, 4, 5}, "approve_claim": {4, 5}, "hold_claim": {2, 3, 4, 5},
                   "reject_claim": {3}, "issue_claim": {5}}[job.action]
        if status not in allowed or (job.action in {"approve_claim", "issue_claim"} and int(amount) != proof["args"]["amount"]):
            raise ChainMisconfigured("claim event and getter disagree")
        if job.action == "submit_record" and (int(first), int(second)) != (p["first"], p["second"]):
            raise ChainMisconfigured("immutable month record and receipt disagree")
        result.update(claim_status_code=int(status), event_status_code=expected, amount=int(amount), first=int(first), second=int(second))
    if "program" in p:
        result["unallocated_budget"] = int(gateway._read_call(point, "GrantIssuer", "budget", p["program"]))
        result["voucher_balance"] = int(gateway._read_call(point, "GrantIssuer", "grantBalance", vault, p["program"]))
    return gateway._read_result(point, **result)
