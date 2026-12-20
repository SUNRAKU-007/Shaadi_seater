from collections import Counter
import json
import math
from typing import Any

from src.errors import AppError
from src.logging_utils import get_logger
from src.models.arrangement import BaselineArrangement, OptimizerInput, OptimizerOutput
from src.optimizer.interface import optimize
from src.repository import arrangements as arrangements_repo
from src.repository import conflicts as conflicts_repo
from src.repository import guests as guests_repo
from src.repository import jobs as jobs_repo
from src.repository import tables as tables_repo

logger = get_logger(__name__)


def _validate_optimizer_output(
    inp: OptimizerInput,
    output: OptimizerOutput,
) -> None:
    valid_guests = {g.guest_id for g in inp.guests}
    tables_by_id = {t.table_id: t for t in inp.tables}

    unseated_counts = Counter(output.unseated)
    dupes = [gid for gid, count in unseated_counts.items() if count > 1]
    if dupes:
        raise AppError(
            status_code=500,
            code="INVALID_OPTIMIZER_OUTPUT",
            message=f"Duplicate guest ID(s) in unseated: {dupes[:5]}",
        )

    unseated_set = set(output.unseated)
    overlap = set(output.assignments.keys()) & unseated_set
    if overlap:
        raise AppError(
            status_code=500,
            code="INVALID_OPTIMIZER_OUTPUT",
            message=f"Guest(s) both assigned and unseated: {sorted(overlap)[:5]}",
        )

    covered = set(output.assignments.keys()) | unseated_set
    missing = sorted(valid_guests - covered)
    if missing:
        raise AppError(
            status_code=500,
            code="INVALID_OPTIMIZER_OUTPUT",
            message=f"Missing guest(s) in optimizer output: {missing[:5]}",
        )
    unknown = sorted(covered - valid_guests)
    if unknown:
        raise AppError(
            status_code=500,
            code="INVALID_OPTIMIZER_OUTPUT",
            message=f"Unknown guest(s) in optimizer output: {unknown[:5]}",
        )

    try:
        json.dumps(output.violations, allow_nan=False)
    except (TypeError, ValueError) as exc:
        raise AppError(
            status_code=500,
            code="INVALID_OPTIMIZER_OUTPUT",
            message=f"Violations are not valid JSON: {exc}",
        ) from exc

    if not math.isfinite(output.score):
        raise AppError(
            status_code=500,
            code="INVALID_OPTIMIZER_OUTPUT",
            message=f"Score must be a finite number, got {output.score!r}",
        )

    guests_by_id = {g.guest_id: g for g in inp.guests}
    table_counts: Counter[str] = Counter()
    wheelchair_counts: Counter[str] = Counter()
    for guest_id, table_id in output.assignments.items():
        if guest_id not in valid_guests:
            raise AppError(
                status_code=500,
                code="INVALID_OPTIMIZER_OUTPUT",
                message=f"Assigned unknown guest_id '{guest_id}'",
            )
        if table_id not in tables_by_id:
            raise AppError(
                status_code=500,
                code="INVALID_OPTIMIZER_OUTPUT",
                message=f"Assigned unknown table_id '{table_id}'",
            )
        table_counts[table_id] += 1
        if guests_by_id[guest_id].needs_wheelchair_space:
            wheelchair_counts[table_id] += 1

    for table_id, count in table_counts.items():
        cap = tables_by_id[table_id].capacity
        if count > cap:
            raise AppError(
                status_code=500,
                code="INVALID_OPTIMIZER_OUTPUT",
                message=f"Table '{table_id}' exceeds capacity ({count} > {cap})",
            )

    for table_id, wc_count in wheelchair_counts.items():
        slots = tables_by_id[table_id].wheelchair_slots
        if wc_count > slots:
            raise AppError(
                status_code=500,
                code="INVALID_OPTIMIZER_OUTPUT",
                message=(
                    f"Table '{table_id}' exceeds wheelchair_slots ({wc_count} > {slots})"
                ),
            )

    for conflict in inp.conflicts:
        if conflict.type != "keep_apart":
            continue
        ta = output.assignments.get(conflict.guest_a)
        tb = output.assignments.get(conflict.guest_b)
        if ta is not None and tb is not None and ta == tb:
            raise AppError(
                status_code=500,
                code="INVALID_OPTIMIZER_OUTPUT",
                message=(
                    f"keep_apart conflict violated: '{conflict.guest_a}' and "
                    f"'{conflict.guest_b}' are both assigned to table '{ta}'"
                ),
            )


