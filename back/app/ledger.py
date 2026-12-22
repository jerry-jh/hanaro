"""Bounded public/member ledger projections. No writes or generic indexing."""
from __future__ import annotations

import hashlib
from collections import defaultdict
from datetime import timezone

from sqlalchemy import func, or_, select
from requests.exceptions import RequestException
from web3.exceptions import Web3Exception

from app.actions import ACTION_SPECS, UINT256_MAX
from app.business import creation_id
from app.chain import ChainMisconfigured, ChainUnavailable, ReadPoint, ReadUnsupported, ReadWindowError
from app.models import AuditRecord, ChainJob
from app.schemas import Role

STREAMS = {
    "BuildingGovernance": ("ProposalRegistered", "RuleRegistered", "RecipientRegistered", "VoteCast", "ProposalClosedEvent", "PolicyActivated"),
    "SettlementVault": ("SettlementSubmitted", "SettlementConverted", "PaymentRequested", "ServiceConfirmed", "PaymentApproved", "PaymentExecuted", "SupportApplicationSent"),
    "VoucherIssuer": ("BudgetFunded", "SupportApplied", "BuildingEnrolled", "MonthRecorded", "ClaimApproved", "ClaimHeld", "ClaimRejected", "VoucherIssued", "VoucherSpent", "VoucherReturned", "BudgetReturned"),
    "MockDepositToken": ("DepositRecorded", "DepositIssued"),
    "InterbankSettlement": ("InterbankSettled", "SameBankSettled"),
    "DemoClock": ("ClockAdvanced",),
}
# Only these event fields cross the disclosure boundary. Addresses, bytes32 free
# text, evidence references, arbitrary payloads and raw audit JSON never do.
NUMBER_FIELDS = {"id", "proposalId", "previousPolicy", "deadline", "supportMode", "mode", "votes", "yesCount", "yesWeight",
    "support", "weight", "passed", "limit", "approvalsRequired", "requestId", "amount", "buildingShare", "source",
    "period", "program", "first", "second", "spaces", "start", "end", "approvalCount", "operatingAmount",
    "incentiveAmount", "value", "previousTimestamp", "timestamp", "policy", "policyId"}
PURPOSES = {"0x" + name.encode().ljust(32, b"\0").hex(): name for name in ("cleaning", "painting", "lighting")}
REASONS = {"0x" + name.encode().ljust(32, b"\0").hex(): name for name in ("CAPACITY_REDUCED", "USAGE_BELOW_THRESHOLD", "MANUAL_REVIEW")}
APP_REASONS = {"ROLE_FORBIDDEN", "BUILDING_FORBIDDEN", "BUILDING_WALLET_FORBIDDEN", "INVALID_ACTION_PAYLOAD",
    "IDEMPOTENCY_CONFLICT", "DUPLICATE_SETTLEMENT", "SETTLEMENT_CONTENT_CONFLICT", "DEPOSIT_CONFIRMATION_REQUIRED",
    "CHAIN_UNAVAILABLE", "CHAIN_MISCONFIGURED", "CHAIN_NOT_CONFIGURED", "CHAIN_WRITES_DISABLED", "SIGNER_BUSY",
    "SIGNER_MISCONFIGURED", "TRANSACTION_ENCRYPTION_MISCONFIGURED", "BUDGET_APPROVAL_JOB_REQUIRED",
    "BUDGET_APPROVAL_NOT_CONFIRMED", "BUDGET_APPROVAL_ALREADY_RESERVED", "SUPPORT_PREREQUISITE_NOT_CONFIRMED",
    "DEMO_EVIDENCE_ONLY", "SETTLEMENT_EVIDENCE_REQUIRED", "SETTLEMENT_SUBMISSION_NOT_CONFIRMED",
    "SETTLEMENT_AMOUNT_MISMATCH", "CONVERSION_ALREADY_CREATED", "SETTLEMENT_NOT_FOUND", "ROUNDING_POLICY_REQUIRED"}
