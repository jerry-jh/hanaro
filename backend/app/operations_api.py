"""Read-only indexes for a configured deployment."""
from dataclasses import replace
from typing import Annotated, Generic, Literal, TypeVar

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session
from web3 import Web3

from app.actions import HEX_ADDRESS
from app import ledger
from app.chain import ChainMisconfigured, ReadNotFound, ReadUnsupported, UNREGISTERED_RECIPIENT_SELECTOR, Web3ChainGateway
from app.deck8_evidence import load_deck8_evidence
from app.ledger_chain import deployment_start
from app.models import ChainJob, Settlement
from app.operations import CLOCK_STREAM, bank_names, business_events, event_key, interbank_rows, proof, read_snapshot
from app.read_api import PrincipalDep, _error, _gateway, _read, _session, configured_building, payment_execution_attempts
from app.schemas import ApiErrorResponse, ChainReadResponse, EventReference, LedgerActivityPage, PaymentExecutionAttempt, Role, SettlementRecordResponse
from app.settlement_api import _proof as deposit_proof, settlement_jobs
from app.settlements import deposit_confirmation

router = APIRouter(tags=["operations reads"], responses={
    code: {"model": ApiErrorResponse} for code in (401, 403, 404, 422, 501, 503)
})
SessionDep = Annotated[Session, Depends(_session)]
Limit = Annotated[int, Query(ge=1, le=200)]
Offset = Annotated[int, Query(ge=0)]
Period = Annotated[int | None, Query(ge=200001, le=999912)]
BankRole = Literal["bankA", "bankB", "bankC", "bankD", "bankE", "bankF", "bankG", "bankH"]
SETTLEMENT_STREAM = {"SettlementVault": ("SettlementSubmitted", "SettlementConverted")}
INTERBANK_STREAM = {"InterbankSettlement": ("InterbankSettled", "SameBankSettled")}
CLAIM_STATES = ("Missing", "Recorded", "Held", "Rejected", "Approved", "Issued")


class Evidence(BaseModel):
    source: Literal["chain", "database", "chain+database"]
    tx_hash: str | None
    block: int | None
    block_timestamp: int | None = None


Item = TypeVar("Item", bound=Evidence)


class OperationsPage(ChainReadResponse, Generic[Item]):
    from_block: int
    deployment_history: bool
    items: list[Item]
    offset: int
    limit: int
    has_more: bool


class BuildingItem(Evidence):
    building_id: str
    building_wallet: str
    name: str | None = None
    type: str | None = None
    bank_role: BankRole | None = None
    dong: str | None = None


class DeploymentBank(BaseModel):
    id: BankRole
    letter: str
    name: str
    role: str


class DeploymentBuilding(BaseModel):
    id: str
    name: str | None
    type: str | None
    bank_role: BankRole
    wallet: str


class DeploymentVendor(BaseModel):
    id: str
    name: str
    bank_role: BankRole
    address: str


class DeploymentResponse(BaseModel):
    default_building_id: str
    grant_issuer_address: str | None = None
    rejected_recipient: str | None = None
    banks: list[DeploymentBank]
    buildings: list[DeploymentBuilding]
    vendors: list[DeploymentVendor]


class ReceiptEvidence(BaseModel):
    tx_hash: str
    block: int
    status: Literal[0, 1]


class PaymentRetryEvidence(BaseModel):
    failed: ReceiptEvidence
    succeeded: ReceiptEvidence


class SupportOutcome(Evidence):
    building_id: str
    program: Literal[0, 1]
    period: int
    status: Literal["unallocated", "rejected", "paid", "allocated", "pending"]
    allocated_amount: int
    paid_amount: int
    first: int
    second: int
    recipient: str | None
    recipient_bank: BankRole | None
    reason: str | None
    retry_evidence: PaymentRetryEvidence | None = None


class SupportOutcomes(ChainReadResponse):
    items: list[SupportOutcome]


class SettlementTerms(BaseModel):
    period: int
    gross_amount: int
    pg_fee_amount: int
    net_amount: int
    operator_share: int


class SettlementItem(Evidence):
    settlement_id: str
    settlement_id_hex: str
    state: Literal["DRAFT", "SUBMITTED", "CONVERTED"]
    period: int | None
    building_share: int
    demo_timestamp: int | None
    record: SettlementRecordResponse | None
    evidence: SettlementTerms | None = None


class PaymentItem(Evidence):
    request_id: str
    recipient: str
    purpose: str
    amount: int
    payment_source: Literal[0, 1]
    period: int
    demo_timestamp: int | None
    creation_block_timestamp: int | None = None
    chain_status: Literal["AwaitingApproval", "Ready", "Paid"]
    approvals: int
    approvals_required: int
    service_confirmed: bool
    creation_event: EventReference
    execution_event: EventReference | None
    from_bank: str | None
    to_bank: str | None
    execution_attempts: list[PaymentExecutionAttempt] = Field(default_factory=list)


