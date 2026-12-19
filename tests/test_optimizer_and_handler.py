from pydantic import ValidationError
import pytest

from src.errors import AppError
from src.lambdas import optimizer_handler
from src.models.arrangement import BaselineArrangement, OptimizerInput, OptimizerOutput
from src.models.conflict import ConflictResponse
from src.models.guest import GuestResponse
from src.models.table import TableResponse
from src.optimizer.interface import optimize
from src.repository import arrangements as arrangements_repo
from src.repository import jobs as jobs_repo

NOW = "2026-12-19T00:00:00+00:00"


def _guest(
    gid: str,
    household_id: str = "",
    needs_warm: bool = False,
    needs_wheelchair_space: bool = False,
    away_from_draught: bool = False,
    rsvp_status: str = "confirmed",
) -> GuestResponse:
    return GuestResponse(
        event_id="ev1",
        guest_id=gid,
        name=f"Guest {gid}",
        household_id=household_id,
        needs_warm=needs_warm,
        needs_wheelchair_space=needs_wheelchair_space,
        away_from_draught=away_from_draught,
        age_group="adult",
        rsvp_status=rsvp_status,
        created_at=NOW,
        updated_at=NOW,
    )


def _table(
    tid: str,
    capacity: int = 2,
    is_warm: bool = False,
    wheelchair_slots: int = 0,
    near_draught: bool = False,
) -> TableResponse:
    return TableResponse(
        event_id="ev1",
        table_id=tid,
        name=f"Table {tid}",
        capacity=capacity,
        is_warm=is_warm,
        wheelchair_slots=wheelchair_slots,
        near_draught=near_draught,
        created_at=NOW,
        updated_at=NOW,
    )


def test_stub_honors_capacity_keep_apart_and_wheelchair_slots():
    guests = [
        _guest("g1", needs_wheelchair_space=True),
        _guest("g2", needs_wheelchair_space=True),
        _guest("g3"),
        _guest("g4"),
    ]
    tables = [
        _table("t1", capacity=2, wheelchair_slots=1),
        _table("t2", capacity=1, wheelchair_slots=0),
    ]
    conflicts = [
        ConflictResponse(
            event_id="ev1", type="keep_apart", guest_a="g3", guest_b="g4", created_at=NOW
        )
    ]
    inp = OptimizerInput(
        event_id="ev1", mode="full", guests=guests, tables=tables, conflicts=conflicts
    )
    out = optimize(inp)

    # Deterministic check
    assert out == optimize(inp)

    # Only 1 wheelchair slot exists, so exactly one wheelchair guest is unseated
    wc_seated = [gid for gid in ("g1", "g2") if gid in out.assignments]
    wc_unseated = [gid for gid in ("g1", "g2") if gid in out.unseated]
    assert len(wc_seated) == 1
    assert len(wc_unseated) == 1
    assert any(v["type"] == "wheelchair" for v in out.violations)

    # keep_apart respected for g3 and g4
    if "g3" in out.assignments and "g4" in out.assignments:
        assert out.assignments["g3"] != out.assignments["g4"]

    # Capacity respected
    for t in tables:
        count = sum(1 for tid in out.assignments.values() if tid == t.table_id)
        assert count <= t.capacity


def test_stub_honors_baseline_stability_in_minimal_change():
    guests = [_guest("g1"), _guest("g2"), _guest("g3")]
    tables = [_table("t1", capacity=2), _table("t2", capacity=2)]
    baseline = BaselineArrangement(version=1, assignments={"g1": "t2", "g2": "t2"})
    inp = OptimizerInput(
        event_id="ev1",
        mode="minimal_change",
        guests=guests,
        tables=tables,
        conflicts=[],
        baseline_arrangement=baseline,
    )
    out = optimize(inp)
    assert out.assignments["g1"] == "t2"
    assert out.assignments["g2"] == "t2"
    assert out.assignments["g3"] == "t1"


