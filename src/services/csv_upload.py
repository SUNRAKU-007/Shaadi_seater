import csv
import io

from pydantic import ValidationError

from src.errors import AppError
from src.models.guest import CSVRowError, GuestCreate
from src.repository.guests import derive_guest_id

MAX_CSV_BYTES = 1 * 1024 * 1024  # 1 MB
MAX_CSV_ROWS = 2000

KNOWN_COLUMNS = {
    "guest_id",
    "name",
    "household_id",
    "needs_warm",
    "needs_wheelchair_space",
    "away_from_draught",
    "age_group",
    "rsvp_status",
}

TRUE_VALUES = {"true", "yes", "1", "y"}
FALSE_VALUES = {"false", "no", "0", "n"}


def _parse_bool(raw: str, field: str, row_num: int, errors: list[CSVRowError]) -> bool:
    normalized = raw.strip().lower()
    if normalized == "":
        return False
    if normalized in TRUE_VALUES:
        return True
    if normalized in FALSE_VALUES:
        return False
    errors.append(
        CSVRowError(
            row=row_num,
            field=field,
            message=f"Invalid boolean value '{raw}'. Accepted: true/false/yes/no/1/0/y/n",
        )
    )
    return False


def parse_and_validate_guests_csv(
    event_id: str,
    raw_bytes: bytes,
) -> tuple[list[tuple[str, GuestCreate]], list[str], set[str]]:
    """Parse and validate an entire CSV file before any DynamoDB writes.

    Returns (list of (guest_id, GuestCreate), warnings, present_columns).
    Raises AppError(422) with row-level errors if anything is invalid.
    """
    if len(raw_bytes) > MAX_CSV_BYTES:
        raise AppError(
            status_code=422,
            code="CSV_TOO_LARGE",
            message=f"CSV file exceeds maximum allowed size of {MAX_CSV_BYTES} bytes (1 MB)",
            details={"size_bytes": len(raw_bytes), "max_bytes": MAX_CSV_BYTES},
        )

    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise AppError(
            status_code=422,
            code="CSV_ENCODING_ERROR",
            message="CSV file must be valid UTF-8 (with or without BOM)",
        ) from exc

    if not text.strip():
        raise AppError(
            status_code=422,
            code="CSV_EMPTY",
            message="CSV file is empty",
        )

    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise AppError(
            status_code=422,
            code="CSV_MISSING_HEADERS",
            message="CSV file must include a header row",
        )

    header_map: dict[str, str] = {}
    seen_headers: set[str] = set()
    duplicate_headers: list[str] = []
    warnings: list[str] = []
    for raw_header in reader.fieldnames:
        if raw_header is None:
            continue
        cleaned = raw_header.strip().lower()
        if cleaned:
            if cleaned in seen_headers:
                if cleaned not in duplicate_headers:
                    duplicate_headers.append(cleaned)
            else:
                seen_headers.add(cleaned)
        header_map[raw_header] = cleaned
        if cleaned and cleaned not in KNOWN_COLUMNS:
            warnings.append(f"Unknown column ignored: '{raw_header.strip()}'")

    if duplicate_headers:
        raise AppError(
            status_code=422,
            code="CSV_DUPLICATE_COLUMN",
            message=f"CSV contains duplicate column(s): {', '.join(duplicate_headers)}",
            details={"duplicate_columns": duplicate_headers},
        )

    present_columns = seen_headers & KNOWN_COLUMNS

    if "name" not in present_columns:
        raise AppError(
            status_code=422,
            code="CSV_MISSING_REQUIRED_COLUMN",
            message="CSV file is missing required column 'name'",
            details={"required_columns": ["name"]},
        )

    rows = list(reader)
    if len(rows) > MAX_CSV_ROWS:
        raise AppError(
            status_code=422,
            code="CSV_TOO_MANY_ROWS",
            message=f"CSV file exceeds maximum allowed rows of {MAX_CSV_ROWS}",
            details={"row_count": len(rows), "max_rows": MAX_CSV_ROWS},
        )

    errors: list[CSVRowError] = []
    parsed: list[tuple[str, GuestCreate]] = []
    seen_ids: dict[str, int] = {}

    for row_num, raw_row in enumerate(rows, start=2):  # header is row 1
        if None in raw_row:
            errors.append(
                CSVRowError(
                    row=row_num,
                    field="row",
                    message=(
                        "Row has more cells than the header. "
                        "A value containing a comma must be wrapped in double quotes."
                    ),
                )
            )
            continue

        row = {
            header_map[k]: (v if v is not None else "")
            for k, v in raw_row.items()
            if k in header_map
        }
        # Skip completely blank lines
        if not any(v.strip() for v in row.values()):
            continue

        row_err_start = len(errors)
        needs_warm = _parse_bool(row.get("needs_warm", ""), "needs_warm", row_num, errors)
        needs_wheelchair = _parse_bool(
            row.get("needs_wheelchair_space", ""),
            "needs_wheelchair_space",
            row_num,
            errors,
        )
        away_from_draught = _parse_bool(
            row.get("away_from_draught", ""),
            "away_from_draught",
            row_num,
            errors,
        )

        guest_id_raw = row.get("guest_id", "").strip() or None
        age_group_raw = row.get("age_group", "").strip().lower() or "adult"
        rsvp_status_raw = row.get("rsvp_status", "").strip().lower() or "confirmed"

        candidate_data = {
            "guest_id": guest_id_raw,
            "name": row.get("name", ""),
            "household_id": row.get("household_id", ""),
            "needs_warm": needs_warm,
            "needs_wheelchair_space": needs_wheelchair,
            "away_from_draught": away_from_draught,
            "age_group": age_group_raw,
            "rsvp_status": rsvp_status_raw,
        }

        try:
            guest = GuestCreate(**candidate_data)
        except ValidationError as exc:
            for err in exc.errors():
                field = ".".join(str(p) for p in err.get("loc", ())) or "row"
                errors.append(
                    CSVRowError(
                        row=row_num,
                        field=field,
                        message=err.get("msg", "Invalid value"),
                    )
                )
            continue

        if len(errors) > row_err_start:
            continue

        resolved_id = guest.guest_id or derive_guest_id(
            event_id, guest.name, guest.household_id
        )
        if resolved_id in seen_ids:
            first_row = seen_ids[resolved_id]
            errors.append(
                CSVRowError(
                    row=row_num,
                    field="guest_id",
                    message=(
                        f"Duplicate guest ID '{resolved_id}' (already seen on row {first_row}). "
                        "Add a unique 'guest_id' column to disambiguate guests with the same name and household."
                    ),
                )
            )
            continue

        seen_ids[resolved_id] = row_num
        parsed.append((resolved_id, guest))

    if errors:
        raise AppError(
            status_code=422,
            code="CSV_VALIDATION_FAILED",
            message=f"CSV validation failed with {len(errors)} error(s). No guests were written.",
            details={"row_errors": [e.model_dump() for e in errors]},
        )

    return parsed, warnings, present_columns
