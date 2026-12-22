"""Bind one conversion Job to a settlement without rewriting existing data."""
from alembic import op
import sqlalchemy as sa

revision = "0003_settlement_workflow"
down_revision = "0002_chain_submission"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("settlements") as batch:
        batch.add_column(sa.Column("convert_job_id", sa.Uuid(), nullable=True))
        batch.create_foreign_key("fk_settlement_convert_job", "chain_jobs", ["convert_job_id"], ["id"])
        batch.create_unique_constraint("uq_settlements_convert_job_id", ["convert_job_id"])


def downgrade():
    with op.batch_alter_table("settlements") as batch:
        batch.drop_constraint("uq_settlements_convert_job_id", type_="unique")
        batch.drop_constraint("fk_settlement_convert_job", type_="foreignkey")
        batch.drop_column("convert_job_id")
