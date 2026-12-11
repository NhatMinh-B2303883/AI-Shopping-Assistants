"""Store customer cancellation reasons on orders.

Revision ID: 20261209_07
Revises: 20261209_06
Create Date: 2026-12-09
"""

from alembic import op
import sqlalchemy as sa


revision = "20261209_07"
down_revision = "20261209_06"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("orders", sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("orders", sa.Column("cancel_reason", sa.Text(), nullable=True))
    op.create_index("ix_orders_status_cancelled_at", "orders", ["status", "cancelled_at"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_orders_status_cancelled_at", table_name="orders")
    op.drop_column("orders", "cancel_reason")
    op.drop_column("orders", "cancelled_at")
