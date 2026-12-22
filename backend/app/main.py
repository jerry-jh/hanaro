from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Generator
from contextlib import asynccontextmanager
from dataclasses import replace
from decimal import Decimal
from threading import Thread
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, Response, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError, IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app import ledger
from app.chain_log_cache import DeploymentLogCache
from app.actions import ACTION_SPECS, action_catalog, actor_role, validate_payload
from app.auth import get_principal, get_ledger_principal, load_token_principals
from app.business import capture, creation_id, reference
from app.chain import (
    GRANT_PROGRAM_STREAMS,
    BuildingNotConfigured,
    ChainMisconfigured,
    ChainUnavailable,
    ChainWriteDisabled,
    LedgerReader,
    PrecheckFailed,
    ReadUnsupported,
    ReadNotFound,
    ReadWindowError,
    SignerMisconfigured,
    UnavailableLedgerReader,
    Web3ChainGateway,
    make_chain_gateway,
)
from app.config import Settings, get_settings
from app.database import make_engine, make_session_factory
from app.models import (
    AuditRecord, ChainJob, ChainLogChunk, ChainReadDeployment, ResidentBallot, ResidentMaintenanceFee, Settlement,
    SignerNonceState,
)
from app.rpc import RpcDeadlineExceeded
from app.support import SUPPORT_ACTIONS, funding_approval
from app.schemas import (
    ActionCreateRequest,
    ActionsResponse,
    ApiErrorResponse,
    HealthResponse,
    ReadinessResponse,
    JobResponse,
    LedgerResponse,
    Principal,
    Role,
    SettlementLedgerEntry,
)
from app.settlements import RoundingPolicyRequired, calculate_settlement, deposit_confirmation, encode_settlement_id
from app.transactions import (
    RebroadcastPrecheckFailed,
    SignerBusy,
    TransactionCipherError,
    TransactionService,
)

DEFAULT_LEDGER_LIMIT = 20
DEFAULT_LEDGER_OFFSET = 0


def _error(status_code: int, code: str, message: str, details: object | None = None) -> HTTPException:
    return HTTPException(
        status_code=status_code,
        detail={"code": code, "message": message, "details": details},
    )


def _request_digest(action: str, building_id: str, payload: dict[str, object]) -> bytes:
    canonical = json.dumps(
        {"action": action, "building_id": building_id, "payload": payload},
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")
    return hashlib.sha256(canonical).digest()


def _job_response(job: ChainJob) -> JobResponse:
    return JobResponse(
        id=job.id,
        building_id=job.building_id,
        action=job.action,
        status=job.status,
        actor_role=Role(job.actor_role),
        chain_id=job.chain_id,
        contract=job.contract_name,
        function=job.function_name,
        contract_address=job.contract_address,
        signer_role=Role(job.signer_role) if job.signer_role is not None else None,
        signer_address=job.signer_address,
        nonce=job.nonce,
        tx_hash="0x" + job.tx_hash.hex() if job.tx_hash is not None else None,
        request_id=str(job.request_id) if job.request_id is not None else None,
        proposal_id=str(creation_id(job.action, job.events_json or [])) if job.action == "propose_policy"
        and job.status == "CONFIRMED" and job.receipt_status == 1 and creation_id(job.action, job.events_json or []) is not None else None,
        target_proposal_id=str(job.request_payload["proposal_id"]) if job.action in {"vote", "close_proposal", "record_agreement"} else None,
        target_request_id=str(job.request_payload["request_id"]) if job.action in {"confirm_service", "approve_payment", "execute_payment"} else None,
        program=job.request_payload.get("program"),
        claim_period=job.request_payload.get("period") if job.action in {"submit_record", "approve_claim", "hold_claim", "reject_claim", "issue_claim"} else None,
        claim_id=reference(job).get("business_id") if reference(job).get("business_kind") == "claim" else None,
        approval_job_id=job.request_payload.get("approval_job_id"),
        audit_url=f"/v1/jobs/{job.id}/audit",
        precheck_selector="0x" + job.precheck_selector.hex() if job.precheck_selector else None,
        error_selector="0x" + job.error_selector.hex() if job.error_selector else None,
        error_name=job.error_name,
        error_code=job.error_code,
        receipt_status=job.receipt_status,
        block_number=job.block_number,
        block_hash="0x" + job.block_hash.hex() if job.block_hash else None,
        confirmations=job.confirmations,
        receipt=job.receipt_json,
        events=job.events_json,
        created_at=job.created_at,
        signed_at=job.signed_at,
        submitted_at=job.submitted_at,
        confirmed_at=job.confirmed_at,
    )


def _add_audit(
    session: Session,
    *,
    principal: Principal | None,
    building_id: str | None,
    action: str,
    outcome: str,
    reason_code: str | None = None,
    details: dict[str, object] | None = None,
    job_id: UUID | None = None,
) -> None:
    selected_role = None
    if principal is not None and principal.roles:
        selected_role = sorted(principal.roles, key=lambda role: role.value)[0].value
    job = session.get(ChainJob, job_id) if job_id is not None else None
    audit_details = dict(details or {})
    if job is not None:
        if outcome != "DENIED":
            selected_role = job.actor_role
        audit_details.update(reference(job))
        attempted = ACTION_SPECS.get(action)
        audit_details.update(contract=attempted.contract if attempted else job.contract_name,
                             function=attempted.function if attempted else job.function_name,
                             job_actor_role=job.actor_role)
    session.add(
        AuditRecord(
            user_id=principal.user_id if principal else None,
            building_id=building_id,
            job_id=job_id,
            actor_role=selected_role,
            action=action,
            outcome=outcome,
            reason_code=reason_code,
            details=audit_details,
            tx_hash=None,
        )
    )


def _audit_dispatch_failure(session: Session, job: ChainJob, reason_code: str, gateway: Web3ChainGateway | None = None) -> None:
    session.add(
        AuditRecord(
            user_id=job.user_id,
            building_id=job.building_id,
            job_id=job.id,
            actor_role=job.actor_role,
            action=job.action,
            outcome="DENIED",
            reason_code=reason_code,
            details={"stage": "dispatch", **reference(job), "contract": job.contract_name, "function": job.function_name,
                     "demo_context": capture(gateway, job.building_id, job.action)},
            tx_hash=job.tx_hash,
        )
    )
    session.commit()


def _has_dispatch_role(principal: Principal, job: ChainJob) -> bool:
    spec = ACTION_SPECS.get(job.action)
    try:
        return spec is not None and actor_role(principal, spec).value == job.actor_role
    except PermissionError:
        return False


def _ensure_building_access(principal: Principal, building_id: str) -> None:
    if building_id not in principal.building_ids:
        raise _error(status.HTTP_403_FORBIDDEN, "BUILDING_FORBIDDEN", "User has no access to this building")


def _get_session(request: Request) -> Generator[Session, None, None]:
    factory: sessionmaker[Session] = request.app.state.session_factory
    with factory() as session:
        yield session


def _raise_http_error(request: Request, exc: HTTPException) -> JSONResponse:
    detail = exc.detail
    if isinstance(detail, dict) and "code" in detail:
        error = detail
    else:
        error = {"code": "HTTP_ERROR", "message": str(detail), "details": None}
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": error},
        headers=exc.headers,
    )