EXPECTED = {
    "record_agreement": "AgreementRecorded",
    "propose_policy": "ProposalRegistered", "vote": "VoteCast", "close_proposal": "ProposalClosedEvent",
    "submit_settlement": "SettlementSubmitted", "convert_settlement": "DepositIssued", "request_payment": "PaymentRequested",
    "confirm_service": "ServiceConfirmed", "approve_payment": "PaymentApproved", "execute_payment": "PaymentExecuted",
    "fund_budget_approve": "Approval", "fund_budget": "BudgetFunded", "apply_for_support": "SupportApplicationSent",
    "enroll": "BuildingEnrolled", "submit_record": "MonthRecorded", "approve_claim": "ClaimApproved",
    "hold_claim": "ClaimHeld", "reject_claim": "ClaimRejected", "issue_claim": "VoucherIssued",
    "return_expired": "VoucherReturned", "return_budget_expired": "BudgetReturned", "advance_clock": "ClockAdvanced",
}
EVENT_ACTION = {value: key for key, value in EXPECTED.items()}
EVENT_ACTION["SettlementConverted"] = "convert_settlement"
INSTITUTIONS = {Role.ADMIN, Role.AUDITOR, Role.PLATFORM, Role.BANK_A, Role.BANK_B, Role.BANK_H, Role.BANK_C, Role.BANK_D, Role.DISTRICT, Role.CENTRAL_BANK, Role.OPERATOR}


def _number(value):
    return value if type(value) is int and 0 <= value <= UINT256_MAX else None


def _safe_events(events):
    return [dict(contract=e["contract"], event=e["event"], log_index=e.get("log_index"),
        values={k: v for k, v in e.get("args", {}).items() if k in NUMBER_FIELDS and type(v) in (int, bool)})
        for e in events]


def _role(value, privileged):
    if value not in {r.value for r in Role}:
        return None
    return "resident" if value.startswith("owner") and not privileged else value


def _in_scope(event, gateway):
    args = event["args"]
    vault = gateway.registry.address_for("SettlementVault").lower()
    issuer = gateway.registry.address_for("VoucherIssuer").lower()
    if "building" in args and str(args["building"]).lower() != vault:
        return False
    if event["contract"].startswith("MockDepositToken") and event["event"] in {"DepositRecorded", "DepositIssued"} and str(args.get("customer", "")).lower() != vault:
        return False
    if event["contract"] == "MockDepositToken" and event["event"] == "Transfer" and not {
        str(args.get("from", "")).lower(), str(args.get("to", "")).lower()}.intersection({vault, issuer}):
        return False
    if event["contract"] == "MockDepositToken" and event["event"] == "Approval" and (
        str(args.get("owner", "")).lower() != gateway.registry.roles["district"].lower()
        or str(args.get("spender", "")).lower() != issuer):
        return False
    if event["event"] in {"InterbankSettled", "SameBankSettled"} and str(args.get("payer", "")).lower() not in {vault, issuer}:
        return False
    return True


def _terms(events, job):
    """Event amounts describe authorizations and movements separately."""
    by_name = {e["event"]: e["args"] for e in events}
    p = job.request_payload if job else {}
    name = next((n for n in ("VoucherSpent", "SettlementConverted", "PaymentExecuted", "VoucherIssued", "VoucherReturned",
        "BudgetReturned", "BudgetFunded", "ClaimApproved", "ClaimHeld", "ClaimRejected", "MonthRecorded",
        "PaymentRequested", "SettlementSubmitted", "DepositIssued", "DepositRecorded", "Approval") if n in by_name), None)
    args = by_name.get(name, {})
    action = job.action if job else next((EVENT_ACTION[e["event"]] for e in events if e["event"] in EVENT_ACTION), "chain_observation")
    category, effect, funds = action, "none", []
    amount = _number(args.get("amount", args.get("buildingShare", args.get("value"))))
    if amount is None and job and action != "submit_settlement": amount = _number(p.get("amount"))
    program = _number(args.get("program", p.get("program")))
    period = _number(args.get("period", p.get("period")))
    if name == "VoucherSpent":
        action, category, effect = "execute_payment", "voucher_payment", "payment"
        operating, incentive = args["operatingAmount"], args["incentiveAmount"]
        amount = operating + incentive
        funds = [dict(fund="operating_voucher", amount=operating), dict(fund="incentive_voucher", amount=incentive)]
    elif name == "SettlementConverted":
        category, effect, funds = "parking_conversion", "deposit", [dict(fund="parking_revenue", amount=amount)]
    elif name == "PaymentExecuted":
        category, effect, funds = "parking_payment", "payment", [dict(fund="parking_revenue", amount=amount)]
    elif name in {"BudgetFunded", "BudgetReturned"}:
        effect = "budget_fund" if name == "BudgetFunded" else "budget_return"
        funds = [dict(fund=f"unallocated_budget_{program}", amount=amount)]
    elif name in {"VoucherIssued", "VoucherReturned", "ClaimApproved", "ClaimHeld", "ClaimRejected", "MonthRecorded"}:
        effect = {"VoucherIssued": "issue", "VoucherReturned": "return"}.get(name, "none")
        funds = [dict(fund="operating_voucher" if program == 0 else "incentive_voucher", amount=amount)]
    elif name in {"DepositIssued", "DepositRecorded"}:
        category, effect = "parking_deposit" if name == "DepositIssued" else "deposit_record", "deposit" if name == "DepositIssued" else "none"
        funds = [dict(fund="parking_revenue", amount=amount)]
    elif name == "PaymentRequested" or action == "request_payment":
        source = args.get("source", p.get("source"))
        funds = [dict(fund="parking_revenue" if source == 0 else "voucher_combined", amount=amount)]
    purpose = args.get("purpose")
    return dict(action=action if action in ACTION_SPECS else "chain_observation", category=category, effect=effect,
        funds=funds, amount=amount, amount_source="chain_event" if name else "database_request" if amount is not None else None,
        purpose=PURPOSES.get(purpose, "other") if purpose else None, program=program, period=period)


