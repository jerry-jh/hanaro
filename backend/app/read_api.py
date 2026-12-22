"""Business reads and job history."""
from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable, Generator, Iterable
from decimal import Decimal
from typing import Annotated, TypeVar
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from sqlalchemy import String, cast, func, select
from sqlalchemy.orm import Session

from app.actions import HEX_ADDRESS, HEX_BYTES32, UINT256_MAX
from app.auth import get_principal
from app.chain import (
    BuildingNotConfigured, ChainMisconfigured, ChainUnavailable, ReadEvidenceMissing,
    ReadNotFound, ReadUnsupported, ReadWindowError, Web3ChainGateway,
)
from app.models import ChainJob
from app.models import AuditRecord
from app.business import GOVERNANCE_ACTIONS, PAYMENT_ACTIONS
from app.schemas import (
    ApiErrorResponse, ChainReadResponse, ClaimResponse, ClockResponse, GovernanceResponse,
    LiveDemoScenario, LiveWritesResponse, PaymentExecutionAttempt, PaymentReadResponse, Principal, ProposalResponse, RelatedJobRead, Role, RuleResponse, SupportResponse,
    AuditEntry, AuditResponse, BusinessHistoryResponse, SupportHistoryResponse,
)
from app.settlements import calculate_settlement

router = APIRouter(tags=["business reads"], responses={
    code: {"model": ApiErrorResponse} for code in (401, 403, 404, 409, 422, 501, 503)
})
PrincipalDep = Annotated[Principal, Depends(get_principal)]
UIntId = Annotated[int, Path(ge=1, le=UINT256_MAX)]
EventBlock = Annotated[int | None, Query(ge=0)]
T = TypeVar("T", bound=ChainReadResponse)
DEMO_GROSS = 160_000
LIVE_DEMO_SCENARIO = LiveDemoScenario(
    payment_amount=80_000, settlement_gross=DEMO_GROSS,
    building_share=calculate_settlement(DEMO_GROSS)["building_share"],
    approvals_required=2, yes_count=6, yes_weight=6,
)


def _error(code: int, name: str, message: str) -> HTTPException:
    return HTTPException(code, detail={"code": name, "message": message, "details": None})


def _gateway(request: Request, principal: Principal, building_id: str) -> Web3ChainGateway:
    _scope(request, principal, building_id)
    gateway = request.app.state.chain_gateway
    if gateway is None:
        raise _error(503, "CHAIN_NOT_CONFIGURED", "RPC and deployment are not configured")
    return gateway


def configured_building(request: Request) -> str:
    return getattr(request.app.state.chain_gateway, "default_building_id", request.app.state.settings.ledger_building_id)


def _scope(request: Request, principal: Principal, building_id: str) -> None:
    if not principal.roles:
        raise _error(403, "ROLE_FORBIDDEN", "A configured read role is required")
    if building_id not in principal.building_ids:
        raise _error(403, "BUILDING_FORBIDDEN", "User has no access to this building")
    gateway = request.app.state.chain_gateway
    supports = getattr(gateway, "supports_building", None)
    if not (supports(building_id) if supports else building_id == configured_building(request)):
        raise _error(404, "BUILDING_NOT_CONFIGURED", "Building is not configured for this deployment")


def _read(model: type[T], operation: Callable[[], dict]) -> T:
    try:
        return model.model_validate(operation())
    except BuildingNotConfigured as exc:
        raise _error(404, "BUILDING_NOT_CONFIGURED", str(exc)) from exc
    except ReadNotFound as exc:
        raise _error(404, "ONCHAIN_RECORD_NOT_FOUND", str(exc)) from exc
    except ReadEvidenceMissing as exc:
        raise _error(409, "REQUEST_EVENT_REQUIRED", str(exc)) from exc
    except ReadWindowError as exc:
        raise _error(422, "INVALID_EVENT_WINDOW", str(exc)) from exc
    except ReadUnsupported as exc:
        raise _error(501, "READ_NOT_SUPPORTED", str(exc)) from exc
    except ChainMisconfigured as exc:
        raise _error(503, "CHAIN_MISCONFIGURED", "Deployment or evidence validation failed") from exc
    except ChainUnavailable as exc:
        raise _error(503, "CHAIN_UNAVAILABLE", "Current chain data could not be read") from exc
    except (ValueError, TypeError, IndexError, KeyError) as exc:
        raise _error(503, "CHAIN_MISCONFIGURED", "Unexpected contract response") from exc


