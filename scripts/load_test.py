"""Load test: 400 guests / 40 tables against the live API.
Reads API_URL and API_KEY from environment variables; never prints the key."""
import csv
import io
import os
import random
import sys
import time
from collections import Counter

import httpx

EVENT_ID = f"load-{int(time.time())}"


def fail(msg):
    print(msg, file=sys.stderr)
    sys.exit(1)


def expect(resp, code, step):
    print(f"{step}: HTTP {resp.status_code}")
    if resp.status_code != code:
        fail(f"{step} failed: expected {code}, got {resp.status_code}")


def run_job(client, mode):
    started = time.monotonic()
    r = client.post(f"/events/{EVENT_ID}/optimize", json={"mode": mode})
    expect(r, 202, f"optimize {mode}")
    job_id = r.json()["job_id"]
    while True:
        j = client.get(f"/jobs/{job_id}")
        if j.status_code != 200:
            fail(f"job poll failed: HTTP {j.status_code}")
        body = j.json()
        if body["status"] == "SUCCEEDED":
            break
        if body["status"] == "FAILED":
            fail(f"job FAILED: {body.get('error')}")
        if time.monotonic() - started > 150:
            fail("job timed out after 150s")
        time.sleep(2)
    elapsed = time.monotonic() - started
    arr = client.get(f"/events/{EVENT_ID}/arrangement")
    expect(arr, 200, "get arrangement")
    return arr.json(), elapsed


def summarize(arr, elapsed, label):
    kinds = Counter(v["type"] for v in arr["violations"])
    print(f"--- {label} ---")
    print(f"version={arr['version']} seated={len(arr['assignments'])} unseated={len(arr['unseated'])} score={arr['score']}")
    print(f"violations by type: {dict(kinds)}")
    print(f"job time (start to done): {elapsed:.1f}s")


def main():
    api_url = (os.environ.get("API_URL") or "").strip().rstrip("/")
    api_key = os.environ.get("API_KEY") or ""
    if not api_url or not api_key:
        fail("API_URL and API_KEY environment variables must both be set.")
    if not api_url.startswith("https://") and "localhost" not in api_url and "127.0.0.1" not in api_url:
        fail("API_URL must use https because the API key is sent as a header.")

    rng = random.Random(7)
    n = 400
    wheelchair = set(rng.sample(range(n), 15))

    with httpx.Client(base_url=api_url, headers={"X-API-Key": api_key}, timeout=60.0) as client:
        for i in range(40):
            payload = {
                "table_id": f"t{i:02d}",
                "name": f"Table {i + 1}",
                "capacity": 10,
                "is_warm": i < 8,
                "near_draught": 8 <= i < 14,
                "wheelchair_slots": 2 if 14 <= i < 22 else 0,
            }
            r = client.post(f"/events/{EVENT_ID}/tables", json=payload)
            if r.status_code != 201:
                fail(f"create table {i}: HTTP {r.status_code}")
        print("created 40 tables")

        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["guest_id", "name", "household_id", "needs_warm", "needs_wheelchair_space",
                    "away_from_draught", "age_group", "rsvp_status"])
        for i in range(n):
            roll = rng.random()
            age = "senior" if roll < 0.05 else ("child" if roll < 0.12 else "adult")
            household = f"h{i // 4}" if i < 320 else f"solo{i}"
            w.writerow([f"g{i:03d}", f"Guest {i:03d}", household,
                        str(rng.random() < 0.25).lower(),
                        str(i in wheelchair).lower(),
                        str(rng.random() < 0.075).lower(),
                        age, "confirmed"])
        up = client.post(f"/events/{EVENT_ID}/guests/upload",
                         files={"file": ("guests.csv", buf.getvalue().encode("utf-8"), "text/csv")})
        expect(up, 200, "csv upload (400 guests)")

        for k in range(20):
            r = client.post(f"/events/{EVENT_ID}/conflicts",
                            json={"type": "keep_apart", "guest_a": f"g{k:03d}", "guest_b": f"g{200 + k:03d}"})
            if r.status_code != 201:
                fail(f"keep_apart {k}: HTTP {r.status_code}")
        for k in range(30):
            r = client.post(f"/events/{EVENT_ID}/conflicts",
                            json={"type": "keep_together", "guest_a": f"g{4 * k:03d}", "guest_b": f"g{4 * k + 1:03d}"})
            if r.status_code != 201:
                fail(f"keep_together {k}: HTTP {r.status_code}")
        print("created 20 keep_apart and 30 keep_together conflicts")

        arr1, t1 = run_job(client, "full")
        summarize(arr1, t1, "full optimization")

        for gid in ("g100", "g101", "g102", "g103"):
            r = client.patch(f"/events/{EVENT_ID}/guests/{gid}", json={"rsvp_status": "declined"})
            if r.status_code != 200:
                fail(f"decline {gid}: HTTP {r.status_code}")
        for k in range(4):
            r = client.post(f"/events/{EVENT_ID}/guests", json={
                "guest_id": f"late{k}", "name": f"Late Guest {k}",
                "household_id": f"late{k // 2}", "needs_warm": k < 2})
            if r.status_code != 201:
                fail(f"late guest {k}: HTTP {r.status_code}")
        print("declined 4 guests, added 4 late guests")

        arr2, t2 = run_job(client, "minimal_change")
        summarize(arr2, t2, "minimal change after late RSVPs")
        a1, a2 = arr1["assignments"], arr2["assignments"]
        moved = sum(1 for g in set(a1) & set(a2) if a1[g] != a2[g])
        print(f"guests who changed tables: {moved}")
        print(f"event id used: {EVENT_ID}")


if __name__ == "__main__":
    main()