class PaymentRequestRefusal(BaseModel):
    tx_hash: str
    block: int
    block_timestamp: int | None
    reason_code: str
    recipient: str
    purpose: str
    amount: int
    payment_source: Literal[0, 1]


class PaymentRequestPage(OperationsPage[PaymentItem]):
    request_refusals: list[PaymentRequestRefusal]


class ClaimItem(Evidence):
    program: int
    period: int
    first: int
    second: int
    amount: int
    status: str
    reason_code: str | None
    contract_address: str
    issued_amount: int
    demo_timestamp: int | None
    approval_ready: bool | None
    approval_error: str | None
    expected_amount: int | None
    decision_event: EventReference | None
    decision_timestamp: int | None
    decision_block_timestamp: int | None = None
    record_event: EventReference | None
    record_timestamp: int | None
    record_block_timestamp: int | None = None


class GrantItem(Evidence):
    event: str
    program: int
    amount: int
    recipient: str | None = None
    purpose: str | None = None
    period: int | None = None
    demo_timestamp: int | None


class AccountItem(Evidence):
    bank_role: str
    bank_address: str
    token_address: str
    bank_name: str | None = None
    bank_letter: str | None = None
    bank_purpose: str | None = None
    balance: int
    issued: int | None
    redeemed: int | None
    incoming: int | None
    outgoing: int | None


class InterbankItem(Evidence):
    log_index: int
    timestamp: int | None
    same_bank: bool
    from_bank: str | None
    to_bank: str | None
    from_bank_address: str
    to_bank_address: str
    payer: str
    payee: str
    amount: int


class VendorItem(Evidence):
    vendor_role: str
    address: str
    bank_role: str
    balance: int


class BankTransactionItem(Evidence):
    event: str
    account: str
    amount: int
    timestamp: int | None
    log_index: int
    counterparty: str | None = None


class BankCustomerItem(Evidence):
    address: str
    bank_role: str
    token_address: str
    building_id: str | None = None
    customer_role: str | None = None
    balance: int


def _building_metadata(gateway, principal):
    registry = gateway.registry
    if registry.buildings:
        return [dict(id=id_, name=item.name, type=item.kind, bank_role=item.bank, wallet=item.wallet)
                for id_, item in registry.buildings.items() if id_ in principal.building_ids]
    building_id = gateway.default_building_id
    return [dict(id=building_id, name=None, type=None, bank_role=registry.parking_bank_role,
                 wallet=registry.wallet_for_building(building_id))] if building_id in principal.building_ids else []


def _index_building(request, principal):
    building_id = configured_building(request)
    if building_id in principal.building_ids:
        return building_id
    registry = getattr(request.app.state.chain_gateway, "registry", None)
    buildings = getattr(registry, "buildings", {})
    return next((id_ for id_ in buildings if id_ in principal.building_ids), building_id)


@router.get("/v1/deployment", response_model=DeploymentResponse)
def deployment(request: Request, principal: PrincipalDep):
    gateway = _gateway(request, principal, _index_building(request, principal))
    registry = gateway.registry
    return dict(default_building_id=gateway.default_building_id,
                grant_issuer_address=registry.addresses.get("GrantIssuer"),
                rejected_recipient=registry.rejected_recipient,
                banks=[dict(id=id_, letter=bank.letter, name=bank.name, role=bank.role)
                       for id_, bank in registry.banks.items()],
                buildings=_building_metadata(gateway, principal),
                vendors=[dict(id=id_, name=registry.banks[bank].role, bank_role=bank, address=registry.roles[id_])
                         for id_, bank in registry.vendor_banks.items()])


def _page(gateway, result, point, start, items, limit, offset):
    return result(
        point, from_block=start, deployment_history=start == gateway.registry.deployment_block,
        items=items[offset:offset + limit], offset=offset, limit=limit, has_more=len(items) > limit + offset,
    )


@router.get("/v1/buildings", response_model=OperationsPage[BuildingItem])
def buildings(request: Request, principal: PrincipalDep):
    building_id = _index_building(request, principal)
    gateway = _gateway(request, principal, building_id)

    def load():
        point = gateway._read_point(building_id, public_read=True)
        start = deployment_start(gateway, point, None)
        if start is None:
            start = max(0, point.block_number - 1999)
        rows = [dict(**proof(None, block=point.block_number), building_id=item["id"],
                     building_wallet=item["wallet"], name=item["name"], type=item["type"], bank_role=item["bank_role"])
                for item in _building_metadata(gateway, principal)]
        return _page(gateway, gateway._read_result, point, start, rows, len(rows), 0)

    return _read(OperationsPage[BuildingItem], load)


def _settlement_text(key):
    try:
        text = bytes.fromhex(key[2:]).rstrip(b"\x00").decode()
    except UnicodeDecodeError:
        return key
    return text if text.isprintable() else key


