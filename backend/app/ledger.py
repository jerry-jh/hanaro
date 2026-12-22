"""Bounded public/member ledger projections. No writes or generic indexing."""
from __future__ import annotations

import hashlib
import logging
from collections import OrderedDict, defaultdict
from collections.abc import Callable
from concurrent.futures import Future
from datetime import timezone
from threading import Lock, Thread
from time import monotonic

from sqlalchemy import func, or_, select
from requests.exceptions import RequestException
from web3.exceptions import Web3Exception

from app.actions import ACTION_SPECS, UINT256_MAX
from app.chain import ChainMisconfigured, ChainUnavailable, ReadPoint, ReadUnsupported, ReadWindowError
from app.config import DEFAULT_PUBLIC_LEDGER_CACHE_TTL_SECONDS
from app.ledger_chain import PublicLedgerRead, deployment_start, read_deployment_events
from app.models import AuditRecord, ChainJob
from app.schemas import BANK_ROLES, LedgerResponse, Role


PublicLedgerKey = tuple[str, str, int | None, int | None, int, int]


class PublicLedgerCache:
    max_entries = 32

    def __init__(self, ttl: int = DEFAULT_PUBLIC_LEDGER_CACHE_TTL_SECONDS, *, serve_stale: bool = True) -> None:
        # Database activity and confirmation counts can change even for fixed blocks.
        self.ttl = ttl
        self.serve_stale = serve_stale
        self._lock = Lock()
        self._entries: OrderedDict[PublicLedgerKey, tuple[float, LedgerResponse]] = OrderedDict()
        self._loading: dict[PublicLedgerKey, Future[LedgerResponse]] = {}

    def get_or_load(self, key: PublicLedgerKey, load: Callable[[], LedgerResponse]) -> LedgerResponse:
        with self._lock:
            cached = self._entries.get(key)
            if cached is not None:
                self._entries.move_to_end(key)
                if monotonic() - cached[0] < self.ttl or (self.serve_stale and key in self._loading):
                    return cached[1]
                if not self.serve_stale:
                    del self._entries[key]
                    cached = None
            pending = self._loading.get(key)
            if pending is None:
                result: Future[LedgerResponse] = Future()
                self._loading[key] = result
        if pending is not None:
            return pending.result()
        if cached is None:
            return self._load(key, load, result)

        try:
            Thread(target=self._refresh, args=(key, load, result),
                   name="public-ledger-refresh", daemon=True).start()
        except RuntimeError as exc:
            result.set_exception(exc)
            with self._lock:
                del self._loading[key]
            logging.getLogger(__name__).warning("Public ledger cache refresh could not start")
        return cached[1]

    def _refresh(
        self, key: PublicLedgerKey, load: Callable[[], LedgerResponse], result: Future[LedgerResponse],
    ) -> None:
        try:
            self._load(key, load, result)
        except Exception:
            logging.getLogger(__name__).warning("Public ledger cache refresh failed")

    def _load(
        self, key: PublicLedgerKey, load: Callable[[], LedgerResponse], result: Future[LedgerResponse],
    ) -> LedgerResponse:
        try:
            response = load()
        except BaseException as exc:
            result.set_exception(exc)
            raise
        else:
            with self._lock:
                self._entries[key] = (monotonic(), response)
                self._entries.move_to_end(key)
                if len(self._entries) > self.max_entries:
                    self._entries.popitem(last=False)
            result.set_result(response)
            return response
        finally:
            with self._lock:
                del self._loading[key]


