from fastapi.testclient import TestClient
import pytest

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