def _settlement_record(session, gateway, row, principal, bank_role):
    disclose = bool(principal.roles.intersection({Role.PLATFORM, Role.BANK_A, Role(bank_role), Role.ADMIN, Role.AUDITOR}))
    submit, convert = settlement_jobs(session, gateway, row)
    if row.submit_job_id and submit is None:
        return None
    deposit = deposit_confirmation(session, row) if submit else None
    return dict(record_id=row.id, period=row.period, settlement_id=row.settlement_id_text,
                building_share=int(row.building_share), gross_amount=int(row.gross_amount), pg_fee_amount=int(row.pg_fee_amount),
                net_amount=int(row.net_amount), operator_share=int(row.operator_share), state=row.state,
                offchain_reference=submit.request_payload.get("evidence_reference") if submit and disclose else None,
                submit_job_id=submit.id if submit else None, convert_job_id=convert.id if convert else None,
                deposit_confirmation=deposit_proof(deposit, row.settlement_id_bytes32, disclose) if deposit else None)


@router.get("/v1/buildings/{building_id}/settlements", response_model=OperationsPage[SettlementItem])
def settlements(building_id: str, request: Request, principal: PrincipalDep, session: SessionDep,
                period: Period = None, limit: Limit = 100, offset: Offset = 0):
    gateway = _gateway(request, principal, building_id)

    def load():
        archive = load_deck8_evidence(gateway.registry) if building_id == gateway.default_building_id else None
        parking = archive["parkingSettlement"] if archive else None
        point, events, start, _, result = read_snapshot(gateway, building_id, SETTLEMENT_STREAM | CLOCK_STREAM)
        indexed = {event["args"]["settlementId"]: (event, timestamp) for event, timestamp in business_events(events)}
        records = {Web3.to_hex(row.settlement_id_bytes32): row for row in session.scalars(
            select(Settlement).where(Settlement.building_id == building_id).order_by(Settlement.created_at.desc(), Settlement.id)
        )}
        items = []
        ordered = sorted(indexed.items(), key=lambda pair: event_key(pair[1][0]), reverse=True)
        states = gateway._read_many(point, tuple(
            ("SettlementVault", "getSettlement", bytes.fromhex(key[2:])) for key, _ in ordered
        ))
        for (key, (event, timestamp)), (share, converted, exists) in zip(ordered, states, strict=True):
            event_share = event["args"]["amount" if event["event"] == "SettlementConverted" else "buildingShare"]
            if not exists or converted != (event["event"] == "SettlementConverted") or share != event_share:
                raise ChainMisconfigured("settlement getter did not match its latest event")
            row = records.pop(key, None)
            record = (_settlement_record(session, gateway, row, principal, gateway.registry.parking_bank_for(building_id))
                      if row is not None and int(row.building_share) == share else None)
            evidence = None
            if (parking and converted and parking["conversion"]["status"] == 1
                    and parking["conversion"]["hash"] == event["tx_hash"]
                    and parking["conversion"]["block"] == event["block_number"] and parking["buildingShare"] == share):
                evidence = dict(period=archive["scenarioPeriod"], gross_amount=parking["gross"],
                                pg_fee_amount=parking["pgFee"], net_amount=parking["settled"],
                                operator_share=parking["platformShare"])
            month = evidence["period"] if evidence else record["period"] if record else None
            if period is None or month == period:
                items.append(dict(**proof(event, "chain+database" if record else "chain"),
                                  settlement_id=record["settlement_id"] if record else _settlement_text(key),
                                  settlement_id_hex=key, state="CONVERTED" if converted else "SUBMITTED",
                                  period=month, building_share=share, record=record, evidence=evidence, demo_timestamp=timestamp))
        for key, row in records.items():
            if period is None or row.period == period:
                # Database state alone cannot substantiate a submission or conversion.
                record = _settlement_record(session, gateway, row, principal, gateway.registry.parking_bank_for(building_id))
                if record is not None:
                    items.append(dict(**proof(None, "database"), settlement_id=row.settlement_id_text, settlement_id_hex=key,
                                      state="DRAFT", period=row.period, building_share=int(row.building_share),
                                      record=record, demo_timestamp=None))
        return _page(gateway, result, point, start, items, limit, offset)

    return _read(OperationsPage[SettlementItem], load)


