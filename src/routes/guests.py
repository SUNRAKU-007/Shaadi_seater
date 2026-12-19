from fastapi import APIRouter, Depends, File, Response, UploadFile

from src.auth import require_api_key
from src.models.guest import CSVUploadResponse, GuestCreate, GuestResponse, GuestUpdate
from src.repository import guests as guests_repo
from src.services.csv_upload import parse_and_validate_guests_csv
from src.validators import validate_identifier

router = APIRouter(
    prefix="/events/{event_id}/guests",
    tags=["guests"],
    dependencies=[Depends(require_api_key)],
)


@router.get("", response_model=dict[str, list[GuestResponse]])
def list_guests(event_id: str) -> dict[str, list[GuestResponse]]:
    validate_identifier(event_id, "event_id")
    return {"items": guests_repo.list_guests(event_id)}


@router.get("/{guest_id}", response_model=GuestResponse)
def get_guest(event_id: str, guest_id: str) -> GuestResponse:
    validate_identifier(event_id, "event_id")
    validate_identifier(guest_id, "guest_id")
    return guests_repo.get_guest(event_id, guest_id)


@router.post("", response_model=GuestResponse, status_code=201)
def create_guest(event_id: str, payload: GuestCreate) -> GuestResponse:
    validate_identifier(event_id, "event_id")
    return guests_repo.create_guest(event_id, payload)


@router.patch("/{guest_id}", response_model=GuestResponse)
def update_guest(event_id: str, guest_id: str, payload: GuestUpdate) -> GuestResponse:
    validate_identifier(event_id, "event_id")
    validate_identifier(guest_id, "guest_id")
    return guests_repo.update_guest(event_id, guest_id, payload)


@router.delete("/{guest_id}", status_code=204)
def delete_guest(event_id: str, guest_id: str) -> Response:
    validate_identifier(event_id, "event_id")
    validate_identifier(guest_id, "guest_id")
    guests_repo.delete_guest(event_id, guest_id)
    return Response(status_code=204)


@router.post("/upload", response_model=CSVUploadResponse)
async def upload_guests_csv(
    event_id: str,
    file: UploadFile = File(...),
) -> CSVUploadResponse:
    validate_identifier(event_id, "event_id")
    raw_bytes = await file.read()
    parsed, warnings, present_columns = parse_and_validate_guests_csv(event_id, raw_bytes)
    written = guests_repo.batch_upsert_guests(
        event_id, parsed, present_columns=present_columns
    )
    return CSVUploadResponse(
        uploaded_count=len(written),
        message=(
            f"Upserted {len(written)} guest(s). "
            "Existing guests missing from this CSV were not deleted."
        ),
        warnings=warnings,
        guests=written,
    )
