"""Distinguish an occupied nonce from a pending or reverted transaction."""
from alembic import op

revision = "0006_job_nonce_conflict"
down_revision = "0005_chain_log_cache"
branch_labels = None
depends_on = None

STATUSES = "'CREATED','SIGNED','SUBMITTED','CONFIRMED','REVERTED','PRECHECK_FAILED','SUBMISSION_UNKNOWN'"


def upgrade():
    with op.batch_alter_table("chain_jobs") as batch:
        batch.drop_constraint("ck_chain_job_status", type_="check")
        batch.create_check_constraint("ck_chain_job_status", f"status IN ({STATUSES},'NONCE_CONFLICT')")


def downgrade():
    with op.batch_alter_table("chain_jobs") as batch:
        batch.drop_constraint("ck_chain_job_status", type_="check")
        batch.create_check_constraint("ck_chain_job_status", f"status IN ({STATUSES})")
