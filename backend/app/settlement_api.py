"""Off-chain settlement evidence and chain-backed settlement views."""
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session
from web3 import Web3

from app.models import AuditRecord, ChainJob, Settlement
from app.read_api import PrincipalDep, _error, _gateway, _read, _scope, _session, configured_building
from app.schemas import (ApiErrorResponse, DepositConfirmationRequest, DepositConfirmationResponse, EventReference,
                         Role, SettlementChainResponse, SettlementHistoryResponse, SettlementReadResponse,
                         SettlementRecordResponse)
from app.settlements import deposit_confirmation, encode_settlement_id

router = APIRouter(tags=["settlements"], responses={c: {"model": ApiErrorResponse} for c in (401,403,404,409,422,503)})
SessionDep = Annotated[Session, Depends(_session)]
SettlementId = Annotated[str, Query(min_length=1, max_length=32)]


def _encoded(value):
    if "\x00" in value:
        raise _error(422, "INVALID_SETTLEMENT", "settlement_id cannot contain NUL in PostgreSQL text")
    try: return encode_settlement_id(value)
    except ValueError as exc: raise _error(422, "INVALID_SETTLEMENT", str(exc)) from exc


def _record(session, building_id, settlement_id, *, lock=False):
    query = select(Settlement).where(Settlement.building_id == building_id, Settlement.settlement_id_bytes32 == _encoded(settlement_id))
    if lock: query = query.with_for_update().execution_options(populate_existing=True)
    result = session.scalar(query)
    if result is None: raise _error(404, "SETTLEMENT_NOT_FOUND", "Off-chain settlement record does not exist")
    return result


def _proof(proof, encoded, reveal=True):
    return DepositConfirmationResponse(settlement_id_hex=Web3.to_hex(encoded), amount=int(proof.details["amount"]),
                                       reference=proof.details["reference"] if reveal else None,
                                       actor_role=proof.actor_role,
                                       recorded_at=proof.created_at.astimezone(timezone.utc) if proof.created_at.tzinfo else proof.created_at.replace(tzinfo=timezone.utc))


@router.post("/v1/buildings/{building_id}/settlement/deposit-confirmation", response_model=DepositConfirmationResponse)
def confirm_deposit(building_id: str, body: DepositConfirmationRequest, request: Request, principal: PrincipalDep, session: SessionDep):
    _scope(request, principal, building_id)
    if building_id != configured_building(request):
        raise _error(404, "BUILDING_NOT_CONFIGURED", "Building is not configured for demo writes")
    record = _record(session, building_id, body.settlement_id, lock=True)
    def deny(code):
        related_id = record.submit_job_id
        session.rollback()
        session.add(AuditRecord(user_id=principal.user_id, building_id=building_id, job_id=related_id,
                                actor_role=sorted(r.value for r in principal.roles)[0], action="confirm_settlement_deposit",
                                outcome="DENIED", reason_code=code, details={"simulation_only": True}, tx_hash=None))
        session.commit()
        raise _error(403 if code == "ROLE_FORBIDDEN" else 409, code, "Demo deposit confirmation rejected")
    bank_role = getattr(getattr(request.app.state.chain_gateway, "registry", None), "parking_bank_role", "bankA")
    if Role(bank_role) not in principal.roles: deny("ROLE_FORBIDDEN")
    if record.submit_job_id is None or record.state not in {"SUBMITTED", "CONVERTED"}: deny("SETTLEMENT_SUBMISSION_NOT_CONFIRMED")
    if body.amount != int(record.building_share): deny("SETTLEMENT_AMOUNT_MISMATCH")
    previous = deposit_confirmation(session, record)
    if previous is not None:
        if previous.details["reference"] != body.reference or previous.details["amount"] != str(body.amount): deny("DEPOSIT_EVIDENCE_CONFLICT")
        session.commit()
        return _proof(previous, record.settlement_id_bytes32)
    if record.convert_job_id is not None or record.state == "CONVERTED": deny("CONVERSION_ALREADY_CREATED")
    proof = AuditRecord(user_id=principal.user_id, building_id=building_id, job_id=record.submit_job_id, actor_role=bank_role,
                        action="confirm_settlement_deposit", outcome="DEPOSIT_CONFIRMED", reason_code="DEMO_EVIDENCE_ONLY",
                        details={"simulation_only": True, "amount": str(body.amount), "reference": body.reference,
                                 "business_kind": "settlement", "business_id": Web3.to_hex(record.settlement_id_bytes32),
                                 "confirmation_kind": "demo_evidence_only"}, tx_hash=None, created_at=datetime.now(timezone.utc))
    session.add(proof)
    session.commit()
    return _proof(proof, record.settlement_id_bytes32)


