"""Private household reads and individual database ballots."""
from collections import defaultdict
from dataclasses import replace
from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, ConfigDict, StrictBool
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from web3 import Web3

from app.chain import ChainMisconfigured, ReadEvidenceMissing, ReadNotFound
from app.ledger_chain import PublicLedgerRead
from app.models import ResidentBallot, ResidentMaintenanceFee
from app.operations import read_snapshot
from app.read_api import PrincipalDep, UIntId, _error, _gateway, _read, _session
from app.schemas import ApiErrorResponse, ChainReadResponse, EventWindow, ProposalRead, Role

Resident = Literal["102", "103", "104"]
Fund = Literal["parking_revenue", "operating_voucher", "incentive_voucher"]
RESIDENT_ROLES = {"102": Role.OWNER1, "103": Role.OWNER2, "104": Role.OWNER3}
FUNDS = ("parking_revenue", "operating_voucher", "incentive_voucher")
PROPOSAL_LIMIT = 40
router = APIRouter(tags=["resident"], responses={
    code: {"model": ApiErrorResponse} for code in (401, 403, 404, 409, 422, 501, 503)
})


class Evidence(BaseModel):
    source: Literal["chain", "database", "chain+database"]
    tx_hash: str | None = None
    block: int | None = None


class PaymentBenefit(Evidence):
    request_id: str
    purpose: str
    amount: int
    funds: dict[Fund, int]


class FundBenefit(Evidence):
    paid_amount: int
    household_share: int | None
    unallocated_remainder: int | None


class Benefits(Evidence):
    owner_count: int
    complete: bool
    funds: dict[Fund, FundBenefit]
    total_share: int | None
    parking_fee_reduction: int | None
    formula: str
    payments: list[PaymentBenefit]


class MaintenanceFee(Evidence):
    amount: int
    evidence_reference: str


class BallotInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    support: StrictBool


class Ballot(Evidence):
    proposal_id: str
    resident: Resident
    support: bool
    recorded_at: datetime


class BallotTally(Evidence):
    in_favor: int
    opposed: int


class ResidentProposal(ProposalRead, Evidence):
    registered_tx_hash: str | None
    registered_block: int | None
    my_ballot: Ballot | None
    ballots: BallotTally
    can_vote: bool


class ResidentSnapshot(ChainReadResponse, Evidence):
    source: Literal["chain", "chain+database"]
    resident: Resident
    block: int
    benefit_period: int
    balances: dict[Fund, int]
    balance_provenance: Evidence
    benefits: Benefits
    maintenance_fee: MaintenanceFee | None
    applied_fee_reduction: int | None
    payable_amount: int | None
    proposals: list[ResidentProposal]
    total_weight: int
    has_older_proposals: bool
    active_policy_id: str | None
    event_window: EventWindow


class VoteContext(ChainReadResponse):
    registered_tx_hash: str
    can_vote: bool


def _resident_gateway(request, principal, building, resident):
    gateway = _gateway(request, principal, building)
    if building != gateway.default_building_id:
        raise _error(404, "BUILDING_NOT_CONFIGURED", "Resident units are configured for the demo building")
    role = RESIDENT_ROLES[resident]
    if role not in principal.roles:
        raise _error(403, "RESIDENT_FORBIDDEN", "This role cannot access the requested household")
    return gateway, gateway.registry.roles[role.value]


def _ballot_key(gateway, building_id, proposal_id, tx_hash, resident):
    return (*_ballot_scope(gateway, building_id), proposal_id, tx_hash, resident)


def _ballot_scope(gateway, building_id):
    return gateway.settings.chain_id, gateway.registry.address_for("BuildingGovernance").lower(), building_id


def _ballot_read(row):
    timestamp = row.recorded_at
    return Ballot(source="database", proposal_id=row.proposal_id, resident=row.resident, support=row.support,
                  recorded_at=timestamp if timestamp.tzinfo else timestamp.replace(tzinfo=timezone.utc))


def _proposal_events(events, proposal_id):
    by_id = [event for event in events
             if event["args"].get("proposalId", event["args"].get("id")) == proposal_id]
    created = next((e for e in by_id if e["event"] == "ProposalRegistered"), None)
    closed = next((e for e in by_id if e["event"] == "ProposalClosedEvent"), None)
    return created, closed


def _vote_context(gateway, building_id, proposal_id, address):
    governance = "BuildingGovernance"
    calls = ((governance, "proposals", proposal_id), (governance, "owners", address),
             (governance, "voted", proposal_id, address))
    point, events, _, values, result = read_snapshot(gateway, building_id, {governance: ("ProposalRegistered",)}, calls)
    (deadline, _, _, _, _, _, closed, _), eligible, voted = values
    if not deadline:
        raise ReadNotFound("Proposal does not exist")
    created, _ = _proposal_events(events, proposal_id)
    if created is None:
        raise ReadEvidenceMissing("Proposal registration event could not be verified")
    return result(
        point, registered_tx_hash=created["tx_hash"],
        can_vote=bool(eligible and not voted and not closed and point.timestamp < deadline),
    )