def _session(request: Request) -> Generator[Session, None, None]:
    with request.app.state.session_factory() as session:
        yield session


@router.get("/v1/demo/clock", response_model=ClockResponse)
def clock(request: Request, principal: PrincipalDep, building_id: str | None = None) -> ClockResponse:
    building = building_id or configured_building(request)
    gateway = _gateway(request, principal, building)
    reveal = bool(principal.roles.intersection({Role.ADMIN, Role.AUDITOR, Role.OPERATOR}))
    return _read(ClockResponse, lambda: gateway.read_clock(building, reveal_operator=reveal))


@router.get("/v1/demo/live-writes", response_model=LiveWritesResponse)
def live_writes(request: Request, response: Response, principal: PrincipalDep) -> LiveWritesResponse:
    building = configured_building(request)
    gateway = _gateway(request, principal, building)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Vary"] = "Authorization"
    return _read(LiveWritesResponse, lambda: {
        **gateway.read_live_writes(building), "scenario": LIVE_DEMO_SCENARIO,
    })


@router.get("/v1/buildings/{building_id}/policy", response_model=GovernanceResponse)
def policy(building_id: str, request: Request, principal: PrincipalDep,
           from_block: EventBlock = None, to_block: EventBlock = None) -> GovernanceResponse:
    gateway = _gateway(request, principal, building_id)
    return _read(GovernanceResponse, lambda: gateway.read_governance(
        building_id, caller_roles=principal.roles, from_block=from_block, to_block=to_block))


@router.get("/v1/buildings/{building_id}/proposals/{proposal_id}", response_model=ProposalResponse)
def proposal(building_id: str, proposal_id: UIntId, request: Request, principal: PrincipalDep,
             from_block: EventBlock = None, to_block: EventBlock = None) -> ProposalResponse:
    gateway = _gateway(request, principal, building_id)
    return _read(ProposalResponse, lambda: gateway.read_governance(
        building_id, proposal_id=proposal_id, caller_roles=principal.roles, from_block=from_block, to_block=to_block))


@router.get("/v1/buildings/{building_id}/policy/rules/{purpose}", response_model=RuleResponse)
def rule(building_id: str, purpose: Annotated[str, Path(pattern=HEX_BYTES32)], request: Request,
         principal: PrincipalDep, recipient: Annotated[str | None, Query(pattern=HEX_ADDRESS)] = None,
         from_block: EventBlock = None, to_block: EventBlock = None) -> RuleResponse:
    gateway = _gateway(request, principal, building_id)
    return _read(RuleResponse, lambda: gateway.read_rule(
        building_id, purpose, recipient=recipient, from_block=from_block, to_block=to_block))


def payment_execution_attempts(session: Session, gateway: Web3ChainGateway, building_id: str,
                               block_number: int, request_ids: Iterable[int]) -> dict[int, list[PaymentExecutionAttempt]]:
    ids = [str(request_id) for request_id in request_ids]
    if not ids:
        return {}
    vault = gateway.registry.wallet_for_building(building_id)
    jobs = session.execute(select(ChainJob.request_payload, ChainJob.tx_hash, ChainJob.block_number, ChainJob.block_hash,
                                  ChainJob.receipt_status, ChainJob.error_code).where(
        ChainJob.building_id == building_id, ChainJob.chain_id == gateway.settings.chain_id,
        func.lower(ChainJob.contract_address) == vault.lower(), ChainJob.action == "execute_payment",
        ChainJob.status.in_(("CONFIRMED", "REVERTED")), ChainJob.receipt_status.in_((0, 1)),
        ChainJob.tx_hash.is_not(None), ChainJob.block_number <= block_number,
        cast(ChainJob.request_payload["request_id"].as_string(), String).in_(ids),
    ).order_by(ChainJob.block_number, ChainJob.receipt_json["transaction_index"].as_integer(), ChainJob.created_at, ChainJob.id))
    attempts = defaultdict(list)
    for payload, tx_hash, block, block_hash, status, reason in jobs:
        request_id = payload["request_id"]
        timestamp, approvals, required, funded_programs = gateway.read_payment_attempt(
            building_id, request_id, block, block_hash, include_funded_programs=reason == "SCOPE_NOT_ALLOWED",
        )
        attempts[request_id].append(PaymentExecutionAttempt(
            tx_hash="0x" + tx_hash.hex(), block=block, result="succeeded" if status == 1 else "reverted", reason_code=reason,
            block_timestamp=timestamp, approval_count=approvals, approvals_required=required, funded_programs=funded_programs,
        ))
    return attempts


