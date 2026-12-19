from typing import Any
import uuid

from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

from src.errors import AppError
from src.models.table import TableCreate, TableResponse, TableUpdate
from src.repository.dynamodb import get_table, query_all, utc_now_iso


def _pk(event_id: str) -> str:
    return f"EVENT#{event_id}"


def _sk(table_id: str) -> str:
    return f"TABLE#{table_id}"


def _to_response(item: dict[str, Any]) -> TableResponse:
    return TableResponse(
        event_id=item["event_id"],
        table_id=item["table_id"],
        name=item["name"],
        capacity=int(item["capacity"]),
        is_warm=bool(item.get("is_warm", False)),
        wheelchair_slots=int(item.get("wheelchair_slots", 0)),
        near_draught=bool(item.get("near_draught", False)),
        created_at=item["created_at"],
        updated_at=item["updated_at"],
    )


def list_tables(event_id: str, table=None) -> list[TableResponse]:
    tbl = table or get_table()
    items = query_all(
        tbl,
        KeyConditionExpression=Key("PK").eq(_pk(event_id)) & Key("SK").begins_with("TABLE#"),
    )
    return [_to_response(item) for item in items]


def get_table_item(event_id: str, table_id: str, table=None) -> TableResponse:
    tbl = table or get_table()
    resp = tbl.get_item(Key={"PK": _pk(event_id), "SK": _sk(table_id)})
    item = resp.get("Item")
    if not item:
        raise AppError(
            status_code=404,
            code="TABLE_NOT_FOUND",
            message=f"Table '{table_id}' not found in event '{event_id}'",
        )
    return _to_response(item)


def create_table(event_id: str, payload: TableCreate, table=None) -> TableResponse:
    tbl = table or get_table()
    table_id = payload.table_id or uuid.uuid4().hex[:12]
    now = utc_now_iso()
    item = {
        "PK": _pk(event_id),
        "SK": _sk(table_id),
        "entity_type": "TABLE",
        "event_id": event_id,
        "table_id": table_id,
        "name": payload.name,
        "capacity": payload.capacity,
        "is_warm": payload.is_warm,
        "wheelchair_slots": payload.wheelchair_slots,
        "near_draught": payload.near_draught,
        "created_at": now,
        "updated_at": now,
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
                code="TABLE_EXISTS",
                message=f"Table '{table_id}' already exists in event '{event_id}'",
                details={"table_id": table_id},
            ) from exc
        raise
    return _to_response(item)


def update_table(event_id: str, table_id: str, payload: TableUpdate, table=None) -> TableResponse:
    tbl = table or get_table()
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        return get_table_item(event_id, table_id, table=tbl)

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
            Key={"PK": _pk(event_id), "SK": _sk(table_id)},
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
                code="TABLE_NOT_FOUND",
                message=f"Table '{table_id}' not found in event '{event_id}'",
            ) from exc
        raise
    return _to_response(resp["Attributes"])


def delete_table(event_id: str, table_id: str, table=None) -> None:
    tbl = table or get_table()
    try:
        tbl.delete_item(
            Key={"PK": _pk(event_id), "SK": _sk(table_id)},
            ConditionExpression="attribute_exists(PK)",
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise AppError(
                status_code=404,
                code="TABLE_NOT_FOUND",
                message=f"Table '{table_id}' not found in event '{event_id}'",
            ) from exc
        raise