def _benefits(point, owner_count, payments, grants, vault, complete, read_call):
    grant_by_tx = defaultdict(list)
    for event in grants:
        if event["args"]["building"].lower() == vault.lower():
            grant_by_tx[event["tx_hash"]].append(event)
    totals = dict.fromkeys(FUNDS, 0)
    items = []
    for event in payments:
        args = event["args"]
        amount, recipient, purpose, source, _, _, _, paid = read_call(point, "SettlementVault", "getRequest", args["requestId"])
        if (not paid or amount != args["amount"] or recipient.lower() != args["recipient"].lower()
                or Web3.to_hex(purpose) != args["purpose"] or source not in (0, 1)):
            raise ChainMisconfigured("payment event does not match the pinned request")
        matching = [grant for grant in grant_by_tx[event["tx_hash"]]
                    if grant["log_index"] < event["log_index"]
                    and grant["args"]["recipient"].lower() == args["recipient"].lower()
                    and grant["args"]["purpose"] == args["purpose"]]
        if source == 1:
            if not matching:
                raise ChainMisconfigured("grant-funded payment has no matching GrantSpent event")
            grant = max(matching, key=lambda item: item["log_index"])
            grant_by_tx[event["tx_hash"]].remove(grant)
            funds = {"operating_voucher": grant["args"]["operatingAmount"],
                     "incentive_voucher": grant["args"]["incentiveAmount"]}
            if sum(funds.values()) != amount:
                raise ChainMisconfigured("grant execution amounts do not reconcile")
        else:
            funds = {"parking_revenue": amount}
        for fund, value in funds.items():
            totals[fund] += value
        items.append(PaymentBenefit(source="chain", block=event["block_number"], tx_hash=event["tx_hash"],
                                    request_id=str(args["requestId"]), purpose=args["purpose"], amount=amount, funds=funds))
    calculable = complete and owner_count > 0
    shares = {
        fund: FundBenefit(source="chain", block=point.block_number, paid_amount=paid,
                          household_share=paid // owner_count if calculable else None,
                          unallocated_remainder=paid % owner_count if calculable else None)
        for fund, paid in totals.items()
    }
    return Benefits(source="chain", block=point.block_number, owner_count=owner_count, complete=complete, funds=shares,
                    total_share=sum(paid // owner_count for paid in totals.values()) if calculable else None,
                    parking_fee_reduction=shares["parking_revenue"].household_share,
                    formula="해당 월에 지급된 재원별 금액 ÷ 등록 세대 수에서 원 미만을 버린 뒤 합산. "
                            "관리비 감액은 주차수익 몫과 기존 세대 관리비 중 작은 금액.",
                    payments=items)


def _resident_snapshot(gateway, session, building, resident, address, period):
    vault = gateway.registry.address_for("SettlementVault")
    gov = "BuildingGovernance"
    gov_events = ("ProposalRegistered", "RuleRegistered", "RecipientRegistered", "ProposalClosedEvent")
    if gateway.registry.supports_agreement:
        gov_events += ("AgreementRecorded",)
    streams = {gov: gov_events, "SettlementVault": ("PaymentExecuted",), "GrantIssuer": ("GrantSpent",)}
    calls = ((gateway.registry.parking_token, "balanceOf", vault), ("GrantIssuer", "grantBalance", vault, 0),
             ("GrantIssuer", "grantBalance", vault, 1), (gov, "ownerCount"), (gov, "totalWeight"),
             (gov, "activePolicy"), (gov, "nextProposalId"), (gov, "owners", address), ("DemoClock", "period"))
    reader = PublicLedgerRead.create(gateway)
    if reader:
        point, stream_events, window = reader.start(building, None, None, streams, calls)
    else:
        point = gateway._read_point(building)
        stream_events = []
        for contract, events in streams.items():
            observations, window = gateway._read_events(point, contract, events, None, None)
            stream_events.append(observations)
    read = (reader or gateway)._read_call
    point = replace(point, period=int(read(point, "DemoClock", "period")))
    benefit_period = point.period if period is None else period
    if benefit_period > point.period:
        raise _error(422, "INVALID_PERIOD", "Benefit month must be at or before the demo clock month")
    parking, operating, incentive, count, weight, active, next_id, eligible = (
        read(point, *call) for call in calls[:-1])
    governance, payment_events, grants = stream_events
    payments = [event for event in payment_events if event["args"]["period"] == benefit_period]
    start = max(1, next_id - PROPOSAL_LIMIT)
    ids = list(range(next_id - 1, start - 1, -1))
    if active and active not in ids:
        ids.append(active)
    if reader:
        payment_getters = [(point.block_number, "SettlementVault", "getRequest", event["args"]["requestId"])
                           for event in payments]
        proposal_getters = [(point.block_number, gov, getter, *args) for pid in ids
                            for getter, args in (("proposals", (pid,)), ("voted", (pid, address)))]
        reader.load_getters(payment_getters + proposal_getters)
    complete = window["from_block"] in {0, gateway.registry.deployment_block}
    benefits = _benefits(point, int(count), payments, grants, vault, complete, read)
    fee = session.get(ResidentMaintenanceFee, (building, resident, benefit_period))
    maintenance = MaintenanceFee(source="database", amount=fee.amount, evidence_reference=fee.evidence_reference) if fee else None
    reduction = benefits.parking_fee_reduction
    applied = min(fee.amount, reduction) if fee and reduction is not None else None
    scope = _ballot_scope(gateway, building)
    ballots = defaultdict(list)
    for row in session.scalars(select(ResidentBallot).where(
        ResidentBallot.chain_id == scope[0], ResidentBallot.governance_address == scope[1],
        ResidentBallot.building_id == scope[2], ResidentBallot.proposal_id.in_(map(str, ids)),
    )):
        ballots[row.proposal_id, row.proposal_tx_hash].append(row)
    proposals = []
    for pid in ids:
        proposal = gateway._proposal_at(point, pid, governance, count, read_call=read, include_voters=False)
        created, closed = _proposal_events(governance, pid)
        proof = closed if proposal["closed"] else created
        proposal_hash = created["tx_hash"] if created else None
        rows = ballots[str(pid), proposal_hash]
        my_ballot = next((_ballot_read(row) for row in rows if row.resident == resident), None)
        recorded_in_chain = read(point, gov, "voted", pid, address)
        proposals.append(ResidentProposal(
            **proposal, source="chain", block=proof["block_number"] if proof else point.block_number,
            tx_hash=proof["tx_hash"] if proof else None, registered_tx_hash=proposal_hash,
            registered_block=created["block_number"] if created else None, my_ballot=my_ballot,
            ballots=BallotTally(source="database", in_favor=sum(row.support for row in rows),
                               opposed=sum(not row.support for row in rows)),
            can_vote=bool(eligible and proposal_hash and proposal["voting_open"] and not recorded_in_chain and not my_ballot),
        ))
    data = (reader.result if reader else gateway._read_result)(point)
    data["source"] = "chain+database" if maintenance or any(ballots.values()) else "chain"
    return dict(**data, resident=resident, block=point.block_number, benefit_period=benefit_period,
                balances=dict(zip(FUNDS, (parking, operating, incentive), strict=True)),
                balance_provenance=Evidence(source="chain", block=point.block_number),
                benefits=benefits, maintenance_fee=maintenance, applied_fee_reduction=applied,
                payable_amount=fee.amount - applied if fee and applied is not None else None, proposals=proposals,
                has_older_proposals=start > 1, active_policy_id=str(active) if active else None, event_window=window,
                total_weight=weight)


@router.get("/v1/buildings/{building_id}/residents/{resident}", response_model=ResidentSnapshot)
def get_resident(building_id: str, resident: Resident, request: Request, response: Response, principal: PrincipalDep,
                 session: Annotated[Session, Depends(_session)],
                 period: Annotated[int | None, Query(ge=200001, le=999912)] = None) -> ResidentSnapshot:
    gateway, address = _resident_gateway(request, principal, building_id, resident)
    if period is not None and not 1 <= period % 100 <= 12:
        raise _error(422, "INVALID_PERIOD", "Benefit month must be in YYYYMM format")
    response.headers["Cache-Control"] = "no-store"
    response.headers["Vary"] = "Authorization"
    return _read(ResidentSnapshot, lambda: _resident_snapshot(gateway, session, building_id, resident, address, period))


@router.post("/v1/buildings/{building_id}/residents/{resident}/votes/{proposal_id}", response_model=Ballot)
def vote(building_id: str, resident: Resident, proposal_id: UIntId, body: BallotInput, request: Request,
         response: Response, principal: PrincipalDep, session: Annotated[Session, Depends(_session)]) -> Ballot:
    gateway, address = _resident_gateway(request, principal, building_id, resident)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Vary"] = "Authorization"
    context = _read(VoteContext, lambda: _vote_context(gateway, building_id, proposal_id, address))
    key = _ballot_key(gateway, building_id, str(proposal_id), context.registered_tx_hash, resident)
    existing = session.get(ResidentBallot, key)
    if existing:
        if existing.support != body.support:
            raise _error(409, "ALREADY_VOTED", "This household has already recorded its ballot")
        return _ballot_read(existing)
    if not context.can_vote:
        raise _error(409, "VOTING_UNAVAILABLE", "This household cannot vote on this proposal")
    row = ResidentBallot(chain_id=key[0], governance_address=key[1], building_id=key[2], proposal_id=key[3],
                         proposal_tx_hash=key[4], resident=key[5], support=body.support)
    try:
        session.add(row)
        session.commit()
    except IntegrityError:
        session.rollback()
        row = session.get(ResidentBallot, key)
        if row is None:
            raise
        if row.support != body.support:
            raise _error(409, "ALREADY_VOTED", "This household has already recorded its ballot") from None
    return _ballot_read(row)
