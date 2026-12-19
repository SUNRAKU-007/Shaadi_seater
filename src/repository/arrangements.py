import json
from typing import Any

from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

from src.config import get_settings
from src.errors import AppError
from src.models.arrangement import (
    ArrangementResponse,
    ArrangementSummary,
    OptimizeMode,
    OptimizerOutput,
)
from src.repository.dynamodb import (
    _serialize_item,
    from_ddb,
    get_dynamodb_client,
    get_table,
    query_all,
    utc_now_iso,
)
from src.repository.jobs import get_job_item

POINTER_SK = "CURRENT#ARRANGEMENT"
MAX_ARRANGEMENT_BYTES = 300 * 1024  # 300 KB

# DynamoDB expressions (all reserved words use ExpressionAttributeNames)
PUT_ARRANGEMENT_CONDITION_EXPR = "attribute_not_exists(SK)"
UPDATE_POINTER_EXPR = "SET #v = :new_version, #arr_sk = :arr_sk, #u = :now"
UPDATE_POINTER_FIRST_CONDITION_EXPR = "attribute_not_exists(PK)"
UPDATE_POINTER_NEXT_CONDITION_EXPR = "#v = :base_version"
UPDATE_JOB_SUCCEEDED_EXPR = "SET #s = :succeeded, #arr_sk = :arr_sk, #u = :now, #e = :null_val"
UPDATE_JOB_SUCCEEDED_CONDITION_EXPR = "#s IN (:queued, :running)"

ALL_EXPRESSIONS = [
    PUT_ARRANGEMENT_CONDITION_EXPR,
    UPDATE_POINTER_EXPR,
    UPDATE_POINTER_FIRST_CONDITION_EXPR,
    UPDATE_POINTER_NEXT_CONDITION_EXPR,
    UPDATE_JOB_SUCCEEDED_EXPR,
    UPDATE_JOB_SUCCEEDED_CONDITION_EXPR,
]


class StaleBaselineError(AppError):
    def __init__(self, event_id: str, base_version: int) -> None:
        super().__init__(
            status_code=409,
            code="STALE_BASELINE",
            message=(
                f"Baseline version {base_version} for event '{event_id}' is stale; "
                "a newer arrangement was committed concurrently."
            ),
            details={"event_id": event_id, "base_version": base_version},
        )


def _pk(event_id: str) -> str:
    return f"EVENT#{event_id}"


def arrangement_sk(version: int) -> str:
    return f"ARR#{version:08d}"


def _to_response(item: dict[str, Any]) -> ArrangementResponse:
    converted = from_ddb(item)
    return ArrangementResponse(
        event_id=converted["event_id"],
        version=int(converted["version"]),
        arrangement_sk=converted["SK"],
        created_at=converted["created_at"],
        mode=converted["mode"],
        job_id=converted["job_id"],
        assignments=converted.get("assignments", {}),
        unseated=converted.get("unseated", []),
        violations=converted.get("violations", []),
        score=float(converted["score"]),
    )


def _to_summary(item: dict[str, Any]) -> ArrangementSummary:
    converted = from_ddb(item)
    return ArrangementSummary(
        version=int(converted["version"]),
        arrangement_sk=converted["SK"],
        created_at=converted["created_at"],
        mode=converted["mode"],
        job_id=converted["job_id"],
        score=float(converted["score"]),
        seated_count=len(converted.get("assignments", {})),
        unseated_count=len(converted.get("unseated", [])),
        violation_count=len(converted.get("violations", [])),
    )


def get_current_pointer(event_id: str, table=None) -> dict[str, Any] | None:
    tbl = table or get_table()
    resp = tbl.get_item(Key={"PK": _pk(event_id), "SK": POINTER_SK})
    item = resp.get("Item")
    return from_ddb(item) if item else None


def get_arrangement_by_sk(
    event_id: str, sk: str, table=None
) -> ArrangementResponse | None:
    tbl = table or get_table()
    resp = tbl.get_item(Key={"PK": _pk(event_id), "SK": sk})
    item = resp.get("Item")
    return _to_response(item) if item else None


def get_arrangement_by_version(
    event_id: str, version: int, table=None
) -> ArrangementResponse | None:
    return get_arrangement_by_sk(event_id, arrangement_sk(version), table=table)


def get_current_arrangement(event_id: str, table=None) -> ArrangementResponse:
    tbl = table or get_table()
    pointer = get_current_pointer(event_id, table=tbl)
    if not pointer or not pointer.get("arrangement_sk"):
        raise AppError(
            status_code=404,
            code="ARRANGEMENT_NOT_FOUND",
            message=f"No arrangement found for event '{event_id}'",
        )
    arr = get_arrangement_by_sk(event_id, pointer["arrangement_sk"], table=tbl)
    if not arr:
        raise AppError(
            status_code=404,
            code="ARRANGEMENT_NOT_FOUND",
            message=f"No arrangement found for event '{event_id}'",
        )
    return arr