STREAMS = {
    "BuildingGovernance": ("ProposalRegistered", "RuleRegistered", "RecipientRegistered", "VoteCast", "ProposalClosedEvent", "PolicyActivated"),
    "SettlementVault": ("SettlementSubmitted", "SettlementConverted", "PaymentRequested", "ServiceConfirmed", "PaymentApproved", "PaymentExecuted", "SupportApplicationSent"),
    "GrantIssuer": ("BudgetFunded", "SupportApplied", "BuildingEnrolled", "MonthRecorded", "ClaimApproved", "ClaimHeld", "ClaimRejected", "GrantIssued", "GrantSpent", "GrantReturned", "BudgetReturned"),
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
    "CHAIN_UNAVAILABLE", "CHAIN_MISCONFIGURED", "CHAIN_NOT_CONFIGURED", "CHAIN_WRITES_DISABLED", "SIGNER_BUSY", "NONCE_CONFLICT",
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
    "hold_claim": "ClaimHeld", "reject_claim": "ClaimRejected", "issue_claim": "GrantIssued",
    "return_expired": "GrantReturned", "return_budget_expired": "BudgetReturned", "advance_clock": "ClockAdvanced",
}
EVENT_ACTION = {value: key for key, value in EXPECTED.items()}
EVENT_ACTION["SettlementConverted"] = "convert_settlement"
INSTITUTIONS = {Role.ADMIN, Role.AUDITOR, Role.PLATFORM, Role.DISTRICT, Role.CENTRAL_BANK, Role.OPERATOR,
                *BANK_ROLES}
PAYMENT_EVENTS = {"PaymentRequested", "ServiceConfirmed", "PaymentApproved", "PaymentExecuted"}
PARKING_ACTIONS = {"propose_policy", "record_agreement", "vote", "close_proposal", "submit_settlement",
                   "convert_settlement", "confirm_settlement_deposit"}
GRANT_ACTIONS = {"fund_budget_approve", "fund_budget", "apply_for_support", "enroll", "submit_record",
                 "approve_claim", "hold_claim", "reject_claim", "issue_claim", "return_expired", "return_budget_expired"}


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


def _in_scope(event, gateway, building_id):
    args = event["args"]
    vault = gateway.registry.wallet_for_building(building_id).lower()
    issuer = gateway.registry.address_for("GrantIssuer").lower()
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
    name = next((n for n in ("GrantSpent", "SettlementConverted", "PaymentExecuted", "GrantIssued", "GrantReturned",
        "BudgetReturned", "BudgetFunded", "ClaimApproved", "ClaimHeld", "ClaimRejected", "MonthRecorded",
        "PaymentRequested", "SettlementSubmitted", "DepositIssued", "DepositRecorded", "Approval") if n in by_name), None)
    args = by_name.get(name, {})
    action = job.action if job else next((EVENT_ACTION[e["event"]] for e in events if e["event"] in EVENT_ACTION), "chain_observation")
    category, effect, funds = action, "none", []
    amount = _number(args.get("amount", args.get("buildingShare", args.get("value"))))
    if amount is None and job and action != "submit_settlement": amount = _number(p.get("amount"))
    program = _number(args.get("program", p.get("program")))
    period = _number(args.get("period", p.get("period")))
    if name == "GrantSpent":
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
    elif name in {"GrantIssued", "GrantReturned", "ClaimApproved", "ClaimHeld", "ClaimRejected", "MonthRecorded"}:
        effect = {"GrantIssued": "issue", "GrantReturned": "return"}.get(name, "none")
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