def _format_short_error(exc: Exception) -> str:
    if isinstance(exc, AppError):
        return f"{exc.code}: {exc.message}"[:500]
    return f"{type(exc).__name__}: {exc}"[:500]


def handler(event: dict[str, Any], context: Any = None) -> dict[str, Any]:
    job_id = event["job_id"]

    job = jobs_repo.get_job_item(job_id)
    event_id = job["event_id"]
    if job.get("status") == "SUCCEEDED":
        logger.info(
            "Optimizer job already succeeded; skipping",
            extra={"event_id": event_id, "job_id": job_id},
        )
        return {
            "status": "SUCCEEDED",
            "job_id": job_id,
            "arrangement_sk": job.get("arrangement_sk"),
        }

    try:
        if "event_id" in event and event["event_id"] is not None and event["event_id"] != event_id:
            raise AppError(
                status_code=500,
                code="EVENT_MISMATCH",
                message=(
                    f"Event mismatch for job '{job_id}': "
                    f"payload has '{event['event_id']}', job has '{event_id}'"
                ),
            )

        jobs_repo.mark_running(job_id)

        all_guests = guests_repo.list_guests(event_id)
        active_guests = [g for g in all_guests if g.rsvp_status != "declined"]
        active_guest_ids = {g.guest_id for g in active_guests}

        all_tables = tables_repo.list_tables(event_id)
        valid_table_ids = {t.table_id for t in all_tables}

        all_conflicts = conflicts_repo.list_conflicts(event_id)
        valid_conflicts = [
            c
            for c in all_conflicts
            if c.guest_a in active_guest_ids and c.guest_b in active_guest_ids
        ]

        effective_mode = job["effective_mode"]
        base_version = int(job.get("base_version", 0))
        baseline: BaselineArrangement | None = None
        if effective_mode == "minimal_change" and base_version > 0:
            base_arr = arrangements_repo.get_arrangement_by_version(event_id, base_version)
            if base_arr is not None:
                filtered_assignments = {
                    gid: tid
                    for gid, tid in base_arr.assignments.items()
                    if gid in active_guest_ids and tid in valid_table_ids
                }
                baseline = BaselineArrangement(
                    version=base_arr.version,
                    assignments=filtered_assignments,
                )

        inp = OptimizerInput(
            event_id=event_id,
            mode=effective_mode,
            guests=active_guests,
            tables=all_tables,
            conflicts=valid_conflicts,
            baseline_arrangement=baseline,
        )

        output = optimize(inp)
        _validate_optimizer_output(inp, output)

        committed = arrangements_repo.commit_result(
            event_id=event_id,
            job_id=job_id,
            base_version=base_version,
            output=output,
            mode=effective_mode,
        )
        arr_sk = committed.arrangement_sk if committed else None
        return {"status": "SUCCEEDED", "job_id": job_id, "arrangement_sk": arr_sk}
    except Exception as exc:
        try:
            jobs_repo.mark_failed(job_id, _format_short_error(exc))
        except Exception as mark_exc:
            logger.warning(
                "Failed to mark optimizer job as FAILED",
                extra={
                    "job_id": job_id,
                    "secondary_error_type": type(mark_exc).__name__,
                },
            )
        logger.warning(
            "Optimizer job failed",
            extra={
                "event_id": event_id,
                "job_id": job_id,
                "error_type": type(exc).__name__,
            },
        )
        raise
