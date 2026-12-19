from pydantic import BaseModel, ConfigDict, Field, field_validator

from src.validators import ID_PATTERN


class TableCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    table_id: str | None = None
    name: str = Field(..., min_length=1, max_length=200)
    capacity: int = Field(..., ge=1, le=500)
    is_warm: bool = False
    wheelchair_slots: int = Field(default=0, ge=0, le=500)
    near_draught: bool = False

    @field_validator("table_id")
    @classmethod
    def check_table_id(cls, v: str | None) -> str | None:
        if v is None:
            return None
        if not ID_PATTERN.match(v):
            raise ValueError("table_id must match ^[A-Za-z0-9_-]{1,64}$")
        return v

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("name must not be blank")
        return s


class TableUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=200)
    capacity: int | None = Field(default=None, ge=1, le=500)
    is_warm: bool | None = None
    wheelchair_slots: int | None = Field(default=None, ge=0, le=500)
    near_draught: bool | None = None

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str | None) -> str | None:
        if v is None:
            return None
        s = v.strip()
        if not s:
            raise ValueError("name must not be blank")
        return s


class TableResponse(BaseModel):
    event_id: str
    table_id: str
    name: str
    capacity: int
    is_warm: bool
    wheelchair_slots: int
    near_draught: bool
    created_at: str
    updated_at: str