def _payment_request_refusals(session: Session, gateway: Web3ChainGateway, building_id: str,
                              block_number: int) -> list[PaymentRequestRefusal]:
    vault = gateway.registry.wallet_for_building(building_id)
    jobs = session.execute(select(ChainJob.request_payload, ChainJob.tx_hash, ChainJob.block_number,
                                  ChainJob.block_hash, ChainJob.error_code).where(
        ChainJob.building_id == building_id, ChainJob.chain_id == gateway.settings.chain_id,
        func.lower(ChainJob.contract_address) == vault.lower(), ChainJob.action == "request_payment",
        ChainJob.status == "REVERTED", ChainJob.receipt_status == 0,
        ChainJob.precheck_selector == UNREGISTERED_RECIPIENT_SELECTOR, ChainJob.error_code == "UNREGISTERED_RECIPIENT",
        ChainJob.request_payload["allow_recipient_revert"].as_boolean().is_(True),
        ChainJob.tx_hash.is_not(None), ChainJob.block_hash.is_not(None), ChainJob.block_number <= block_number,
    ).order_by(ChainJob.block_number.desc(), ChainJob.receipt_json["transaction_index"].as_integer().desc(),
               ChainJob.created_at.desc(), ChainJob.id))
    refusals = []
    for payload, tx_hash, block, block_hash, reason in jobs:
        header = gateway.read_block_header(block, block_hash)
        refusals.append(PaymentRequestRefusal(
            tx_hash=Web3.to_hex(tx_hash), block=block, block_timestamp=header.get("timestamp") if header else None,
            reason_code=reason, recipient=payload["recipient"], purpose=payload["purpose"],
            amount=payload["amount"], payment_source=payload["source"],
        ))
    return refusals


@router.get("/v1/buildings/{building_id}/requests", response_model=PaymentRequestPage)
def payment_requests(building_id: str, request: Request, principal: PrincipalDep, session: SessionDep,
                     limit: Limit = 100, offset: Offset = 0):
    gateway = _gateway(request, principal, building_id)

    def load():
        streams = {"SettlementVault": ("PaymentRequested", "PaymentExecuted")} | CLOCK_STREAM
        point, events, start, _, result = read_snapshot(gateway, building_id, streams, include_block_timestamps=True)
        requests, executed = {}, {}
        for event, timestamp in business_events(events):
            target = requests if event["event"] == "PaymentRequested" else executed
            target[event["args"]["requestId"]] = event, timestamp
        ids = list(reversed(requests))[offset:offset + limit]
        attempts = payment_execution_attempts(session, gateway, building_id, point.block_number, ids)
        purposes = list(dict.fromkeys(requests[key][0]["args"]["purpose"] for key in ids))
        rule_calls = tuple(("BuildingGovernance", "rule", bytes.fromhex(purpose[2:])) for purpose in purposes)
        state_calls = tuple(("SettlementVault", "getRequest", key) for key in ids)
        status_calls = tuple(("SettlementVault", "requestStatus", key) for key in ids)
        values = gateway._read_many(point, rule_calls + state_calls + status_calls)
        rules = values[:len(rule_calls)]
        states = values[len(rule_calls):len(rule_calls) + len(ids)]
        statuses = values[len(rule_calls) + len(ids):]
        thresholds = {purpose: rule[1] for purpose, rule in zip(purposes, rules, strict=True)}
        names = bank_names(gateway)
        parking_bank = gateway.registry.parking_bank_for(building_id)
        items = []
        for key, state, status in zip(ids, states, statuses, strict=True):
            amount, recipient, purpose, source, period, approvals, service, paid = state
            event, timestamp = requests[key]
            args = event["args"]
            purpose = Web3.to_hex(purpose)
            if (amount, recipient.lower(), purpose, source, period) != (
                args["amount"], args["recipient"].lower(), args["purpose"], args["source"], args["period"]
            ):
                raise ChainMisconfigured("payment request getter did not match its creation event")
            execution = executed[key][0] if key in executed else None
            required = thresholds[purpose]
            if status not in range(3) or paid != (status == 2):
                raise ChainMisconfigured("payment request getter did not match its status")
            detail = execution["args"] if execution else {}
            from_bank = names.get(detail["payerBank"].lower()) if execution else parking_bank if source == 0 else "bankA"
            to_bank = names.get(detail["payeeBank"].lower()) if execution else None
            items.append(dict(**proof(execution or event), request_id=str(key), recipient=recipient, purpose=purpose,
                              amount=amount, payment_source=source, period=period, demo_timestamp=timestamp,
                              creation_block_timestamp=event["block_timestamp"],
                              chain_status=("AwaitingApproval", "Ready", "Paid")[status],
                              approvals=approvals, approvals_required=required, service_confirmed=service,
                              creation_event=event, execution_event=execution, from_bank=from_bank, to_bank=to_bank,
                              execution_attempts=attempts.get(key, [])))
        return result(point, from_block=start, deployment_history=start == gateway.registry.deployment_block,
                      items=items, offset=offset, limit=limit, has_more=len(requests) > limit + offset,
                      request_refusals=_payment_request_refusals(session, gateway, building_id, point.block_number))

    return _read(PaymentRequestPage, load)


