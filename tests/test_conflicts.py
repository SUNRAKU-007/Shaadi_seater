def _seed_guests(client, auth_headers, event_id: str, ids: list[str]):
    for gid in ids:
        r = client.post(
            f"/events/{event_id}/guests",
            json={"guest_id": gid, "name": f"Guest {gid}"},
            headers=auth_headers,
        )
        assert r.status_code == 201


def test_conflict_canonical_order_and_duplicate_409(client, auth_headers):
    event_id = "conf-ev"
    _seed_guests(client, auth_headers, event_id, ["alice", "bob"])

    # Create with reversed order (bob, alice) -> stored canonically as (alice, bob)
    r1 = client.post(
        f"/events/{event_id}/conflicts",
        json={"type": "keep_apart", "guest_a": "bob", "guest_b": "alice"},
        headers=auth_headers,
    )
    assert r1.status_code == 201
    c = r1.json()
    assert c["guest_a"] == "alice"
    assert c["guest_b"] == "bob"

    # Duplicate (even with different type & opposite order) -> 409
    r2 = client.post(
        f"/events/{event_id}/conflicts",
        json={"type": "keep_together", "guest_a": "alice", "guest_b": "bob"},
        headers=auth_headers,
    )
    assert r2.status_code == 409
    assert r2.json()["error"]["code"] == "CONFLICT_EXISTS"

    # Delete using reversed order
    d = client.delete(f"/events/{event_id}/conflicts/bob/alice", headers=auth_headers)
    assert d.status_code == 204
    assert client.get(f"/events/{event_id}/conflicts", headers=auth_headers).json()["items"] == []


def test_conflict_missing_guest_returns_422(client, auth_headers):
    event_id = "conf-miss"
    _seed_guests(client, auth_headers, event_id, ["alice"])
    r = client.post(
        f"/events/{event_id}/conflicts",
        json={"type": "keep_apart", "guest_a": "alice", "guest_b": "ghost"},
        headers=auth_headers,
    )
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "GUEST_NOT_FOUND"


def test_conflict_same_guest_rejected(client, auth_headers):
    r = client.post(
        "/events/ev1/conflicts",
        json={"type": "keep_apart", "guest_a": "alice", "guest_b": "alice"},
        headers=auth_headers,
    )
    assert r.status_code == 422
