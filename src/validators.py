import re

from src.errors import AppError

ID_PATTERN = re.compile(r"[A-Za-z0-9_-]{1,64}")


def validate_identifier(value: str, field_name: str = "id") -> str:
    if not isinstance(value, str) or not ID_PATTERN.fullmatch(value):
        raise AppError(
            status_code=422,
            code="INVALID_ID",
            message=f"Invalid {field_name}: must match ^[A-Za-z0-9_-]{{1,64}}$",
            details={"field": field_name, "value": value},
        )
    return value
