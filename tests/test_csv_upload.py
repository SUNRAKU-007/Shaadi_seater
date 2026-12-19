from unittest.mock import MagicMock

import boto3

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


def test_csv_upsert_preserves_created_at_and_absent_columns(client, auth_headers):
    event_id = "csv-merge-ev"
    initial_csv = "name,household_id,needs_warm,rsvp_status\nVikram Singh,singh-1,yes,confirmed\n"
    r1 = client.post(
        f"/events/{event_id}/guests/upload",
        files={"file": ("g1.csv", initial_csv.encode("utf-8"), "text/csv")},
        headers=auth_headers,
    )
    assert r1.status_code == 200
    g1 = r1.json()["guests"][0]
    guest_id = g1["guest_id"]
    original_created_at = g1["created_at"]

    # PATCH rsvp_status -> declined
    patched = client.patch(
        f"/events/{event_id}/guests/{guest_id}",
        json={"rsvp_status": "declined"},
        headers=auth_headers,
    )
    assert patched.status_code == 200
    assert patched.json()["rsvp_status"] == "declined"

    # Re-upload CSV WITHOUT rsvp_status column (and with blank needs_warm -> False)
    merge_csv = "name,household_id,needs_warm\nVikram Singh,singh-1,\n"
    r2 = client.post(
        f"/events/{event_id}/guests/upload",
        files={"file": ("g2.csv", merge_csv.encode("utf-8"), "text/csv")},
        headers=auth_headers,
    )
    assert r2.status_code == 200
    after_merge = client.get(f"/events/{event_id}/guests/{guest_id}", headers=auth_headers).json()
    assert after_merge["created_at"] == original_created_at
    assert after_merge["rsvp_status"] == "declined"  # absent column preserved
    assert after_merge["needs_warm"] is False  # blank boolean cell in present column -> False

    # Re-upload CSV WITH rsvp_status column -> overwrites it
    overwrite_csv = "name,household_id,rsvp_status\nVikram Singh,singh-1,confirmed\n"
    r3 = client.post(
        f"/events/{event_id}/guests/upload",
        files={"file": ("g3.csv", overwrite_csv.encode("utf-8"), "text/csv")},
        headers=auth_headers,
    )
    assert r3.status_code == 200
    after_overwrite = client.get(f"/events/{event_id}/guests/{guest_id}", headers=auth_headers).json()
    assert after_overwrite["created_at"] == original_created_at
    assert after_overwrite["rsvp_status"] == "confirmed"


def test_csv_duplicate_columns_return_422(client, auth_headers):
    csv_text = "Name, household_id,  name \nAsha,h1,Other\n"
    resp = client.post(
        "/events/ev1/guests/upload",
        files={"file": ("dupecols.csv", csv_text.encode("utf-8"), "text/csv")},
        headers=auth_headers,
    )
    assert resp.status_code == 422
    err = resp.json()["error"]
    assert err["code"] == "CSV_DUPLICATE_COLUMN"
    assert "name" in err["details"]["duplicate_columns"]


def test_csv_invalid_guest_id_returns_row_error(client, auth_headers):
    csv_text = "guest_id,name\nbad#id,Asha\n"
    resp = client.post(
        "/events/ev1/guests/upload",
        files={"file": ("badid.csv", csv_text.encode("utf-8"), "text/csv")},
        headers=auth_headers,
    )
    assert resp.status_code == 422
    err = resp.json()["error"]
    assert err["code"] == "CSV_VALIDATION_FAILED"
    assert err["details"]["row_errors"][0]["row"] == 2
    assert err["details"]["row_errors"][0]["field"] == "guest_id"


def test_csv_unquoted_comma_rejected_and_quoted_comma_accepted(client, auth_headers):
    event_id = "csv-comma-bad"
    bad_csv = "name,household_id\nValid Guest,h1\nSingh, Raj,singh-1\n"
    r_bad = client.post(
        f"/events/{event_id}/guests/upload",
        files={"file": ("bad_comma.csv", bad_csv.encode("utf-8"), "text/csv")},
        headers=auth_headers,
    )
    assert r_bad.status_code == 422
    err = r_bad.json()["error"]
    assert err["code"] == "CSV_VALIDATION_FAILED"
    row_errors = err["details"]["row_errors"]
    assert len(row_errors) == 1
    assert row_errors[0]["row"] == 3
    assert row_errors[0]["field"] == "row"
    assert "double quotes" in row_errors[0]["message"]
    assert client.get(f"/events/{event_id}/guests", headers=auth_headers).json()["items"] == []

    event_ok = "csv-comma-ok"
    ok_csv = 'name,household_id\n"Singh, Raj",singh-1\n'
    r_ok = client.post(
        f"/events/{event_ok}/guests/upload",
        files={"file": ("ok_comma.csv", ok_csv.encode("utf-8"), "text/csv")},
        headers=auth_headers,
    )
    assert r_ok.status_code == 200
    guests = client.get(f"/events/{event_ok}/guests", headers=auth_headers).json()["items"]
    assert len(guests) == 1
    assert guests[0]["name"] == "Singh, Raj"
    assert guests[0]["household_id"] == "singh-1"


def test_boto3_uses_fake_testing_credentials():
    assert boto3.Session().get_credentials().access_key == "testing"