def _business(gateway, events, job, cache, building_id):
    args = {e["event"]: e["args"] for e in events}
    p = job.request_payload if job else {}
    request = next((a.get("requestId") for n, a in args.items() if n in {"PaymentRequested", "ServiceConfirmed", "PaymentApproved", "PaymentExecuted"}), None)
    if request is not None or (job and job.action in {"confirm_service", "approve_payment", "execute_payment"}):
        identifier = request if request is not None else p["request_id"]
        if identifier is None: return None, None, None
        key = "payment", identifier
        if key not in cache:
            entry = cache.get(("request_entry", identifier)) or (yield "SettlementVault", "getRequest", identifier)
            cache[key] = ("AwaitingApproval", "Ready", "Paid")[int((yield "SettlementVault", "requestStatus", identifier))] if entry[0] else "Missing"
        return "payment", str(identifier), cache[key]
    proposal = next((a.get("proposalId") for n, a in args.items() if n in {"ProposalRegistered", "VoteCast", "ProposalClosedEvent", "PolicyActivated"}), args.get("AgreementRecorded", {}).get("id", p.get("proposal_id")))
    if proposal is not None:
        key = "proposal", proposal
        if key not in cache:
            entry = yield "BuildingGovernance", "proposals", proposal
            cache[key] = "Missing" if not entry[0] else "Voting" if not entry[6] else "Passed" if entry[7] else "Rejected"
        return "proposal", str(proposal), cache[key]
    claim = next((a for n, a in args.items() if n in {"MonthRecorded", "ClaimApproved", "ClaimHeld", "ClaimRejected", "GrantIssued"}), None)
    if claim:
        program, period = int(claim["program"]), int(claim["period"])
        key = "claim", program, period
        if key not in cache:
            entry = yield "GrantIssuer", "getClaim", gateway.registry.wallet_for_building(building_id), program, period
            cache[key] = ("Missing", "Recorded", "Held", "Rejected", "Approved", "Issued")[entry[3]]
        return "claim", f"{program}:{period}", cache[key]
    settlement = args.get("SettlementSubmitted", args.get("SettlementConverted"))
    if settlement:
        encoded = bytes.fromhex(settlement["settlementId"][2:])
        key = "settlement", encoded
        if key not in cache:
            share, converted, exists = yield "SettlementVault", "getSettlement", encoded
            cache[key] = "Converted" if converted else "Submitted" if exists else "Missing"
        # Do not disclose a free-form UTF-8 settlement ID, even encoded as hex.
        return "settlement", None, cache[key]
    if any(n in args for n in ("SupportApplied", "SupportApplicationSent", "BuildingEnrolled")):
        key = ("support",)
        if key not in cache:
            vault = gateway.registry.wallet_for_building(building_id)
            enrolled = (yield "GrantIssuer", "enrollment", vault)[4]
            application = yield "GrantIssuer", "application", vault
            cache[key] = "Enrolled" if enrolled else "Applied" if application else "NotApplied"
        return "support", None, cache[key]
    budget = args.get("BudgetFunded", args.get("BudgetReturned"))
    if budget:
        key = "budget", int(budget["program"])
        if key not in cache:
            cache[key] = "BudgetAvailable" if (yield "GrantIssuer", "budget", key[1]) else "UnallocatedBudgetEmpty"
        return "budget", str(key[1]), cache[key]
    if "GrantReturned" in args:
        program = int(args["GrantReturned"]["program"])
        balance = yield "GrantIssuer", "grantBalance", gateway.registry.wallet_for_building(building_id), program
        return "voucher_balance", str(program), "BalanceAvailable" if balance else "BalanceEmpty"
    return None, None, None


def _resolve_business(reader, point, pending, *, public, batched=False):
    # Each entry yields its next getter only when the previous result is available.
    # Batch independent getters across all entries in that round.
    ready = [(entry, projection, None) for entry, projection in pending]
    while ready:
        waiting = []
        for entry, projection, value in ready:
            try:
                waiting.append((entry, projection, projection.send(value)))
            except StopIteration as complete:
                kind, business_id, chain_status = complete.value
                entry.update(business_kind=kind, chain_status=chain_status)
                if not public:
                    entry["business_id"] = business_id
        keys = [(point.block_number, *call) for _, _, call in waiting]
        unsupported = reader.load_getters(keys, allow_unsupported=True) if batched else set()
        ready = []
        for entry, projection, call in waiting:
            if (point.block_number, *call) in unsupported:
                entry["unsupported"].append("business_getter_not_supported")
                continue
            try:
                ready.append((entry, projection, reader._read_call(point, *call)))
            except ReadUnsupported:
                entry["unsupported"].append("business_getter_not_supported")


