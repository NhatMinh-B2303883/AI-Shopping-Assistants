"""Add stock_quantity to products and stock_deducted flag to orders.

Revision ID: 20261212_10
Revises: 20261212_09
Create Date: 2026-12-12
"""

from alembic import op
import sqlalchemy as sa


revision = "20261212_10"
down_revision = "20261212_09"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "products",
        sa.Column("stock_quantity", sa.Integer(), nullable=False, server_default="20"),
    )
    op.create_check_constraint(
        "ck_products_stock_nonnegative",
        "products",
        "stock_quantity >= 0",
    )
    op.add_column(
        "orders",
        sa.Column("stock_deducted", sa.Boolean(), nullable=False, server_default="false"),
    )


def downgrade() -> None:
    op.drop_column("orders", "stock_deducted")
    op.drop_constraint("ck_products_stock_nonnegative", "products", type_="check")
    op.drop_column("products", "stock_quantity")
