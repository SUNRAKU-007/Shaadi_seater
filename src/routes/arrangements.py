import json

from fastapi import APIRouter, Depends

from src.auth import require_api_key
from src.config import get_settings
from src.errors import AppError
from src.logging_utils import get_logger
from src.models.arrangement import ArrangementResponse, ArrangementSummary, OptimizeMode
from src.models.job import OptimizeAcceptedResponse, OptimizeRequest
from src.repository import arrangements as arrangements_repo
from src.repository import guests as guests_repo
from src.repository import jobs as jobs_repo
from src.repository import tables as tables_repo
from src.repository.dynamodb import get_stepfunctions_client
from src.validators import validate_identifier

logger = get_logger(__name__)

router = APIRouter(
    prefix="/events/{event_id}",
    tags=["arrangements"],
    dependencies=[Depends(require_api_key)],
)


@router.get("/arrangement", response_model=ArrangementResponse)
def get_current_arrangement(event_id: str) -> ArrangementResponse:
    validate_identifier(event_id, "event_id")
    return arrangements_repo.get_current_arrangement(event_id)


@router.get("/arrangements", response_model=dict[str, list[ArrangementSummary]])
def list_arrangements(event_id: str) -> dict[str, list[ArrangementSummary]]:
    validate_identifier(event_id, "event_id")
    return {"items": arrangements_repo.list_arrangement_history(event_id)}


@router.post("/optimize", response_model=OptimizeAcceptedResponse, status_code=202)
def start_optimize(
    event_id: str,
    payload: OptimizeRequest | None = None,
) -> OptimizeAcceptedResponse:
    validate_identifier(event_id, "event_id")
    req = payload or OptimizeRequest()

    active_guests = [g for g in guests_repo.list_guests(event_id) if g.rsvp_status != "declined"]
    all_tables = tables_repo.list_tables(event_id)
    missing: list[str] = []
    if not active_guests:
        missing.append("guests")
    if not all_tables:
        missing.append("tables")
    if missing:
        raise AppError(
            status_code=422,
            code="NOTHING_TO_OPTIMIZE",
            message=f"Cannot optimize event '{event_id}': missing {', '.join(missing)}.",
            details={"missing": missing},
        )

    pointer = arrangements_repo.get_current_pointer(event_id)
    base_version = int(pointer["version"]) if pointer and pointer.get("version") else 0
    requested_mode: OptimizeMode = req.mode
    effective_mode: OptimizeMode = (
        "full" if requested_mode == "minimal_change" and base_version == 0 else requested_mode
    )

    job_item = jobs_repo.create_job(
        event_id=event_id,
        requested_mode=requested_mode,
        effective_mode=effective_mode,
        base_version=base_version,
    )
    job_id = job_item["job_id"]

    state_machine_arn = get_settings().state_machine_arn
    try:
        if not state_machine_arn:
            raise RuntimeError("STATE_MACHINE_ARN is not configured")
        sfn = get_stepfunctions_client()
        sfn.start_execution(
            stateMachineArn=state_machine_arn,
            name=job_id,
            input=json.dumps({"event_id": event_id, "job_id": job_id}),
        )
    except Exception as exc:
        short_msg = f"OPTIMIZER_START_FAILED: {type(exc).__name__}"
        jobs_repo.mark_failed(job_id, short_msg)
        logger.error(
            "Failed to start optimizer state machine: %s",
            exc,
            extra={"event_id": event_id, "job_id": job_id, "error_type": type(exc).__name__},
        )
        raise AppError(
            status_code=502,
            code="OPTIMIZER_START_FAILED",
            message="Failed to start seating optimizer execution",
            details={"job_id": job_id},
        ) from exc

    return OptimizeAcceptedResponse(job_id=job_id, status="QUEUED")