def create_app(
    settings: Settings | None = None,
    *,
    ledger_reader: LedgerReader | None = None,
    session_factory: sessionmaker[Session] | None = None,
) -> FastAPI:
    configured = settings or get_settings()
    if configured.chain_id != 91342:
        raise ValueError("CHAIN_ID must be 91342 for the configured PoC")
    engine = None
    if session_factory is None:
        engine = make_engine(configured.database_url)
        session_factory = make_session_factory(engine)
    chain_gateway = make_chain_gateway(configured)
    if ledger_reader is None:
        ledger_reader = chain_gateway or UnavailableLedgerReader()
    if chain_gateway is None and isinstance(ledger_reader, Web3ChainGateway):
        chain_gateway = ledger_reader
    if chain_gateway is not None and chain_gateway.registry.deployment_block is not None:
        chain_gateway.deployment_log_cache = DeploymentLogCache(chain_gateway, session_factory)
        chain_gateway.grant_program_log_cache = DeploymentLogCache(
            chain_gateway, session_factory, streams=GRANT_PROGRAM_STREAMS,
        )
    transaction_service = (
        TransactionService(chain_gateway, required_confirmations=configured.chain_confirmations)
        if chain_gateway is not None
        else None
    )
    configured = replace(configured, ledger_building_id=getattr(chain_gateway, "default_building_id", configured.ledger_building_id))

    def supports_write_building(building_id: str, action: str) -> bool:
        return building_id == configured.ledger_building_id or (
            action in {"approve_claim", "issue_claim", "execute_payment"}
            and isinstance(chain_gateway, Web3ChainGateway) and chain_gateway.supports_building(building_id)
        )

    token_principals = load_token_principals(configured.auth_token_hashes_json)
    fixed_public_ledger_cache = ledger.PublicLedgerCache(configured.public_ledger_cache_ttl_seconds)
    # Coalesce default public reads without serving an expired latest snapshot.
    latest_public_ledger_cache = ledger.PublicLedgerCache(ttl=10, serve_stale=False)

    def read_cached_public_ledger(
        building_id: str, from_block: int | None, to_block: int | None, offset: int, limit: int,
    ) -> LedgerResponse:
        assert chain_gateway is not None

        def load() -> LedgerResponse:
            with app.state.session_factory() as session:
                result = ledger.read_activity(chain_gateway, session, building_id, None, public=True,
                    limit=limit, offset=offset, from_block=from_block, to_block=to_block)
            return LedgerResponse(building_id=building_id, chain_id=configured.chain_id, **result,
                                  settlements=[], source="chain+database")

        key = (chain_gateway.registry.deployment_hash, building_id, from_block, to_block, offset, limit)
        cache = latest_public_ledger_cache if to_block is None else fixed_public_ledger_cache
        return cache.get_or_load(key, load)

    def warm_public_ledger(to_block: int) -> None:
        try:
            read_cached_public_ledger(configured.ledger_building_id, None, to_block,
                                      DEFAULT_LEDGER_OFFSET, DEFAULT_LEDGER_LIMIT)
        except Exception:
            logging.getLogger(__name__).warning("Public ledger cache warmup failed")

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        to_block = configured.chain_public_ledger_to_block
        if chain_gateway is not None and to_block is not None:
            Thread(target=warm_public_ledger, args=(to_block,), name="public-ledger-warmup", daemon=True).start()
        yield

    app = FastAPI(
        title="Hanaro Shared Parking Backend",
        version="0.1.0",
        description=(
            "Role-checked action jobs with optional, explicitly gated GIWA Sepolia signing, "
            "dispatch and receipt tracking. Writes remain disabled unless deployment and "
            "operator safeguards are all configured."
        ),
        openapi_url="/openapi.json",
        docs_url="/docs",
        redoc_url="/redoc",
        lifespan=lifespan,
    )
    app.state.settings = configured
    app.state.engine = engine
    app.state.session_factory = session_factory
    app.state.ledger_reader = ledger_reader
    app.state.chain_gateway = chain_gateway
    app.state.transaction_service = transaction_service
    app.state.token_principals = token_principals
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(configured.cors_origins),
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
    )
    app.add_exception_handler(HTTPException, _raise_http_error)

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            content={
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": "Request validation failed",
                    "details": exc.errors(),
                }
            },
        )

    @app.get("/health", response_model=HealthResponse, tags=["health"])
    def health(session: Annotated[Session, Depends(_get_session)]) -> HealthResponse:
        database_status = "ok"
        try:
            session.execute(text("SELECT 1"))
        except SQLAlchemyError:
            database_status = "unavailable"

        chain_status = app.state.ledger_reader.health_status()
        ready = database_status == "ok" and chain_status == "ok"
        return HealthResponse(
            status="ok" if ready else "degraded",
            ready=ready,
            database=database_status,
            chain=chain_status,
            chain_id=configured.chain_id,
        )

    @app.get("/ready", response_model=ReadinessResponse, tags=["health"],
             responses={503: {"model": ReadinessResponse}})
    def readiness(response: Response, session: Annotated[Session, Depends(_get_session)]) -> ReadinessResponse:
        result = health(session)
        schema_status = "unavailable"
        if result.database == "ok":
            try:
                revisions = session.execute(text("SELECT version_num FROM alembic_version")).scalars().all()
                schema_status = "outdated"
                if revisions == ["0006_job_nonce_conflict"]:
                    for model in (Settlement, ChainJob, SignerNonceState, AuditRecord,
                                  ResidentMaintenanceFee, ResidentBallot, ChainLogChunk, ChainReadDeployment):
                        session.execute(select(model).limit(0))
                    schema_status = "ok"
            except SQLAlchemyError:
                session.rollback()
                schema_status = "outdated"
        ready = result.ready and schema_status == "ok"
        response.status_code = 200 if ready else 503
        response.headers["Cache-Control"] = "no-store"
        return ReadinessResponse(**{**result.model_dump(), "ready": ready,
                                   "status": "ok" if ready else "degraded"}, schema_status=schema_status)

    @app.get(
        "/v1/actions",
        response_model=ActionsResponse,
        tags=["actions"],
        responses={401: {"model": ApiErrorResponse}},
    )
    def get_actions(principal: Annotated[Principal, Depends(get_principal)]) -> ActionsResponse:
        entries = action_catalog(principal)
        if chain_gateway is not None and callable(getattr(chain_gateway, "action_binding", None)):
            registry = chain_gateway.registry
            entries = [e for e in entries if e["action"] != "record_agreement" or registry.supports_agreement]
            for entry in entries:
                if entry["action"] == "convert_settlement":
                    entry.update(contract=registry.parking_token, signer_role=registry.parking_bank_role)
                    entry["allowed_roles"] = [registry.parking_bank_role] if Role(registry.parking_bank_role) in principal.roles else []
                if entry["action"] == "execute_payment":
                    entry["allowed_roles"] = [role for role in entry["allowed_roles"]
                                              if role.value in {"bankA", registry.parking_bank_role}]
            entries = [entry for entry in entries if entry["allowed_roles"]]
        return ActionsResponse(
            actions=entries,
            chain_writes_enabled=bool(chain_gateway and chain_gateway.writes_enabled),
        )

    @app.get(
        "/v1/ledger/{building_id}",
        response_model=LedgerResponse,
        tags=["ledger"],
        openapi_extra={"security": [{}, {"HTTPBearer": []}], "description": "Default view requires Bearer. Only view=public permits anonymous, redacted activity."},
        responses={
            401: {"model": ApiErrorResponse},
            403: {"model": ApiErrorResponse},
            404: {"model": ApiErrorResponse},
            503: {"model": ApiErrorResponse},
        },
    )
    def get_ledger(
        building_id: str,
        principal: Annotated[Principal | None, Depends(get_ledger_principal)],
        session: Annotated[Session, Depends(_get_session)],
        response: Response,
        view: Literal["member", "public"] = "member",
        include_activity: bool = False,
        limit: Annotated[int, Query(ge=1, le=100)] = DEFAULT_LEDGER_LIMIT,
        offset: Annotated[int, Query(ge=0, le=1000)] = DEFAULT_LEDGER_OFFSET,
        from_block: Annotated[int | None, Query(ge=0)] = None,
        to_block: Annotated[int | None, Query(ge=0)] = None,
    ) -> LedgerResponse:
        public = view == "public"
        if not public:
            assert principal is not None
            _ensure_building_access(principal, building_id)
        supports_building = getattr(chain_gateway, "supports_building", None)
        if (include_activity or public) and not (supports_building(building_id) if supports_building
                                                 else building_id == configured.ledger_building_id):
            raise _error(404, "BUILDING_NOT_CONFIGURED", "Building is not configured")
        if include_activity or public:
            if not public and not principal.roles:
                raise _error(403, "ROLE_FORBIDDEN", "A configured read role is required")
            if chain_gateway is None:
                raise _error(503, "CHAIN_NOT_CONFIGURED", "RPC and deployment are not configured")
            if public and from_block is None and to_block is None:
                to_block = configured.chain_public_ledger_to_block
            response.headers["Cache-Control"] = "no-store"
            response.headers["Vary"] = "Authorization"
            try:
                if public and (to_block is not None or from_block is None):
                    return read_cached_public_ledger(building_id, from_block, to_block, offset, limit)
                result = ledger.read_activity(chain_gateway, session, building_id, principal, public=public,
                    limit=limit, offset=offset, from_block=from_block, to_block=to_block)
            except BuildingNotConfigured as exc:
                raise _error(404, "BUILDING_NOT_CONFIGURED", "Building is not configured") from exc
            except SQLAlchemyError as exc:
                raise _error(503, "DATABASE_UNAVAILABLE", "Ledger database data could not be read") from exc
            except ReadWindowError as exc:
                raise _error(422, "INVALID_EVENT_WINDOW", str(exc)) from exc
            except ReadUnsupported as exc:
                raise _error(501, "READ_NOT_SUPPORTED", str(exc)) from exc
            except ChainUnavailable as exc:
                raise _error(503, "CHAIN_UNAVAILABLE", "Current chain data could not be read") from exc
            except (ChainMisconfigured, ValueError, TypeError, KeyError, IndexError) as exc:
                raise _error(503, "CHAIN_MISCONFIGURED", "Ledger evidence validation failed") from exc
            settlements = [] if public else session.scalars(select(Settlement).where(
                Settlement.building_id == building_id).order_by(Settlement.created_at.desc()).limit(100)).all()
            return LedgerResponse(building_id=building_id, chain_id=configured.chain_id, **result,
                settlements=[SettlementLedgerEntry(settlement_id=s.settlement_id_text, period=s.period,
                    building_share=int(s.building_share), state=s.state, source="database", created_at=s.created_at) for s in settlements],
                source="chain+database")
        try:
            snapshot = app.state.ledger_reader.read_balances(building_id)
        except BuildingNotConfigured as exc:
            raise _error(status.HTTP_404_NOT_FOUND, "BUILDING_NOT_CONFIGURED", str(exc)) from exc
        except ChainMisconfigured as exc:
            raise _error(status.HTTP_503_SERVICE_UNAVAILABLE, "CHAIN_MISCONFIGURED", str(exc)) from exc
        except ChainUnavailable as exc:
            raise _error(status.HTTP_503_SERVICE_UNAVAILABLE, "CHAIN_UNAVAILABLE", str(exc)) from exc

        settlements = session.scalars(
            select(Settlement)
            .where(Settlement.building_id == building_id)
            .order_by(Settlement.created_at.desc())
            .limit(100)
        ).all()
        return LedgerResponse(
            building_id=building_id,
            chain_id=configured.chain_id,
            block_number=snapshot.block_number,
            balances=snapshot.balances,
            settlements=[
                SettlementLedgerEntry(
                    settlement_id=entry.settlement_id_text,
                    period=entry.period,
                    building_share=int(entry.building_share),
                    state=entry.state,
                    source="database",
                    created_at=entry.created_at,
                )
                for entry in settlements
            ],
            source="chain+database",
        )

    @app.post(
        "/v1/actions/{action}",
        response_model=JobResponse,
        status_code=status.HTTP_202_ACCEPTED,
        tags=["actions"],
        responses={
            401: {"model": ApiErrorResponse},
            403: {"model": ApiErrorResponse},
            404: {"model": ApiErrorResponse},
            409: {"model": ApiErrorResponse},
            422: {"model": ApiErrorResponse},
        },
    )
    def create_action(
        action: str,
        body: ActionCreateRequest,
        principal: Annotated[Principal, Depends(get_principal)],
        session: Annotated[Session, Depends(_get_session)],
        idempotency_key: Annotated[str, Header(alias="Idempotency-Key", min_length=1, max_length=128)],
    ) -> JobResponse:
        # Context is collected only when a denial is persisted, not on every
        # idempotent replay. Creation/signing remain separate operations.
        spec = ACTION_SPECS.get(action)
        if spec is None:
            if body.building_id not in principal.building_ids:
                _add_audit(
                    session,
                    principal=principal,
                    building_id=None,
                    action=action,
                    outcome="DENIED",
                    reason_code="BUILDING_FORBIDDEN",
                )
                session.commit()
                raise _error(
                    status.HTTP_403_FORBIDDEN,
                    "BUILDING_FORBIDDEN",
                    "User has no access to this building",
                )
            _add_audit(
                session,
                principal=principal,
                building_id=body.building_id,
                action=action,
                outcome="DENIED",
                reason_code="ACTION_NOT_ALLOWED",
            )
            session.commit()
            raise _error(status.HTTP_404_NOT_FOUND, "ACTION_NOT_ALLOWED", "Action is not allowlisted")

        try:
            _ensure_building_access(principal, body.building_id)
            selected_role = actor_role(principal, spec)
            if action in {"convert_settlement", "execute_payment"} and callable(getattr(chain_gateway, "action_binding", None)):
                allowed_banks = {Role(chain_gateway.registry.parking_bank_role)}
                if action == "execute_payment":
                    allowed_banks.add(Role.BANK_A)
                if principal.roles.isdisjoint(allowed_banks):
                    raise PermissionError("ROLE_FORBIDDEN")
        except PermissionError as exc:
            reason = str(exc)
            _add_audit(
                session,
                principal=principal,
                building_id=body.building_id,
                action=action,
                outcome="DENIED",
                reason_code=reason,
                details={"stage": "authorization", "demo_context": capture(chain_gateway, body.building_id, action)}
                if body.building_id == configured.ledger_building_id else {"stage": "authorization"},
            )
            session.commit()
            raise _error(status.HTTP_403_FORBIDDEN, reason, "Caller is not allowed to perform this action") from exc
        except HTTPException as exc:
            _add_audit(
                session,
                principal=principal,
                building_id=body.building_id,
                action=action,
                outcome="DENIED",
                reason_code="BUILDING_FORBIDDEN",
            )
            session.commit()
            raise exc

        if not supports_write_building(body.building_id, action):
            _add_audit(
                session,
                principal=principal,
                building_id=body.building_id,
                action=action,
                outcome="DENIED",
                reason_code="BUILDING_NOT_CONFIGURED",
            )
            session.commit()
            raise _error(
                status.HTTP_404_NOT_FOUND,
                "BUILDING_NOT_CONFIGURED",
                "Building is not configured for this deployment",
            )

        try:
            normalized_payload = validate_payload(action, body.payload)
        except (ValueError, ValidationError) as exc:
            details: dict[str, object] = {}
            if isinstance(exc, ValidationError):
                details["fields"] = [
                    {"loc": list(error["loc"]), "type": error["type"]}
                    for error in exc.errors()
                ]
            else:
                details["message"] = str(exc)
            _add_audit(
                session,
                principal=principal,
                building_id=body.building_id,
                action=action,
                outcome="DENIED",
                reason_code="INVALID_ACTION_PAYLOAD",
                details=details,
            )
            session.commit()
            raise _error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "INVALID_ACTION_PAYLOAD",
                "Action payload does not match the allowlisted schema",
                details,
            ) from exc

        if action in SUPPORT_ACTIONS and "building_wallet" in normalized_payload and (
            chain_gateway is None or normalized_payload["building_wallet"].lower()
            != chain_gateway.registry.wallet_for_building(body.building_id).lower()
        ):
            _add_audit(session, principal=principal, building_id=body.building_id, action=action,
                       outcome="DENIED", reason_code="BUILDING_WALLET_FORBIDDEN")
            session.commit()
            raise _error(403, "BUILDING_WALLET_FORBIDDEN", "Wallet must belong to the configured building")
        digest = _request_digest(action, body.building_id, normalized_payload)
        existing = session.scalar(
            select(ChainJob).where(
                ChainJob.user_id == principal.user_id,
                ChainJob.building_id == body.building_id,
                ChainJob.idempotency_key == idempotency_key,
            )
        )
        if existing is not None:
            if existing.request_digest != digest:
                _add_audit(
                    session,
                    principal=principal,
                    building_id=body.building_id,
                    action=action,
                    outcome="DENIED",
                    reason_code="IDEMPOTENCY_CONFLICT",
                    job_id=existing.id,
                )
                session.commit()
                raise _error(
                    status.HTTP_409_CONFLICT,
                    "IDEMPOTENCY_CONFLICT",
                    "Idempotency-Key was already used with a different request",
                )
            _add_audit(
                session,
                principal=principal,
                building_id=body.building_id,
                action=action,
                outcome="IDEMPOTENT_REPLAY",
                job_id=existing.id,
            )
            session.commit()
            return _job_response(existing)

        if action == "fund_budget":
            if chain_gateway is None:
                raise _error(503, "CHAIN_NOT_CONFIGURED", "Deployment must be configured")
            try:
                approval = funding_approval(session, normalized_payload, building_id=body.building_id,
                    user_id=principal.user_id, chain_id=configured.chain_id, registry=chain_gateway.registry)
            except PrecheckFailed as exc:
                session.rollback()
                _add_audit(session, principal=principal, building_id=body.building_id, action=action,
                           outcome="DENIED", reason_code=exc.code)
                session.commit()
                raise _error(409, exc.code, "A matching confirmed budget approval Job is required") from exc
            # Approval row locking serializes its reservation, including requests
            # using different idempotency keys or different programs.
            replay = session.scalar(select(ChainJob).where(ChainJob.user_id == principal.user_id,
                ChainJob.building_id == body.building_id, ChainJob.idempotency_key == idempotency_key))
            if replay is not None:
                session.commit()
                if replay.request_digest != digest:
                    raise _error(409, "IDEMPOTENCY_CONFLICT", "Key already used for another request")
                return _job_response(replay)
            consumed = session.scalar(select(ChainJob.id).where(ChainJob.chain_id == configured.chain_id,
                ChainJob.action == "fund_budget", ChainJob.request_payload["approval_job_id"].as_string() == str(approval.id)))
            if consumed is not None:
                session.rollback()
                _add_audit(session, principal=principal, building_id=body.building_id, action=action,
                           outcome="DENIED", reason_code="BUDGET_APPROVAL_ALREADY_RESERVED")
                session.commit()
                raise _error(409, "BUDGET_APPROVAL_ALREADY_RESERVED", "Create and confirm a new approval for another funding Job")

        settlement_data: dict[str, object] | None = None
        encoded_settlement_id: bytes | None = None
        if action == "submit_settlement":
            try:
                settlement_id = str(normalized_payload["settlement_id"])
                encoded_settlement_id = encode_settlement_id(settlement_id)
                settlement_data = calculate_settlement(int(normalized_payload["gross_amount"]))
            except RoundingPolicyRequired as exc:
                _add_audit(
                    session,
                    principal=principal,
                    building_id=body.building_id,
                    action=action,
                    outcome="DENIED",
                    reason_code="ROUNDING_POLICY_REQUIRED",
                    details={"gross_amount": normalized_payload.get("gross_amount")},
                )
                session.commit()
                raise _error(
                    status.HTTP_422_UNPROCESSABLE_CONTENT,
                    "ROUNDING_POLICY_REQUIRED",
                    str(exc),
                ) from exc
            except ValueError as exc:
                _add_audit(
                    session,
                    principal=principal,
                    building_id=body.building_id,
                    action=action,
                    outcome="DENIED",
                    reason_code="INVALID_SETTLEMENT",
                )
                session.commit()
                raise _error(status.HTTP_422_UNPROCESSABLE_CONTENT, "INVALID_SETTLEMENT", str(exc)) from exc

            duplicate_settlement = session.scalar(
                select(Settlement).where(
                    Settlement.building_id == body.building_id,
                    Settlement.settlement_id_bytes32 == encoded_settlement_id,
                )
            )
            if duplicate_settlement is not None:
                same = duplicate_settlement.period == normalized_payload["period"] and int(duplicate_settlement.gross_amount) == normalized_payload["gross_amount"]
                code = "DUPLICATE_SETTLEMENT" if same else "SETTLEMENT_CONTENT_CONFLICT"
                _add_audit(
                    session,
                    principal=principal,
                    building_id=body.building_id,
                    action=action,
                    outcome="DENIED",
                    reason_code=code,
                    job_id=duplicate_settlement.submit_job_id,
                )
                session.commit()
                raise _error(
                    status.HTTP_409_CONFLICT,
                    code,
                    "Settlement ID already exists for this building",
                )

        conversion_settlement = None
        if action == "convert_settlement":
            conversion_settlement = session.scalar(select(Settlement).where(
                Settlement.building_id == body.building_id,
                Settlement.settlement_id_bytes32 == encode_settlement_id(normalized_payload["settlement_id"]),
            ).with_for_update().execution_options(populate_existing=True))
            # A concurrent identical request may have committed while we waited
            # for this settlement row. Preserve the existing key's replay contract.
            raced = session.scalar(select(ChainJob).where(
                ChainJob.user_id == principal.user_id, ChainJob.building_id == body.building_id,
                ChainJob.idempotency_key == idempotency_key))
            if raced is not None:
                session.commit()  # release settlement lock before audit FK access
                if raced.request_digest != digest:
                    raise _error(409, "IDEMPOTENCY_CONFLICT", "Key was already used with another request")
                _add_audit(session, principal=principal, building_id=body.building_id, action=action,
                           outcome="IDEMPOTENT_REPLAY", job_id=raced.id)
                session.commit()
                return _job_response(raced)
            code = None
            if conversion_settlement is None:
                code = "SETTLEMENT_NOT_FOUND"
            elif int(conversion_settlement.building_share) != normalized_payload["amount"]:
                code = "SETTLEMENT_AMOUNT_MISMATCH"
            elif conversion_settlement.convert_job_id is not None:
                code = "CONVERSION_ALREADY_CREATED"
            elif conversion_settlement.state != "SUBMITTED":
                code = "SETTLEMENT_SUBMISSION_NOT_CONFIRMED"
            elif deposit_confirmation(session, conversion_settlement) is None:
                code = "DEPOSIT_CONFIRMATION_REQUIRED"
            if code:
                related_id = (conversion_settlement.convert_job_id or conversion_settlement.submit_job_id) if conversion_settlement else None
                session.rollback()  # do not hold the settlement row while writing an audit FK
                _add_audit(session, principal=principal, building_id=body.building_id, action=action,
                           outcome="DENIED", reason_code=code,
                           job_id=related_id)
                session.commit()
                raise _error(409, code, "Settlement conversion conflicts with the existing record")

        bound_contract = spec.contract
        bound_signer = spec.signer_role.value if spec.signer_role else selected_role.value
        if callable(getattr(chain_gateway, "action_binding", None)):
            try:
                bound_contract, bound_signer = chain_gateway.action_binding(
                    action, normalized_payload, selected_role.value, body.building_id)
                if action in {"convert_settlement", "execute_payment"}:
                    if Role(bound_signer) not in principal.roles:
                        raise PermissionError("ROLE_FORBIDDEN")
                    selected_role = Role(bound_signer)
            except (PermissionError, ReadNotFound, ReadUnsupported, ChainUnavailable, ChainMisconfigured) as exc:
                code, http = ("ROLE_FORBIDDEN", 403) if isinstance(exc, PermissionError) else (
                    ("REQUEST_MISSING", 404) if isinstance(exc, ReadNotFound) else (
                    ("ACTION_NOT_SUPPORTED", 501) if isinstance(exc, ReadUnsupported) else (
                    ("CHAIN_MISCONFIGURED", 503) if isinstance(exc, ChainMisconfigured) else ("CHAIN_UNAVAILABLE", 503))))
                session.rollback()
                _add_audit(session, principal=principal, building_id=body.building_id, action=action,
                           outcome="DENIED", reason_code=code, details={"stage": "binding"})
                session.commit()
                raise _error(http, code, "Action cannot be bound to the requested role and deployment") from exc
        job = ChainJob(
            id=uuid4(),
            building_id=body.building_id,
            user_id=principal.user_id,
            actor_role=selected_role.value,
            action=action,
            idempotency_key=idempotency_key,
            request_digest=digest,
            request_payload=normalized_payload,
            chain_id=configured.chain_id,
            contract_name=bound_contract,
            function_name=spec.function,
            contract_address=chain_gateway.registry.address_for(bound_contract) if chain_gateway else None,
            signer_role=bound_signer,
            status="CREATED",
            tx_hash=None,
        )
        try:
            session.add(job)
            session.flush()

            if conversion_settlement is not None:
                conversion_settlement.convert_job_id = job.id

            if action == "submit_settlement":
                assert settlement_data is not None
                assert encoded_settlement_id is not None
                settlement = Settlement(
                    id=uuid4(),
                    building_id=body.building_id,
                    period=int(normalized_payload["period"]),
                    settlement_id_text=str(normalized_payload["settlement_id"]),
                    settlement_id_bytes32=encoded_settlement_id,
                    gross_amount=Decimal(settlement_data["gross_amount"]),
                    pg_fee_amount=Decimal(settlement_data["pg_fee_amount"]),
                    net_amount=Decimal(settlement_data["net_amount"]),
                    building_share=Decimal(settlement_data["building_share"]),
                    operator_share=Decimal(settlement_data["operator_share"]),
                    state="DRAFT",
                    submit_job_id=job.id,
                )
                session.add(settlement)

            _add_audit(
                session,
                principal=principal,
                building_id=body.building_id,
                action=action,
                outcome="ACCEPTED",
                reason_code="JOB_CREATED",
                details={"contract": spec.contract, "function": spec.function, "tx_hash": None},
                job_id=job.id,
            )
            session.commit()
        except IntegrityError as exc:
            session.rollback()
            raced_job = session.scalar(
                select(ChainJob).where(
                    ChainJob.user_id == principal.user_id,
                    ChainJob.building_id == body.building_id,
                    ChainJob.idempotency_key == idempotency_key,
                )
            )
            if raced_job is not None:
                if raced_job.request_digest != digest:
                    _add_audit(
                        session,
                        principal=principal,
                        building_id=body.building_id,
                        action=action,
                        outcome="DENIED",
                        reason_code="IDEMPOTENCY_CONFLICT",
                        job_id=raced_job.id,
                    )
                    session.commit()
                    raise _error(
                        status.HTTP_409_CONFLICT,
                        "IDEMPOTENCY_CONFLICT",
                        "Idempotency-Key was already used with a different request",
                    ) from exc
                _add_audit(
                    session,
                    principal=principal,
                    building_id=body.building_id,
                    action=action,
                    outcome="IDEMPOTENT_REPLAY",
                    job_id=raced_job.id,
                )
                session.commit()
                return _job_response(raced_job)

            if encoded_settlement_id is not None:
                duplicate_settlement = session.scalar(
                    select(Settlement).where(
                        Settlement.building_id == body.building_id,
                        Settlement.settlement_id_bytes32 == encoded_settlement_id,
                    )
                )
                if duplicate_settlement is not None:
                    same = duplicate_settlement.period == normalized_payload["period"] and int(duplicate_settlement.gross_amount) == normalized_payload["gross_amount"]
                    code = "DUPLICATE_SETTLEMENT" if same else "SETTLEMENT_CONTENT_CONFLICT"
                    _add_audit(
                        session,
                        principal=principal,
                        building_id=body.building_id,
                        action=action,
                        outcome="DENIED",
                        reason_code=code,
                        job_id=duplicate_settlement.submit_job_id,
                    )
                    session.commit()
                    raise _error(
                        status.HTTP_409_CONFLICT,
                        code,
                        "Settlement ID already exists for this building",
                    ) from exc
            raise _error(
                status.HTTP_409_CONFLICT,
                "DUPLICATE",
                "The action conflicts with an existing persisted record",
            ) from exc
        session.refresh(job)
        return _job_response(job)

    @app.get(
        "/v1/jobs/{job_id}",
        response_model=JobResponse,
        tags=["jobs"],
        responses={
            401: {"model": ApiErrorResponse},
            403: {"model": ApiErrorResponse},
            404: {"model": ApiErrorResponse},
            503: {"model": ApiErrorResponse},
        },
    )
    def get_job(
        job_id: UUID,
        response: Response,
        principal: Annotated[Principal, Depends(get_principal)],
        session: Annotated[Session, Depends(_get_session)],
    ) -> JobResponse:
        job = session.get(ChainJob, job_id)
        if job is None:
            raise _error(status.HTTP_404_NOT_FOUND, "JOB_NOT_FOUND", "Job does not exist")
        if job.building_id not in principal.building_ids:
            raise _error(status.HTTP_404_NOT_FOUND, "JOB_NOT_FOUND", "Job does not exist")
        if job.user_id != principal.user_id and not principal.roles.intersection(
            {Role.ADMIN, Role.AUDITOR}
        ):
            raise _error(status.HTTP_404_NOT_FOUND, "JOB_NOT_FOUND", "Job does not exist")
        result = _job_response(job)
        if transaction_service is not None and job.tx_hash is not None:
            previous_deployment = transaction_service.is_previous_deployment(job)
            use_stored_on_rpc_failure = previous_deployment or job.action in SUPPORT_ACTIONS or job.action == "convert_settlement"
            try:
                refreshed = transaction_service.refresh(
                    session, job.id,
                    allow_rebroadcast=((previous_deployment or supports_write_building(job.building_id, job.action))
                                       and job.user_id == principal.user_id and _has_dispatch_role(principal, job)),
                )
            except (RpcDeadlineExceeded, RebroadcastPrecheckFailed):
                session.rollback()
            except DBAPIError as exc:
                if getattr(exc.orig, "sqlstate", None) != "55P03":
                    raise
                session.rollback()
            except TransactionCipherError as exc:
                raise _error(
                    status.HTTP_503_SERVICE_UNAVAILABLE,
                    "TRANSACTION_ENCRYPTION_MISCONFIGURED",
                    "Signed transaction encryption is not configured correctly",
                ) from exc
            except ChainMisconfigured as exc:
                raise _error(
                    status.HTTP_503_SERVICE_UNAVAILABLE,
                    "CHAIN_MISCONFIGURED",
                    "Receipt validation failed against the configured deployment",
                ) from exc
            except ChainUnavailable as exc:
                if use_stored_on_rpc_failure:
                    session.rollback()
                else:
                    raise _error(
                        status.HTTP_503_SERVICE_UNAVAILABLE,
                        "CHAIN_UNAVAILABLE",
                        "Job status could not be refreshed",
                    ) from exc
            else:
                session.refresh(refreshed)
                result = _job_response(refreshed)
        response.headers["Cache-Control"] = "no-store"
        return result

    @app.post(
        "/v1/jobs/{job_id}/dispatch",
        response_model=JobResponse,
        tags=["jobs"],
        responses={
            401: {"model": ApiErrorResponse},
            403: {"model": ApiErrorResponse},
            404: {"model": ApiErrorResponse},
            409: {"model": ApiErrorResponse},
            503: {"model": ApiErrorResponse},
        },
    )
    def dispatch_job(
        job_id: UUID,
        principal: Annotated[Principal, Depends(get_principal)],
        session: Annotated[Session, Depends(_get_session)],
    ) -> JobResponse:
        job = session.get(ChainJob, job_id)
        if job is None or job.building_id not in principal.building_ids:
            raise _error(status.HTTP_404_NOT_FOUND, "JOB_NOT_FOUND", "Job does not exist")
        if not supports_write_building(job.building_id, job.action) and not (
            transaction_service is not None and transaction_service.is_previous_deployment(job)
        ):
            raise _error(status.HTTP_404_NOT_FOUND, "JOB_NOT_FOUND", "Job does not exist")
        if job.user_id != principal.user_id:
            raise _error(status.HTTP_404_NOT_FOUND, "JOB_NOT_FOUND", "Job does not exist")
        if not _has_dispatch_role(principal, job):
            _add_audit(
                session, principal=principal, building_id=job.building_id,
                action=job.action, outcome="DENIED", reason_code="ROLE_FORBIDDEN", job_id=job.id,
                details={"stage": "authorization", "demo_context": capture(chain_gateway, job.building_id, job.action)},
            )
            session.commit()
            raise _error(status.HTTP_403_FORBIDDEN, "ROLE_FORBIDDEN", "Current role cannot dispatch this job")
        if transaction_service is None:
            _audit_dispatch_failure(session, job, "CHAIN_NOT_CONFIGURED")
            raise _error(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                "CHAIN_NOT_CONFIGURED",
                "GIWA Sepolia RPC and deployment are not configured",
            )
        try:
            job = transaction_service.dispatch(session, job.id)
        except LookupError as exc:
            raise _error(status.HTTP_404_NOT_FOUND, "JOB_NOT_FOUND", "Job does not exist") from exc
        except SignerBusy as exc:
            _audit_dispatch_failure(session, job, "SIGNER_BUSY")
            raise _error(
                status.HTTP_409_CONFLICT,
                "SIGNER_BUSY",
                "Signer has another transaction awaiting receipt confirmation",
                {"active_job_id": str(exc.active_job_id),
                 "tx_hash": "0x" + exc.tx_hash.hex() if exc.tx_hash is not None else None},
            ) from exc
        except ChainWriteDisabled as exc:
            _audit_dispatch_failure(session, job, "CHAIN_WRITES_DISABLED", chain_gateway)
            raise _error(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                "CHAIN_WRITES_DISABLED",
                "Transaction dispatch safeguards are not fully enabled",
            ) from exc
        except SignerMisconfigured as exc:
            _audit_dispatch_failure(session, job, "SIGNER_MISCONFIGURED", chain_gateway)
            raise _error(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                "SIGNER_MISCONFIGURED",
                "Configured signing account does not match the authorized on-chain role",
            ) from exc
        except TransactionCipherError as exc:
            _audit_dispatch_failure(session, job, "TRANSACTION_ENCRYPTION_MISCONFIGURED")
            raise _error(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                "TRANSACTION_ENCRYPTION_MISCONFIGURED",
                "Signed transaction encryption is not configured correctly",
            ) from exc
        except ChainMisconfigured as exc:
            _audit_dispatch_failure(session, job, "CHAIN_MISCONFIGURED", chain_gateway)
            raise _error(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                "CHAIN_MISCONFIGURED",
                "GIWA deployment validation failed",
            ) from exc
        except RpcDeadlineExceeded as exc:
            session.rollback()
            raise _error(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                "CHAIN_UNAVAILABLE",
                "Nonce conflict verification exceeded its time budget",
            ) from exc
        except ChainUnavailable as exc:
            _audit_dispatch_failure(session, job, "CHAIN_UNAVAILABLE", chain_gateway)
            raise _error(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                "CHAIN_UNAVAILABLE",
                "GIWA Sepolia RPC is unavailable",
            ) from exc
        session.refresh(job)
        return _job_response(job)

    from app.operations_api import router as operations_router
    from app.read_api import router as read_router
    from app.resident_api import router as resident_router
    from app.settlement_api import router as settlement_router

    app.include_router(read_router)
    app.include_router(settlement_router)
    app.include_router(operations_router)
    app.include_router(resident_router)
    return app


app = create_app()