def _business(gateway, point, events, job, cache):
    args = {e["event"]: e["args"] for e in events}
    p = job.request_payload if job else {}
    request = next((a.get("requestId") for n, a in args.items() if n in {"PaymentRequested", "ServiceConfirmed", "PaymentApproved", "PaymentExecuted"}), None)
    if request is not None or (job and job.action in {"confirm_service", "approve_payment", "execute_payment"}):
        identifier = creation_id("request_payment", events) if "PaymentRequested" in args else request if request is not None else p["request_id"]
        if identifier is None: return None, None, None
        key = "payment", identifier
        if key not in cache:
            entry = cache.get(("request_entry", identifier)) or gateway._read_call(point, "SettlementVault", "getRequest", identifier)
            cache[key] = ("AwaitingApproval", "Ready", "Paid")[int(gateway._read_call(point, "SettlementVault", "requestStatus", identifier))] if entry[0] else "Missing"
        return "payment", str(identifier), cache[key]
    proposal = next((a.get("proposalId") for n, a in args.items() if n in {"ProposalRegistered", "VoteCast", "ProposalClosedEvent", "PolicyActivated"}), args.get("AgreementRecorded", {}).get("id", p.get("proposal_id")))
    if proposal is not None:
        key = "proposal", proposal
        if key not in cache:
            entry = gateway._read_call(point, "BuildingGovernance", "proposals", proposal)
            cache[key] = "Missing" if not entry[0] else "Voting" if not entry[6] else "Passed" if entry[7] else "Rejected"
        return "proposal", str(proposal), cache[key]
    claim = next((a for n, a in args.items() if n in {"MonthRecorded", "ClaimApproved", "ClaimHeld", "ClaimRejected", "VoucherIssued"}), None)
    if claim:
        program, period = int(claim["program"]), int(claim["period"])
        key = "claim", program, period
        if key not in cache:
            entry = gateway._read_call(point, "VoucherIssuer", "getClaim", gateway.registry.address_for("SettlementVault"), program, period)
            cache[key] = ("Missing", "Recorded", "Held", "Rejected", "Approved", "Issued")[entry[3]]
        return "claim", f"{program}:{period}", cache[key]
    settlement = args.get("SettlementSubmitted", args.get("SettlementConverted"))
    if settlement:
        encoded = bytes.fromhex(settlement["settlementId"][2:])
        key = "settlement", encoded
        if key not in cache:
            share, converted, exists = gateway._read_call(point, "SettlementVault", "getSettlement", encoded)
            cache[key] = "Converted" if converted else "Submitted" if exists else "Missing"
        # Do not disclose a free-form UTF-8 settlement ID, even encoded as hex.
        return "settlement", None, cache[key]
    if any(n in args for n in ("SupportApplied", "SupportApplicationSent", "BuildingEnrolled")):
        key = ("support",)
        if key not in cache:
            vault = gateway.registry.address_for("SettlementVault")
            enrolled = gateway._read_call(point, "VoucherIssuer", "enrollment", vault)[4]
            application = gateway._read_call(point, "VoucherIssuer", "application", vault)
            cache[key] = "Enrolled" if enrolled else "Applied" if application else "NotApplied"
        return "support", None, cache[key]
    budget = args.get("BudgetFunded", args.get("BudgetReturned"))
    if budget:
        key = "budget", int(budget["program"])
        if key not in cache:
            cache[key] = "BudgetAvailable" if gateway._read_call(point, "VoucherIssuer", "budget", key[1]) else "UnallocatedBudgetEmpty"
        return "budget", str(key[1]), cache[key]
    if "VoucherReturned" in args:
        program = int(args["VoucherReturned"]["program"])
        balance = gateway._read_call(point, "VoucherIssuer", "voucherBalance", gateway.registry.address_for("SettlementVault"), program)
        return "voucher_balance", str(program), "BalanceAvailable" if balance else "BalanceEmpty"
    return None, None, None


