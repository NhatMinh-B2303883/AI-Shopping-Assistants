from __future__ import annotations

from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, Float, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class AiSearchSettings(Base):
    """Singleton settings that define the default behaviour of AI search."""

    __tablename__ = "ai_search_settings"
    __table_args__ = (
        CheckConstraint("min_similarity >= 0 AND min_similarity <= 1", name="ck_ai_settings_min_similarity"),
        CheckConstraint("multimodal_alpha >= 0 AND multimodal_alpha <= 1", name="ck_ai_settings_multimodal_alpha"),
    )

    # A fixed primary key makes this a one-row, application-wide configuration.
    id: Mapped[int] = mapped_column(primary_key=True, default=1)
    min_similarity: Mapped[float] = mapped_column(Float, nullable=False, default=0.70)
    multimodal_alpha: Mapped[float] = mapped_column(Float, nullable=False, default=0.50)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
