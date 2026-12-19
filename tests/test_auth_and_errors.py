from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
import pytest

from src.auth import require_api_key
from src.main import create_app

RESOURCE_ROUTES = [
    ("GET", "/events/ev1/guests"),
    ("GET", "/events/ev1/guests/g1"),
    ("POST", "/events/ev1/guests"),
    ("PATCH", "/events/ev1/guests/g1"),
    ("DELETE", "/events/ev1/guests/g1"),
    ("POST", "/events/ev1/guests/upload"),
    ("GET", "/events/ev1/tables"),
    ("GET", "/events/ev1/tables/t1"),
    ("POST", "/events/ev1/tables"),
    ("PATCH", "/events/ev1/tables/t1"),
    ("DELETE", "/events/ev1/tables/t1"),
    ("GET", "/events/ev1/conflicts"),
    ("POST", "/events/ev1/conflicts"),
    ("DELETE", "/events/ev1/conflicts/g1/g2"),
    ("GET", "/events/ev1/arrangement"),
    ("GET", "/events/ev1/arrangements"),
    ("POST", "/events/ev1/optimize"),
    ("GET", "/jobs/" + ("0" * 32)),
]


@pytest.mark.parametrize("method,path", RESOURCE_ROUTES)
def test_missing_and_invalid_api_key_rejected_on_all_resource_routes(client, method, path):
    r_missing = client.request(method, path)
    assert r_missing.status_code == 401
    assert r_missing.json()["error"]["code"] == "UNAUTHORIZED"

    r_wrong = client.request(method, path, headers={"X-API-Key": "wrong-key"})
    assert r_wrong.status_code == 401
    assert r_wrong.json()["error"]["code"] == "UNAUTHORIZED"


def test_health_endpoint_unauthenticated(client):
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


def test_cors_middleware_only_when_local_dev_true(dynamodb_table, monkeypatch):
    # LOCAL_DEV=false -> no CORS allow-origin header
    monkeypatch.setenv("LOCAL_DEV", "false")
    app_prod = create_app()
    c_prod = TestClient(app_prod)
    r_prod = c_prod.get("/health", headers={"Origin": "http://localhost:3000"})
    assert "access-control-allow-origin" not in r_prod.headers

    # LOCAL_DEV=true -> CORS header for configured origin
    monkeypatch.setenv("LOCAL_DEV", "true")
    app_local = create_app()
    c_local = TestClient(app_local)
    r_local = c_local.get("/health", headers={"Origin": "http://localhost:3000"})
    assert r_local.headers.get("access-control-allow-origin") == "http://localhost:3000"


def test_non_ascii_and_empty_api_key_return_401(client):
    r_non_ascii = client.get(
        "/events/ev1/guests",
        headers=[(b"x-api-key", "café".encode("latin-1"))],
    )
    assert r_non_ascii.status_code == 401
    assert r_non_ascii.json()["error"]["code"] == "UNAUTHORIZED"

    r_empty = client.get("/events/ev1/guests", headers={"X-API-Key": ""})
    assert r_empty.status_code == 401
    assert r_empty.json()["error"]["code"] == "UNAUTHORIZED"


def test_unset_api_key_returns_500_auth_misconfigured_while_health_returns_200(
    dynamodb_table, monkeypatch
):
    monkeypatch.delenv("API_KEY", raising=False)
    app = create_app()
    c = TestClient(app)

    r_resource = c.get("/events/ev1/guests", headers={"X-API-Key": "anything"})
    assert r_resource.status_code == 500
    assert r_resource.json()["error"]["code"] == "AUTH_MISCONFIGURED"

    r_health = c.get("/health")
    assert r_health.status_code == 200
    assert r_health.json() == {"status": "ok"}


def test_docs_disabled_unless_local_dev(monkeypatch):
    monkeypatch.delenv("LOCAL_DEV", raising=False)
    c_prod = TestClient(create_app())
    assert c_prod.get("/docs").status_code == 404
    assert c_prod.get("/redoc").status_code == 404
    assert c_prod.get("/openapi.json").status_code == 404

    monkeypatch.setenv("LOCAL_DEV", "true")
    c_local = TestClient(create_app())
    assert c_local.get("/openapi.json").status_code == 200


def _depends_on(dependant, target) -> bool:
    for dep in dependant.dependencies:
        if dep.call is target or _depends_on(dep, target):
            return True
    return False


def test_all_non_health_routes_require_api_key():
    app = create_app()
    for route in app.routes:
        if isinstance(route, APIRoute) and route.path != "/health":
            assert _depends_on(route.dependant, require_api_key), (
                f"Route {route.methods} {route.path} is missing require_api_key dependency"
            )