def list_arrangement_history(event_id: str, table=None) -> list[ArrangementSummary]:
    tbl = table or get_table()
    items = query_all(
        tbl,
        KeyConditionExpression=Key("PK").eq(_pk(event_id)) & Key("SK").begins_with("ARR#"),
        ScanIndexForward=False,
    )
    return [_to_summary(item) for item in items]


def _serialized_size_bytes(serialized_item: dict[str, Any]) -> int:
    return len(json.dumps(serialized_item, separators=(",", ":")).encode("utf-8"))


def commit_result(
    event_id: str,
    job_id: str,
    base_version: int,
    output: OptimizerOutput,
    mode: OptimizeMode,
    table_name: str | None = None,
    table=None,
    client=None,
) -> ArrangementResponse | None:
    tbl = table or get_table(table_name)
    ddb_client = client or get_dynamodb_client()
    target_table = table_name or tbl.name or get_settings().table_name

    new_version = base_version + 1
    sk = arrangement_sk(new_version)
    now = utc_now_iso()

    arrangement_item: dict[str, Any] = {
        "PK": _pk(event_id),
        "SK": sk,
        "entity_type": "ARRANGEMENT",
        "event_id": event_id,
        "version": new_version,
        "arrangement_sk": sk,
        "created_at": now,
        "mode": mode,
        "job_id": job_id,
        "assignments": output.assignments,
        "unseated": output.unseated,
        "violations": output.violations,
        "score": output.score,
    }
    serialized_arrangement = _serialize_item(arrangement_item)
    size_bytes = _serialized_size_bytes(serialized_arrangement)
    if size_bytes >= MAX_ARRANGEMENT_BYTES:
        raise AppError(
            status_code=422,
            code="ARRANGEMENT_TOO_LARGE",
            message=(
                f"Serialized arrangement is {size_bytes} bytes, "
                f"exceeding limit of {MAX_ARRANGEMENT_BYTES} bytes."
            ),
            details={"size_bytes": size_bytes, "max_bytes": MAX_ARRANGEMENT_BYTES},
        )

    pointer_condition = (
        UPDATE_POINTER_FIRST_CONDITION_EXPR
        if base_version == 0
        else UPDATE_POINTER_NEXT_CONDITION_EXPR
    )
    pointer_values: dict[str, Any] = {
        ":new_version": {"N": str(new_version)},
        ":arr_sk": {"S": sk},
        ":now": {"S": now},
    }
    if base_version != 0:
        pointer_values[":base_version"] = {"N": str(base_version)}

    transact_items = [
        {
            "Put": {
                "TableName": target_table,
                "Item": serialized_arrangement,
                "ConditionExpression": PUT_ARRANGEMENT_CONDITION_EXPR,
            }
        },
        {
            "Update": {
                "TableName": target_table,
                "Key": _serialize_item({"PK": _pk(event_id), "SK": POINTER_SK}),
                "UpdateExpression": UPDATE_POINTER_EXPR,
                "ConditionExpression": pointer_condition,
                "ExpressionAttributeNames": {
                    "#v": "version",
                    "#arr_sk": "arrangement_sk",
                    "#u": "updated_at",
                },
                "ExpressionAttributeValues": pointer_values,
            }
        },
        {
            "Update": {
                "TableName": target_table,
                "Key": _serialize_item({"PK": f"JOB#{job_id}", "SK": "META"}),
                "UpdateExpression": UPDATE_JOB_SUCCEEDED_EXPR,
                "ConditionExpression": UPDATE_JOB_SUCCEEDED_CONDITION_EXPR,
                "ExpressionAttributeNames": {
                    "#s": "status",
                    "#arr_sk": "arrangement_sk",
                    "#u": "updated_at",
                    "#e": "error",
                },
                "ExpressionAttributeValues": {
                    ":succeeded": {"S": "SUCCEEDED"},
                    ":queued": {"S": "QUEUED"},
                    ":running": {"S": "RUNNING"},
                    ":arr_sk": {"S": sk},
                    ":now": {"S": now},
                    ":null_val": {"NULL": True},
                },
            }
        },
    ]

    try:
        ddb_client.transact_write_items(TransactItems=transact_items)
    except ClientError as exc:
        err_code = exc.response["Error"]["Code"]
        if err_code == "TransactionConflictException":
            raise StaleBaselineError(event_id, base_version) from exc
        if err_code != "TransactionCanceledException":
            raise
        reasons = exc.response.get("CancellationReasons") or []
        job_reason = reasons[2].get("Code") if len(reasons) >= 3 else None

        # If the job update specifically failed, or reasons are missing/ambiguous,
        # re-read the job item to distinguish an idempotent retry from a stale baseline.
        if job_reason == "ConditionalCheckFailed" or not reasons or all(
            r.get("Code") in (None, "None") for r in reasons
        ):
            try:
                job_item = get_job_item(job_id, table=tbl)
                if job_item.get("status") == "SUCCEEDED":
                    existing_sk = job_item.get("arrangement_sk")
                    if existing_sk:
                        return get_arrangement_by_sk(event_id, existing_sk, table=tbl)
                    return None
            except AppError:
                pass
        raise StaleBaselineError(event_id, base_version) from exc

    return _to_response(arrangement_item)
