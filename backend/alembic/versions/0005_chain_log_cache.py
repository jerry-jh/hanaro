"""Persist finalized deployment event chunks and read-only deployment validation."""
from alembic import op
import sqlalchemy as sa

revision = "0005_chain_log_cache"
down_revision = "0004_resident_data"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "chain_log_cache",
        sa.Column("chain_id", sa.BigInteger(), primary_key=True),
        sa.Column("filter_hash", sa.LargeBinary(32), primary_key=True),
        sa.Column("from_block", sa.BigInteger(), primary_key=True),
        sa.Column("to_block", sa.BigInteger(), primary_key=True),
        sa.Column("logs", sa.JSON(), nullable=False),
    )
    op.create_table(
        "chain_read_deployments",
        sa.Column("cache_key", sa.LargeBinary(32), primary_key=True),
        sa.Column("deployment_block_hash", sa.LargeBinary(32), nullable=False),
        sa.Column("checked_at", sa.BigInteger(), nullable=False),
    )


def downgrade():
    op.drop_table("chain_read_deployments")
    op.drop_table("chain_log_cache")