@router.get("/v1/buildings/{building_id}/requests/{request_id}", response_model=PaymentReadResponse)
def payment(building_id: str, request_id: UIntId, request: Request, principal: PrincipalDep,
            session: Annotated[Session, Depends(_session)], from_block: EventBlock = None,
            to_block: EventBlock = None) -> PaymentReadResponse:
    gateway = _gateway(request, principal, building_id)
    vault_contract = gateway.registry.building_contract(building_id, "SettlementVault")
    vault = gateway.registry.address_for(vault_contract)
    jobs = session.scalars(select(ChainJob).where(
        ChainJob.building_id == building_id, ChainJob.chain_id == gateway.settings.chain_id,
        func.lower(ChainJob.contract_address) == vault.lower(), ChainJob.action == "request_payment",
        ChainJob.request_id == Decimal(request_id), ChainJob.status == "CONFIRMED", ChainJob.receipt_status == 1,
    ).order_by(ChainJob.created_at.desc()).limit(20)).all()
    cached = []
    for job in jobs:
        if job.tx_hash is None or job.block_hash is None or job.block_number is None:
            continue
        for event in job.events_json:
            if event.get("event") == "PaymentRequested" and event.get("contract") == vault_contract:
                cached.append({**event, "source": "database_receipt", "tx_hash": "0x" + job.tx_hash.hex(),
                               "block_number": job.block_number, "block_hash": "0x" + job.block_hash.hex(),
                               "recorded_at": job.confirmed_at})
    result = _read(PaymentReadResponse, lambda: gateway.read_payment(
        building_id, request_id, cached_events=cached, from_block=from_block, to_block=to_block))
    # Job metadata keeps the existing owner/admin/auditor visibility policy.
    result.related_jobs = [RelatedJobRead(job_id=j.id, status=j.status, recorded_at=j.updated_at)
                           for j in jobs if j.block_number is not None and j.block_number <= result.block_number
                           and j.tx_hash is not None and "0x" + j.tx_hash.hex() == result.request_event.tx_hash and
                           (j.user_id == principal.user_id or principal.roles.intersection({Role.ADMIN, Role.AUDITOR}))]
    result.execution_attempts = payment_execution_attempts(
        session, gateway, building_id, result.block_number, [request_id]).get(request_id, [])
    return result


@router.get("/v1/buildings/{building_id}/support", response_model=SupportResponse)
def support(building_id: str, request: Request, principal: PrincipalDep,
            from_block: EventBlock = None, to_block: EventBlock = None) -> SupportResponse:
    gateway = _gateway(request, principal, building_id)
    return _read(SupportResponse, lambda: gateway.read_support(building_id, from_block=from_block, to_block=to_block))


@router.get("/v1/buildings/{building_id}/claims/{program}/{period}", response_model=ClaimResponse)
def claim(building_id: str, program: Annotated[int, Path(ge=0, le=1)],
          period: Annotated[int, Path(ge=197002, le=999912)], request: Request, principal: PrincipalDep) -> ClaimResponse:
    gateway = _gateway(request, principal, building_id)
    if not 1 <= period % 100 <= 12:
        raise _error(422, "INVALID_PERIOD", "period must contain a valid YYYYMM month")
    return _read(ClaimResponse, lambda: gateway.read_claim(building_id, program, period))