@router.get("/v1/buildings/{building_id}/claims", response_model=OperationsPage[ClaimItem])
def claims(building_id: str, request: Request, principal: PrincipalDep, period: Period = None, limit: Limit = 100, offset: Offset = 0):
    gateway = _gateway(request, principal, building_id)

    def load():
        streams = {"GrantIssuer": ("MonthRecorded", "ClaimApproved", "ClaimHeld", "ClaimRejected", "GrantIssued")} | CLOCK_STREAM
        point, events, start, _, result = read_snapshot(gateway, building_id, streams, include_block_timestamps=True)
        vault = gateway.registry.wallet_for_building(building_id)
        keys, decisions, submissions = {}, {}, {}
        for event, timestamp in business_events(events):
            args = event["args"]
            if args["building"].lower() == vault.lower() and (period is None or args["period"] == period):
                key = (args["program"], args["period"])
                keys.pop(key, None)
                keys[key] = event, timestamp
                if event["event"] in ("ClaimApproved", "ClaimHeld", "ClaimRejected"):
                    decisions[key] = event, timestamp
                elif event["event"] == "MonthRecorded":
                    submissions[key] = event, timestamp
        page_keys = list(reversed(keys))[offset:offset + limit]
        states = gateway._read_many(point, tuple(("GrantIssuer", "getClaim", vault, *key) for key in page_keys))
        reviewable = [key for key, state in zip(page_keys, states, strict=True) if state[3] in (1, 2)]
        selectors, programs = {}, {}
        if reviewable:
            district = gateway.registry.roles["district"]
            selectors = dict(zip(reviewable, gateway._read_many(point, tuple(
                ("GrantIssuer", "precheckApproval", district, vault, *key) for key in reviewable
            )), strict=True))
            program_ids = sorted({key[0] for key in reviewable})
            programs = dict(zip(program_ids, gateway._read_many(point, tuple(
                ("GrantIssuer", "programs", program) for program in program_ids
            )), strict=True))
        items = []
        errors = gateway.registry.error_by_selector()
        for (program, month), (first, second, amount, status, reason) in zip(page_keys, states, strict=True):
            key = program, month
            event, timestamp = keys[key]
            if not 0 < status < len(CLAIM_STATES):
                raise ChainMisconfigured("unknown claim status")
            reason_code = reason.rstrip(b"\x00").decode("ascii", errors="replace")
            selector = selectors.get(key)
            ready = selector == bytes(4) if selector is not None else None
            error = None
            expected = None
            if ready:
                _, rate, _, cap, _ = programs[program]
                expected = first * rate if program == 0 else min(first * rate, cap)
            elif selector is not None:
                name, code = errors.get(bytes(selector), (None, None))
                error = code or name or Web3.to_hex(selector)
            decision_event, decision_timestamp = decisions.get(key, (None, None))
            record_event, record_timestamp = submissions.get(key, (None, None))
            items.append(dict(**proof(event), program=program, period=month, first=first, second=second, amount=amount,
                              status=CLAIM_STATES[status], reason_code=reason_code if reason_code in
                              {"CAPACITY_REDUCED", "USAGE_BELOW_THRESHOLD", "MANUAL_REVIEW"} else None,
                              issued_amount=amount if status == 5 else 0, demo_timestamp=timestamp,
                              contract_address=gateway.registry.address_for("GrantIssuer"),
                              approval_ready=ready, approval_error=error, expected_amount=expected,
                              decision_event=decision_event, decision_timestamp=decision_timestamp,
                              decision_block_timestamp=decision_event["block_timestamp"] if decision_event else None,
                              record_event=record_event, record_timestamp=record_timestamp,
                              record_block_timestamp=record_event["block_timestamp"] if record_event else None))
        return result(point, from_block=start, deployment_history=start == gateway.registry.deployment_block,
                      items=items, offset=offset, limit=limit, has_more=len(keys) > limit + offset)

    return _read(OperationsPage[ClaimItem], load)


@router.get("/v1/buildings/{building_id}/grant-activity", response_model=OperationsPage[GrantItem])
def grant_activity(building_id: str, request: Request, principal: PrincipalDep, limit: Limit = 100, offset: Offset = 0):
    gateway = _gateway(request, principal, building_id)

    def load():
        streams = {"GrantIssuer": ("GrantIssued", "GrantSpent", "GrantReturned", "BudgetFunded", "BudgetReturned")} | CLOCK_STREAM
        point, events, start, _, result = read_snapshot(gateway, building_id, streams, include_block_timestamps=True)
        vault = gateway.registry.wallet_for_building(building_id)
        rows = []
        for event, timestamp in business_events(events):
            args = event["args"]
            if args.get("building", vault).lower() != vault.lower():
                continue
            common = dict(**proof(event), event=event["event"], demo_timestamp=timestamp)
            if event["event"] == "GrantSpent":
                for program, key in enumerate(("operatingAmount", "incentiveAmount")):
                    if args[key]:
                        rows.append(dict(**common, program=program, amount=args[key], recipient=args["recipient"], purpose=args["purpose"]))
            else:
                rows.append(dict(**common, program=args["program"], amount=args["amount"],
                                 period=args.get("period"), recipient=args.get("returnWallet")))
        return _page(gateway, result, point, start, rows[::-1], limit, offset)

    return _read(OperationsPage[GrantItem], load)


