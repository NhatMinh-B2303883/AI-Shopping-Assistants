"""Persist global AI search settings managed by an administrator.

Revision ID: 20261209_08
Revises: 20261209_07
Create Date: 2026-12-09
"""

from alembic import op
import sqlalchemy as sa


revision = "20261209_08"
down_revision = "20261209_07"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "ai_search_settings",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("min_similarity", sa.Float(), nullable=False, server_default="0.70"),
        sa.Column("multimodal_alpha", sa.Float(), nullable=False, server_default="0.50"),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("min_similarity >= 0 AND min_similarity <= 1", name="ck_ai_settings_min_similarity"),
        sa.CheckConstraint("multimodal_alpha >= 0 AND multimodal_alpha <= 1", name="ck_ai_settings_multimodal_alpha"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.execute(
        "INSERT INTO ai_search_settings (id, min_similarity, multimodal_alpha) VALUES (1, 0.70, 0.50)"
    )


def downgrade() -> None:
    op.drop_table("ai_search_settings")
