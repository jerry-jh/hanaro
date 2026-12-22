"""Store household bills and database-resident ballots."""
from alembic import op
import sqlalchemy as sa

revision = "0004_resident_data"
down_revision = "0003_settlement_workflow"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "resident_maintenance_fees",
        sa.Column("building_id", sa.String(128), primary_key=True),
        sa.Column("resident", sa.String(3), primary_key=True),
        sa.Column("period", sa.Integer(), primary_key=True),
        sa.Column("amount", sa.BigInteger(), nullable=False),
        sa.Column("evidence_reference", sa.String(256), nullable=False),
        sa.CheckConstraint("amount >= 0", name="ck_resident_maintenance_fee_nonnegative"),
        sa.CheckConstraint("length(evidence_reference) > 0", name="ck_resident_maintenance_fee_evidence"),
    )
    op.create_table(
        "resident_ballots",
        sa.Column("chain_id", sa.BigInteger(), primary_key=True),
        sa.Column("governance_address", sa.String(42), primary_key=True),
        sa.Column("building_id", sa.String(128), primary_key=True),
        sa.Column("proposal_id", sa.String(78), primary_key=True),
        sa.Column("proposal_tx_hash", sa.String(66), primary_key=True),
        sa.Column("resident", sa.String(3), primary_key=True),
        sa.Column("support", sa.Boolean(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade():
    op.drop_table("resident_ballots")
    op.drop_table("resident_maintenance_fees")