@router.get("/v1/support/outcomes", response_model=SupportOutcomes)
def support_outcomes(request: Request, principal: PrincipalDep, period: Period = None):
    building_id = _index_building(request, principal)
    gateway = _gateway(request, principal, building_id)
    registry = gateway.registry
    if period is not None and not 1 <= period % 100 <= 12:
        raise _error(422, "INVALID_PERIOD", "period must use YYYYMM with a valid calendar month")

    def load():
        if not registry.buildings:
            raise ReadUnsupported("building support outcomes require a multi-building manifest")
        buildings = {id_: item for id_, item in registry.buildings.items() if id_ in principal.building_ids}
        streams = {"GrantIssuer": ("ClaimHeld", "ClaimRejected", "GrantIssued", "GrantSpent")}
        vaults = {registry.building_contract(id_, "SettlementVault"): item.wallet.lower() for id_, item in buildings.items()}
        streams.update({name: ("PaymentExecuted",) for name in vaults})
        point, events, _, _, result = read_snapshot(gateway, building_id, streams)
        point = replace(point, period=int(gateway._read_call(point, "DemoClock", "period")))
        month = period or registry.scenario_period or point.period
        payments = {event["tx_hash"]: event for event in events
                    if event["event"] == "PaymentExecuted" and event["args"]["period"] == month}
        decisions, payouts = {}, {}
        for event in events:
            args = event["args"]
            if event["event"] == "GrantSpent":
                payment = payments.get(event["tx_hash"])
                if (payment is None or vaults.get(payment["contract"]) != args["building"].lower()
                        or payment["args"]["recipient"].lower() != args["recipient"].lower()):
                    continue
                for program, key in enumerate(("operatingAmount", "incentiveAmount")):
                    if args[key]:
                        payouts.setdefault((args["building"].lower(), program), []).append((payment, args[key]))
            elif event["contract"] == "GrantIssuer" and args["period"] == month:
                decisions[args["building"].lower(), args["program"]] = event

        terms = [(id_, building.wallet, program) for id_, building in buildings.items() for program in (0, 1)]
        claims = gateway._read_many(point, tuple(("GrantIssuer", "getClaim", wallet, program, month)
                                                 for _, wallet, program in terms))
        names = bank_names(gateway)
        rows = []
        for (id_, wallet, program), (first, second, amount, state, claim_reason) in zip(terms, claims, strict=True):
            key = wallet.lower(), program
            evidence = decisions.get(key)
            paid = payouts.get(key, [])
            allocated_amount = int(amount) if state == 5 else 0
            paid_amount = sum(amount for _, amount in paid)
            recipient = recipient_bank = reason = None
            if paid:
                evidence = paid[-1][0]
                recipient = evidence["args"]["recipient"]
                recipient_bank = names.get(evidence["args"]["payeeBank"].lower())
                status = "paid"
            elif state == 5:
                status = "allocated"
                if (id_ == registry.default_building_id and month == registry.scenario_period
                        and registry.rejected_recipient is not None and evidence is not None):
                    # The Deck8 demo request is a precheck, so it has a block and a selector.
                    anchor = replace(point, block_number=evidence["block_number"])
                    purpose = (b"painting" if program == 0 else b"lighting").ljust(32, b"\0")
                    selector = gateway._read_call(anchor, "SettlementVault", "precheckRequest",
                        registry.roles["representative"], allocated_amount, registry.rejected_recipient, purpose, 1)
                    if registry.error_by_selector().get(bytes(selector), (None, None))[1] == "UNREGISTERED_RECIPIENT":
                        status, reason, recipient = "rejected", "UNREGISTERED_RECIPIENT", registry.rejected_recipient
            elif state in (2, 3):
                status = "unallocated"
                reason = bytes(claim_reason).rstrip(b"\0").decode("ascii", errors="replace") or None
            else:
                status = "pending" if state else "unallocated"
            chain_proof = proof(evidence, block=point.block_number)
            if status == "rejected":
                chain_proof["tx_hash"] = None
            retry_evidence = (_lighting_retry_evidence(registry, paid)
                              if paid and id_ == "building-3" and program == 1 and month == registry.scenario_period
                              else None)
            rows.append(dict(**chain_proof, building_id=id_, program=program, period=month, status=status,
                             allocated_amount=allocated_amount, paid_amount=paid_amount, first=first, second=second,
                             recipient=recipient, recipient_bank=recipient_bank, reason=reason,
                             retry_evidence=retry_evidence))
        return result(point, items=rows)

    return _read(SupportOutcomes, load)


