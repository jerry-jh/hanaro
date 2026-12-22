from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from typing import Any
from uuid import UUID

from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import or_, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session
from web3 import Web3

from app.chain import (
    ChainMisconfigured,
    ChainUnavailable,
    ChainWriteDisabled,
    PrecheckFailed,
    SignerMisconfigured,
    Web3ChainGateway,
)
from app.models import AuditRecord, ChainJob, Settlement, SignerNonceState
from app.business import BUSINESS_ACTIONS, context_for_job, creation_id, evidence, reference
from app.rpc import check_rpc_budget, rpc_budget, rpc_sleep
from app.settlements import deposit_confirmation, encode_settlement_id
from app.support import SUPPORT_ACTIONS, dependencies, verify_receipt

FINAL_RECEIPT_STATUSES = {"CONFIRMED", "REVERTED", "PRECHECK_FAILED"}
TERMINAL_STATUSES = FINAL_RECEIPT_STATUSES | {"NONCE_CONFLICT"}
RECOVERABLE_STATUSES = {"SIGNED", "SUBMISSION_UNKNOWN"}
JOB_REFRESH_SECONDS = 20


class SignerBusy(Exception):
    def __init__(self, active_job_id: UUID, tx_hash: bytes | None) -> None:
        super().__init__("another transaction is awaiting a confirmed receipt for this signer")
        self.active_job_id = active_job_id
        self.tx_hash = tx_hash


class TransactionCipherError(Exception):
    pass


class RebroadcastPrecheckFailed(ChainMisconfigured):
    pass


