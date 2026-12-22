from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    LargeBinary,
    Numeric,
    SmallInteger,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class ChainLogChunk(Base):
    __tablename__ = "chain_log_cache"

    chain_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    filter_hash: Mapped[bytes] = mapped_column(LargeBinary(32), primary_key=True)
    from_block: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    to_block: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    logs: Mapped[list[dict]] = mapped_column(JSON, nullable=False)


class ChainReadDeployment(Base):
    __tablename__ = "chain_read_deployments"

    cache_key: Mapped[bytes] = mapped_column(LargeBinary(32), primary_key=True)
    deployment_block_hash: Mapped[bytes] = mapped_column(LargeBinary(32), nullable=False)
    checked_at: Mapped[int] = mapped_column(BigInteger, nullable=False)


class ChainJob(Base):
    __tablename__ = "chain_jobs"
    __table_args__ = (
        UniqueConstraint("user_id", "building_id", "idempotency_key", name="uq_chain_job_idempotency"),
        UniqueConstraint("chain_id", "signer_address", "nonce", name="uq_chain_job_signer_nonce"),
        UniqueConstraint("chain_id", "tx_hash", name="uq_chain_job_tx_hash"),
        CheckConstraint("length(idempotency_key) > 0", name="ck_chain_job_idempotency_not_empty"),
        CheckConstraint("length(request_digest) = 32", name="ck_chain_job_digest_length"),
        CheckConstraint("tx_hash IS NULL OR length(tx_hash) = 32", name="ck_chain_job_hash_length"),
        CheckConstraint("precheck_selector IS NULL OR length(precheck_selector) = 4", name="ck_chain_job_precheck_selector_length"),
        CheckConstraint("error_selector IS NULL OR length(error_selector) = 4", name="ck_chain_job_error_selector_length"),
        CheckConstraint("receipt_status IS NULL OR receipt_status IN (0, 1)", name="ck_chain_job_receipt_status"),
        CheckConstraint("confirmations >= 0", name="ck_chain_job_confirmations_nonnegative"),
        CheckConstraint(
            "status IN ('CREATED','SIGNED','SUBMITTED','CONFIRMED','REVERTED','PRECHECK_FAILED','SUBMISSION_UNKNOWN','NONCE_CONFLICT')",
            name="ck_chain_job_status",
        ),
        Index("ix_chain_jobs_building_created", "building_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    building_id: Mapped[str] = mapped_column(String(128), nullable=False)
    user_id: Mapped[str] = mapped_column(String(128), nullable=False)
    actor_role: Mapped[str] = mapped_column(String(32), nullable=False)
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False)
    request_digest: Mapped[bytes] = mapped_column(LargeBinary(32), nullable=False)
    request_payload: Mapped[dict[str, object]] = mapped_column(JSON, nullable=False)
    chain_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    contract_name: Mapped[str] = mapped_column(String(64), nullable=False)
    function_name: Mapped[str] = mapped_column(String(64), nullable=False)
    contract_address: Mapped[str | None] = mapped_column(String(42), nullable=True)
    signer_role: Mapped[str | None] = mapped_column(String(32), nullable=True)
    signer_address: Mapped[str | None] = mapped_column(String(42), nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="CREATED")
    nonce: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    signed_tx_ciphertext: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    tx_hash: Mapped[bytes | None] = mapped_column(LargeBinary(32), nullable=True)
    request_id: Mapped[Decimal | None] = mapped_column(Numeric(78, 0), nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    precheck_selector: Mapped[bytes | None] = mapped_column(LargeBinary(4), nullable=True)
    error_selector: Mapped[bytes | None] = mapped_column(LargeBinary(4), nullable=True)
    error_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    receipt_status: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    block_number: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    block_hash: Mapped[bytes | None] = mapped_column(LargeBinary(32), nullable=True)
    confirmations: Mapped[int] = mapped_column(nullable=False, default=0)
    receipt_json: Mapped[dict[str, object] | None] = mapped_column(JSON, nullable=True)
    events_json: Mapped[list[dict[str, object]]] = mapped_column(JSON, nullable=False, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now, nullable=False)
    signed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    audit_records: Mapped[list[AuditRecord]] = relationship(back_populates="job")


class AuditRecord(Base):
    __tablename__ = "audit_records"
    __table_args__ = (Index("ix_audit_building_created", "building_id", "created_at"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    building_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    job_id: Mapped[UUID | None] = mapped_column(ForeignKey("chain_jobs.id"), nullable=True)
    actor_role: Mapped[str | None] = mapped_column(String(32), nullable=True)
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    outcome: Mapped[str] = mapped_column(String(32), nullable=False)
    reason_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    details: Mapped[dict[str, object]] = mapped_column(JSON, nullable=False, default=dict)
    tx_hash: Mapped[bytes | None] = mapped_column(LargeBinary(32), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)

    job: Mapped[ChainJob | None] = relationship(back_populates="audit_records")


class Settlement(Base):
    __tablename__ = "settlements"
    __table_args__ = (
        UniqueConstraint("building_id", "settlement_id_bytes32", name="uq_settlement_building_id"),
        UniqueConstraint("convert_job_id", name="uq_settlements_convert_job_id"),
        CheckConstraint("length(settlement_id_bytes32) = 32", name="ck_settlement_id_length"),
        CheckConstraint("gross_amount > 0", name="ck_settlement_gross_positive"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    building_id: Mapped[str] = mapped_column(String(128), nullable=False)
    period: Mapped[int] = mapped_column(nullable=False)
    settlement_id_text: Mapped[str] = mapped_column(String(32), nullable=False)
    settlement_id_bytes32: Mapped[bytes] = mapped_column(LargeBinary(32), nullable=False)
    gross_amount: Mapped[Decimal] = mapped_column(Numeric(78, 0), nullable=False)
    pg_fee_amount: Mapped[Decimal] = mapped_column(Numeric(78, 0), nullable=False)
    net_amount: Mapped[Decimal] = mapped_column(Numeric(78, 0), nullable=False)
    building_share: Mapped[Decimal] = mapped_column(Numeric(78, 0), nullable=False)
    operator_share: Mapped[Decimal] = mapped_column(Numeric(78, 0), nullable=False)
    state: Mapped[str] = mapped_column(String(32), nullable=False, default="DRAFT")
    submit_job_id: Mapped[UUID | None] = mapped_column(ForeignKey("chain_jobs.id"), nullable=True)
    convert_job_id: Mapped[UUID | None] = mapped_column(ForeignKey("chain_jobs.id", name="fk_settlement_convert_job"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class SignerNonceState(Base):
    __tablename__ = "signer_nonce_states"
    __table_args__ = (
        UniqueConstraint("active_job_id", name="uq_signer_nonce_active_job"),
        CheckConstraint("next_nonce >= 0", name="ck_signer_nonce_nonnegative"),
        Index("ix_signer_nonce_active_job", "active_job_id"),
    )

    chain_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    signer_address: Mapped[str] = mapped_column(String(42), primary_key=True)
    next_nonce: Mapped[int] = mapped_column(BigInteger, nullable=False)
    active_job_id: Mapped[UUID | None] = mapped_column(ForeignKey("chain_jobs.id"), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now, nullable=False)


class ResidentMaintenanceFee(Base):
    __tablename__ = "resident_maintenance_fees"
    __table_args__ = (
        CheckConstraint("amount >= 0", name="ck_resident_maintenance_fee_nonnegative"),
        CheckConstraint("length(evidence_reference) > 0", name="ck_resident_maintenance_fee_evidence"),
    )

    building_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    resident: Mapped[str] = mapped_column(String(3), primary_key=True)
    period: Mapped[int] = mapped_column(primary_key=True)
    amount: Mapped[int] = mapped_column(BigInteger, nullable=False)
    evidence_reference: Mapped[str] = mapped_column(String(256), nullable=False)


class ResidentBallot(Base):
    __tablename__ = "resident_ballots"

    chain_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    governance_address: Mapped[str] = mapped_column(String(42), primary_key=True)
    building_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    proposal_id: Mapped[str] = mapped_column(String(78), primary_key=True)
    proposal_tx_hash: Mapped[str] = mapped_column(String(66), primary_key=True)
    resident: Mapped[str] = mapped_column(String(3), primary_key=True)
    support: Mapped[bool] = mapped_column(nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
