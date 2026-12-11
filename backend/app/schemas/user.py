from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict

from app.models.user import UserRole


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    email: str
    role: UserRole
    saved_buyer_name: str | None = None
    saved_phone: str | None = None
    saved_address: str | None = None
    created_at: datetime
