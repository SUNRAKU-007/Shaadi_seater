import random
import time

import pytest

from src.models.arrangement import BaselineArrangement, OptimizerInput
from src.models.conflict import ConflictResponse
from src.models.guest import GuestResponse
from src.models.table import TableResponse
from src.optimizer import interface
from src.optimizer.interface import compute_cost, greedy_assignments, optimize

NOW = "2026-12-20T00:00:00+00:00"


def _guest(gid, household_id="", needs_warm=False, wc=False, away=False, age="adult"):
    return GuestResponse(
        event_id="ev1",
        guest_id=gid,
        name=f"Guest {gid}",
        household_id=household_id,
        needs_warm=needs_warm,
        needs_wheelchair_space=wc,
        away_from_draught=away,
        age_group=age,
        rsvp_status="confirmed",
        created_at=NOW,
        updated_at=NOW,
    )


def _table(tid, capacity, is_warm=False, near_draught=False, wheelchair_slots=0):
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


def _build_input(
    n_guests=400,
    n_tables=40,
    capacity=10,
    warm_tables=8,
    draught_tables=6,
    wc_tables=15,
    wc_slots=2,
    wc_guests=30,
    warm_guests=60,
    away_guests=20,
    senior_guests=20,
    apart_pairs=20,
    together_pairs=30,
    seed=2026,
) -> OptimizerInput:
    rng = random.Random(seed)
    tables = []
    for k in range(n_tables):
        tables.append(
            _table(
                f"t{k:02d}",
                capacity,
                is_warm=k < warm_tables,
                near_draught=warm_tables <= k < warm_tables + draught_tables,
                wheelchair_slots=(
                    wc_slots
                    if warm_tables + draught_tables <= k < warm_tables + draught_tables + wc_tables
                    else 0
                ),
            )
        )

    ids = [f"g{i:03d}" for i in range(n_guests)]
    shuffled = ids[:]
    rng.shuffle(shuffled)
    cut1 = wc_guests
    cut2 = cut1 + warm_guests
    cut3 = cut2 + away_guests
    cut4 = cut3 + senior_guests
    wc_ids = set(shuffled[:cut1])
    warm_ids = set(shuffled[cut1:cut2])
    away_ids = set(shuffled[cut2:cut3])
    senior_ids = set(shuffled[cut3:cut4])

    # Households of 2-5 (cycling sizes), never leaving a singleton remainder
    household_of: dict[str, str] = {}
    sizes = [2, 3, 4, 5]
    pos, h = 0, 0
    while pos < n_guests:
        remaining = n_guests - pos
        size = min(sizes[h % len(sizes)], remaining)
        if remaining - size == 1:
            size += 1
        for gid in ids[pos : pos + size]:
            household_of[gid] = f"hh{h:03d}"
        pos += size
        h += 1

    guests = [
        _guest(
            gid,
            household_id=household_of[gid],
            needs_warm=gid in warm_ids,
            wc=gid in wc_ids,
            away=gid in away_ids,
            age="senior" if gid in senior_ids else "adult",
        )
        for gid in ids
    ]

    used: set[tuple[str, str]] = set()

    def pick(count, ctype):
        out = []
        while len(out) < count:
            a, b = rng.sample(ids, 2)
            pair = (min(a, b), max(a, b))
            if pair in used or household_of[a] == household_of[b]:
                continue
            used.add(pair)
            out.append(
                ConflictResponse(
                    event_id="ev1", type=ctype, guest_a=pair[0], guest_b=pair[1], created_at=NOW
                )
            )
        return out

    conflicts = pick(apart_pairs, "keep_apart") + pick(together_pairs, "keep_together")
    return OptimizerInput(
        event_id="ev1", mode="full", guests=guests, tables=tables, conflicts=conflicts
    )


def _assert_valid(inp: OptimizerInput, out) -> None:
    guest_ids = {g.guest_id for g in inp.guests}
    assigned = set(out.assignments)
    assert assigned | set(out.unseated) == guest_ids
    assert not assigned & set(out.unseated)
    assert len(out.unseated) == len(set(out.unseated))
    caps = {t.table_id: t.capacity for t in inp.tables}
    for tid in out.assignments.values():
        assert tid in caps
    for tid, cap in caps.items():
        assert sum(1 for v in out.assignments.values() if v == tid) <= cap


@pytest.fixture(scope="module")
def large_run():
    inp = _build_input()
    started = time.perf_counter()
    out = optimize(inp)
    elapsed = time.perf_counter() - started
    stats = dict(interface.LAST_RUN_STATS)
    return inp, out, elapsed, stats


def test_large_instance_seats_everyone_without_hard_violations(large_run):
    inp, out, elapsed, stats = large_run
    assert elapsed < 30, f"optimizer took {elapsed:.1f}s"
    assert stats["iterations_run"] == interface.SA_MAX_ITERATIONS
    print(
        f"\n[400-guest] greedy_cost={stats['greedy_cost']} "
        f"final_cost={stats['final_cost']} elapsed={elapsed:.3f}s"
    )
    _assert_valid(inp, out)
    assert out.unseated == []
    assert len(out.assignments) == 400
    types = [v["type"] for v in out.violations]
    assert "keep_apart" not in types
    assert "wheelchair" not in types
    assert "capacity" not in types


