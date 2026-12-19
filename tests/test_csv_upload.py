from unittest.mock import MagicMock

from src.repository.dynamodb import batch_write_items


def test_csv_upload_valid_with_bom_booleans_and_unknown_column(client, auth_headers):
    event_id = "csv-ev"
    # UTF-8 BOM, mixed case headers, extra whitespace, unknown column, varied booleans
    csv_text = (
        "\ufeff  Name , household_id , needs_warm , needs_wheelchair_space , away_from_draught , age_group , rsvp_status , dietary_note \n"
        "Priya Patel,patel-1,yes,true,1,adult,confirmed,veg\n"
        "Rohan Patel,patel-1,no,false,0,child,pending,none\n"
        "Dadi Ji,patel-1,y,1,Y,senior,declined,soft\n"
    )
    resp = client.post(
        f"/events/{event_id}/guests/upload",
        files={"file": ("guests.csv", csv_text.encode("utf-8"), "text/csv")},
        headers=auth_headers,
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["uploaded_count"] == 3
    assert "not deleted" in body["message"].lower()
    assert any("dietary_note" in w for w in body["warnings"])
    original_ids = {g["name"]: g["guest_id"] for g in body["guests"]}

    # Re-upload subset -> idempotent upsert, same guest IDs, does NOT delete missing guests
    subset_csv = "name,household_id,needs_warm\nPriya Patel,patel-1,no\n"
    resp2 = client.post(
        f"/events/{event_id}/guests/upload",
        files={"file": ("guests2.csv", subset_csv.encode("utf-8"), "text/csv")},
        headers=auth_headers,
    )
    assert resp2.status_code == 200
    all_guests = client.get(f"/events/{event_id}/guests", headers=auth_headers).json()["items"]
    assert len(all_guests) == 3
    assert {g["name"]: g["guest_id"] for g in all_guests} == original_ids
    priya = next(g for g in all_guests if g["name"] == "Priya Patel")
    assert priya["needs_warm"] is False


def test_csv_upload_row_errors_write_nothing(client, auth_headers):
    event_id = "csv-bad"
    csv_text = (
        "name,household_id,needs_warm,age_group\n"
        "Valid Guest,h1,yes,adult\n"
        ",h2,maybe,invalid_age\n"
    )
    resp = client.post(
        f"/events/{event_id}/guests/upload",
        files={"file": ("bad.csv", csv_text.encode("utf-8"), "text/csv")},
        headers=auth_headers,
    )
    assert resp.status_code == 422
    err = resp.json()["error"]
    assert err["code"] == "CSV_VALIDATION_FAILED"
    assert len(err["details"]["row_errors"]) >= 2

    # Verify nothing was written
    items = client.get(f"/events/{event_id}/guests", headers=auth_headers).json()["items"]
    assert items == []


def test_csv_upload_duplicate_derived_id_reports_row_error(client, auth_headers):
    event_id = "csv-dup"
    csv_text = (
        "name,household_id\n"
        "Amit Kumar,kumar-1\n"
        "amit kumar,KUMAR-1\n"
    )
    resp = client.post(
        f"/events/{event_id}/guests/upload",
        files={"file": ("dup.csv", csv_text.encode("utf-8"), "text/csv")},
        headers=auth_headers,
    )
    assert resp.status_code == 422
    row_errors = resp.json()["error"]["details"]["row_errors"]
    assert len(row_errors) == 1
    assert row_errors[0]["row"] == 3
    assert "guest_id" in row_errors[0]["message"]


def test_batch_write_chunks_25_and_retries_unprocessed():
    mock_client = MagicMock()
    table_name = "TestTable"

    call_count = 0

    def fake_batch_write(RequestItems):
        nonlocal call_count
        call_count += 1
        items = RequestItems[table_name]
        assert len(items) <= 25
        # Return first item as unprocessed on the very first call
        if call_count == 1:
            return {"UnprocessedItems": {table_name: [items[0]]}}
        return {"UnprocessedItems": {}}

    mock_client.batch_write_item.side_effect = fake_batch_write

    records = [{"PK": "EVENT#e", "SK": f"GUEST#g{i}", "name": f"G{i}"} for i in range(60)]
    batch_write_items(put_items=records, table_name=table_name, client=mock_client, base_backoff=0.0)

    # 60 items = 3 chunks (25, 25, 10) + 1 retry for UnprocessedItems = 4 calls
    assert mock_client.batch_write_item.call_count == 4


def test_csv_upload_over_1mb_rejected(client, auth_headers):
    huge = b"name\n" + (b"a" * (1024 * 1024 + 10))
    resp = client.post(
        "/events/ev1/guests/upload",
        files={"file": ("huge.csv", huge, "text/csv")},
        headers=auth_headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "CSV_TOO_LARGE"