def _support_history(request, principal, session, building_id, state, program, period, limit, offset):
    from app.main import _job_response
    from app.support import SUPPORT_ACTIONS, CLAIM_ACTIONS, claim_key
    gateway = _gateway(request, principal, building_id)
    vault = gateway.registry.wallet_for_building(building_id)
    contract_addresses = (gateway.registry.address_for("MockDepositToken"),
                          gateway.registry.address_for("GrantIssuer"), vault)
    query = select(ChainJob).where(ChainJob.building_id == building_id,
        ChainJob.chain_id == gateway.settings.chain_id, ChainJob.action.in_(SUPPORT_ACTIONS),
        func.lower(ChainJob.contract_address).in_([address.lower() for address in contract_addresses]))
    kind, identity = "support", building_id
    if program is not None:
        identity = claim_key(vault, program, period)
        kind = "claim"
        query = query.where(ChainJob.action.in_(CLAIM_ACTIONS),
            func.lower(ChainJob.request_payload["building_wallet"].as_string()) == state.building_wallet.lower(),
            ChainJob.request_payload["program"].as_integer() == program,
            ChainJob.request_payload["period"].as_integer() == period)
    if not principal.roles.intersection({Role.ADMIN, Role.AUDITOR}):
        query = query.where(ChainJob.user_id == principal.user_id)
    jobs = session.scalars(query.order_by(ChainJob.created_at.desc(), ChainJob.id.desc()).offset(offset).limit(limit + 1)).all()
    return SupportHistoryResponse(business_kind=kind, business_id=identity, state=state,
        jobs=[_job_response(j) for j in jobs[:limit]], limit=limit, offset=offset, has_more=len(jobs) > limit)


@router.get("/v1/buildings/{building_id}/support/history", response_model=SupportHistoryResponse)
def support_history(building_id: str, request: Request, principal: PrincipalDep,
                    session: Annotated[Session, Depends(_session)], limit: Annotated[int, Query(ge=1, le=100)] = 50,
                    offset: Annotated[int, Query(ge=0)] = 0) -> SupportHistoryResponse:
    state = support(building_id, request, principal)
    return _support_history(request, principal, session, building_id, state, None, None, limit, offset)


@router.get("/v1/buildings/{building_id}/claims/{program}/{period}/history", response_model=SupportHistoryResponse)
def claim_history(building_id: str, program: Annotated[int, Path(ge=0, le=1)],
                  period: Annotated[int, Path(ge=197002, le=999912)], request: Request, principal: PrincipalDep,
                  session: Annotated[Session, Depends(_session)], limit: Annotated[int, Query(ge=1, le=100)] = 50,
                  offset: Annotated[int, Query(ge=0)] = 0) -> SupportHistoryResponse:
    state = claim(building_id, program, period, request, principal)
    return _support_history(request, principal, session, building_id, state, program, period, limit, offset)


def _history(request: Request, principal: Principal, session: Session, building_id: str,
             kind: str, business_id: int, state: ProposalResponse | PaymentReadResponse,
             limit: int, offset: int) -> BusinessHistoryResponse:
    from app.main import _job_response
    gateway = _gateway(request, principal, building_id)
    contract = "BuildingGovernance" if kind == "proposal" else "SettlementVault"
    linked = select(AuditRecord.job_id).where(
        AuditRecord.details["business_kind"].as_string() == kind,
        AuditRecord.details["business_id"].as_string() == str(business_id),
    )
    condition = ChainJob.id.in_(linked)
    if kind == "payment":
        # Phase 3/4-1 confirmed creation jobs predate the audit reference fields.
        condition = condition | ((ChainJob.action == "request_payment") & (ChainJob.request_id == Decimal(business_id)))
    query = select(ChainJob).where(
        ChainJob.building_id == building_id, ChainJob.chain_id == gateway.settings.chain_id,
        func.lower(ChainJob.contract_address) == gateway.registry.address_for(contract).lower(),
        ChainJob.action.in_(GOVERNANCE_ACTIONS if kind == "proposal" else PAYMENT_ACTIONS), condition,
    )
    if not principal.roles.intersection({Role.ADMIN, Role.AUDITOR}):
        query = query.where(ChainJob.user_id == principal.user_id)
    jobs = session.scalars(query.order_by(ChainJob.created_at.desc(), ChainJob.id.desc()).offset(offset).limit(limit + 1)).all()
    return BusinessHistoryResponse(business_kind=kind, business_id=str(business_id), state=state,
                                   jobs=[_job_response(j) for j in jobs[:limit]], limit=limit, offset=offset,
                                   has_more=len(jobs) > limit)