def _lighting_retry_evidence(registry, paid):
    # Reverted calls emit no logs. Pair the recorded failure with the payment observed in this snapshot.
    report = load_deck8_evidence(registry)
    if not report:
        return None
    failed = report["payments"]["issuanceHeld"]
    succeeded = report["payments"]["lightingRetry"]
    if (failed["status"], succeeded["status"]) != (0, 1) or failed["block"] >= succeeded["block"]:
        return None
    if any(failed[key] != succeeded[key] for key in ("address", "requestId", "amount")):
        return None
    for payment, amount in paid:
        if (payment["tx_hash"], payment["block_number"], payment["args"].get("requestId"), amount) == (
            succeeded["hash"], succeeded["block"], succeeded["requestId"], succeeded["amount"],
        ):
            return {
                "failed": {"tx_hash": failed["hash"], "block": failed["block"], "status": failed["status"]},
                "succeeded": {"tx_hash": succeeded["hash"], "block": succeeded["block"], "status": succeeded["status"]},
            }
    return None


def _banks(gateway):
    for role in gateway.registry.banks:
        address = gateway.registry.roles[role]
        yield role, address, gateway.registry.token_for_bank(address)


@router.get("/v1/banks/accounts", response_model=OperationsPage[AccountItem])
def accounts(request: Request, principal: PrincipalDep):
    building_id = configured_building(request)
    gateway = _gateway(request, principal, building_id)

    def load():
        banks = list(_banks(gateway))
        streams = {"MockWholesaleCBDC": ("BankRegistered", "WholesaleIssued")} | INTERBANK_STREAM
        streams |= {token: ("DepositRedeemed",) for _, _, token in banks}
        point, events, start, balances, result = read_snapshot(gateway, building_id, streams,
            tuple(("MockWholesaleCBDC", "balanceOf", address) for _, address, _ in banks))
        complete = start == gateway.registry.deployment_block
        totals = {address.lower(): dict(issued=0, redeemed=0, incoming=0, outgoing=0) for _, address, _ in banks}
        registered = {}
        for event in events:
            args = event["args"]
            name = event["event"]
            if name == "BankRegistered":
                registered[args["bank"].lower()] = event
            elif name in {"WholesaleIssued", "DepositRedeemed"} and args["bank"].lower() in totals:
                totals[args["bank"].lower()]["issued" if name == "WholesaleIssued" else "redeemed"] += args["amount"]
            elif name == "InterbankSettled":
                for field, direction in (("payerBank", "outgoing"), ("payeeBank", "incoming")):
                    if args[field].lower() in totals:
                        totals[args[field].lower()][direction] += args["amount"]
        rows = []
        for (role, address, token), balance in zip(banks, balances, strict=True):
            record = registered.get(address.lower())
            metadata = gateway.registry.banks[role]
            row = dict(**proof(record, block=point.block_number), bank_role=role, bank_address=address,
                       token_address=gateway.registry.address_for(token), balance=balance,
                       bank_name=metadata.name, bank_letter=metadata.letter, bank_purpose=metadata.role)
            row.update({key: value if complete else None for key, value in totals[address.lower()].items()})
            rows.append(row)
        return _page(gateway, result, point, start, rows, len(banks), 0)

    return _read(OperationsPage[AccountItem], load)


@router.get("/v1/interbank", response_model=OperationsPage[InterbankItem])
def interbank(request: Request, principal: PrincipalDep, limit: Limit = 100, offset: Offset = 0,
              recipient: Annotated[str | None, Query(pattern=HEX_ADDRESS)] = None):
    building_id = configured_building(request)
    gateway = _gateway(request, principal, building_id)

    def load():
        point, events, start, _, result = read_snapshot(gateway, building_id, INTERBANK_STREAM | CLOCK_STREAM,
                                                        include_block_timestamps=True)
        rows = [row for row in interbank_rows(gateway, events)
                if recipient is None or row["payee"].lower() == recipient.lower()]
        return _page(gateway, result, point, start, rows[::-1], limit, offset)

    return _read(OperationsPage[InterbankItem], load)


