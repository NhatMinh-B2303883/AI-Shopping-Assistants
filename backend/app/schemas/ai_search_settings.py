from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class AiSearchSettingsUpdate(BaseModel):
    min_similarity: float = Field(ge=0.0, le=1.0)
    multimodal_alpha: float = Field(ge=0.0, le=1.0)


class AiSearchSettingsRead(AiSearchSettingsUpdate):
    model_config = ConfigDict(from_attributes=True)

    updated_at: datetime | None = None
