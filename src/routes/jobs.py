import re

from fastapi import APIRouter, Depends

from src.auth import require_api_key
from src.errors import AppError
from src.models.job import JobResponse
from src.repository import jobs as jobs_repo

JOB_ID_PATTERN = re.compile(r"[0-9a-f]{32}")

router = APIRouter(
    prefix="/jobs",
    tags=["jobs"],
    dependencies=[Depends(require_api_key)],
)


@router.get("/{job_id}", response_model=JobResponse)
def get_job(job_id: str) -> JobResponse:
    if not isinstance(job_id, str) or not JOB_ID_PATTERN.fullmatch(job_id):
        raise AppError(
            status_code=422,
            code="INVALID_ID",
            message="Invalid job_id: must match ^[0-9a-f]{32}$",
            details={"field": "job_id", "value": job_id},
        )
    return jobs_repo.get_job(job_id)
