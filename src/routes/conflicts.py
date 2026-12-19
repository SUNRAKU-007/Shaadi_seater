from fastapi import APIRouter, Depends, Response

from src.auth import require_api_key
from src.models.conflict import ConflictCreate, ConflictResponse
from src.repository import conflicts as conflicts_repo
from src.validators import validate_identifier

router = APIRouter(
    prefix="/events/{event_id}/conflicts",
    tags=["conflicts"],
    dependencies=[Depends(require_api_key)],
)


@router.get("", response_model=dict[str, list[ConflictResponse]])
def list_conflicts(event_id: str) -> dict[str, list[ConflictResponse]]:
    validate_identifier(event_id, "event_id")
    return {"items": conflicts_repo.list_conflicts(event_id)}


@router.post("", response_model=ConflictResponse, status_code=201)
def create_conflict(event_id: str, payload: ConflictCreate) -> ConflictResponse:
    validate_identifier(event_id, "event_id")
    return conflicts_repo.create_conflict(event_id, payload)


@router.delete("/{guest_a}/{guest_b}", status_code=204)
def delete_conflict(event_id: str, guest_a: str, guest_b: str) -> Response:
    validate_identifier(event_id, "event_id")
    validate_identifier(guest_a, "guest_a")
    validate_identifier(guest_b, "guest_b")
    conflicts_repo.delete_conflict(event_id, guest_a, guest_b)
    return Response(status_code=204)