def _proof_complete(gateway, point, job, events, cache):
    required = [(job.contract_name, EXPECTED[job.action])]
    if job.action == "convert_settlement":
        token = getattr(gateway.registry, "parking_token", "MockDepositToken")
        required = [("SettlementVault", "SettlementConverted"), (token, "DepositRecorded"),
                    (token, "DepositIssued"), (token, "Transfer")]
    elif job.action == "propose_policy":
        required += [("BuildingGovernance", "RuleRegistered"), ("BuildingGovernance", "RecipientRegistered")]
    elif job.action == "apply_for_support": required.append(("VoucherIssuer", "SupportApplied"))
    elif job.action in {"fund_budget", "return_expired", "return_budget_expired"}: required.append(("MockDepositToken", "Transfer"))
    elif job.action == "execute_payment":
        rid = job.request_payload["request_id"]
        if getattr(gateway.registry, "parking_bank_role", "bankA") == "bankH":
            try:
                cache["request_entry", rid] = gateway._read_call(point, "SettlementVault", "getRequest", rid)
                gateway.payment_proof(point, rid, events)
                return True
            except (ChainMisconfigured, ValueError):
                return False
        entry = gateway._read_call(point, "SettlementVault", "getRequest", rid)
        cache["request_entry", rid] = entry
        if entry[3] == 1: required.append(("VoucherIssuer", "VoucherSpent"))
        paid = next((e["args"] for e in events if e["contract"] == "SettlementVault" and e["event"] == "PaymentExecuted"), None)
        if paid:
            same = paid["payerBank"].lower() == paid["payeeBank"].lower()
            required += [("InterbankSettlement", "SameBankSettled" if same else "InterbankSettled"), ("MockDepositToken", "Transfer")]
            if not same: required += [("MockWholesaleCBDC", "Transfer"), ("MockDepositTokenB", "Transfer")]
    counts = {(contract, name): sum(e["contract"] == contract and e["event"] == name for e in events) for contract, name in required}
    # A proposal may register several rules/recipients, but creation IDs are unique.
    return all(count >= 1 for count in counts.values()) and all(count == 1 for (contract, name), count in counts.items()
        if name in {"ProposalRegistered", "PaymentRequested", "PaymentExecuted", "SettlementConverted", "VoucherSpent"})


