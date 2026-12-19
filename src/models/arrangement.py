from typing import Any, Literal

from pydantic import BaseModel, Field

from src.models.conflict import ConflictResponse
from src.models.guest import GuestResponse
from src.models.table import TableResponse

OptimizeMode = Literal["full", "minimal_change"]


class BaselineArrangement(BaseModel):
    version: int
    assignments: dict[str, str]


class OptimizerInput(BaseModel):
    event_id: str
    mode: OptimizeMode
    guests: list[GuestResponse]
    tables: list[TableResponse]
    conflicts: list[ConflictResponse]
    baseline_arrangement: BaselineArrangement | None = None


class OptimizerOutput(BaseModel):
    assignments: dict[str, str]
    unseated: list[str]
    violations: list[dict[str, Any]]
    score: float = Field(allow_inf_nan=False)


class ArrangementResponse(BaseModel):
    event_id: str
    version: int
    arrangement_sk: str
    created_at: str
    mode: OptimizeMode
    job_id: str
    assignments: dict[str, str]
    unseated: list[str]
    violations: list[dict[str, Any]]
    score: float


class ArrangementSummary(BaseModel):
    version: int
    arrangement_sk: str
    created_at: str
    mode: OptimizeMode
    job_id: str
    score: float
    seated_count: int
    unseated_count: int
    violation_count: int
