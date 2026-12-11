"""Add indexes used by the upcoming Admin sales reports.

Revision ID: 20261209_06
Revises: 20261208_05
Create Date: 2026-12-09
"""

from alembic import op


revision = "20261209_06"
down_revision = "20261208_05"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Monthly/yearly reports filter the revenue-producing states, then group by
    # payment time. The compound index avoids scanning all historical orders.
    op.create_index("ix_orders_status_paid_at", "orders", ["status", "paid_at"], unique=False)
    # Supports period reports that intentionally include all order states.
    op.create_index("ix_orders_paid_at", "orders", ["paid_at"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_orders_paid_at", table_name="orders")
    op.drop_index("ix_orders_status_paid_at", table_name="orders")