@router.get("/v1/buildings/{building_id}/proposals/{proposal_id}/history", response_model=BusinessHistoryResponse)
def proposal_history(building_id: str, proposal_id: UIntId, request: Request, principal: PrincipalDep,
                     session: Annotated[Session, Depends(_session)], limit: Annotated[int, Query(ge=1, le=100)] = 50,
                     offset: Annotated[int, Query(ge=0)] = 0, from_block: EventBlock = None,
                     to_block: EventBlock = None) -> BusinessHistoryResponse:
    state = proposal(building_id, proposal_id, request, principal, from_block, to_block)
    return _history(request, principal, session, building_id, "proposal", proposal_id, state, limit, offset)


@router.get("/v1/buildings/{building_id}/requests/{request_id}/history", response_model=BusinessHistoryResponse)
def payment_history(building_id: str, request_id: UIntId, request: Request, principal: PrincipalDep,
                    session: Annotated[Session, Depends(_session)], limit: Annotated[int, Query(ge=1, le=100)] = 50,
                    offset: Annotated[int, Query(ge=0)] = 0, from_block: EventBlock = None,
                    to_block: EventBlock = None) -> BusinessHistoryResponse:
    state = payment(building_id, request_id, request, principal, session, from_block, to_block)
    return _history(request, principal, session, building_id, "payment", request_id, state, limit, offset)


def _audit_page(request: Request, session: Session, principal: Principal, building_id: str,
                job_id: UUID | None, limit: int, offset: int) -> AuditResponse:
    _scope(request, principal, building_id)
    query = select(AuditRecord).where(AuditRecord.building_id == building_id)
    if job_id is not None:
        query = query.where(AuditRecord.job_id == job_id)
    if not principal.roles.intersection({Role.ADMIN, Role.AUDITOR}):
        query = query.where(AuditRecord.user_id == principal.user_id)
    rows = session.scalars(query.order_by(AuditRecord.created_at.desc(), AuditRecord.id.desc()).offset(offset).limit(limit + 1)).all()
    entries = [AuditEntry(id=a.id, job_id=a.job_id, actor_role=a.actor_role, action=a.action,
                          outcome=a.outcome, reason_code=a.reason_code,
                          tx_hash="0x" + a.tx_hash.hex() if a.tx_hash else None,
                          details=a.details, recorded_at=a.created_at) for a in rows[:limit]]
    return AuditResponse(building_id=building_id, chain_id=request.app.state.settings.chain_id,
                         entries=entries, limit=limit, offset=offset, has_more=len(rows) > limit)


@router.get("/v1/buildings/{building_id}/audit", response_model=AuditResponse)
def building_audit(building_id: str, request: Request, principal: PrincipalDep,
                   session: Annotated[Session, Depends(_session)], limit: Annotated[int, Query(ge=1, le=100)] = 50,
                   offset: Annotated[int, Query(ge=0)] = 0) -> AuditResponse:
    return _audit_page(request, session, principal, building_id, None, limit, offset)


@router.get("/v1/jobs/{job_id}/audit", response_model=AuditResponse)
def job_audit(job_id: UUID, request: Request, principal: PrincipalDep,
              session: Annotated[Session, Depends(_session)], limit: Annotated[int, Query(ge=1, le=100)] = 50,
              offset: Annotated[int, Query(ge=0)] = 0) -> AuditResponse:
    job = session.get(ChainJob, job_id)
    if (job is None or job.building_id not in principal.building_ids or
            (job.user_id != principal.user_id and not principal.roles.intersection({Role.ADMIN, Role.AUDITOR}))):
        raise _error(404, "JOB_NOT_FOUND", "Job does not exist")
    return _audit_page(request, session, principal, job.building_id, job_id, limit, offset)
