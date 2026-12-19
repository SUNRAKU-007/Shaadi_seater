from unittest.mock import MagicMock

from src.repository.dynamodb import query_all
from src.repository.guests import derive_guest_id


def test_guest_crud_lifecycle(client, auth_headers):
    event_id = "wedding-2026"
    # Create
    resp = client.post(
        f"/events/{event_id}/guests",
        json={
            "name": "Aarav Sharma",
            "household_id": "sharma-1",
            "needs_warm": True,
            "age_group": "adult",
            "rsvp_status": "confirmed",
        },
        headers=auth_headers,
    )
    assert resp.status_code == 201
    guest = resp.json()
    guest_id = guest["guest_id"]
    assert guest["name"] == "Aarav Sharma"
    assert guest["needs_warm"] is True
    assert guest["age_group"] == "adult"
    assert guest["rsvp_status"] == "confirmed"

    # Duplicate POST -> 409
    dup = client.post(
        f"/events/{event_id}/guests",
        json={"name": "Aarav Sharma", "household_id": "sharma-1"},
        headers=auth_headers,
    )
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "GUEST_EXISTS"

    # Get
    got = client.get(f"/events/{event_id}/guests/{guest_id}", headers=auth_headers)
    assert got.status_code == 200
    assert got.json()["guest_id"] == guest_id

    # List
    listed = client.get(f"/events/{event_id}/guests", headers=auth_headers)
    assert listed.status_code == 200
    assert len(listed.json()["items"]) == 1

    # PATCH partial update
    patched = client.patch(
        f"/events/{event_id}/guests/{guest_id}",
        json={"rsvp_status": "pending", "away_from_draught": True},
        headers=auth_headers,
    )
    assert patched.status_code == 200
    assert patched.json()["rsvp_status"] == "pending"
    assert patched.json()["away_from_draught"] is True
    assert patched.json()["name"] == "Aarav Sharma"
    assert patched.json()["guest_id"] == guest_id

    # Delete
    deleted = client.delete(f"/events/{event_id}/guests/{guest_id}", headers=auth_headers)
    assert deleted.status_code == 204

    # Get missing -> 404
    missing = client.get(f"/events/{event_id}/guests/{guest_id}", headers=auth_headers)
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "GUEST_NOT_FOUND"


def test_patch_and_delete_missing_guest_return_404(client, auth_headers):
    patch_resp = client.patch(
        "/events/ev1/guests/nonexistent",
        json={"name": "Ghost"},
        headers=auth_headers,
    )
    assert patch_resp.status_code == 404
    assert patch_resp.json()["error"]["code"] == "GUEST_NOT_FOUND"

    del_resp = client.delete("/events/ev1/guests/nonexistent", headers=auth_headers)
    assert del_resp.status_code == 404


def test_invalid_ids_with_hash_rejected(client, auth_headers):
    # Path event_id with '#' (URL encoded as %23)
    r1 = client.get("/events/bad%23id/guests", headers=auth_headers)
    assert r1.status_code == 422
    assert r1.json()["error"]["code"] == "INVALID_ID"

    # Path guest_id with '#'
    r2 = client.get("/events/ev1/guests/bad%23guest", headers=auth_headers)
    assert r2.status_code == 422
    assert r2.json()["error"]["code"] == "INVALID_ID"

    # Body guest_id with '#'
    r3 = client.post(
        "/events/ev1/guests",
        json={"guest_id": "bad#id", "name": "Test Guest"},
        headers=auth_headers,
    )
    assert r3.status_code == 422
    assert r3.json()["error"]["code"] == "VALIDATION_ERROR"


def test_delete_guest_cascades_conflicts(client, auth_headers, dynamodb_table):
    event_id = "cascade-ev"
    for gid, name in [("g1", "One"), ("g2", "Two"), ("g3", "Three")]:
        r = client.post(
            f"/events/{event_id}/guests",
            json={"guest_id": gid, "name": name},
            headers=auth_headers,
        )
        assert r.status_code == 201

    # Conflicts: g1-g2, g2-g3, g1-g3
    for a, b in [("g1", "g2"), ("g2", "g3"), ("g1", "g3")]:
        r = client.post(
            f"/events/{event_id}/conflicts",
            json={"type": "keep_apart", "guest_a": a, "guest_b": b},
            headers=auth_headers,
        )
        assert r.status_code == 201

    # Delete g2 -> should remove g1-g2 and g2-g3, leaving g1-g3
    del_resp = client.delete(f"/events/{event_id}/guests/g2", headers=auth_headers)
    assert del_resp.status_code == 204

    # Verify directly in DynamoDB that g2's conflict items are gone
    from boto3.dynamodb.conditions import Key

    ddb_conflicts = dynamodb_table.query(
        KeyConditionExpression=Key("PK").eq(f"EVENT#{event_id}") & Key("SK").begins_with("CONFLICT#")
    )["Items"]
    assert [item["SK"] for item in ddb_conflicts] == ["CONFLICT#g1#g3"]

    # Also verify via API
    conflicts = client.get(f"/events/{event_id}/conflicts", headers=auth_headers).json()["items"]
    assert len(conflicts) == 1
    assert conflicts[0]["guest_a"] == "g1"
    assert conflicts[0]["guest_b"] == "g3"


