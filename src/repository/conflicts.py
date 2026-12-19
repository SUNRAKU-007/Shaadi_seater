from typing import Any

from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

from src.errors import AppError
from src.models.conflict import ConflictCreate, ConflictResponse
from src.repository.dynamodb import get_table, query_all, utc_now_iso


def canonical_pair(guest_a: str, guest_b: str) -> tuple[str, str]:
    return (guest_a, guest_b) if guest_a < guest_b else (guest_b, guest_a)


def _pk(event_id: str) -> str:
    return f"EVENT#{event_id}"


def _sk(guest_a: str, guest_b: str) -> str:
    a, b = canonical_pair(guest_a, guest_b)
    return f"CONFLICT#{a}#{b}"


def _to_response(item: dict[str, Any]) -> ConflictResponse:
    return ConflictResponse(
        event_id=item["event_id"],
        type=item["type"],
        guest_a=item["guest_a"],
        guest_b=item["guest_b"],
        created_at=item["created_at"],
    )


def _guest_exists(tbl, event_id: str, guest_id: str) -> bool:
    resp = tbl.get_item(Key={"PK": _pk(event_id), "SK": f"GUEST#{guest_id}"})
    return "Item" in resp


def list_conflicts(event_id: str, table=None) -> list[ConflictResponse]:
    tbl = table or get_table()
    items = query_all(
        tbl,
        KeyConditionExpression=Key("PK").eq(_pk(event_id)) & Key("SK").begins_with("CONFLICT#"),
    )
    return [_to_response(item) for item in items]


def create_conflict(event_id: str, payload: ConflictCreate, table=None) -> ConflictResponse:
    tbl = table or get_table()
    a, b = canonical_pair(payload.guest_a, payload.guest_b)

    missing = [gid for gid in (a, b) if not _guest_exists(tbl, event_id, gid)]
    if missing:
        raise AppError(
            status_code=422,
            code="GUEST_NOT_FOUND",
            message=f"Guest(s) not found in event '{event_id}': {', '.join(missing)}",
            details={"missing_guests": missing},
        )

    now = utc_now_iso()
    item = {
        "PK": _pk(event_id),
        "SK": _sk(a, b),
        "entity_type": "CONFLICT",
        "event_id": event_id,
        "type": payload.type,
        "guest_a": a,
        "guest_b": b,
        "created_at": now,
    }
    try:
        tbl.put_item(
            Item=item,
            ConditionExpression="attribute_not_exists(PK)",
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise AppError(
                status_code=409,
                code="CONFLICT_EXISTS",
                message=f"Conflict already exists for guests '{a}' and '{b}'",
                details={"guest_a": a, "guest_b": b},
            ) from exc
        raise
    return _to_response(item)


def delete_conflict(event_id: str, guest_a: str, guest_b: str, table=None) -> None:
    tbl = table or get_table()
    a, b = canonical_pair(guest_a, guest_b)
    try:
        tbl.delete_item(
            Key={"PK": _pk(event_id), "SK": _sk(a, b)},
            ConditionExpression="attribute_exists(PK)",
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise AppError(
                status_code=404,
                code="CONFLICT_NOT_FOUND",
                message=f"Conflict not found for guests '{a}' and '{b}'",
            ) from exc
        raise