@router.get("/v1/banks/{bank_role}/transactions", response_model=OperationsPage[BankTransactionItem])
def bank_transactions(bank_role: BankRole, request: Request,
                      principal: PrincipalDep, limit: Limit = 100, offset: Offset = 0):
    building_id = configured_building(request)
    gateway = _gateway(request, principal, building_id)

    def load():
        bank = gateway.registry.roles.get(bank_role)
        if bank_role not in gateway.registry.banks:
            raise ReadNotFound("bank is not configured for this deployment")
        token = gateway.registry.token_for_bank(bank)
        streams = CLOCK_STREAM | INTERBANK_STREAM | {
            token: ("DepositIssued", "DepositRedeemed"), "MockWholesaleCBDC": ("WholesaleIssued",),
        }
        point, events, start, _, result = read_snapshot(gateway, building_id, streams, include_block_timestamps=True)
        names = bank_names(gateway)
        rows = []
        for event, timestamp in business_events(events):
            args = event["args"]
            accounts = {"payer": args.get("payerBank"), "payee": args.get("payeeBank")}
            if "bank" in args:
                if args["bank"].lower() != bank.lower():
                    continue
                account = args.get("customer") or args.get("payee") or bank
                rows.append(dict(**proof(event), event=event["event"], account=account, amount=args["amount"],
                                 timestamp=timestamp, log_index=event["log_index"]))
            else:
                for party, address in accounts.items():
                    if address and address.lower() == bank.lower():
                        other = accounts["payee" if party == "payer" else "payer"]
                        rows.append(dict(**proof(event), event="InterbankSent" if party == "payer" else "InterbankReceived",
                                         account=args[party], amount=args["amount"], timestamp=timestamp,
                                         log_index=event["log_index"], counterparty=names.get(other.lower())))
        return _page(gateway, result, point, start, rows[::-1], limit, offset)

    return _read(OperationsPage[BankTransactionItem], load)


@router.get("/v1/banks/{bank_role}/customers", response_model=OperationsPage[BankCustomerItem])
def bank_customers(bank_role: BankRole, request: Request,
                   principal: PrincipalDep, limit: Limit = 100, offset: Offset = 0):
    building_id = configured_building(request)
    gateway = _gateway(request, principal, building_id)

    def load():
        bank = gateway.registry.roles.get(bank_role)
        if bank_role not in gateway.registry.banks:
            raise ReadNotFound("bank is not configured for this deployment")
        token = gateway.registry.token_for_bank(bank)
        point, events, start, _, result = read_snapshot(gateway, building_id, {"MockWholesaleCBDC": ("CustomerRegistered",)})
        registrations = {event["args"]["customer"]: event for event in events
                         if event["args"]["bank"].lower() == bank.lower()}
        customers = list(registrations)
        balances = gateway._read_many(point, tuple((token, "balanceOf", address) for address in customers))
        registered_buildings = {item["wallet"].lower(): item["id"] for item in _building_metadata(gateway, principal)}
        roles = {address.lower(): role for role, address in gateway.registry.roles.items()}
        roles[gateway.registry.address_for("GrantIssuer").lower()] = "grantIssuer"
        rows = [
            dict(**proof(registrations[address]), address=address, bank_role=bank_role,
                 token_address=gateway.registry.address_for(token), balance=balance,
                 building_id=registered_buildings.get(address.lower()), customer_role=roles.get(address.lower()))
            for address, balance in zip(customers, balances, strict=True)
        ]
        return _page(gateway, result, point, start, rows, limit, offset)

    return _read(OperationsPage[BankCustomerItem], load)


@router.get("/v1/banks/{bank_role}/activity", response_model=LedgerActivityPage)
def bank_activity(bank_role: BankRole, request: Request, principal: PrincipalDep, session: SessionDep,
                  limit: Annotated[int, Query(ge=1, le=100)] = 100, offset: Offset = 0,
                  building_id: str | None = None):
    building_id = building_id or configured_building(request)
    gateway = _gateway(request, principal, building_id)

    def load():
        if bank_role not in gateway.registry.banks:
            raise ReadNotFound("bank is not configured for this deployment")
        try:
            return ledger.read_activity(gateway, session, building_id, principal, limit=limit, offset=offset,
                                        bank_role=bank_role)["activity"]
        except SQLAlchemyError as exc:
            raise _error(503, "DATABASE_UNAVAILABLE", "Bank activity database data could not be read") from exc

    return _read(LedgerActivityPage, load)


@router.get("/v1/vendors", response_model=OperationsPage[VendorItem])
def vendors(request: Request, principal: PrincipalDep, limit: Limit = 100, offset: Offset = 0):
    building_id = configured_building(request)
    gateway = _gateway(request, principal, building_id)

    def load():
        streams = {"MockWholesaleCBDC": ("CustomerRegistered",)}
        point, events, start, _, result = read_snapshot(gateway, building_id, streams)
        names = bank_names(gateway)
        known = {address.lower(): role for role, address in gateway.registry.roles.items() if role.lower().endswith("vendor")}
        registrations = {}
        for event in events:
            address, bank = event["args"]["customer"], event["args"]["bank"]
            role = known.get(address.lower())
            if role and bank.lower() in names:
                registrations[address.lower(), bank.lower()] = (event, role, address, bank)
        values = list(registrations.values())
        balances = gateway._read_many(point, tuple((gateway.registry.token_for_bank(bank), "balanceOf", address)
                                                  for _, _, address, bank in values))
        rows = [dict(**proof(event), vendor_role=role, address=address, bank_role=names[bank.lower()], balance=balance)
                for (event, role, address, bank), balance in zip(values, balances, strict=True)]
        return _page(gateway, result, point, start, rows, limit, offset)

    return _read(OperationsPage[VendorItem], load)
