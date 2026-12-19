from datetime import datetime, timezone
from decimal import Decimal
from functools import lru_cache
import time
from typing import Any

import boto3
from boto3.dynamodb.types import TypeSerializer

from src.config import get_settings
from src.logging_utils import get_logger

logger = get_logger(__name__)
_serializer = TypeSerializer()

BATCH_WRITE_LIMIT = 25


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def to_ddb(obj: Any) -> Any:
    """Recursively convert Python floats to Decimal(str(x)) for DynamoDB."""
    if isinstance(obj, float):
        return Decimal(str(obj))
    if isinstance(obj, dict):
        return {k: to_ddb(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [to_ddb(v) for v in obj]
    if isinstance(obj, tuple):
        return [to_ddb(v) for v in obj]
    return obj


def from_ddb(obj: Any) -> Any:
    """Recursively convert DynamoDB Decimals back to int or float."""
    if isinstance(obj, Decimal):
        if obj % 1 == 0:
            return int(obj)
        return float(obj)
    if isinstance(obj, dict):
        return {k: from_ddb(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [from_ddb(v) for v in obj]
    return obj


@lru_cache(maxsize=1)
def get_dynamodb_resource():
    return boto3.resource("dynamodb")


@lru_cache(maxsize=1)
def get_dynamodb_client():
    return boto3.client("dynamodb")


@lru_cache(maxsize=1)
def get_stepfunctions_client():
    return boto3.client("stepfunctions")


def clear_dynamodb_caches() -> None:
    get_dynamodb_resource.cache_clear()
    get_dynamodb_client.cache_clear()
    get_stepfunctions_client.cache_clear()


def get_table(table_name: str | None = None):
    name = table_name or get_settings().table_name
    return get_dynamodb_resource().Table(name)


def query_all(table, **kwargs: Any) -> list[dict[str, Any]]:
    """Query DynamoDB exhausting all LastEvaluatedKey pages."""
    items: list[dict[str, Any]] = []
    params = dict(kwargs)
    while True:
        response = table.query(**params)
        items.extend(response.get("Items", []))
        last_key = response.get("LastEvaluatedKey")
        if not last_key:
            break
        params["ExclusiveStartKey"] = last_key
    return items


def _serialize_item(item: dict[str, Any]) -> dict[str, dict[str, Any]]:
    converted = to_ddb(item)
    return {k: _serializer.serialize(v) for k, v in converted.items()}


def batch_write_items(
    put_items: list[dict[str, Any]] | None = None,
    delete_keys: list[dict[str, str]] | None = None,
    table_name: str | None = None,
    client=None,
    max_retries: int = 5,
    base_backoff: float = 0.05,
) -> None:
    """Write or delete items in chunks of 25 with exponential backoff on UnprocessedItems."""
    target_table = table_name or get_settings().table_name
    ddb_client = client or get_dynamodb_client()

    requests: list[dict[str, Any]] = []
    for item in put_items or []:
        requests.append({"PutRequest": {"Item": _serialize_item(item)}})
    for key in delete_keys or []:
        requests.append({"DeleteRequest": {"Key": _serialize_item(key)}})

    for start in range(0, len(requests), BATCH_WRITE_LIMIT):
        chunk = requests[start : start + BATCH_WRITE_LIMIT]
        pending = {target_table: chunk}
        attempt = 0
        while pending.get(target_table):
            response = ddb_client.batch_write_item(RequestItems=pending)
            unprocessed = response.get("UnprocessedItems", {})
            if not unprocessed or not unprocessed.get(target_table):
                break
            attempt += 1
            if attempt > max_retries:
                remaining = len(unprocessed.get(target_table, []))
                logger.error(
                    "BatchWriteItem exhausted retries with unprocessed items",
                    extra={"table": target_table, "remaining": remaining},
                )
                raise RuntimeError(
                    f"DynamoDB BatchWriteItem failed with {remaining} unprocessed items after {max_retries} retries"
                )
            sleep_for = base_backoff * (2 ** (attempt - 1))
            logger.warning(
                "Retrying unprocessed BatchWriteItem records",
                extra={
                    "table": target_table,
                    "attempt": attempt,
                    "count": len(unprocessed.get(target_table, [])),
                },
            )
            time.sleep(sleep_for)
            pending = unprocessed