def test_handler_ignores_declined_and_orphan_conflicts_and_retries_idempotently(
    dynamodb_table, client, auth_headers
):
    event_id = "handler-ev"
    for gid, status in [("g1", "confirmed"), ("g2", "confirmed"), ("g3", "declined")]:
        client.post(
            f"/events/{event_id}/guests",
            json={"guest_id": gid, "name": f"Guest {gid}", "rsvp_status": status},
            headers=auth_headers,
        )
    client.post(
        f"/events/{event_id}/tables",
        json={"table_id": "t1", "name": "T1", "capacity": 4},
        headers=auth_headers,
    )
    # Conflict involving declined guest g3 should be ignored
    client.post(
        f"/events/{event_id}/conflicts",
        json={"type": "keep_apart", "guest_a": "g1", "guest_b": "g3"},
        headers=auth_headers,
    )
    # Inject an orphan conflict directly into DynamoDB
    dynamodb_table.put_item(
        Item={
            "PK": f"EVENT#{event_id}",
            "SK": "CONFLICT#g1#ghost",
            "entity_type": "CONFLICT",
            "event_id": event_id,
            "type": "keep_apart",
            "guest_a": "g1",
            "guest_b": "ghost",
            "created_at": NOW,
        }
    )

    job = jobs_repo.create_job(event_id, "full", "full", base_version=0, table=dynamodb_table)
    res = optimizer_handler.handler({"event_id": event_id, "job_id": job["job_id"]})
    assert res["status"] == "SUCCEEDED"
    assert res["arrangement_sk"] == "ARR#00000001"

    arr = arrangements_repo.get_current_arrangement(event_id, table=dynamodb_table)
    assert set(arr.assignments.keys()) == {"g1", "g2"}
    assert "g3" not in arr.assignments
    assert arr.violations == []

    # Retrying handler on already-SUCCEEDED job is a no-op
    res2 = optimizer_handler.handler({"event_id": event_id, "job_id": job["job_id"]})
    assert res2["status"] == "SUCCEEDED"
    assert res2["arrangement_sk"] == "ARR#00000001"
    assert len(arrangements_repo.list_arrangement_history(event_id, table=dynamodb_table)) == 1


def test_handler_marks_job_failed_on_invalid_optimizer_output(
    dynamodb_table, client, auth_headers, monkeypatch
):
    event_id = "handler-fail-ev"
    client.post(
        f"/events/{event_id}/guests",
        json={"guest_id": "g1", "name": "Guest 1"},
        headers=auth_headers,
    )
    client.post(
        f"/events/{event_id}/tables",
        json={"table_id": "t1", "name": "T1", "capacity": 1},
        headers=auth_headers,
    )
    job = jobs_repo.create_job(event_id, "full", "full", base_version=0, table=dynamodb_table)

    monkeypatch.setattr(
        optimizer_handler,
        "optimize",
        lambda inp: OptimizerOutput(
            assignments={"g1": "t1"}, unseated=["g1"], violations=[], score=0.5
        ),
    )

    with pytest.raises(Exception):
        optimizer_handler.handler({"event_id": event_id, "job_id": job["job_id"]})

    after = jobs_repo.get_job(job["job_id"], table=dynamodb_table)
    assert after.status == "FAILED"
    assert "INVALID_OPTIMIZER_OUTPUT" in after.error


def test_handler_rejects_dropped_guest_and_unknown_unseated(
    dynamodb_table, client, auth_headers, monkeypatch
):
    event_id = "handler-complete-ev"
    for gid in ("g1", "g2"):
        client.post(
            f"/events/{event_id}/guests",
            json={"guest_id": gid, "name": f"Guest {gid}"},
            headers=auth_headers,
        )
    client.post(
        f"/events/{event_id}/tables",
        json={"table_id": "t1", "name": "T1", "capacity": 4},
        headers=auth_headers,
    )

    # Dropped guest g2
    job1 = jobs_repo.create_job(event_id, "full", "full", base_version=0, table=dynamodb_table)
    monkeypatch.setattr(
        optimizer_handler,
        "optimize",
        lambda inp: OptimizerOutput(assignments={"g1": "t1"}, unseated=[], violations=[], score=1.0),
    )
    with pytest.raises(AppError) as exc1:
        optimizer_handler.handler({"event_id": event_id, "job_id": job1["job_id"]})
    assert exc1.value.code == "INVALID_OPTIMIZER_OUTPUT"
    assert "g2" in exc1.value.message
    assert jobs_repo.get_job(job1["job_id"], table=dynamodb_table).status == "FAILED"
    assert arrangements_repo.list_arrangement_history(event_id, table=dynamodb_table) == []

    # Unknown guest in unseated
    job2 = jobs_repo.create_job(event_id, "full", "full", base_version=0, table=dynamodb_table)
    monkeypatch.setattr(
        optimizer_handler,
        "optimize",
        lambda inp: OptimizerOutput(
            assignments={"g1": "t1", "g2": "t1"}, unseated=["ghost"], violations=[], score=0.8
        ),
    )
    with pytest.raises(AppError) as exc2:
        optimizer_handler.handler({"event_id": event_id, "job_id": job2["job_id"]})
    assert exc2.value.code == "INVALID_OPTIMIZER_OUTPUT"
    assert "ghost" in exc2.value.message
    assert jobs_repo.get_job(job2["job_id"], table=dynamodb_table).status == "FAILED"
    assert arrangements_repo.list_arrangement_history(event_id, table=dynamodb_table) == []


