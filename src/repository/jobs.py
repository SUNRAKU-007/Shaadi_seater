import time
from typing import Any
from uuid import uuid4

from botocore.exceptions import ClientError

from src.errors import AppError
from src.models.arrangement import OptimizeMode
from src.models.job import JobResponse
from src.repository.dynamodb import get_table, utc_now_iso

JOB_TTL_SECONDS = 7 * 24 * 60 * 60  # 7 days

# DynamoDB expressions (all reserved words use ExpressionAttributeNames)
MARK_RUNNING_UPDATE_EXPR = "SET #s = :running, #u = :now"
MARK_RUNNING_CONDITION_EXPR = "#s IN (:queued, :running)"

MARK_FAILED_UPDATE_EXPR = "SET #s = :failed, #e = :err, #u = :now"
MARK_FAILED_CONDITION_EXPR = "#s <> :succeeded"

ALL_EXPRESSIONS = [
    MARK_RUNNING_UPDATE_EXPR,
    MARK_RUNNING_CONDITION_EXPR,
    MARK_FAILED_UPDATE_EXPR,
    MARK_FAILED_CONDITION_EXPR,
]


def _pk(job_id: str) -> str:
    return f"JOB#{job_id}"


def _sk() -> str:
    return "META"


def _to_response(item: dict[str, Any]) -> JobResponse:
    return JobResponse(
        job_id=item["job_id"],
        event_id=item["event_id"],
        status=item["status"],
        requested_mode=item["requested_mode"],
        effective_mode=item["effective_mode"],
        arrangement_sk=item.get("arrangement_sk"),
        error=item.get("error"),
        created_at=item["created_at"],
        updated_at=item["updated_at"],
    )


def create_job(
    event_id: str,
    requested_mode: OptimizeMode,
    effective_mode: OptimizeMode,
    base_version: int,
    table=None,
) -> dict[str, Any]:
    tbl = table or get_table()
    job_id = uuid4().hex
    now = utc_now_iso()
    ttl = int(time.time()) + JOB_TTL_SECONDS
    item: dict[str, Any] = {
        "PK": _pk(job_id),
        "SK": _sk(),
        "entity_type": "JOB",
        "job_id": job_id,
        "event_id": event_id,
        "requested_mode": requested_mode,
        "effective_mode": effective_mode,
        "base_version": base_version,
        "status": "QUEUED",
        "arrangement_sk": None,
        "error": None,
        "created_at": now,
        "updated_at": now,
        "ttl": ttl,
    }
    tbl.put_item(Item=item, ConditionExpression="attribute_not_exists(PK)")
    return item


def get_job_item(job_id: str, table=None) -> dict[str, Any]:
    tbl = table or get_table()
    resp = tbl.get_item(Key={"PK": _pk(job_id), "SK": _sk()})
    item = resp.get("Item")
    if not item:
        raise AppError(
            status_code=404,
            code="JOB_NOT_FOUND",
            message=f"Job '{job_id}' not found",
        )
    return item


def get_job(job_id: str, table=None) -> JobResponse:
    return _to_response(get_job_item(job_id, table=table))


def mark_running(job_id: str, table=None) -> None:
    tbl = table or get_table()
    now = utc_now_iso()
    try:
        tbl.update_item(
            Key={"PK": _pk(job_id), "SK": _sk()},
            UpdateExpression=MARK_RUNNING_UPDATE_EXPR,
            ConditionExpression=MARK_RUNNING_CONDITION_EXPR,
            ExpressionAttributeNames={"#s": "status", "#u": "updated_at"},
            ExpressionAttributeValues={
                ":running": "RUNNING",
                ":queued": "QUEUED",
                ":now": now,
            },
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return
        raise


def mark_failed(job_id: str, error_message: str, table=None) -> None:
    tbl = table or get_table()
    now = utc_now_iso()
    short_error = error_message[:500]
    try:
        tbl.update_item(
            Key={"PK": _pk(job_id), "SK": _sk()},
            UpdateExpression=MARK_FAILED_UPDATE_EXPR,
            ConditionExpression=MARK_FAILED_CONDITION_EXPR,
            ExpressionAttributeNames={
                "#s": "status",
                "#e": "error",
                "#u": "updated_at",
            },
            ExpressionAttributeValues={
                ":failed": "FAILED",
                ":succeeded": "SUCCEEDED",
                ":err": short_error,
                ":now": now,
            },
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return
        raise