class TransactionService:
    def __init__(self, gateway: Web3ChainGateway, *, required_confirmations: int) -> None:
        self.gateway = gateway
        self.required_confirmations = required_confirmations

    def is_previous_deployment(self, job: ChainJob) -> bool:
        address = job.contract_address
        return (
            job.chain_id == self.gateway.settings.chain_id
            and address is not None
            and all(address.lower() != current.lower() for current in self.gateway.registry.addresses.values())
        )

    def dispatch(self, session: Session, job_id: UUID) -> ChainJob:
        job = self._lock_job(session, job_id)
        if self.is_previous_deployment(job):
            if job.status in TERMINAL_STATUSES:
                session.commit()
                return job
            if job.tx_hash is None:
                raise ChainMisconfigured("unsigned job belongs to a previous deployment")
            with rpc_budget(JOB_REFRESH_SECONDS):
                return self._refresh_dispatch(session, job, check_for_rebroadcast=True, check_write_gates=True)

        self.gateway.assert_writes_enabled()
        if session.get_bind().dialect.name != "postgresql":
            raise ChainWriteDisabled("transaction dispatch requires PostgreSQL row locking")

        if job.status in FINAL_RECEIPT_STATUSES:
            session.commit()
            return job
        if job.status == "NONCE_CONFLICT":
            return self._refresh_dispatch(session, job)
        if job.signed_tx_ciphertext is not None and job.tx_hash is not None:
            return self._refresh_dispatch(session, job, check_for_rebroadcast=True)
        if job.status != "CREATED":
            raise ChainMisconfigured("job status is inconsistent with its signed transaction data")

        if not job.signer_role:
            raise SignerMisconfigured("job has no configured signer role")
        if job.contract_address is not None and job.contract_address != self.gateway.registry.address_for(job.contract_name):
            raise ChainMisconfigured("job belongs to a different deployment")
        signer_address, private_key = self.gateway.resolve_signer(job.signer_role)
        cipher = self._cipher()
        state = self._lock_nonce_state(session, job, signer_address)
        self._refresh_released_conflicts(session, state)
        if state.active_job_id is not None and state.active_job_id != job.id:
            # Receipt refresh normally locks the Job before its nonce state.
            # Skip a concurrent holder rather than waiting in the reverse order.
            active_job = session.get(
                ChainJob, state.active_job_id, with_for_update={"skip_locked": True}, populate_existing=True,
            )
            if active_job is None:
                active_job = session.get(ChainJob, state.active_job_id, populate_existing=True)
            elif active_job.tx_hash is not None:
                try:
                    self._recover_locked(session, active_job)
                except (ChainUnavailable, ChainMisconfigured):
                    # An inconclusive recovery leaves the existing reservation intact.
                    pass
            if active_job is not None and active_job.status not in TERMINAL_STATUSES:
                raise SignerBusy(active_job.id, active_job.tx_hash)
            state.active_job_id = None

        before = context_for_job(self.gateway, job)
        try:
            self._check_payment_retry(session, job)
            settlement = self._resolve_settlement(session, job)
            support_dependencies = dependencies(session, self.gateway, job)
            precheck = self.gateway.check_action(job, signer_address, settlement)
            pending_nonce = self.gateway.pending_nonce(signer_address)
            nonce = max(state.next_nonce, pending_nonce)
            signed = self.gateway.sign_action(
                job,
                signer_address=signer_address,
                private_key=private_key,
                nonce=nonce,
                settlement=settlement,
                gas_limit_override=precheck.gas_limit_override,
            )
        except PrecheckFailed as exc:
            job.status = "PRECHECK_FAILED"
            job.error_code = exc.code
            job.precheck_selector = exc.selector
            job.error_selector = exc.selector
            job.error_name = exc.error_name
            job.updated_at = _now()
            self._add_audit(
                session,
                job,
                outcome="PRECHECK_FAILED",
                reason_code=exc.code,
                details={
                    "stage": "precheck",
                    "evidence": evidence(before, context_for_job(self.gateway, job), comparison="observed_precheck_boundary"),
                    "error_name": exc.error_name,
                    "selector": Web3.to_hex(exc.selector) if exc.selector else None,
                },
            )
            session.commit()
            return job

        job.signer_address = signer_address
        job.contract_address = self.gateway.registry.address_for(
            "MockDepositToken" if job.contract_name == "MockDepositToken" else job.contract_name
        )
        job.nonce = signed.nonce
        job.tx_hash = signed.tx_hash
        job.signed_tx_ciphertext = cipher.encrypt(signed.raw_transaction)
        job.precheck_selector = precheck.selector
        job.status = "SIGNED"
        job.signed_at = _now()
        job.updated_at = job.signed_at
        state.next_nonce = signed.nonce + 1
        state.active_job_id = job.id
        self._add_audit(
            session,
            job,
            outcome="SIGNED",
            reason_code=precheck.reason_code,
            details={
                "stage": "signing",
                "demo_context": before,
                "source": precheck.source,
                "nonce": signed.nonce,
                "signer_address": signer_address,
                "support_dependencies": support_dependencies,
                "offchain_evidence_reference": job.request_payload.get("evidence_reference") if job.action == "submit_record" else None,
            },
            tx_hash=signed.tx_hash,
        )
        session.commit()
        return self._submit_persisted(session, job)

    def refresh(self, session: Session, job_id: UUID, *, allow_rebroadcast: bool = False) -> ChainJob:
        with rpc_budget(JOB_REFRESH_SECONDS):
            if session.connection().dialect.name == "postgresql":
                session.execute(text("SET LOCAL lock_timeout = '250ms'"))
            job = self._lock_job(session, job_id)
            if allow_rebroadcast:
                self._recover_locked(session, job, check_write_gates=True)
            else:
                self._refresh_locked(session, job)
            check_rpc_budget()
            session.commit()
            return job

    def _refresh_released_conflicts(self, session: Session, state: SignerNonceState) -> None:
        # Legacy conflicts already released their reservation. The nonce row
        # is locked first here, so skip any Job that a GET or dispatch is refreshing.
        jobs = session.scalars(
            select(ChainJob).where(
                ChainJob.chain_id == state.chain_id, ChainJob.signer_address == state.signer_address,
                ChainJob.status == "NONCE_CONFLICT", ChainJob.id != state.active_job_id,
                ChainJob.tx_hash.is_not(None),
            ).with_for_update(skip_locked=True)
        )
        for previous in jobs:
            try:
                self._refresh_locked(session, previous)
            except (ChainUnavailable, ChainMisconfigured):
                continue

    def _check_payment_retry(self, session: Session, job: ChainJob) -> None:
        if job.action != "request_payment":
            return
        conflict_audit = select(AuditRecord.id).where(
            AuditRecord.job_id == ChainJob.id, AuditRecord.reason_code == "NONCE_CONFLICT",
        ).exists()
        # Dispatch holds the representative's nonce lock. A mined request
        # allocates a new request ID, so the on-chain per-request paid flag
        # cannot protect a retry with a fresh idempotency key.
        session.flush()
        previous_payments = session.scalars(select(ChainJob.request_payload).where(
            ChainJob.id != job.id, ChainJob.chain_id == job.chain_id, ChainJob.building_id == job.building_id,
            ChainJob.contract_address == self.gateway.registry.address_for(job.contract_name),
            ChainJob.action == job.action, ChainJob.status != "REVERTED",
            or_(ChainJob.status == "NONCE_CONFLICT", conflict_audit),
        ))
        terms = job.request_payload
        for previous in previous_payments:
            if (previous["amount"] == terms["amount"] and previous["source"] == terms["source"]
                    and previous["recipient"].lower() == terms["recipient"].lower()
                    and previous["purpose"].lower() == terms["purpose"].lower()):
                raise PrecheckFailed(code="PAYMENT_REQUEST_NONCE_CONFLICT")

    @staticmethod
    def _lock_job(session: Session, job_id: UUID) -> ChainJob:
        job = session.scalar(
            select(ChainJob).where(ChainJob.id == job_id).with_for_update()
            .execution_options(populate_existing=True)
        )
        if job is None:
            raise LookupError("job not found")
        return job

    def _refresh_dispatch(
        self, session: Session, job: ChainJob, *, check_for_rebroadcast: bool = False, check_write_gates: bool = False,
    ) -> ChainJob:
        try:
            if check_for_rebroadcast:
                self._recover_locked(session, job, retry_submitted=True, check_write_gates=check_write_gates)
            else:
                self._refresh_locked(session, job)
        except ChainUnavailable:
            if job.status != "SUBMITTED":
                raise
            self._record_receipt_wait(session, job)
        session.commit()
        return job

    def _recover_locked(
        self, session: Session, job: ChainJob, *, retry_submitted: bool = False, check_write_gates: bool = False,
    ) -> None:
        self._refresh_locked(session, job)
        if job.status not in RECOVERABLE_STATUSES and not (
            job.status == "SUBMITTED" and job.receipt_json is None
            and (retry_submitted or self.is_previous_deployment(job))
        ):
            return
        if check_write_gates:
            if session.get_bind().dialect.name != "postgresql":
                return
            try:
                self.gateway.assert_writes_enabled()
            except ChainWriteDisabled:
                return
        self._rebroadcast_locked(session, job)

    def _rebroadcast_locked(self, session: Session, job: ChainJob) -> None:
        if job.tx_hash is None or job.signer_address is None or job.nonce is None or job.signed_tx_ciphertext is None:
            raise ChainMisconfigured("signed transaction data is incomplete")
        if self.gateway.get_transaction(job.tx_hash) is not None:
            if job.status in RECOVERABLE_STATUSES:
                self._record_submission(session, job, known=True)
            return

        latest_nonce = self.gateway.latest_nonce(job.signer_address)
        if latest_nonce > job.nonce:
            with rpc_budget(JOB_REFRESH_SECONDS):
                self._check_nonce_conflict(session, job, latest_nonce)
            return
        # Pending nonce advancement may be temporary and cannot establish a conflict.
        if self.gateway.pending_nonce(job.signer_address) > job.nonce:
            return
        self._broadcast_locked(session, job)
        if job.status == "SUBMITTED":
            try:
                self._refresh_locked(session, job)
            except ChainUnavailable:
                self._record_receipt_wait(session, job)

    def _check_nonce_conflict(self, session: Session, job: ChainJob, latest_nonce: int) -> None:
        # A lagging RPC replica can report nonce advancement before it can
        # serve our receipt. Give that receipt a chance to settle first.
        for delay in (0.25, 0.5, 1, 2):
            rpc_sleep(delay)
            self._refresh_locked(session, job)
            if job.receipt_json is not None:
                return
        if self.gateway.get_transaction(job.tx_hash) is not None:
            if job.status in RECOVERABLE_STATUSES:
                self._record_submission(session, job, known=True)
            return
        other = self.gateway.confirmed_competing_transaction(
            job.signer_address, job.nonce, job.tx_hash, self.required_confirmations,
        )
        if other is None:
            return
        self._refresh_locked(session, job)
        if job.receipt_json is not None:
            return
        tx_hash, block_number = other
        job.status = job.error_code = "NONCE_CONFLICT"
        job.updated_at = _now()
        self._release_nonce_reservation(session, job)
        self._add_audit(
            session, job, outcome=job.status, reason_code=job.error_code,
            details={"stage": "submission", "nonce": job.nonce, "latest_nonce": latest_nonce,
                     "competing_tx_hash": Web3.to_hex(tx_hash), "competing_block_number": block_number},
            tx_hash=job.tx_hash,
        )

    def _record_receipt_wait(self, session: Session, job: ChainJob) -> None:
        self._add_audit(
            session, job, outcome="SUBMITTED", reason_code="RECEIPT_UNAVAILABLE",
            details={"stage": "receipt"}, tx_hash=job.tx_hash,
        )

    def _refresh_locked(self, session: Session, job: ChainJob) -> None:
        if job.tx_hash is None or job.status in FINAL_RECEIPT_STATUSES:
            return
        previous_deployment = self.is_previous_deployment(job)
        if previous_deployment:
            snapshot = self.gateway.get_receipt_only(job.tx_hash)
        else:
            if job.signed_tx_ciphertext is not None:
                self._validate_signed_deployment(job)
            self.gateway.assert_ready()
            snapshot = self.gateway.get_receipt(job.tx_hash)
        if snapshot is None:
            if job.receipt_json is not None:
                job.receipt_status = None
                job.block_number = None
                job.block_hash = None
                job.confirmations = 0
                job.receipt_json = None
                job.events_json = []
                job.status = "SUBMISSION_UNKNOWN"
                job.updated_at = _now()
                self._add_audit(
                    session,
                    job,
                    outcome="SUBMISSION_UNKNOWN",
                    reason_code="RECEIPT_ORPHANED",
                    details={"tx_hash": Web3.to_hex(job.tx_hash)},
                    tx_hash=job.tx_hash,
                )
            return

        final = snapshot.confirmations >= self.required_confirmations
        if not final and job.status == "NONCE_CONFLICT":
            return
        settlement = settlement_verification = support_verification = None
        if final and not previous_deployment:
            # Complete receipt verification before mutating the Job. An RPC
            # failure must leave the persisted receipt and reservation intact.
            if snapshot.status == 1 and job.action in {"propose_policy", "request_payment"}:
                confirmed_id = creation_id(job.action, snapshot.events)
                if confirmed_id is None or (job.action == "request_payment" and snapshot.request_id != confirmed_id):
                    raise ChainMisconfigured("successful creation receipt lacks its unique creation event")
            support_verification = verify_receipt(self.gateway, job, snapshot) if snapshot.status == 1 else None
            settlement = self._settlement_for_job(session, job)
            if snapshot.status == 1 and job.action in {"submit_settlement", "convert_settlement"}:
                if settlement is None:
                    raise ChainMisconfigured("settlement record missing for receipt")
                settlement_verification = self.gateway.verify_settlement_receipt(job, settlement, snapshot)

        job.receipt_status = snapshot.status
        job.block_number = snapshot.block_number
        job.block_hash = snapshot.block_hash
        job.confirmations = snapshot.confirmations
        job.receipt_json = snapshot.receipt
        job.events_json = snapshot.events
        if not final:
            job.status = "SUBMITTED"
            job.submitted_at = job.submitted_at or _now()
            return

        job.status = "CONFIRMED" if snapshot.status == 1 else "REVERTED"
        job.confirmed_at = _now()
        job.error_code = None
        job.error_selector = snapshot.revert_selector
        job.error_name = snapshot.revert_name
        if snapshot.status == 0:
            job.error_code = "ONCHAIN_REVERTED"
            if not previous_deployment:
                job.error_code = self.gateway.registry.error_by_selector().get(
                    snapshot.revert_selector or b"", (None, "ONCHAIN_REVERTED")
                )[1] or "ONCHAIN_REVERTED"
        elif not previous_deployment and job.action == "request_payment" and snapshot.request_id is not None:
            job.request_id = Decimal(snapshot.request_id)

        self._release_nonce_reservation(session, job)

        receipt_details = {
            "stage": "receipt",
            "receipt_status": snapshot.status,
            "block_number": snapshot.block_number,
            "confirmations": snapshot.confirmations,
        }
        if previous_deployment:
            self._add_audit(
                session, job, outcome=job.status, reason_code="PREVIOUS_DEPLOYMENT_RECEIPT",
                details={**receipt_details, "contract_address": job.contract_address}, tx_hash=job.tx_hash,
            )
            return

        if settlement is not None:
            if job.action == "submit_settlement":
                settlement.state = "SUBMITTED" if snapshot.status == 1 else "REVERTED"
            elif job.action == "convert_settlement" and snapshot.status == 1:
                settlement.state = "CONVERTED"

        self._add_audit(
            session,
            job,
            outcome=job.status,
            reason_code=job.error_code or job.status,
            details={
                **receipt_details,
                "settlement_verification": settlement_verification,
                "support_verification": support_verification,
                "evidence": evidence(
                    context_for_job(self.gateway, job, block_number=max(0, snapshot.block_number - 1)),
                    context_for_job(self.gateway, job, block_number=snapshot.block_number),
                    comparison="receipt_block_boundaries_not_transaction_isolated",
                ),
                "error_name": snapshot.revert_name,
                "error_selector": Web3.to_hex(snapshot.revert_selector)
                if snapshot.revert_selector
                else None,
                "request_id": str(snapshot.request_id) if snapshot.request_id is not None else None,
            },
            tx_hash=job.tx_hash,
        )

    def _submit_persisted(self, session: Session, job: ChainJob) -> ChainJob:
        # Signing commits before broadcast. Another dispatcher may have already
        # submitted these bytes by the time this request reacquires the Job.
        job = self._lock_job(session, job.id)
        if job.status in TERMINAL_STATUSES or job.status == "SUBMITTED":
            session.commit()
            return job
        if job.status == "SUBMISSION_UNKNOWN":
            return self._refresh_dispatch(session, job, check_for_rebroadcast=True)
        if job.action in SUPPORT_ACTIONS or job.action == "convert_settlement":
            # Reconcile a receipt before checking prerequisites that the transaction may have changed.
            self._refresh_locked(session, job)
            if job.receipt_json is not None:
                session.commit()
                return job
        self._broadcast_locked(session, job)
        session.commit()
        if job.status == "SUBMITTED":
            return self._refresh_dispatch(session, self._lock_job(session, job.id))
        return job

    def _broadcast_locked(self, session: Session, job: ChainJob) -> None:
        if job.signed_tx_ciphertext is None or job.tx_hash is None:
            raise ChainMisconfigured("signed transaction data is incomplete")
        previous_deployment = self.is_previous_deployment(job)
        if not previous_deployment:
            self._validate_signed_deployment(job)
        if not previous_deployment and job.action in SUPPORT_ACTIONS:
            try:
                dependencies(session, self.gateway, job)
            except (PrecheckFailed, ChainMisconfigured) as exc:
                raise RebroadcastPrecheckFailed("signed support transaction requires verified predecessor evidence") from exc
        if not previous_deployment and job.action == "convert_settlement":
            try:
                self._resolve_settlement(session, job)
            except (PrecheckFailed, ChainMisconfigured) as exc:
                # A signed hash/nonce may already be in flight. Preserve its
                # status and bytes; never turn it into an unsigned rejection.
                raise RebroadcastPrecheckFailed("signed conversion requires verified settlement evidence") from exc
        try:
            raw = self._cipher().decrypt(job.signed_tx_ciphertext)
        except InvalidToken as exc:
            raise TransactionCipherError(
                "stored signed transaction cannot be decrypted with current key"
            ) from exc
        try:
            self.gateway.send_raw_transaction(raw, job.tx_hash)
        except (ChainUnavailable, ChainMisconfigured):
            try:
                get_receipt = self.gateway.get_receipt_only if previous_deployment else self.gateway.get_receipt
                known = (self.gateway.get_transaction(job.tx_hash) is not None
                         or get_receipt(job.tx_hash) is not None)
            except ChainUnavailable:
                known = False
        else:
            known = True
        self._record_submission(session, job, known=known)

    def _record_submission(self, session: Session, job: ChainJob, *, known: bool) -> None:
        job.status = "SUBMITTED" if known else "SUBMISSION_UNKNOWN"
        job.updated_at = _now()
        if known and job.submitted_at is None:
            job.submitted_at = job.updated_at
        self._add_audit(
            session, job, outcome=job.status,
            reason_code="RPC_ACKNOWLEDGED" if known else "SUBMISSION_RESULT_UNKNOWN",
            details={"stage": "submission", "tx_hash": Web3.to_hex(job.tx_hash)}, tx_hash=job.tx_hash,
        )

    @staticmethod
    def _release_nonce_reservation(session: Session, job: ChainJob) -> None:
        state = session.scalar(
            select(SignerNonceState)
            .where(
                SignerNonceState.chain_id == job.chain_id,
                SignerNonceState.signer_address == job.signer_address,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if state is not None and state.active_job_id == job.id:
            state.active_job_id = None

    def _validate_signed_deployment(self, job: ChainJob) -> None:
        if (
            job.chain_id != self.gateway.settings.chain_id
            or job.contract_address != self.gateway.registry.address_for(job.contract_name)
            or job.signer_address != self.gateway.registry.roles.get(job.signer_role)
        ):
            raise ChainMisconfigured("signed job belongs to a different deployment or signer")

    def _resolve_settlement(self, session: Session, job: ChainJob) -> Settlement | None:
        if job.action not in {"submit_settlement", "convert_settlement"}:
            return None
        settlement = self._settlement_for_job(session, job)
        if settlement is None:
            raise ChainMisconfigured("matching settlement record does not exist")
        payload = job.request_payload
        if settlement.settlement_id_bytes32 != encode_settlement_id(str(payload["settlement_id"])):
            raise ChainMisconfigured("settlement identifier does not match the persisted request")
        if job.action == "submit_settlement":
            if (
                settlement.submit_job_id != job.id
                or settlement.period != payload["period"]
                or int(settlement.gross_amount) != payload["gross_amount"]
                or settlement.state != "DRAFT"
            ):
                raise ChainMisconfigured("persisted settlement data does not match the job")
            if not payload.get("evidence_reference"):
                raise PrecheckFailed(code="SETTLEMENT_EVIDENCE_REQUIRED")
        else:
            if settlement.convert_job_id != job.id:
                raise PrecheckFailed(code="CONVERSION_JOB_MISMATCH")
            if settlement.state != "SUBMITTED":
                raise PrecheckFailed(code="SETTLEMENT_SUBMISSION_NOT_CONFIRMED")
            if int(settlement.building_share) != payload["amount"]:
                raise PrecheckFailed(code="SETTLEMENT_AMOUNT_MISMATCH")
            proof = deposit_confirmation(session, settlement)
            if proof is None or proof.details.get("simulation_only") is not True or proof.details.get("amount") != str(int(settlement.building_share)):
                raise PrecheckFailed(code="DEPOSIT_CONFIRMATION_REQUIRED")
        submission = session.get(ChainJob, settlement.submit_job_id) if settlement.submit_job_id else None
        self.gateway.validate_settlement_submission(job, settlement, submission, self.required_confirmations)
        return settlement

    @staticmethod
    def _settlement_for_job(session: Session, job: ChainJob) -> Settlement | None:
        settlement_id = job.request_payload.get("settlement_id")
        if not isinstance(settlement_id, str):
            return None
        return session.scalar(
            select(Settlement).where(
                Settlement.building_id == job.building_id,
                Settlement.settlement_id_bytes32 == encode_settlement_id(settlement_id),
            ).with_for_update().execution_options(populate_existing=True)
        )

    def _lock_nonce_state(
        self,
        session: Session,
        job: ChainJob,
        signer_address: str,
    ) -> SignerNonceState:
        session.execute(
            pg_insert(SignerNonceState)
            .values(
                chain_id=job.chain_id,
                signer_address=signer_address,
                next_nonce=0,
                active_job_id=None,
                updated_at=_now(),
            )
            .on_conflict_do_nothing(
                index_elements=[SignerNonceState.chain_id, SignerNonceState.signer_address]
            )
        )
        state = session.scalar(
            select(SignerNonceState)
            .where(
                SignerNonceState.chain_id == job.chain_id,
                SignerNonceState.signer_address == signer_address,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if state is None:
            raise ChainMisconfigured("signer nonce reservation could not be locked")
        return state

    def _cipher(self) -> Fernet:
        key = self.gateway.settings.transaction_encryption_key
        if key is None:
            raise ChainWriteDisabled("TRANSACTION_ENCRYPTION_KEY is required")
        try:
            return Fernet(key.encode("ascii"))
        except (ValueError, UnicodeEncodeError) as exc:
            raise TransactionCipherError("TRANSACTION_ENCRYPTION_KEY is not a valid Fernet key") from exc

    @staticmethod
    def _add_audit(
        session: Session,
        job: ChainJob,
        *,
        outcome: str,
        reason_code: str,
        details: dict[str, Any],
        tx_hash: bytes | None = None,
    ) -> None:
        if job.action in BUSINESS_ACTIONS and outcome in {"SUBMITTED", "SUBMISSION_UNKNOWN"}:
            signed_audit = session.scalar(select(AuditRecord).where(
                AuditRecord.job_id == job.id, AuditRecord.outcome == "SIGNED"
            ).order_by(AuditRecord.created_at.desc()).limit(1))
            details = {**details, "demo_context_source": "signed_audit_snapshot",
                       "demo_context": signed_audit.details.get("demo_context", {"available": False})
                       if signed_audit is not None else {"available": False}}
        session.add(
            AuditRecord(
                user_id=job.user_id,
                building_id=job.building_id,
                job_id=job.id,
                actor_role=job.actor_role,
                action=job.action,
                outcome=outcome,
                reason_code=reason_code,
                details={**details, **reference(job), "contract": job.contract_name, "function": job.function_name},
                tx_hash=tx_hash,
            )
        )


def _now() -> datetime:
    return datetime.now(timezone.utc)