def test_optimizer_output_rejects_nan_inf_and_non_json_violations(
    dynamodb_table, client, auth_headers, monkeypatch
):
    with pytest.raises(ValidationError):
        OptimizerOutput(assignments={}, unseated=[], violations=[], score=float("nan"))
    with pytest.raises(ValidationError):
        OptimizerOutput(assignments={}, unseated=[], violations=[], score=float("inf"))

    event_id = "handler-json-ev"
    client.post(
        f"/events/{event_id}/guests",
        json={"guest_id": "g1", "name": "Guest 1"},
        headers=auth_headers,
    )
    client.post(
        f"/events/{event_id}/tables",
        json={"table_id": "t1", "name": "T1", "capacity": 2},
        headers=auth_headers,
    )

    class CustomObj:
        pass

    for bad_violation in [{"bad": {1, 2}}, {"bad": CustomObj()}]:
        job = jobs_repo.create_job(event_id, "full", "full", base_version=0, table=dynamodb_table)
        monkeypatch.setattr(
            optimizer_handler,
            "optimize",
            lambda inp, bv=bad_violation: OptimizerOutput(
                assignments={"g1": "t1"}, unseated=[], violations=[bv], score=0.9
            ),
        )
        with pytest.raises(AppError) as exc_info:
            optimizer_handler.handler({"event_id": event_id, "job_id": job["job_id"]})
        assert exc_info.value.code == "INVALID_OPTIMIZER_OUTPUT"
        assert jobs_repo.get_job(job["job_id"], table=dynamodb_table).status == "FAILED"
        assert arrangements_repo.list_arrangement_history(event_id, table=dynamodb_table) == []


def test_handler_reraises_original_error_when_mark_failed_fails(
    dynamodb_table, client, auth_headers, monkeypatch
):
    event_id = "handler-markfail-ev"
    client.post(
        f"/events/{event_id}/guests",
        json={"guest_id": "g1", "name": "Guest 1"},
        headers=auth_headers,
    )
    client.post(
        f"/events/{event_id}/tables",
        json={"table_id": "t1", "name": "T1", "capacity": 2},
        headers=auth_headers,
    )
    job = jobs_repo.create_job(event_id, "full", "full", base_version=0, table=dynamodb_table)

    class OriginalBoomError(RuntimeError):
        pass

    def _boom(inp):
        raise OriginalBoomError("solver crashed")

    def _fail_mark(job_id, msg):
        raise ConnectionError("ddb down")

    monkeypatch.setattr(optimizer_handler, "optimize", _boom)
    monkeypatch.setattr(optimizer_handler.jobs_repo, "mark_failed", _fail_mark)

    with pytest.raises(OriginalBoomError, match="solver crashed"):
        optimizer_handler.handler({"event_id": event_id, "job_id": job["job_id"]})


def test_handler_rejects_event_id_mismatch(dynamodb_table):
    job = jobs_repo.create_job("real-ev", "full", "full", base_version=0, table=dynamodb_table)
    with pytest.raises(AppError) as exc_info:
        optimizer_handler.handler({"event_id": "wrong-ev", "job_id": job["job_id"]})
    assert exc_info.value.code == "EVENT_MISMATCH"
    assert exc_info.value.status_code == 500
    after = jobs_repo.get_job(job["job_id"], table=dynamodb_table)
    assert after.status == "FAILED"
    assert "EVENT_MISMATCH" in after.error
