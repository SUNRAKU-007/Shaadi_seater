import hmac

from fastapi import Header

from src.config import get_settings
from src.errors import AppError


def require_api_key(
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
) -> None:
    expected = get_settings().api_key
    if not expected:
        raise AppError(
            status_code=500,
            code="AUTH_MISCONFIGURED",
            message="Server API key is not configured",
        )
    if not x_api_key or not hmac.compare_digest(
        x_api_key.encode("utf-8"), expected.encode("utf-8")
    ):
        raise AppError(
            status_code=401,
            code="UNAUTHORIZED",
            message="Invalid or missing API key",
        )
