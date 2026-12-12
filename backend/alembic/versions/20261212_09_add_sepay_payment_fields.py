"""Add SePay payment fields to orders table.

Revision ID: 20261212_09
Revises: 20261209_08
Create Date: 2026-12-12
"""

from alembic import op
import sqlalchemy as sa


revision = "20261212_09"
down_revision = "20261209_08"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "orders",
        sa.Column("payment_status", sa.String(length=30), nullable=False, server_default="PENDING"),
    )
    op.add_column("orders", sa.Column("invoice_number", sa.String(length=64), nullable=True))
    op.add_column("orders", sa.Column("sepay_transaction_id", sa.String(length=128), nullable=True))
    op.alter_column("orders", "paid_at", existing_type=sa.DateTime(timezone=True), nullable=True)

    # Backfill payment_status for existing orders created before SePay integration
    op.execute(
        "UPDATE orders SET payment_status = 'PAID' WHERE status IN ('PAID', 'SHIPPING')"
    )
    op.execute(
        "UPDATE orders SET payment_status = 'CANCELLED' WHERE status = 'CANCELLED'"
    )

    op.create_index("ix_orders_payment_status", "orders", ["payment_status"], unique=False)
    op.create_index("ix_orders_invoice_number", "orders", ["invoice_number"], unique=True)
    op.create_index("ix_orders_sepay_transaction_id", "orders", ["sepay_transaction_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_orders_sepay_transaction_id", table_name="orders")
    op.drop_index("ix_orders_invoice_number", table_name="orders")
    op.drop_index("ix_orders_payment_status", table_name="orders")
    op.execute("UPDATE orders SET paid_at = COALESCE(paid_at, created_at) WHERE paid_at IS NULL")
    op.alter_column("orders", "paid_at", existing_type=sa.DateTime(timezone=True), nullable=False)
    op.drop_column("orders", "sepay_transaction_id")
    op.drop_column("orders", "invoice_number")
    op.drop_column("orders", "payment_status")
