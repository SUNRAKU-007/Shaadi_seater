from typing import Literal

from pydantic import BaseModel, ConfigDict

from src.models.arrangement import OptimizeMode

JobStatus = Literal["QUEUED", "RUNNING", "SUCCEEDED", "FAILED"]


class OptimizeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: OptimizeMode = "full"


class OptimizeAcceptedResponse(BaseModel):
    job_id: str
    status: Literal["QUEUED"] = "QUEUED"


class JobResponse(BaseModel):
    job_id: str
    event_id: str
    status: JobStatus
    requested_mode: OptimizeMode
    effective_mode: OptimizeMode
    arrangement_sk: str | None = None
    error: str | None = None
    created_at: str
    updated_at: str
