from typing import Literal

from pydantic import BaseModel, ConfigDict, field_validator, model_validator

from src.validators import ID_PATTERN

ConflictType = Literal["keep_apart", "keep_together"]


class ConflictCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: ConflictType
    guest_a: str
    guest_b: str

    @field_validator("guest_a", "guest_b")
    @classmethod
    def check_guest_id(cls, v: str) -> str:
        if not ID_PATTERN.fullmatch(v):
            raise ValueError("guest ID must match ^[A-Za-z0-9_-]{1,64}$")
        return v

    @model_validator(mode="after")
    def check_distinct(self) -> "ConflictCreate":
        if self.guest_a == self.guest_b:
            raise ValueError("guest_a and guest_b must be different guests")
        return self


class ConflictResponse(BaseModel):
    event_id: str
    type: ConflictType
    guest_a: str
    guest_b: str
    created_at: str