def _proof_complete(gateway, point, job, events, cache):
    required = [(job.contract_name, EXPECTED[job.action])]
    if job.action == "convert_settlement":
        token = getattr(gateway.registry, "parking_token", "MockDepositToken")
        required = [("SettlementVault", "SettlementConverted"), (token, "DepositRecorded"),
                    (token, "DepositIssued"), (token, "Transfer")]
    elif job.action == "propose_policy":
        required += [("BuildingGovernance", "RuleRegistered"), ("BuildingGovernance", "RecipientRegistered")]
    elif job.action == "apply_for_support": required.append(("GrantIssuer", "SupportApplied"))
    elif job.action in {"fund_budget", "return_expired", "return_budget_expired"}: required.append(("MockDepositToken", "Transfer"))
    elif job.action == "execute_payment":
        rid = job.request_payload["request_id"]
        if getattr(gateway.registry, "supports_agreement", False):
            try:
                cache["request_entry", rid] = gateway._read_call(point, "SettlementVault", "getRequest", rid)
                gateway.payment_proof(point, rid, events)
                return True
            except (ChainMisconfigured, ValueError):
                return False
        entry = gateway._read_call(point, "SettlementVault", "getRequest", rid)
        cache["request_entry", rid] = entry
        if entry[3] == 1: required.append(("GrantIssuer", "GrantSpent"))
        paid = next((e["args"] for e in events if e["contract"] == "SettlementVault" and e["event"] == "PaymentExecuted"), None)
        if paid:
            same = paid["payerBank"].lower() == paid["payeeBank"].lower()
            required += [("InterbankSettlement", "SameBankSettled" if same else "InterbankSettled"), ("MockDepositToken", "Transfer")]
            if not same: required += [("MockWholesaleCBDC", "Transfer"), ("MockDepositTokenB", "Transfer")]
    counts = {(contract, name): sum(e["contract"] == contract and e["event"] == name for e in events) for contract, name in required}
    # A proposal may register several rules/recipients, but creation IDs are unique.
    return all(count >= 1 for count in counts.values()) and all(count == 1 for (contract, name), count in counts.items()
        if name in {"ProposalRegistered", "PaymentRequested", "PaymentExecuted", "SettlementConverted", "GrantSpent"})


def _read_activity_point(gateway, building_id, to_block):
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
    return point


def _bank_involved(item, registry, building_id, bank_role, request_sources, jobs_by_id):
    bank = registry.roles[bank_role].lower()
    token = registry.token_for_bank(bank)
    parking_bank = registry.parking_bank_for(building_id)
    governance = registry.building_contract(building_id, "BuildingGovernance")
    payment_banks = {0: parking_bank, 1: "bankA"}
    for event in item["logs"]:
        args = event["args"]
        if any(str(args.get(key, "")).lower() == bank for key in ("bank", "payerBank", "payeeBank")):
            return True
        if event["event"] in PAYMENT_EVENTS and payment_banks.get(request_sources.get(args["requestId"])) == bank_role:
            return True
        if event["contract"] == token or event["contract"] == "GrantIssuer" and bank_role == "bankA":
            return True
        if bank_role == parking_bank and (event["contract"] == governance
                or event["event"] in {"SettlementSubmitted", "SettlementConverted"}):
            return True
    if item["logs"]:
        return False

    job, audit = item["job"], item["audit"]
    action = job.action if job else audit.action
    if action in PARKING_ACTIONS:
        return bank_role == parking_bank
    if action in GRANT_ACTIONS:
        return bank_role == "bankA"
    if audit:
        linked_job = jobs_by_id.get(audit.job_id)
        if linked_job and linked_job.action == action:
            job = linked_job
    if job:
        payload = job.request_payload
        source = payload.get("source") if action == "request_payment" else request_sources.get(payload.get("request_id"))
        if source in payment_banks:
            return payment_banks[source] == bank_role
    return (job.signer_role if job else audit.actor_role) == bank_role


def _resolved_dispatch_error(audit, jobs_by_id):
    job = jobs_by_id.get(audit.job_id)
    return (audit.outcome == "DENIED" and audit.reason_code == "CHAIN_UNAVAILABLE"
            and audit.details.get("stage") == "dispatch" and audit.tx_hash is not None
            and job is not None and job.action == audit.action and job.tx_hash == audit.tx_hash
            and job.status in {"CONFIRMED", "REVERTED"})


