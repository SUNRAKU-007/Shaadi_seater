def test_table_crud_lifecycle(client, auth_headers):
    event_id = "wedding-2026"
    resp = client.post(
        f"/events/{event_id}/tables",
        json={
            "table_id": "tbl-1",
            "name": "Head Table",
            "capacity": 10,
            "is_warm": True,
            "wheelchair_slots": 2,
            "near_draught": False,
        },
        headers=auth_headers,
    )
    assert resp.status_code == 201
    table = resp.json()
    assert table["table_id"] == "tbl-1"
    assert table["wheelchair_slots"] == 2
    assert "has_wheelchair_space" not in table

    # Duplicate -> 409
    dup = client.post(
        f"/events/{event_id}/tables",
        json={"table_id": "tbl-1", "name": "Other", "capacity": 8},
        headers=auth_headers,
    )
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "TABLE_EXISTS"

    # List
    listed = client.get(f"/events/{event_id}/tables", headers=auth_headers)
    assert listed.status_code == 200
    assert len(listed.json()["items"]) == 1

    # PATCH
    patched = client.patch(
        f"/events/{event_id}/tables/tbl-1",
        json={"capacity": 12, "wheelchair_slots": 3},
        headers=auth_headers,
    )
    assert patched.status_code == 200
    assert patched.json()["capacity"] == 12
    assert patched.json()["wheelchair_slots"] == 3
    assert patched.json()["name"] == "Head Table"

    # Delete
    deleted = client.delete(f"/events/{event_id}/tables/tbl-1", headers=auth_headers)
    assert deleted.status_code == 204

    # Missing -> 404
    missing = client.get(f"/events/{event_id}/tables/tbl-1", headers=auth_headers)
    assert missing.status_code == 404


def test_patch_missing_table_returns_404(client, auth_headers):
    resp = client.patch(
        "/events/ev1/tables/missing",
        json={"capacity": 6},
        headers=auth_headers,
    )
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "TABLE_NOT_FOUND"


def test_table_id_with_hash_rejected(client, auth_headers):
    r_path = client.get("/events/ev1/tables/bad%23tbl", headers=auth_headers)
    assert r_path.status_code == 422
    assert r_path.json()["error"]["code"] == "INVALID_ID"

    resp = client.post(
        "/events/ev1/tables",
        json={"table_id": "bad#tbl", "name": "Bad", "capacity": 8},
        headers=auth_headers,
    )
    assert resp.status_code == 422


def test_table_update_rejects_extra_fields_nulls_and_blank_name(client, auth_headers):
    event_id = "tbl-val-ev"
    assert client.post(
        f"/events/{event_id}/tables",
        json={"table_id": "t1", "name": "Main", "capacity": 8},
        headers=auth_headers,
    ).status_code == 201

    for bad_payload in [
        {"table_id": "t2"},
        {"PK": "EVENT#other"},
        {"name": None},
        {"name": "   "},
        {"capacity": None},
        {"is_warm": None},
        {"wheelchair_slots": None},
        {"near_draught": None},
    ]:
        resp = client.patch(
            f"/events/{event_id}/tables/t1",
            json=bad_payload,
            headers=auth_headers,
        )
        assert resp.status_code == 422, f"Expected 422 for payload {bad_payload}, got {resp.status_code}"
