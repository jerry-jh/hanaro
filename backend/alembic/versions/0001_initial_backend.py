"""Create first-slice backend persistence tables.

Revision ID: 0001_initial_backend
Revises:
"""
from alembic import op
import sqlalchemy as sa

revision = "0001_initial_backend"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "chain_jobs",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("building_id", sa.String(length=128), nullable=False),
        sa.Column("user_id", sa.String(length=128), nullable=False),
        sa.Column("actor_role", sa.String(length=32), nullable=False),
        sa.Column("action", sa.String(length=64), nullable=False),
        sa.Column("idempotency_key", sa.String(length=128), nullable=False),
        sa.Column("request_digest", sa.LargeBinary(length=32), nullable=False),
        sa.Column("request_payload", sa.JSON(), nullable=False),
        sa.Column("chain_id", sa.BigInteger(), nullable=False),
        sa.Column("contract_name", sa.String(length=64), nullable=False),
        sa.Column("function_name", sa.String(length=64), nullable=False),
        sa.Column("signer_role", sa.String(length=32), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("tx_hash", sa.LargeBinary(length=32), nullable=True),
        sa.Column("request_id", sa.Numeric(78, 0), nullable=True),
        sa.Column("error_code", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "user_id",
            "building_id",
            "idempotency_key",
            name="uq_chain_job_idempotency",
        ),
        sa.CheckConstraint("length(idempotency_key) > 0", name="ck_chain_job_idempotency_not_empty"),
        sa.CheckConstraint("length(request_digest) = 32", name="ck_chain_job_digest_length"),
        sa.CheckConstraint("tx_hash IS NULL OR length(tx_hash) = 32", name="ck_chain_job_hash_length"),
        sa.CheckConstraint("tx_hash IS NULL", name="ck_chain_job_no_dispatch_in_first_slice"),
    )
    op.create_index("ix_chain_jobs_building_created", "chain_jobs", ["building_id", "created_at"])

    op.create_table(
        "audit_records",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("user_id", sa.String(length=128), nullable=True),
        sa.Column("building_id", sa.String(length=128), nullable=True),
        sa.Column("job_id", sa.Uuid(as_uuid=True), sa.ForeignKey("chain_jobs.id"), nullable=True),
        sa.Column("actor_role", sa.String(length=32), nullable=True),
        sa.Column("action", sa.String(length=64), nullable=False),
        sa.Column("outcome", sa.String(length=32), nullable=False),
        sa.Column("reason_code", sa.String(length=64), nullable=True),
        sa.Column("details", sa.JSON(), nullable=False),
        sa.Column("tx_hash", sa.LargeBinary(length=32), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("tx_hash IS NULL", name="ck_audit_no_dispatch_in_first_slice"),
    )
    op.create_index("ix_audit_building_created", "audit_records", ["building_id", "created_at"])

    op.create_table(
        "settlements",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("building_id", sa.String(length=128), nullable=False),
        sa.Column("period", sa.Integer(), nullable=False),
        sa.Column("settlement_id_text", sa.String(length=32), nullable=False),
        sa.Column("settlement_id_bytes32", sa.LargeBinary(length=32), nullable=False),
        sa.Column("gross_amount", sa.Numeric(78, 0), nullable=False),
        sa.Column("pg_fee_amount", sa.Numeric(78, 0), nullable=False),
        sa.Column("net_amount", sa.Numeric(78, 0), nullable=False),
        sa.Column("building_share", sa.Numeric(78, 0), nullable=False),
        sa.Column("operator_share", sa.Numeric(78, 0), nullable=False),
        sa.Column("state", sa.String(length=32), nullable=False),
        sa.Column("submit_job_id", sa.Uuid(as_uuid=True), sa.ForeignKey("chain_jobs.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "building_id",
            "settlement_id_bytes32",
            name="uq_settlement_building_id",
        ),
        sa.CheckConstraint("length(settlement_id_bytes32) = 32", name="ck_settlement_id_length"),
        sa.CheckConstraint("gross_amount > 0", name="ck_settlement_gross_positive"),
        sa.CheckConstraint("state = 'DRAFT'", name="ck_settlement_first_slice_is_offchain_draft"),
    )


def downgrade() -> None:
    op.drop_table("settlements")
    op.drop_index("ix_audit_building_created", table_name="audit_records")
    op.drop_table("audit_records")
    op.drop_index("ix_chain_jobs_building_created", table_name="chain_jobs")
    op.drop_table("chain_jobs")