def read_activity(gateway, session, building_id, principal, *, public=False, limit=20, offset=0, from_block=None, to_block=None):
    point = gateway._read_point(building_id)
    if to_block is not None:
        if not 0 <= to_block <= point.block_number: raise ReadWindowError("to_block must be confirmed")
        try:
            block_hash = bytes(gateway.web3.eth.get_block(to_block)["hash"])
        except (OSError, RequestException, Web3Exception, ValueError) as exc:
            raise ChainUnavailable("ledger block lookup failed") from exc
        point = ReadPoint(building_id, to_block, block_hash,
            point.confirmations + point.block_number - to_block, 0, 0)
        point = ReadPoint(building_id, point.block_number, point.block_hash, point.confirmations,
            int(gateway._read_call(point, "DemoClock", "timestamp")), int(gateway._read_call(point, "DemoClock", "period")))
    groups = defaultdict(list)
    window = None
    streams = dict(STREAMS)
    if getattr(gateway.registry, "parking_bank_role", "bankA") == "bankH":
        streams["BuildingGovernance"] += ("AgreementRecorded",)
        streams["MockDepositTokenH"] = ("DepositRecorded", "DepositIssued")
    for contract, names in streams.items():
        events, window = gateway._read_events(point, contract, names, from_block, point.block_number)
        for event in events:
            if _in_scope(event, gateway): groups[event["tx_hash"]].append(event)
    vault = gateway.registry.address_for("SettlementVault")
    parking = getattr(gateway.registry, "parking_token", "MockDepositToken")
    balances = [dict(fund="parking_revenue", amount=int(gateway._read_call(point, parking, "balanceOf", vault)),
        unit="KRW", custody=f"{parking} / SettlementVault", source="chain")]
    balances += [dict(fund=fund, amount=int(gateway._read_call(point, "VoucherIssuer", "voucherBalance", vault, program)),
        unit="KRW", custody=f"VoucherIssuer / program {program}", source="chain") for program, fund in ((0, "operating_voucher"), (1, "incentive_voucher"))]
    addresses = [a.lower() for a in gateway.registry.addresses.values()]
    jobs = session.scalars(select(ChainJob).where(ChainJob.building_id == building_id, ChainJob.chain_id == gateway.settings.chain_id,
        or_(func.lower(ChainJob.contract_address).in_(addresses), ChainJob.contract_address.is_(None)),
        or_(ChainJob.block_number.is_(None), ChainJob.block_number.between(window["from_block"], point.block_number)))
        .order_by(ChainJob.created_at.desc(), ChainJob.id.desc()).limit(201)).all()
    audits = session.scalars(select(AuditRecord).where(AuditRecord.building_id == building_id,
        AuditRecord.outcome.in_(["DENIED", "DEPOSIT_CONFIRMED"]))
        .order_by(AuditRecord.created_at.desc(), AuditRecord.id.desc()).limit(201)).all()
    descriptors = {}
    for tx_hash, events in groups.items():
        descriptors[tx_hash] = dict(tx_hash=tx_hash, logs=events, job=None, audit=None,
            order=(events[0]["block_number"], 0, tx_hash))
    for job in jobs:
        if job.action not in ACTION_SPECS: continue
        tx_hash = "0x" + job.tx_hash.hex() if job.tx_hash else None
        key = tx_hash or "job:" + str(job.id)
        descriptors[key] = dict(tx_hash=tx_hash, logs=groups.get(tx_hash, []), job=job, audit=None,
            order=(job.block_number if job.block_number is not None else 2**64,
                   job.created_at.replace(tzinfo=timezone.utc).timestamp(), str(job.id)))
    for audit in audits:
        descriptors["audit:" + str(audit.id)] = dict(tx_hash=None, logs=[], job=None, audit=audit,
            order=(2**64, audit.created_at.replace(tzinfo=timezone.utc).timestamp(), str(audit.id)))
    candidates = sorted(descriptors.items(), key=lambda pair: pair[1]["order"], reverse=True)
    privileged = bool(not public and principal and principal.roles.intersection({Role.ADMIN, Role.AUDITOR}))
    audience = "public" if public else "institution" if principal.roles.intersection(INSTITUTIONS) else "resident"
    allowed_reasons = APP_REASONS | set(REASONS.values()) | {v for pair in gateway.registry.error_by_selector().values() for v in pair if v}
    entries, state_cache, time_cache = [], {}, {}
    for key, item in candidates[offset:offset + limit]:
        job, audit, tx_hash = item["job"], item["audit"], item["tx_hash"]
        own = bool(job and not public and principal and (privileged or job.user_id == principal.user_id))
        events, snapshot, status, block, demo, demo_source = [], None, "database_only", None, None, None
        missing = []
        if tx_hash:
            snapshot = gateway.get_receipt(bytes.fromhex(tx_hash[2:]))
            if snapshot is None:
                status = "missing_receipt" if job and job.status == "CONFIRMED" or item["logs"] else "pending"
            elif snapshot.block_number > point.block_number or snapshot.confirmations < gateway.settings.chain_confirmations:
                snapshot, status = None, "pending"
            else:
                events = [e for e in snapshot.events if _in_scope(e, gateway) and (job is not None or e["event"] in streams.get(e["contract"], ()))]
                block = snapshot.block_number
                status = "confirmed" if snapshot.status == 1 else "reverted"
                if job and snapshot.status == 1:
                    if not _proof_complete(gateway, point, job, events, state_cache):
                        status = "missing_event"
                if block not in time_cache:
                    receipt_point = ReadPoint(building_id, block, snapshot.block_hash, snapshot.confirmations, 0, 0)
                    time_cache[block] = int(gateway._read_call(receipt_point, "DemoClock", "timestamp"))
                demo, demo_source = time_cache[block], "receipt_block_end"
        terms = _terms(events, job)
        if status == "missing_event":
            terms["effect"] = "none"
            if job.action == "execute_payment" and state_cache.get(("request_entry", job.request_payload["request_id"]), (0, 0, 0, 0))[3] == 1 and not any(e["event"] == "VoucherSpent" for e in events):
                terms.update(category="voucher_payment_unverified", funds=[dict(fund="voucher_combined", amount=terms["amount"])])
        kind, business_id, chain_status = None, None, None
        if status == "confirmed":
            try: kind, business_id, chain_status = _business(gateway, point, events, job, state_cache)
            except ReadUnsupported: missing.append("business_getter_not_supported")
        reason = (gateway.registry.error_by_selector().get(snapshot.revert_selector, (None, None))[1] or snapshot.revert_name) if snapshot and snapshot.status == 0 else job.error_code if job else None
        review_reason = next((e["args"].get("reason") for e in events if e["event"] in {"ClaimHeld", "ClaimRejected"}), None)
        reason = REASONS.get(review_reason, reason)
        stage = "receipt" if snapshot else "precheck" if job and job.status == "PRECHECK_FAILED" else "submission" if tx_hash else "creation"
        role, signer_role = job.actor_role if job else None, job.signer_role if job else None
        if audit:
            action = audit.action if audit.action in ACTION_SPECS or audit.action == "confirm_settlement_deposit" else "unknown_action"
            terms.update(action=action, category="demo_deposit_confirmation" if audit.outcome == "DEPOSIT_CONFIRMED" else "rejected_attempt")
            role, reason = audit.actor_role, audit.reason_code
            stage = audit.details.get("stage")
            if stage not in {"authorization", "validation", "dispatch", "precheck", "signing", "submission", "receipt"}:
                stage = "authorization" if audit.reason_code in {"ROLE_FORBIDDEN", "BUILDING_FORBIDDEN"} else "validation"
            context = audit.details.get("demo_context", {}) or audit.details.get("evidence", {}).get("before", {})
            demo = _number(context.get("demo_timestamp"))
            demo_source = "database_audit_snapshot" if demo is not None else None
        if status in {"missing_event", "missing_receipt"}: missing.append(status)
        entries.append(dict(entry_key=hashlib.sha256(key.encode()).hexdigest()[:24], **terms,
            job_id=job.id if own else audit.job_id if audit and not public and principal and (privileged or audit.user_id == principal.user_id) else None,
            business_kind=kind, business_id=business_id if not public else None,
            requested_role=_role(role, privileged), signer_role=_role(signer_role, privileged),
            job_status=job.status if job else None, chain_status=chain_status, proof_status=status, tx_hash=tx_hash,
            receipt=dict(status=snapshot.status, block_number=block, confirmations=snapshot.confirmations,
                gas_used=snapshot.receipt.get("gas_used")) if snapshot else None,
            events=_safe_events(events), reason_code=reason if reason in allowed_reasons else None, stage=stage,
            demo_timestamp=demo, demo_time_source=demo_source, block_number=block,
            source="chain+database" if (snapshot or item["logs"]) and job else "chain" if snapshot or item["logs"] else "database", unsupported=missing))
    unsupported = ["bounded_window_not_full_history", "external_failed_transactions_without_logs_or_jobs_not_discoverable"]
    if len(jobs) == 201 or len(audits) == 201: unsupported.append("database_scan_truncated")
    activity = {**gateway._read_result(point, audience=audience, entries=entries, event_window=window, limit=limit,
        offset=offset, has_more=len(candidates) > offset + limit, unsupported=unsupported), "source": "chain+database"}
    return dict(block_number=point.block_number, balances=balances, activity=activity)
