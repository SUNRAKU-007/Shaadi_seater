from decimal import Decimal
import json
import re
from unittest.mock import MagicMock

from botocore.exceptions import ClientError
import pytest

from src.errors import AppError
from src.models.arrangement import OptimizerOutput
from src.repository import arrangements as arrangements_repo
from src.repository import jobs as jobs_repo
from src.repository.arrangements import StaleBaselineError
from src.repository.dynamodb import from_ddb, to_ddb

RESERVED_WORDS = ("status", "version", "ttl", "error", "name", "type")
FAKE_SM_ARN = "arn:aws:states:ap-south-1:123456789012:stateMachine:TestOptimizer"


def _seed_event(client, auth_headers, event_id: str):
    r_g = client.post(
        f"/events/{event_id}/guests",
        json={"guest_id": "g1", "name": "Aarav", "household_id": "h1"},
        headers=auth_headers,
    )
    assert r_g.status_code == 201
    r_t = client.post(
        f"/events/{event_id}/tables",
        json={"table_id": "t1", "name": "Table 1", "capacity": 4},
        headers=auth_headers,
    )
    assert r_t.status_code == 201


def test_to_ddb_and_from_ddb_roundtrip():
    raw = {"score": 0.87, "count": 3, "flag": True, "nested": [{"penalty": 0.05}]}
    converted = to_ddb(raw)
    assert isinstance(converted["score"], Decimal)
    assert isinstance(converted["nested"][0]["penalty"], Decimal)
    assert converted["count"] == 3
    assert converted["flag"] is True

    restored = from_ddb(converted)
    assert restored == raw
    assert isinstance(restored["score"], float)
    assert isinstance(restored["count"], int)
    assert isinstance(restored["nested"][0]["penalty"], float)


def test_dynamodb_expressions_have_no_bare_reserved_words():
    all_exprs = list(jobs_repo.ALL_EXPRESSIONS) + list(arrangements_repo.ALL_EXPRESSIONS)
    assert len(all_exprs) >= 8
    for expr in all_exprs:
        # Strip placeholders (#foo and :bar) before checking for bare reserved words
        stripped = re.sub(r"[#:][A-Za-z0-9_]+", "", expr)
        for word in RESERVED_WORDS:
            assert not re.search(rf"\b{word}\b", stripped, flags=re.IGNORECASE), (
                f"Bare DynamoDB reserved word '{word}' found in expression: {expr}"
            )


def test_commit_result_float_score_and_violations(dynamodb_table, client, auth_headers):
    event_id = "arr-float-ev"
    job = jobs_repo.create_job(event_id, "full", "full", base_version=0, table=dynamodb_table)
    output = OptimizerOutput(
        assignments={"g1": "t1"},
        unseated=[],
        violations=[{"type": "needs_warm", "guest_ids": ["g1"], "table_id": "t1", "penalty": 0.05}],
        score=0.87,
    )
    committed = arrangements_repo.commit_result(
        event_id=event_id,
        job_id=job["job_id"],
        base_version=0,
        output=output,
        mode="full",
        table=dynamodb_table,
    )
    assert committed is not None
    assert committed.score == 0.87
    assert isinstance(committed.score, float)

    resp = client.get(f"/events/{event_id}/arrangement", headers=auth_headers)
    assert resp.status_code == 200
    body = resp.json()
    assert body["score"] == 0.87
    assert isinstance(body["score"], float)
    assert body["violations"][0]["penalty"] == 0.05
    assert isinstance(body["violations"][0]["penalty"], float)
    assert body["arrangement_sk"] == "ARR#00000001"
    assert body["version"] == 1

    # Job transitioned to SUCCEEDED with arrangement_sk
    job_resp = client.get(f"/jobs/{job['job_id']}", headers=auth_headers)
    assert job_resp.status_code == 200
    assert job_resp.json()["status"] == "SUCCEEDED"
    assert job_resp.json()["arrangement_sk"] == "ARR#00000001"


