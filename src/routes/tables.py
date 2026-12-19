from fastapi import APIRouter, Depends, Response

from src.auth import require_api_key
from src.models.table import TableCreate, TableResponse, TableUpdate
from src.repository import tables as tables_repo
from src.validators import validate_identifier

router = APIRouter(
    prefix="/events/{event_id}/tables",
    tags=["tables"],
    dependencies=[Depends(require_api_key)],
)


@router.get("", response_model=dict[str, list[TableResponse]])
def list_tables(event_id: str) -> dict[str, list[TableResponse]]:
    validate_identifier(event_id, "event_id")
    return {"items": tables_repo.list_tables(event_id)}


@router.get("/{table_id}", response_model=TableResponse)
def get_table(event_id: str, table_id: str) -> TableResponse:
    validate_identifier(event_id, "event_id")
    validate_identifier(table_id, "table_id")
    return tables_repo.get_table_item(event_id, table_id)


@router.post("", response_model=TableResponse, status_code=201)
def create_table(event_id: str, payload: TableCreate) -> TableResponse:
    validate_identifier(event_id, "event_id")
    return tables_repo.create_table(event_id, payload)


@router.patch("/{table_id}", response_model=TableResponse)
def update_table(event_id: str, table_id: str, payload: TableUpdate) -> TableResponse:
    validate_identifier(event_id, "event_id")
    validate_identifier(table_id, "table_id")
    return tables_repo.update_table(event_id, table_id, payload)


@router.delete("/{table_id}", status_code=204)
def delete_table(event_id: str, table_id: str) -> Response:
    validate_identifier(event_id, "event_id")
    validate_identifier(table_id, "table_id")
    tables_repo.delete_table(event_id, table_id)
    return Response(status_code=204)