def test_large_instance_no_worse_than_greedy_start(large_run):
    inp, out, _, _ = large_run
    assert compute_cost(inp, out.assignments) <= compute_cost(inp, greedy_assignments(inp))


def test_minimal_change_keeps_previous_seats_stable(large_run):
    inp, out, _, _ = large_run
    declined = {"g010", "g200"}
    new_guests = [_guest("new1"), _guest("new2"), _guest("new3", household_id="hhnew")]
    guests = [g for g in inp.guests if g.guest_id not in declined] + new_guests
    conflicts = [
        c for c in inp.conflicts if c.guest_a not in declined and c.guest_b not in declined
    ]
    baseline = {gid: tid for gid, tid in out.assignments.items() if gid not in declined}
    inp2 = OptimizerInput(
        event_id="ev1",
        mode="minimal_change",
        guests=guests,
        tables=inp.tables,
        conflicts=conflicts,
        baseline_arrangement=BaselineArrangement(version=1, assignments=baseline),
    )
    out2 = optimize(inp2)
    _assert_valid(inp2, out2)
    changed = sum(1 for gid, tid in baseline.items() if out2.assignments.get(gid) != tid)
    assert changed <= 8, f"{changed} previously seated guests changed tables"
    # 401 guests for 400 seats: exactly one must be unseated, and it should be a new guest
    assert len(out2.unseated) == 1
    assert out2.unseated[0].startswith("new")


def test_original_spec_wheelchair_shortage_minimizes_wheelchair_violations():
    # As literally specified: only 4 tables x 2 slots = 8 slots for 30 wheelchair guests.
    # Zero wheelchair violations is impossible; the minimum is 30 - 8 = 22.
    inp = _build_input(wc_tables=4)
    out = optimize(inp)
    _assert_valid(inp, out)
    assert out.unseated == []
    types = [v["type"] for v in out.violations]
    assert types.count("wheelchair") == 22
    assert "keep_apart" not in types


def test_deterministic_output():
    inp = _build_input(
        n_guests=60,
        n_tables=8,
        capacity=8,
        warm_tables=2,
        draught_tables=2,
        wc_tables=2,
        wc_guests=4,
        warm_guests=10,
        away_guests=5,
        senior_guests=5,
        apart_pairs=5,
        together_pairs=6,
        seed=7,
    )
    first = optimize(inp)
    second = optimize(inp)
    assert first.model_dump() == second.model_dump()


def test_incremental_cost_matches_full_recompute():
    inp = _build_input(
        n_guests=80,
        n_tables=10,
        capacity=8,
        warm_tables=2,
        draught_tables=2,
        wc_tables=2,
        wc_guests=6,
        warm_guests=12,
        apart_pairs=8,
        together_pairs=10,
        seed=11,
    )
    p = interface._Problem(inp)
    best_assign, best_cost, _ = interface._anneal(p, interface._greedy(p))
    assert best_cost == interface._full_cost(p, best_assign)


def test_no_guests():
    inp = OptimizerInput(
        event_id="ev1", mode="full", guests=[], tables=[_table("t1", 4)], conflicts=[]
    )
    out = optimize(inp)
    assert out.assignments == {}
    assert out.unseated == []
    assert out.violations == []
    assert out.score == 1.0


def test_no_tables_everyone_unseated_with_capacity_violations():
    inp = OptimizerInput(
        event_id="ev1",
        mode="full",
        guests=[_guest("g1"), _guest("g2")],
        tables=[],
        conflicts=[],
    )
    out = optimize(inp)
    assert out.assignments == {}
    assert out.unseated == ["g1", "g2"]
    assert [v["type"] for v in out.violations] == ["capacity", "capacity"]


def test_one_table_too_small():
    inp = OptimizerInput(
        event_id="ev1",
        mode="full",
        guests=[_guest("g1"), _guest("g2"), _guest("g3")],
        tables=[_table("t1", 2)],
        conflicts=[],
    )
    out = optimize(inp)
    _assert_valid(inp, out)
    assert len(out.assignments) == 2
    assert len(out.unseated) == 1
    assert [v["type"] for v in out.violations] == ["capacity"]
    assert out.score == round(1.0 - 1 / 3, 4)