def test_commit_result_stale_baseline_and_idempotent_retry(dynamodb_table):
    event_id = "arr-race-ev"
    job1 = jobs_repo.create_job(event_id, "full", "full", base_version=0, table=dynamodb_table)
    job2 = jobs_repo.create_job(event_id, "full", "full", base_version=0, table=dynamodb_table)

    out1 = OptimizerOutput(assignments={"g1": "t1"}, unseated=[], violations=[], score=1.0)
    out2 = OptimizerOutput(assignments={"g1": "t2"}, unseated=[], violations=[], score=0.95)

    first = arrangements_repo.commit_result(
        event_id, job1["job_id"], base_version=0, output=out1, mode="full", table=dynamodb_table
    )
    assert first is not None and first.version == 1

    # Second commit with stale base_version=0 fails and leaves exactly one arrangement
    with pytest.raises(StaleBaselineError):
        arrangements_repo.commit_result(
            event_id, job2["job_id"], base_version=0, output=out2, mode="full", table=dynamodb_table
        )

    history = arrangements_repo.list_arrangement_history(event_id, table=dynamodb_table)
    assert len(history) == 1
    assert history[0].version == 1

    # Retrying already-SUCCEEDED job1 is a quiet idempotent no-op
    retried = arrangements_repo.commit_result(
        event_id, job1["job_id"], base_version=0, output=out1, mode="full", table=dynamodb_table
    )
    assert retried is not None
    assert retried.arrangement_sk == "ARR#00000001"

    # Also verify fallback when TransactionCanceledException has empty/ambiguous CancellationReasons
    mock_client = MagicMock()
    mock_client.transact_write_items.side_effect = ClientError(
        {"Error": {"Code": "TransactionCanceledException", "Message": "cancelled"}},
        "TransactWriteItems",
    )
    fallback = arrangements_repo.commit_result(
        event_id,
        job1["job_id"],
        base_version=0,
        output=out1,
        mode="full",
        table=dynamodb_table,
        client=mock_client,
    )
    assert fallback is not None
    assert fallback.arrangement_sk == "ARR#00000001"


def test_history_excludes_pointer_is_newest_first_and_omits_assignments(
    dynamodb_table, client, auth_headers
):
    event_id = "arr-hist-ev"
    assert client.get(f"/events/{event_id}/arrangement", headers=auth_headers).status_code == 404

    for base_v, score in [(0, 0.8), (1, 0.95)]:
        job = jobs_repo.create_job(event_id, "full", "full", base_version=base_v, table=dynamodb_table)
        out = OptimizerOutput(assignments={"g1": "t1"}, unseated=[], violations=[], score=score)
        arrangements_repo.commit_result(
            event_id, job["job_id"], base_v, out, "full", table=dynamodb_table
        )

    resp = client.get(f"/events/{event_id}/arrangements", headers=auth_headers)
    assert resp.status_code == 200
    items = resp.json()["items"]
    assert [i["version"] for i in items] == [2, 1]
    assert [i["arrangement_sk"] for i in items] == ["ARR#00000002", "ARR#00000001"]
    for item in items:
        assert "assignments" not in item
        assert item["seated_count"] == 1
        assert item["unseated_count"] == 0
        assert item["violation_count"] == 0


def test_mark_failed_cannot_overwrite_succeeded(dynamodb_table):
    event_id = "job-guard-ev"
    job = jobs_repo.create_job(event_id, "full", "full", base_version=0, table=dynamodb_table)
    out = OptimizerOutput(assignments={"g1": "t1"}, unseated=[], violations=[], score=1.0)
    arrangements_repo.commit_result(
        event_id, job["job_id"], base_version=0, output=out, mode="full", table=dynamodb_table
    )

    jobs_repo.mark_failed(job["job_id"], "should not stick", table=dynamodb_table)
    after = jobs_repo.get_job(job["job_id"], table=dynamodb_table)
    assert after.status == "SUCCEEDED"
    assert after.error is None


def test_arrangement_over_300kb_rejected(dynamodb_table):
    event_id = "arr-big-ev"
    job = jobs_repo.create_job(event_id, "full", "full", base_version=0, table=dynamodb_table)
    huge_assignments = {f"g{i}": "t" + ("x" * 100) for i in range(4000)}
    out = OptimizerOutput(assignments=huge_assignments, unseated=[], violations=[], score=0.5)
    with pytest.raises(AppError) as exc_info:
        arrangements_repo.commit_result(
            event_id, job["job_id"], base_version=0, output=out, mode="full", table=dynamodb_table
        )
    assert exc_info.value.code == "ARRANGEMENT_TOO_LARGE"


def test_optimize_nothing_to_optimize_cases(client, auth_headers, monkeypatch):
    monkeypatch.setenv("STATE_MACHINE_ARN", FAKE_SM_ARN)

    # Neither guests nor tables
    r_empty = client.post("/events/empty-ev/optimize", headers=auth_headers)
    assert r_empty.status_code == 422
    assert r_empty.json()["error"]["code"] == "NOTHING_TO_OPTIMIZE"
    assert set(r_empty.json()["error"]["details"]["missing"]) == {"guests", "tables"}

    # Only declined guest + valid table
    event_id = "declined-ev"
    client.post(
        f"/events/{event_id}/guests",
        json={"guest_id": "g1", "name": "Declined Guest", "rsvp_status": "declined"},
        headers=auth_headers,
    )
    client.post(
        f"/events/{event_id}/tables",
        json={"table_id": "t1", "name": "Table 1", "capacity": 4},
        headers=auth_headers,
    )
    r_declined = client.post(f"/events/{event_id}/optimize", headers=auth_headers)
    assert r_declined.status_code == 422
    assert r_declined.json()["error"]["code"] == "NOTHING_TO_OPTIMIZE"
    assert r_declined.json()["error"]["details"]["missing"] == ["guests"]

    # Active guest, no tables
    event_no_tables = "no-tables-ev"
    client.post(
        f"/events/{event_no_tables}/guests",
        json={"guest_id": "g1", "name": "Active Guest"},
        headers=auth_headers,
    )
    r_no_tables = client.post(f"/events/{event_no_tables}/optimize", headers=auth_headers)
    assert r_no_tables.status_code == 422
    assert r_no_tables.json()["error"]["code"] == "NOTHING_TO_OPTIMIZE"
    assert r_no_tables.json()["error"]["details"]["missing"] == ["tables"]


