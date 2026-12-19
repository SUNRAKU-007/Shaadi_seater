from unittest.mock import MagicMock

from src.repository.dynamodb import query_all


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