def settlement_jobs(session, gateway, record):
    """A database can retain Jobs from earlier demo deployments."""
    registry = gateway.registry
    building_id = record.building_id
    contracts = (registry.building_contract(building_id, "SettlementVault"), registry.parking_token_for(building_id))
    actions = ("submit_settlement", "convert_settlement")
    jobs = []
    for job_id, contract, action in zip((record.submit_job_id, record.convert_job_id), contracts, actions, strict=True):
        job = session.get(ChainJob, job_id) if job_id else None
        if job is not None and (
            job.action != action or job.building_id != building_id or job.chain_id != registry.chain_id
            or (job.contract_address or "").lower() != registry.address_for(contract).lower()
        ):
            job = None
        jobs.append(job)
    return tuple(jobs)


def _view(building_id, settlement_id, request, principal, session):
    gateway = _gateway(request, principal, building_id)
    record = _record(session, building_id, settlement_id)
    chain = _read(SettlementChainResponse, lambda: gateway.read_settlement(building_id, settlement_id))
    bank = Role(gateway.registry.parking_bank_for(building_id))
    reveal = bool(principal.roles.intersection({Role.PLATFORM, Role.BANK_A, bank, Role.ADMIN, Role.AUDITOR}))
    submission, conversion = settlement_jobs(session, gateway, record)
    proof = deposit_confirmation(session, record) if submission else None
    vault_contract = gateway.registry.building_contract(building_id, "SettlementVault")
    refs = []
    from app.chain import ChainMisconfigured, ChainUnavailable
    for job, name in ((submission, "SettlementSubmitted"), (conversion, "SettlementConverted")):
        ref = None
        if job is not None and job.status == "CONFIRMED" and job.tx_hash is not None and job.receipt_status == 1:
            try:
                receipt = gateway.get_receipt(job.tx_hash)
                if receipt and receipt.status == 1 and receipt.confirmations >= gateway.settings.chain_confirmations and receipt.block_number <= chain.block_number:
                    gateway.verify_settlement_receipt(job, record, receipt)
                    event = next(e for e in receipt.events if e["contract"] == vault_contract and e["event"] == name)
                    ref = EventReference(source="database_receipt", event=name, tx_hash=Web3.to_hex(job.tx_hash),
                                         block_number=receipt.block_number, block_hash=Web3.to_hex(receipt.block_hash),
                                         log_index=event["log_index"], recorded_at=job.confirmed_at)
            except ChainMisconfigured as exc: raise _error(503, "CHAIN_MISCONFIGURED", "Settlement receipt validation failed") from exc
            except ChainUnavailable as exc: raise _error(503, "CHAIN_UNAVAILABLE", "Settlement receipt unavailable") from exc
        refs.append(ref)
    result = SettlementReadResponse(record=SettlementRecordResponse(
        record_id=record.id, period=record.period, settlement_id=record.settlement_id_text,
        building_share=int(record.building_share), gross_amount=int(record.gross_amount), pg_fee_amount=int(record.pg_fee_amount),
        net_amount=int(record.net_amount), operator_share=int(record.operator_share), state=record.state,
        offchain_reference=submission.request_payload.get("evidence_reference") if submission and reveal else None,
        submit_job_id=submission.id if submission else None, convert_job_id=conversion.id if conversion else None,
        deposit_confirmation=_proof(proof, record.settlement_id_bytes32, reveal) if proof else None), chain=chain,
        amount_matches=chain.exists and chain.building_share == int(record.building_share),
        submission_event=refs[0], conversion_event=refs[1],
        conversion_verified=bool(chain.converted and refs[1] and chain.building_share == int(record.building_share)))
    if chain.converted and refs[1] is None: result.unsupported.append("conversion_receipt_not_verified")
    return result, (submission, conversion)


@router.get("/v1/buildings/{building_id}/settlement", response_model=SettlementReadResponse)
def settlement_view(building_id: str, settlement_id: SettlementId, request: Request, principal: PrincipalDep, session: SessionDep):
    return _view(building_id, settlement_id, request, principal, session)[0]


@router.get("/v1/buildings/{building_id}/settlement/history", response_model=SettlementHistoryResponse)
def settlement_history(building_id: str, settlement_id: SettlementId, request: Request, principal: PrincipalDep, session: SessionDep):
    from app.main import _job_response
    state, jobs = _view(building_id, settlement_id, request, principal, session)
    return SettlementHistoryResponse(state=state, jobs=[_job_response(j) for j in jobs if j is not None and
                                    (j.user_id == principal.user_id or principal.roles.intersection({Role.ADMIN, Role.AUDITOR}))])