def test_optimize_minimal_change_falls_back_to_full_without_baseline(
    client, auth_headers, monkeypatch
):
    event_id = "opt-fallback-ev"
    _seed_event(client, auth_headers, event_id)
    monkeypatch.setenv("STATE_MACHINE_ARN", FAKE_SM_ARN)

    mock_sfn = MagicMock()
    mock_sfn.start_execution.return_value = {"executionArn": "arn:aws:states:exec:1"}
    import src.routes.arrangements as arr_routes

    monkeypatch.setattr(arr_routes, "get_stepfunctions_client", lambda: mock_sfn)

    resp = client.post(
        f"/events/{event_id}/optimize",
        json={"mode": "minimal_change"},
        headers=auth_headers,
    )
    assert resp.status_code == 202
    body = resp.json()
    assert body["status"] == "QUEUED"
    job_id = body["job_id"]
    assert re.fullmatch(r"[0-9a-f]{32}", job_id)

    mock_sfn.start_execution.assert_called_once()
    call_kwargs = mock_sfn.start_execution.call_args.kwargs
    assert call_kwargs["stateMachineArn"] == FAKE_SM_ARN
    assert json.loads(call_kwargs["input"]) == {"event_id": event_id, "job_id": job_id}

    job_resp = client.get(f"/jobs/{job_id}", headers=auth_headers)
    assert job_resp.status_code == 200
    assert job_resp.json()["requested_mode"] == "minimal_change"
    assert job_resp.json()["effective_mode"] == "full"


def test_optimize_start_execution_failure_returns_502_and_marks_job_failed(
    client, auth_headers, dynamodb_table, monkeypatch
):
    event_id = "opt-sfn-fail-ev"
    _seed_event(client, auth_headers, event_id)
    monkeypatch.setenv("STATE_MACHINE_ARN", FAKE_SM_ARN)

    secret_arn = "arn:aws:states:ap-south-1:123456789012:stateMachine:X"
    mock_sfn = MagicMock()
    mock_sfn.start_execution.side_effect = RuntimeError(f"SFN unavailable for {secret_arn}")
    import src.routes.arrangements as arr_routes

    monkeypatch.setattr(arr_routes, "get_stepfunctions_client", lambda: mock_sfn)

    resp = client.post(f"/events/{event_id}/optimize", headers=auth_headers)
    assert resp.status_code == 502
    assert secret_arn not in resp.text
    err = resp.json()["error"]
    assert err["code"] == "OPTIMIZER_START_FAILED"
    job_id = err["details"]["job_id"]

    job_resp = client.get(f"/jobs/{job_id}", headers=auth_headers)
    assert job_resp.status_code == 200
    assert secret_arn not in job_resp.text
    assert job_resp.json()["status"] == "FAILED"
    assert job_resp.json()["error"] == "OPTIMIZER_START_FAILED: RuntimeError"


def test_get_job_validates_job_id_and_404(client, auth_headers):
    for bad in ["short", "Z" * 32, "a" * 31 + "g"]:
        r = client.get(f"/jobs/{bad}", headers=auth_headers)
        assert r.status_code == 422
        assert r.json()["error"]["code"] == "INVALID_ID"

    r_nl = client.get("/jobs/" + ("a" * 32) + "%0A", headers=auth_headers)
    assert r_nl.status_code == 422
    assert r_nl.json()["error"]["code"] == "INVALID_ID"

    r_missing = client.get("/jobs/" + ("0" * 32), headers=auth_headers)
    assert r_missing.status_code == 404
    assert r_missing.json()["error"]["code"] == "JOB_NOT_FOUND"


def test_commit_result_transaction_conflict_raises_stale_baseline(dynamodb_table):
    event_id = "arr-conflict-ev"
    job = jobs_repo.create_job(event_id, "full", "full", base_version=0, table=dynamodb_table)
    out = OptimizerOutput(assignments={"g1": "t1"}, unseated=[], violations=[], score=0.9)

    mock_client = MagicMock()
    mock_client.transact_write_items.side_effect = ClientError(
        {"Error": {"Code": "TransactionConflictException", "Message": "conflict"}},
        "TransactWriteItems",
    )

    with pytest.raises(StaleBaselineError):
        arrangements_repo.commit_result(
            event_id=event_id,
            job_id=job["job_id"],
            base_version=0,
            output=out,
            mode="full",
            table=dynamodb_table,
            client=mock_client,
        )