def test_query_all_paginates_until_last_evaluated_key_exhausted():
    mock_table = MagicMock()
    mock_table.query.side_effect = [
        {"Items": [{"id": 1}, {"id": 2}], "LastEvaluatedKey": {"PK": "p", "SK": "s2"}},
        {"Items": [{"id": 3}], "LastEvaluatedKey": {"PK": "p", "SK": "s3"}},
        {"Items": [{"id": 4}]},
    ]
    result = query_all(mock_table, KeyConditionExpression="dummy")
    assert result == [{"id": 1}, {"id": 2}, {"id": 3}, {"id": 4}]
    assert mock_table.query.call_count == 3
    assert mock_table.query.call_args_list[1].kwargs["ExclusiveStartKey"] == {"PK": "p", "SK": "s2"}
    assert mock_table.query.call_args_list[2].kwargs["ExclusiveStartKey"] == {"PK": "p", "SK": "s3"}


def test_delete_guest_keeps_guest_if_conflict_batch_delete_fails(client, auth_headers, monkeypatch):
    event_id = "retry-del-ev"
    for gid, name in [("g1", "One"), ("g2", "Two")]:
        assert client.post(
            f"/events/{event_id}/guests",
            json={"guest_id": gid, "name": name},
            headers=auth_headers,
        ).status_code == 201
    assert client.post(
        f"/events/{event_id}/conflicts",
        json={"type": "keep_apart", "guest_a": "g1", "guest_b": "g2"},
        headers=auth_headers,
    ).status_code == 201

    import src.repository.guests as guests_repo

    original_batch_write = guests_repo.batch_write_items
    monkeypatch.setattr(
        guests_repo,
        "batch_write_items",
        MagicMock(side_effect=RuntimeError("simulated batch failure")),
    )

    from fastapi.testclient import TestClient
    from src.main import create_app

    no_raise_client = TestClient(create_app(), raise_server_exceptions=False)
    failed = no_raise_client.delete(f"/events/{event_id}/guests/g1", headers=auth_headers)
    assert failed.status_code == 500

    # Guest g1 must still exist because conflict deletion failed first
    assert client.get(f"/events/{event_id}/guests/g1", headers=auth_headers).status_code == 200
    assert len(client.get(f"/events/{event_id}/conflicts", headers=auth_headers).json()["items"]) == 1

    # Restore batch_write_items and retry DELETE -> succeeds and removes everything
    monkeypatch.setattr(guests_repo, "batch_write_items", original_batch_write)
    retried = client.delete(f"/events/{event_id}/guests/g1", headers=auth_headers)
    assert retried.status_code == 204
    assert client.get(f"/events/{event_id}/guests/g1", headers=auth_headers).status_code == 404
    assert client.get(f"/events/{event_id}/conflicts", headers=auth_headers).json()["items"] == []


def test_guest_update_rejects_extra_fields_nulls_and_blank_name(client, auth_headers):
    event_id = "upd-val-ev"
    assert client.post(
        f"/events/{event_id}/guests",
        json={"guest_id": "g1", "name": "Priya"},
        headers=auth_headers,
    ).status_code == 201

    for bad_payload in [
        {"guest_id": "x"},
        {"PK": "EVENT#other"},
        {"SK": "GUEST#other"},
        {"event_id": "other"},
        {"created_at": "2020-01-01T00:00:00+00:00"},
        {"name": None},
        {"name": "   "},
        {"age_group": None},
        {"rsvp_status": None},
        {"needs_warm": None},
        {"needs_wheelchair_space": None},
        {"away_from_draught": None},
    ]:
        resp = client.patch(
            f"/events/{event_id}/guests/g1",
            json=bad_payload,
            headers=auth_headers,
        )
        assert resp.status_code == 422, f"Expected 422 for payload {bad_payload}, got {resp.status_code}"


def test_trailing_newline_ids_rejected(client, auth_headers):
    r_body = client.post(
        "/events/ev1/guests",
        json={"guest_id": "abc\n", "name": "Test Guest"},
        headers=auth_headers,
    )
    assert r_body.status_code == 422

    r_path = client.get("/events/ev1%0A/guests", headers=auth_headers)
    assert r_path.status_code == 422


def test_derive_guest_id_collision_safe_and_normalized():
    assert derive_guest_id("ev1", "a:b", "c") != derive_guest_id("ev1", "a", "b:c")
    assert derive_guest_id("ev1", "John  Smith", "hh1") == derive_guest_id(
        "ev1", "john smith", "hh1"
    )
    first = derive_guest_id("ev1", "Aarav Sharma", "sharma-1")
    second = derive_guest_id("ev1", "Aarav Sharma", "sharma-1")
    assert first == second
    assert len(first) == 16
