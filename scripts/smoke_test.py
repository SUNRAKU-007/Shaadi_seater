"""End-to-end smoke test against a running Shaadi Seating Solver API.

Reads API_URL and API_KEY from environment variables only (never from files)
and prints only HTTP status codes and counts. Never prints API_KEY.
"""

from __future__ import annotations

import os
import sys
import time

import httpx

EVENT_ID = os.environ.get("SMOKE_EVENT_ID") or f"smoke-{int(time.time())}"
POLL_INTERVAL_SECONDS = 2
POLL_TIMEOUT_SECONDS = 90


def _fail(msg: str) -> None:
    print(msg, file=sys.stderr)
    sys.exit(1)


def _expect_status(resp: httpx.Response, expected: int, step: str) -> None:
    print(f"{step}: HTTP {resp.status_code}")
    if resp.status_code != expected:
        _fail(f"Unexpected status for {step}: expected {expected}, got {resp.status_code}")


def _poll_job(client: httpx.Client, job_id: str, step_prefix: str) -> None:
    deadline = time.monotonic() + POLL_TIMEOUT_SECONDS
    while True:
        resp = client.get(f"/jobs/{job_id}")
        _expect_status(resp, 200, f"{step_prefix} poll")
        body = resp.json()
        status = body.get("status")
        if status == "SUCCEEDED":
            return
        if status == "FAILED":
            _fail(f"{step_prefix} job ended with status FAILED: {body.get('error')}")
        if time.monotonic() >= deadline:
            _fail(f"{step_prefix} job timed out after {POLL_TIMEOUT_SECONDS}s")
        time.sleep(POLL_INTERVAL_SECONDS)


def _print_arrangement_counts(arrangement: dict, label: str) -> None:
    seated = len(arrangement.get("assignments", {}))
    unseated = len(arrangement.get("unseated", []))
    violations = len(arrangement.get("violations", []))
    print(f"{label}: seated={seated}, unseated={unseated}, violations={violations}")


def main() -> None:
    api_url = (os.environ.get("API_URL") or "").strip().rstrip("/")
    api_key = os.environ.get("API_KEY") or ""
    if not api_url or not api_key:
        _fail("API_URL and API_KEY environment variables must both be set.")

    if not api_url.startswith("https://") and "localhost" not in api_url and "127.0.0.1" not in api_url:
        _fail("API_URL must use https because the API key is sent as a header.")
    headers = {"X-API-Key": api_key}

    tables = [
        {"table_id": "t_warm", "name": "Warm Table", "capacity": 5, "is_warm": True},
        {"table_id": "t_draught", "name": "Door Table", "capacity": 5, "near_draught": True},
        {"table_id": "t_wheel", "name": "Access Table", "capacity": 5, "wheelchair_slots": 1},
    ]

    guests = [
        {"guest_id": "g1", "name": "Dadi Ji", "household_id": "hh_sharma", "needs_warm": True, "age_group": "senior"},
        {"guest_id": "g2", "name": "Aarav Sharma", "household_id": "hh_sharma", "age_group": "adult"},
        {"guest_id": "g3", "name": "Meera Kapoor", "household_id": "hh_kapoor", "away_from_draught": True, "age_group": "adult"},
        {"guest_id": "g4", "name": "Nana Ji", "household_id": "hh_verma", "needs_wheelchair_space": True, "age_group": "senior"},
        {"guest_id": "g5", "name": "Rohan Malhotra", "household_id": "hh_malhotra", "age_group": "adult"},
        {"guest_id": "g6", "name": "Priya Nair", "household_id": "hh_nair", "age_group": "adult"},
        {"guest_id": "g7", "name": "Vikram Gill", "household_id": "hh_gill", "age_group": "adult"},
        {"guest_id": "g8", "name": "Ananya Iyer", "household_id": "hh_iyer", "age_group": "child"},
    ]

    csv_content = "\n".join(
        [
            "guest_id,name,household_id,needs_warm,needs_wheelchair_space,away_from_draught,age_group,rsvp_status",
            "csv_g1,Kavita Rao,hh_rao,false,false,false,adult,confirmed",
            "csv_g2,Suresh Rao,hh_rao,true,false,false,senior,confirmed",
            "csv_g3,Neha Joshi,hh_joshi,false,false,true,adult,confirmed",
            "csv_g4,Karan Bedi,hh_bedi,false,false,false,adult,pending",
            "csv_g5,Simran Kaur,hh_kaur,false,false,false,child,confirmed",
        ]
    ) + "\n"

    with httpx.Client(base_url=api_url, headers=headers, timeout=30.0) as client:
        for idx, payload in enumerate(tables, start=1):
            resp = client.post(f"/events/{EVENT_ID}/tables", json=payload)
            _expect_status(resp, 201, f"create table {idx}")

        for idx, payload in enumerate(guests, start=1):
            resp = client.post(f"/events/{EVENT_ID}/guests", json=payload)
            _expect_status(resp, 201, f"create guest {idx}")

        conflict_resp = client.post(
            f"/events/{EVENT_ID}/conflicts",
            json={"type": "keep_apart", "guest_a": "g5", "guest_b": "g6"},
        )
        _expect_status(conflict_resp, 201, "create conflict")

        upload_resp = client.post(
            f"/events/{EVENT_ID}/guests/upload",
            files={"file": ("smoke_guests.csv", csv_content.encode("utf-8"), "text/csv")},
        )
        _expect_status(upload_resp, 200, "csv upload")
        print(f"csv uploaded_count={upload_resp.json().get('uploaded_count', 0)}")

        opt1_resp = client.post(f"/events/{EVENT_ID}/optimize", json={"mode": "full"})
        _expect_status(opt1_resp, 202, "optimize full")
        _poll_job(client, opt1_resp.json()["job_id"], "optimize full")

        arr1_resp = client.get(f"/events/{EVENT_ID}/arrangement")
        _expect_status(arr1_resp, 200, "get arrangement 1")
        arr1 = arr1_resp.json()
        _print_arrangement_counts(arr1, "arrangement 1")

        patch_resp = client.patch(
            f"/events/{EVENT_ID}/guests/g5",
            json={"rsvp_status": "declined"},
        )
        _expect_status(patch_resp, 200, "patch guest declined")

        opt2_resp = client.post(
            f"/events/{EVENT_ID}/optimize",
            json={"mode": "minimal_change"},
        )
        _expect_status(opt2_resp, 202, "optimize minimal_change")
        _poll_job(client, opt2_resp.json()["job_id"], "optimize minimal_change")

        arr2_resp = client.get(f"/events/{EVENT_ID}/arrangement")
        _expect_status(arr2_resp, 200, "get arrangement 2")
        arr2 = arr2_resp.json()
        _print_arrangement_counts(arr2, "arrangement 2")

        prev_assignments = arr1.get("assignments", {})
        curr_assignments = arr2.get("assignments", {})
        common_guests = set(prev_assignments) & set(curr_assignments)
        changed_count = sum(
            1 for gid in common_guests if prev_assignments[gid] != curr_assignments[gid]
        )
        print(f"changed_tables={changed_count}")


if __name__ == "__main__":
    main()
