import hashlib
from typing import Any

from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

from src.errors import AppError
from src.models.guest import GuestCreate, GuestResponse, GuestUpdate
from src.repository.dynamodb import batch_write_items, get_table, query_all, utc_now_iso


def derive_guest_id(event_id: str, name: str, household_id: str) -> str:
    raw = f"{event_id}:{name.strip().lower()}:{household_id.strip().lower()}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


def _pk(event_id: str) -> str:
    return f"EVENT#{event_id}"


def _sk(guest_id: str) -> str:
    return f"GUEST#{guest_id}"


def _to_response(item: dict[str, Any]) -> GuestResponse:
    return GuestResponse(
        event_id=item["event_id"],
        guest_id=item["guest_id"],
        name=item["name"],
        household_id=item.get("household_id", ""),
        needs_warm=bool(item.get("needs_warm", False)),
        needs_wheelchair_space=bool(item.get("needs_wheelchair_space", False)),
        away_from_draught=bool(item.get("away_from_draught", False)),
        age_group=item.get("age_group", "adult"),
        rsvp_status=item.get("rsvp_status", "confirmed"),
        created_at=item["created_at"],
        updated_at=item["updated_at"],
    )


def _build_item(event_id: str, payload: GuestCreate, guest_id: str, now: str) -> dict[str, Any]:
    return {
        "PK": _pk(event_id),
        "SK": _sk(guest_id),
        "entity_type": "GUEST",
        "event_id": event_id,
        "guest_id": guest_id,
        "name": payload.name,
        "household_id": payload.household_id,
        "needs_warm": payload.needs_warm,
        "needs_wheelchair_space": payload.needs_wheelchair_space,
        "away_from_draught": payload.away_from_draught,
        "age_group": payload.age_group,
        "rsvp_status": payload.rsvp_status,
        "created_at": now,
        "updated_at": now,
    }


def list_guests(event_id: str, table=None) -> list[GuestResponse]:
    tbl = table or get_table()
    items = query_all(
        tbl,
        KeyConditionExpression=Key("PK").eq(_pk(event_id)) & Key("SK").begins_with("GUEST#"),
    )
    return [_to_response(item) for item in items]


def get_guest(event_id: str, guest_id: str, table=None) -> GuestResponse:
    tbl = table or get_table()
    resp = tbl.get_item(Key={"PK": _pk(event_id), "SK": _sk(guest_id)})
    item = resp.get("Item")
    if not item:
        raise AppError(
            status_code=404,
            code="GUEST_NOT_FOUND",
            message=f"Guest '{guest_id}' not found in event '{event_id}'",
        )
    return _to_response(item)


def create_guest(event_id: str, payload: GuestCreate, table=None) -> GuestResponse:
    tbl = table or get_table()
    guest_id = payload.guest_id or derive_guest_id(event_id, payload.name, payload.household_id)
    now = utc_now_iso()
    item = _build_item(event_id, payload, guest_id, now)
    try:
        tbl.put_item(
            Item=item,
            ConditionExpression="attribute_not_exists(PK)",
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise AppError(
                status_code=409,
                code="GUEST_EXISTS",
                message=f"Guest '{guest_id}' already exists in event '{event_id}'",
                details={"guest_id": guest_id},
            ) from exc
        raise
    return _to_response(item)


def update_guest(event_id: str, guest_id: str, payload: GuestUpdate, table=None) -> GuestResponse:
    tbl = table or get_table()
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        return get_guest(event_id, guest_id, table=tbl)

    updates["updated_at"] = utc_now_iso()
    expr_names: dict[str, str] = {}
    expr_values: dict[str, Any] = {}
    set_clauses: list[str] = []

    for idx, (field, value) in enumerate(updates.items()):
        name_key = f"#f{idx}"
        val_key = f":v{idx}"
        expr_names[name_key] = field
        expr_values[val_key] = value
        set_clauses.append(f"{name_key} = {val_key}")

    try:
        resp = tbl.update_item(
            Key={"PK": _pk(event_id), "SK": _sk(guest_id)},
            UpdateExpression="SET " + ", ".join(set_clauses),
            ConditionExpression="attribute_exists(PK)",
            ExpressionAttributeNames=expr_names,
            ExpressionAttributeValues=expr_values,
            ReturnValues="ALL_NEW",
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise AppError(
                status_code=404,
                code="GUEST_NOT_FOUND",
                message=f"Guest '{guest_id}' not found in event '{event_id}'",
            ) from exc
        raise
    return _to_response(resp["Attributes"])


def delete_guest(event_id: str, guest_id: str, table=None, client=None) -> None:
    tbl = table or get_table()
    try:
        tbl.delete_item(
            Key={"PK": _pk(event_id), "SK": _sk(guest_id)},
            ConditionExpression="attribute_exists(PK)",
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise AppError(
                status_code=404,
                code="GUEST_NOT_FOUND",
                message=f"Guest '{guest_id}' not found in event '{event_id}'",
            ) from exc
        raise

    # Cascade delete all conflicts referencing this guest
    conflicts = query_all(
        tbl,
        KeyConditionExpression=Key("PK").eq(_pk(event_id)) & Key("SK").begins_with("CONFLICT#"),
    )
    delete_keys = [
        {"PK": c["PK"], "SK": c["SK"]}
        for c in conflicts
        if c.get("guest_a") == guest_id or c.get("guest_b") == guest_id
    ]
    if delete_keys:
        batch_write_items(delete_keys=delete_keys, table_name=tbl.name, client=client)


def batch_upsert_guests(
    event_id: str,
    guests: list[tuple[str, GuestCreate]],
    table_name: str | None = None,
    client=None,
) -> list[GuestResponse]:
    now = utc_now_iso()
    items = [_build_item(event_id, payload, guest_id, now) for guest_id, payload in guests]
    if items:
        batch_write_items(put_items=items, table_name=table_name, client=client)
    return [_to_response(item) for item in items]