def read_activity(gateway, session, building_id, principal, *, public=False, limit=20, offset=0,
                  from_block=None, to_block=None, bank_role=None):
    streams = dict(STREAMS)
    parking = gateway.registry.parking_token_for(building_id)
    if gateway.registry.supports_agreement:
        streams["BuildingGovernance"] += ("AgreementRecorded",)
        streams[parking] = ("DepositRecorded", "DepositIssued")
    streams = {gateway.registry.building_contract(building_id, name): names for name, names in streams.items()}
    vault = gateway.registry.wallet_for_building(building_id)
    balance_calls = [] if bank_role else [(parking, "balanceOf", vault), ("GrantIssuer", "grantBalance", vault, 0),
                                         ("GrantIssuer", "grantBalance", vault, 1)]
    deployment_history = public or bank_role is not None
    batched = PublicLedgerRead.create(gateway)
    reader = batched or gateway
    if batched:
        point, stream_events, window = batched.start(
            building_id, from_block, to_block, streams, balance_calls, deployment_history=deployment_history,
        )
    else:
        point = _read_activity_point(gateway, building_id, to_block)
        start = deployment_start(gateway, point, from_block) if deployment_history else None
        if start is not None:
            def load_blocks(numbers):
                return {number: bytes(gateway.web3.eth.get_block(number)["hash"])
                        for number in numbers}.__getitem__

            try:
                stream_events = read_deployment_events(gateway, point, streams, start,
                    lambda queries: [gateway.web3.eth.get_logs(query) for query in queries], load_blocks)
            except (OSError, RequestException, Web3Exception, ValueError) as exc:
                raise ChainUnavailable("deployment event read failed") from exc
            window = dict(from_block=start, to_block=point.block_number, full_history=False)
        else:
            stream_events = []
            for contract, names in streams.items():
                events, window = gateway._read_events(point, contract, names, from_block, point.block_number)
                stream_events.append(events)
    groups = defaultdict(list)
    for events in stream_events:
        for event in events:
            if _in_scope(event, gateway, building_id):
                groups[event["tx_hash"]].append(event)
    if gateway.registry.buildings:
        # Shared issuer transfers are tied to a single building by its GrantSpent log.
        issuer = gateway.registry.address_for("GrantIssuer").lower()
        for tx_hash, events in list(groups.items()):
            if not any(e["event"] == "GrantSpent" for e in events):
                groups[tx_hash] = [e for e in events if e["args"].get("payer", "").lower() != issuer]
                if not groups[tx_hash]:
                    del groups[tx_hash]
    balances = [dict(fund=fund, amount=int(reader._read_call(point, *call)), unit="KRW", custody=custody, source="chain")
                for call, (fund, custody) in zip(balance_calls, (
                    ("parking_revenue", f'{gateway.registry.banks[gateway.registry.parking_bank_for(building_id)].name} 예금토큰 / SettlementVault'),
                    ("operating_voucher", "GrantIssuer / program 0"),
                    ("incentive_voucher", "GrantIssuer / program 1")))]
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
    jobs_by_id = {job.id: job for job in jobs} if bank_role else {}
    for audit in audits:
        if bank_role and _resolved_dispatch_error(audit, jobs_by_id):
            continue
        descriptors["audit:" + str(audit.id)] = dict(tx_hash=None, logs=[], job=None, audit=audit,
            order=(2**64, audit.created_at.replace(tzinfo=timezone.utc).timestamp(), str(audit.id)))
    def public_order(pair):
        key, item = pair
        if item["logs"]:
            return True, item["logs"][0]["block_number"], max(e.get("log_index") or 0 for e in item["logs"]), 0, key
        job, (_, created_at, _) = item["job"], item["order"]
        block = job.block_number if job and job.block_number is not None else -1
        return bool(item["tx_hash"]), block, -1, created_at, key

    if bank_role:
        request_sources = {event["args"]["requestId"]: event["args"]["source"]
                           for events in groups.values() for event in events if event["event"] == "PaymentRequested"}
        descriptors = {key: item for key, item in descriptors.items()
                       if _bank_involved(item, gateway.registry, building_id, bank_role, request_sources, jobs_by_id)}
    candidates = sorted(descriptors.items(), key=public_order if public or bank_role else lambda pair: pair[1]["order"], reverse=True)
    privileged = bool(not public and principal and principal.roles.intersection({Role.ADMIN, Role.AUDITOR}))
    audience = "public" if public else "institution" if principal.roles.intersection(INSTITUTIONS) else "resident"
    allowed_reasons = APP_REASONS | set(REASONS.values()) | {v for pair in gateway.registry.error_by_selector().values() for v in pair if v}
    entries, state_cache, time_cache = [], {}, {}
    business_reads = []
    page = candidates[offset:offset + limit]
    receipts = batched.receipts(point, [bytes.fromhex(item["tx_hash"][2:]) for _, item in page if item["tx_hash"]]) if batched else {}
    for key, item in page:
        job, audit, tx_hash = item["job"], item["audit"], item["tx_hash"]
        own = bool(job and not public and principal and (privileged or job.user_id == principal.user_id))
        events, snapshot, status, block, demo, demo_source = [], None, "database_only", None, None, None
        missing = []
        if tx_hash:
            hash_bytes = bytes.fromhex(tx_hash[2:])
            snapshot = receipts[hash_bytes] if batched else gateway.get_receipt(hash_bytes)
            if snapshot is None and job and job.status == "NONCE_CONFLICT" and not item["logs"]:
                status = "database_only"
            elif snapshot is None:
                status = "missing_receipt" if job and job.status == "CONFIRMED" or item["logs"] else "pending"
            elif snapshot.block_number > point.block_number or snapshot.confirmations < gateway.settings.chain_confirmations:
                snapshot, status = None, "pending"
            else:
                events = [e for e in snapshot.events if _in_scope(e, gateway, building_id) and (job is not None or e["event"] in streams.get(e["contract"], ()))]
                block = snapshot.block_number
                status = "confirmed" if snapshot.status == 1 else "reverted"
                if job and snapshot.status == 1:
                    if not _proof_complete(reader, point, job, events, state_cache):
                        status = "missing_event"
                if block not in time_cache:
                    receipt_point = ReadPoint(building_id, block, snapshot.block_hash, snapshot.confirmations, 0, 0)
                    time_cache[block] = int(reader._read_call(receipt_point, "DemoClock", "timestamp"))
                demo, demo_source = time_cache[block], "receipt_block_end"
        terms = _terms(events, job)
        if bank_role and not job and any(event["event"] == "AgreementRecorded" for event in events):
            # recordAgreement closes the proposal before emitting its own identifying event.
            terms.update(action="record_agreement", category="record_agreement")
        if status == "missing_event":
            terms["effect"] = "none"
            if job.action == "execute_payment" and state_cache.get(("request_entry", job.request_payload["request_id"]), (0, 0, 0, 0))[3] == 1 and not any(e["event"] == "GrantSpent" for e in events):
                terms.update(category="voucher_payment_unverified", funds=[dict(fund="voucher_combined", amount=terms["amount"])])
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
        entry = dict(entry_key=hashlib.sha256(key.encode()).hexdigest()[:24], **terms,
            job_id=job.id if own else audit.job_id if audit and not public and principal and (privileged or audit.user_id == principal.user_id) else None,
            business_kind=None, business_id=None,
            requested_role=_role(role, privileged), signer_role=_role(signer_role, privileged),
            job_status=job.status if job else None, chain_status=None, proof_status=status, tx_hash=tx_hash,
            receipt=dict(status=snapshot.status, block_number=block, confirmations=snapshot.confirmations,
                gas_used=snapshot.receipt.get("gas_used")) if snapshot else None,
            events=_safe_events(events), reason_code=reason if reason in allowed_reasons else None, stage=stage,
            demo_timestamp=demo, demo_time_source=demo_source, block_number=block,
            block_timestamp=snapshot.block_timestamp if snapshot else None,
            source="chain+database" if (snapshot or item["logs"]) and job else "chain" if snapshot or item["logs"] else "database", unsupported=missing)
        entries.append(entry)
        if status == "confirmed":
            projection = _business(reader, events, job, state_cache, building_id)
            if batched:
                business_reads.append((entry, projection))
            else:
                _resolve_business(reader, point, [(entry, projection)], public=public)
    if batched:
        _resolve_business(reader, point, business_reads, public=public, batched=True)
    unsupported = ["external_failed_transactions_without_logs_or_jobs_not_discoverable"]
    if not deployment_history or deployment_start(gateway, point, from_block) is None:
        unsupported.insert(0, "bounded_window_not_full_history")
    if len(jobs) == 201 or len(audits) == 201: unsupported.append("database_scan_truncated")
    result = batched.result if batched else gateway._read_result
    activity = {**result(point, audience=audience, entries=entries, event_window=window, limit=limit,
        offset=offset, has_more=len(candidates) > offset + limit, unsupported=unsupported), "source": "chain+database"}
    if public:
        # DB-only entries sort after entries carrying transaction hashes. The
        # public UI hides DB-only entries and needs its own continuation flag.
        activity["has_more_chain_entries"] = any(item["tx_hash"] for _, item in candidates[offset + limit:])
    return dict(block_number=point.block_number, balances=balances, activity=activity)
