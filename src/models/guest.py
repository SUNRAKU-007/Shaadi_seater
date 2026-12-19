from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from src.validators import ID_PATTERN

AgeGroup = Literal["child", "adult", "senior"]
RsvpStatus = Literal["pending", "confirmed", "declined"]


class GuestCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    guest_id: str | None = None
    name: str = Field(..., min_length=1, max_length=200)
    household_id: str = Field(default="", max_length=100)
    needs_warm: bool = False
    needs_wheelchair_space: bool = False
    away_from_draught: bool = False
    age_group: AgeGroup = "adult"
    rsvp_status: RsvpStatus = "confirmed"

    @field_validator("guest_id")
    @classmethod
    def check_guest_id(cls, v: str | None) -> str | None:
        if v is None:
            return None
        if not ID_PATTERN.fullmatch(v):
            raise ValueError("guest_id must match ^[A-Za-z0-9_-]{1,64}$")
        return v

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("name must not be blank")
        return s

    @field_validator("household_id")
    @classmethod
    def strip_household(cls, v: str) -> str:
        return v.strip()


class GuestUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=200)
    household_id: str | None = Field(default=None, max_length=100)
    needs_warm: bool | None = None
    needs_wheelchair_space: bool | None = None
    away_from_draught: bool | None = None
    age_group: AgeGroup | None = None
    rsvp_status: RsvpStatus | None = None

    @model_validator(mode="before")
    @classmethod
    def reject_null_values(cls, data: Any) -> Any:
        if isinstance(data, dict):
            null_fields = [k for k, v in data.items() if v is None]
            if null_fields:
                raise ValueError(
                    f"Null values are not allowed for field(s): {', '.join(null_fields)}"
                )
        return data

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str | None) -> str | None:
        if v is None:
            return None
        s = v.strip()
        if not s:
            raise ValueError("name must not be blank")
        return s

    @field_validator("household_id")
    @classmethod
    def strip_household(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return v.strip()


class GuestResponse(BaseModel):
    event_id: str
    guest_id: str
    name: str
    household_id: str
    needs_warm: bool
    needs_wheelchair_space: bool
    away_from_draught: bool
    age_group: AgeGroup
    rsvp_status: RsvpStatus
    created_at: str
    updated_at: str


class CSVRowError(BaseModel):
    row: int
    field: str
    message: str


class CSVUploadResponse(BaseModel):
    uploaded_count: int
    message: str
    warnings: list[str]
    guests: list[GuestResponse]
