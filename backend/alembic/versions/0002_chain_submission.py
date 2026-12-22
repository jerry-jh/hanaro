"""Persist signed transactions, nonce reservations, receipts and events.

Revision ID: 0002_chain_submission
Revises: 0001_initial_backend
"""
from alembic import op
import sqlalchemy as sa

revision = "0002_chain_submission"
down_revision = "0001_initial_backend"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("chain_jobs") as batch:
        batch.drop_constraint("ck_chain_job_no_dispatch_in_first_slice", type_="check")
        batch.add_column(sa.Column("contract_address", sa.String(length=42), nullable=True))
        batch.add_column(sa.Column("signer_address", sa.String(length=42), nullable=True))
        batch.add_column(sa.Column("nonce", sa.BigInteger(), nullable=True))
        batch.add_column(sa.Column("signed_tx_ciphertext", sa.LargeBinary(), nullable=True))
        batch.add_column(sa.Column("precheck_selector", sa.LargeBinary(length=4), nullable=True))
        batch.add_column(sa.Column("error_selector", sa.LargeBinary(length=4), nullable=True))
        batch.add_column(sa.Column("error_name", sa.String(length=128), nullable=True))
        batch.add_column(sa.Column("receipt_status", sa.SmallInteger(), nullable=True))
        batch.add_column(sa.Column("block_number", sa.BigInteger(), nullable=True))
        batch.add_column(sa.Column("block_hash", sa.LargeBinary(length=32), nullable=True))
        batch.add_column(
            sa.Column("confirmations", sa.Integer(), server_default="0", nullable=False)
        )
        batch.add_column(sa.Column("receipt_json", sa.JSON(), nullable=True))
        batch.add_column(
            sa.Column("events_json", sa.JSON(), server_default="[]", nullable=False)
        )
        batch.add_column(sa.Column("signed_at", sa.DateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True))
        batch.create_unique_constraint(
            "uq_chain_job_signer_nonce", ["chain_id", "signer_address", "nonce"]
        )
        batch.create_unique_constraint("uq_chain_job_tx_hash", ["chain_id", "tx_hash"])
        batch.create_check_constraint(
            "ck_chain_job_precheck_selector_length",
            "precheck_selector IS NULL OR length(precheck_selector) = 4",
        )
        batch.create_check_constraint(
            "ck_chain_job_error_selector_length",
            "error_selector IS NULL OR length(error_selector) = 4",
        )
        batch.create_check_constraint(
            "ck_chain_job_receipt_status",
            "receipt_status IS NULL OR receipt_status IN (0, 1)",
        )
        batch.create_check_constraint(
            "ck_chain_job_confirmations_nonnegative", "confirmations >= 0"
        )
        batch.create_check_constraint(
            "ck_chain_job_status",
            "status IN ('CREATED','SIGNED','SUBMITTED','CONFIRMED','REVERTED',"
            "'PRECHECK_FAILED','SUBMISSION_UNKNOWN')",
        )

    with op.batch_alter_table("audit_records") as batch:
        batch.drop_constraint("ck_audit_no_dispatch_in_first_slice", type_="check")

    with op.batch_alter_table("settlements") as batch:
        batch.drop_constraint("ck_settlement_first_slice_is_offchain_draft", type_="check")

    op.create_table(
        "signer_nonce_states",
        sa.Column("chain_id", sa.BigInteger(), primary_key=True),
        sa.Column("signer_address", sa.String(length=42), primary_key=True),
        sa.Column("next_nonce", sa.BigInteger(), nullable=False),
        sa.Column("active_job_id", sa.Uuid(as_uuid=True), sa.ForeignKey("chain_jobs.id")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("active_job_id", name="uq_signer_nonce_active_job"),
        sa.CheckConstraint("next_nonce >= 0", name="ck_signer_nonce_nonnegative"),
    )
    op.create_index(
        "ix_signer_nonce_active_job", "signer_nonce_states", ["active_job_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_signer_nonce_active_job", table_name="signer_nonce_states")
    op.drop_table("signer_nonce_states")

    with op.batch_alter_table("settlements") as batch:
        batch.create_check_constraint(
            "ck_settlement_first_slice_is_offchain_draft", "state = 'DRAFT'"
        )

    with op.batch_alter_table("audit_records") as batch:
        batch.create_check_constraint("ck_audit_no_dispatch_in_first_slice", "tx_hash IS NULL")

    with op.batch_alter_table("chain_jobs") as batch:
        batch.drop_constraint("ck_chain_job_status", type_="check")
        batch.drop_constraint("ck_chain_job_confirmations_nonnegative", type_="check")
        batch.drop_constraint("ck_chain_job_receipt_status", type_="check")
        batch.drop_constraint("ck_chain_job_error_selector_length", type_="check")
        batch.drop_constraint("ck_chain_job_precheck_selector_length", type_="check")
        batch.drop_constraint("uq_chain_job_tx_hash", type_="unique")
        batch.drop_constraint("uq_chain_job_signer_nonce", type_="unique")
        batch.drop_column("confirmed_at")
        batch.drop_column("submitted_at")
        batch.drop_column("signed_at")
        batch.drop_column("events_json")
        batch.drop_column("receipt_json")
        batch.drop_column("confirmations")
        batch.drop_column("block_hash")
        batch.drop_column("block_number")
        batch.drop_column("receipt_status")
        batch.drop_column("error_name")
        batch.drop_column("error_selector")
        batch.drop_column("precheck_selector")
        batch.drop_column("signed_tx_ciphertext")
        batch.drop_column("nonce")
        batch.drop_column("signer_address")
        batch.drop_column("contract_address")
        batch.create_check_constraint(
            "ck_chain_job_no_dispatch_in_first_slice", "tx_hash IS NULL"
        )