def test_senior_draught_violation_and_fraction_satisfied_score():
    # Single near_draught table: senior without flag gets reason="senior";
    # adult with flag gets no reason key; keep_together split counts both guests.
    guests = [
        _guest("g1", age="senior", away=False),
        _guest("g2", age="adult", away=True),
        _guest("g3", age="adult"),
        _guest("g4", age="adult"),
    ]
    tables = [_table("t1", capacity=4, near_draught=True)]
    inp = OptimizerInput(
        event_id="ev1", mode="full", guests=guests, tables=tables, conflicts=[]
    )
    out = optimize(inp)
    draught_viols = {v["guest_ids"][0]: v for v in out.violations if v["type"] == "away_from_draught"}
    assert set(draught_viols.keys()) == {"g1", "g2"}
    assert draught_viols["g1"].get("reason") == "senior"
    assert "reason" not in draught_viols["g2"]
    # 2 of 4 guests unsatisfied -> score = 0.5
    assert out.score == 0.5

    # keep_together split counts both guests in score
    guests2 = [_guest("a"), _guest("b"), _guest("c"), _guest("d")]
    tables2 = [_table("t1", capacity=1), _table("t2", capacity=3)]
    conflicts2 = [
        ConflictResponse(
            event_id="ev1", type="keep_together", guest_a="a", guest_b="b", created_at=NOW
        ),
        ConflictResponse(
            event_id="ev1", type="keep_apart", guest_a="a", guest_b="c", created_at=NOW
        ),
        ConflictResponse(
            event_id="ev1", type="keep_apart", guest_a="a", guest_b="d", created_at=NOW
        ),
    ]
    # a must sit alone at t1 (away from c and d), so (a, b) is split -> 2 unsatisfied out of 4
    out2 = optimize(
        OptimizerInput(
            event_id="ev1", mode="full", guests=guests2, tables=tables2, conflicts=conflicts2
        )
    )
    assert any(v["type"] == "keep_together" for v in out2.violations)
    assert out2.score == 0.5


def test_greedy_hostile_instance():
    # 10 tables of capacity 10: t0-t4 warm, t5-t9 non-warm.
    # 12 households of 4 (hh0-hh11) with keep_together between every pair of members.
    # Warm-seekers: all members of hh0-hh9 (40) + 20 singles (s0-s19) = 60.
    # Non-warm: hh10, hh11 (8) + 32 fillers (f0-f31).
    # 6 keep_apart pairs among fillers: (f0, f1), (f2, f3), ..., (f10, f11).
    tables = [_table(f"t{i}", capacity=10, is_warm=(i < 5)) for i in range(10)]

    guests = []
    conflicts = []
    hh_members: dict[int, list[str]] = {}
    for h in range(12):
        members = []
        for m in range(4):
            gid = f"hh{h}_m{m}"
            members.append(gid)
            guests.append(
                _guest(gid, household_id=f"hh{h}", needs_warm=(h < 10))
            )
        hh_members[h] = members
        for idx_a in range(len(members)):
            for idx_b in range(idx_a + 1, len(members)):
                conflicts.append(
                    ConflictResponse(
                        event_id="ev1",
                        type="keep_together",
                        guest_a=members[idx_a],
                        guest_b=members[idx_b],
                        created_at=NOW,
                    )
                )

    for i in range(20):
        guests.append(_guest(f"s{i}", needs_warm=True))
    for i in range(32):
        guests.append(_guest(f"f{i}", needs_warm=False))

    for p_idx in range(6):
        conflicts.append(
            ConflictResponse(
                event_id="ev1",
                type="keep_apart",
                guest_a=f"f{p_idx * 2}",
                guest_b=f"f{p_idx * 2 + 1}",
                created_at=NOW,
            )
        )

    inp = OptimizerInput(
        event_id="ev1", mode="full", guests=guests, tables=tables, conflicts=conflicts
    )

    # Known optimal reference solution (cost == 300: 10 needs_warm violations)
    reference: dict[str, str] = {}
    for t_idx in range(5):
        tid = f"t{t_idx}"
        for gid in hh_members[t_idx * 2] + hh_members[t_idx * 2 + 1]:
            reference[gid] = tid
        reference[f"s{t_idx * 2}"] = tid
        reference[f"s{t_idx * 2 + 1}"] = tid
    for gid in hh_members[10] + ["s10", "s11", "f0", "f2", "f4", "f6"]:
        reference[gid] = "t5"
    for gid in hh_members[11] + ["s12", "s13", "f1", "f3", "f5", "f7"]:
        reference[gid] = "t6"
    for gid in ["s14", "s15", "f8", "f10"] + [f"f{i}" for i in range(12, 18)]:
        reference[gid] = "t7"
    for gid in ["s16", "s17", "f9", "f11"] + [f"f{i}" for i in range(18, 24)]:
        reference[gid] = "t8"
    for gid in ["s18", "s19"] + [f"f{i}" for i in range(24, 32)]:
        reference[gid] = "t9"

    assert len(reference) == 100
    assert compute_cost(inp, reference) == 300

    greedy_cost = compute_cost(inp, greedy_assignments(inp))
    out = optimize(inp)
    stats = dict(interface.LAST_RUN_STATS)

    _assert_valid(inp, out)
    assert stats["iterations_run"] == interface.SA_MAX_ITERATIONS
    assert stats["greedy_cost"] == greedy_cost
    final_cost = compute_cost(inp, out.assignments)
    assert final_cost == stats["final_cost"]

    warm_violations = sum(1 for v in out.violations if v["type"] == "needs_warm")
    print(
        f"\n[greedy-hostile] greedy_cost={greedy_cost} "
        f"final_cost={final_cost} needs_warm_violations={warm_violations}"
    )
    assert final_cost <= 330
