"""Seating optimizer: greedy construction + simulated annealing.

A teammate may replace ONLY this file with a different solver implementation,
but MUST keep this exact signature:

    def optimize(inp: OptimizerInput) -> OptimizerOutput

and the violation types: "needs_warm", "away_from_draught", "keep_apart",
"keep_together", "wheelchair", "capacity".

Cost weights (lower total cost is better; capacity is a hard limit that the
moves never exceed):

- W_UNSEATED (800): per guest left unseated.
- W_KEEP_APART (1000): per keep_apart pair seated at the same table.
- W_WHEELCHAIR (500): per wheelchair guest beyond a table's wheelchair_slots.
- W_KEEP_TOGETHER (20): per keep_together pair not at the same table.
- W_NEEDS_WARM (30): needs_warm guest at a table that is not is_warm.
- W_AWAY_FROM_DRAUGHT (30): away_from_draught guest at a near_draught table.
- W_SENIOR_DRAUGHT (20): senior guest (flag unset) at a near_draught table.
- W_HOUSEHOLD_SPLIT (10): per extra table a household occupies.
- W_BASELINE_MOVE (15): minimal_change only, per guest whose table differs
  from the baseline assignment.

Pure Python standard library; deterministic for a given input unless the
wall-clock safety stop is reached.
"""

import math
import random
import time
from typing import Any

from src.models.arrangement import OptimizerInput, OptimizerOutput

W_UNSEATED = 800
W_KEEP_APART = 1000
W_WHEELCHAIR = 500
W_KEEP_TOGETHER = 20
W_NEEDS_WARM = 30
W_AWAY_FROM_DRAUGHT = 30
W_SENIOR_DRAUGHT = 20
W_HOUSEHOLD_SPLIT = 10
W_BASELINE_MOVE = 15

SA_SEED = 12345
SA_MAX_ITERATIONS = 300_000
SA_TIME_LIMIT_SECONDS = 20.0
SA_START_TEMPERATURE = 50.0
SA_END_TEMPERATURE = 0.1

UNSEATED = -1

LAST_RUN_STATS: dict[str, Any] = {}


class _Problem:
    """Index-based view of the optimizer input (guests/tables sorted by ID)."""

    def __init__(self, inp: OptimizerInput) -> None:
        self.guests = sorted(inp.guests, key=lambda g: g.guest_id)
        self.tables = sorted(inp.tables, key=lambda t: t.table_id)
        n = self.n = len(self.guests)
        m = self.m = len(self.tables)
        gidx = {g.guest_id: i for i, g in enumerate(self.guests)}
        tidx = {t.table_id: j for j, t in enumerate(self.tables)}

        self.cap = [int(t.capacity) for t in self.tables]
        self.slots = [int(t.wheelchair_slots) for t in self.tables]
        self.wc = [bool(g.needs_wheelchair_space) for g in self.guests]

        apart_sets: list[set[int]] = [set() for _ in range(n)]
        together_sets: list[set[int]] = [set() for _ in range(n)]
        apart_pairs: set[tuple[int, int]] = set()
        together_pairs: set[tuple[int, int]] = set()
        for c in inp.conflicts:
            a = gidx.get(c.guest_a)
            b = gidx.get(c.guest_b)
            if a is None or b is None or a == b:
                continue  # orphan or degenerate conflict
            pair = (min(a, b), max(a, b))
            if c.type == "keep_apart":
                apart_sets[a].add(b)
                apart_sets[b].add(a)
                apart_pairs.add(pair)
            elif c.type == "keep_together":
                together_sets[a].add(b)
                together_sets[b].add(a)
                together_pairs.add(pair)
        self.apart = [sorted(s) for s in apart_sets]
        self.together = [sorted(s) for s in together_sets]
        self.apart_pairs = sorted(apart_pairs)
        self.together_pairs = sorted(together_pairs)

        hh_ids = sorted({g.household_id for g in self.guests if g.household_id})
        hmap = {h: k for k, h in enumerate(hh_ids)}
        self.n_households = len(hh_ids)
        self.hh = [hmap[g.household_id] if g.household_id else -1 for g in self.guests]

        self.minimal = inp.mode == "minimal_change" and inp.baseline_arrangement is not None
        self.baseline: list[int | None] = [None] * n
        if self.minimal:
            for gid, tid in inp.baseline_arrangement.assignments.items():
                i = gidx.get(gid)
                j = tidx.get(tid)
                if i is not None and j is not None:
                    self.baseline[i] = j

        self.static: list[list[int]] = []
        self.static_un: list[int] = []
        for i, g in enumerate(self.guests):
            base = self.baseline[i]
            row: list[int] = []
            for j, t in enumerate(self.tables):
                c = 0
                if g.needs_warm and not t.is_warm:
                    c += W_NEEDS_WARM
                if t.near_draught:
                    if g.away_from_draught:
                        c += W_AWAY_FROM_DRAUGHT
                    elif g.age_group == "senior":
                        c += W_SENIOR_DRAUGHT
                if base is not None and base != j:
                    c += W_BASELINE_MOVE
                row.append(c)
            self.static.append(row)
            self.static_un.append(W_UNSEATED + (W_BASELINE_MOVE if base is not None else 0))


def _full_cost(p: _Problem, assign: list[int]) -> int:
    """Recompute the total cost from scratch (used for setup and tests only)."""
    cost = 0
    for i in range(p.n):
        j = assign[i]
        cost += p.static_un[i] if j < 0 else p.static[i][j]
    for a, b in p.apart_pairs:
        if assign[a] >= 0 and assign[a] == assign[b]:
            cost += W_KEEP_APART
    for a, b in p.together_pairs:
        if assign[a] < 0 or assign[a] != assign[b]:
            cost += W_KEEP_TOGETHER
    occupied: list[set[int]] = [set() for _ in range(p.n_households)]
    wc_count = [0] * p.m
    for i in range(p.n):
        j = assign[i]
        if j < 0:
            continue
        if p.hh[i] >= 0:
            occupied[p.hh[i]].add(j)
        if p.wc[i]:
            wc_count[j] += 1
    for tables_used in occupied:
        cost += W_HOUSEHOLD_SPLIT * max(0, len(tables_used) - 1)
    for j in range(p.m):
        cost += W_WHEELCHAIR * max(0, wc_count[j] - p.slots[j])
    return cost


def _greedy(p: _Problem) -> list[int]:
    """Initial solution: keep valid baseline seats (minimal_change), then place
    the rest greedily with capacity, wheelchair slots and keep_apart as hard rules."""
    assign = [UNSEATED] * p.n
    seat = [0] * p.m
    wc_used = [0] * p.m
    members: list[list[int]] = [[] for _ in range(p.m)]

    def can_place(i: int, j: int) -> bool:
        if seat[j] >= p.cap[j]:
            return False
        if p.wc[i] and wc_used[j] >= p.slots[j]:
            return False
        return all(assign[q] != j for q in p.apart[i])

    def place(i: int, j: int) -> None:
        assign[i] = j
        seat[j] += 1
        members[j].append(i)
        if p.wc[i]:
            wc_used[j] += 1

    if p.minimal:
        for i in range(p.n):
            j = p.baseline[i]
            if j is not None and can_place(i, j):
                place(i, j)

    remaining = [i for i in range(p.n) if assign[i] < 0]
    remaining.sort(
        key=lambda i: (
            0 if p.wc[i] else 1,
            -len(p.apart[i]),
            0 if p.guests[i].needs_warm else 1,
            0 if p.guests[i].away_from_draught else 1,
            p.guests[i].household_id or "",
            p.guests[i].guest_id,
        )
    )
    for i in remaining:
        best_j = UNSEATED
        best_key: tuple[int, int, int] | None = None
        h = p.hh[i]
        partners = set(p.together[i])
        for j in range(p.m):
            if not can_place(i, j):
                continue
            score = p.static[i][j]
            household_here = False
            for q in members[j]:
                if q in partners:
                    score -= W_KEEP_TOGETHER
                if h >= 0 and p.hh[q] == h:
                    household_here = True
            if household_here:
                score -= W_HOUSEHOLD_SPLIT
            key = (score, -(p.cap[j] - seat[j]), j)
            if best_key is None or key < best_key:
                best_key = key
                best_j = j
        if best_j >= 0:
            place(i, best_j)
    return assign


def _anneal(p: _Problem, initial: list[int]) -> tuple[list[int], int, dict[str, Any]]:
    """Simulated annealing with incremental (delta) cost evaluation.

    Returns (best assignment seen, its cost, run stats)."""
    n, m = p.n, p.m
    cap, slots, wc = p.cap, p.slots, p.wc
    apart, together, hh = p.apart, p.together, p.hh
    static, static_un = p.static, p.static_un

    assign = list(initial)
    seat = [0] * m
    wc_count = [0] * m
    hcount = [[0] * m for _ in range(p.n_households)]
    hdistinct = [0] * p.n_households
    unseated: list[int] = []
    upos = [-1] * n
    seated_total = 0
    for i in range(n):
        j = assign[i]
        if j >= 0:
            seat[j] += 1
            seated_total += 1
            if wc[i]:
                wc_count[j] += 1
            h = hh[i]
            if h >= 0:
                if hcount[h][j] == 0:
                    hdistinct[h] += 1
                hcount[h][j] += 1
        else:
            upos[i] = len(unseated)
            unseated.append(i)
    free_seats = sum(cap) - seated_total

    def delta(i: int, a: int, b: int) -> int:
        """Cost change of moving guest i from a to b (UNSEATED allowed)."""
        d = (static[i][b] if b >= 0 else static_un[i]) - (static[i][a] if a >= 0 else static_un[i])
        for q in apart[i]:
            tq = assign[q]
            if tq >= 0:
                if tq == a:
                    d -= W_KEEP_APART
                elif tq == b:
                    d += W_KEEP_APART
        for q in together[i]:
            tq = assign[q]
            split_before = a < 0 or tq != a
            split_after = b < 0 or tq != b
            if split_before != split_after:
                d += W_KEEP_TOGETHER if split_after else -W_KEEP_TOGETHER
        h = hh[i]
        if h >= 0:
            counts = hcount[h]
            old = hdistinct[h]
            new = old
            if a >= 0 and counts[a] == 1:
                new -= 1
            if b >= 0 and counts[b] == 0:
                new += 1
            if new != old:
                d += W_HOUSEHOLD_SPLIT * (max(0, new - 1) - max(0, old - 1))
        if wc[i]:
            if a >= 0 and wc_count[a] > slots[a]:
                d -= W_WHEELCHAIR
            if b >= 0 and wc_count[b] >= slots[b]:
                d += W_WHEELCHAIR
        return d

    def apply(i: int, b: int) -> None:
        nonlocal free_seats
        a = assign[i]
        h = hh[i]
        if a >= 0:
            seat[a] -= 1
            free_seats += 1
            if wc[i]:
                wc_count[a] -= 1
            if h >= 0:
                hcount[h][a] -= 1
                if hcount[h][a] == 0:
                    hdistinct[h] -= 1
        else:
            pos = upos[i]
            last = unseated.pop()
            if last != i:
                unseated[pos] = last
                upos[last] = pos
            upos[i] = -1
        if b >= 0:
            seat[b] += 1
            free_seats -= 1
            if wc[i]:
                wc_count[b] += 1
            if h >= 0:
                if hcount[h][b] == 0:
                    hdistinct[h] += 1
                hcount[h][b] += 1
        else:
            upos[i] = len(unseated)
            unseated.append(i)
        assign[i] = b

    greedy_cost = _full_cost(p, assign)
    current = greedy_cost
    best = current
    best_assign = assign[:]

    rng = random.Random(SA_SEED)
    exp = math.exp
    temp = SA_START_TEMPERATURE
    alpha = (SA_END_TEMPERATURE / SA_START_TEMPERATURE) ** (1.0 / SA_MAX_ITERATIONS)
    started = time.monotonic()

    iterations_run = 0
    moves_evaluated = 0
    moves_accepted = 0
    stopped_by = "cap"

    for it in range(SA_MAX_ITERATIONS):
        if it and (it & 1023) == 0 and time.monotonic() - started > SA_TIME_LIMIT_SECONDS:
            stopped_by = "time"
            break
        iterations_run += 1
        t_now = temp
        temp *= alpha
        r = rng.random()

        if free_seats == 0:
            if r < 0.03:
                move = "d"
            else:
                move = "b"
        elif unseated:
            if r < 0.15:
                move = "c"
            elif r < 0.18:
                move = "d"
            elif r < 0.55:
                move = "a"
            else:
                move = "b"
        else:
            if r < 0.03:
                move = "d"
            elif r < 0.47:
                move = "a"
            else:
                move = "b"

        if move == "c":
            # (c) seat an unseated guest at a table with space
            i = unseated[rng.randrange(len(unseated))]
            b = rng.randrange(m)
            if seat[b] >= cap[b]:
                continue
            d = delta(i, UNSEATED, b)
            moves_evaluated += 1
            if d <= 0 or rng.random() < exp(-d / t_now):
                apply(i, b)
                current += d
                moves_accepted += 1
        elif move == "d":
            # (d) unseat a guest only if that removes a hard violation
            i = rng.randrange(n)
            a = assign[i]
            if a < 0:
                continue
            hard = wc[i] and wc_count[a] > slots[a]
            if not hard:
                for q in apart[i]:
                    if assign[q] == a:
                        hard = True
                        break
            if not hard:
                continue
            d = delta(i, a, UNSEATED)
            moves_evaluated += 1
            if d <= 0 or rng.random() < exp(-d / t_now):
                apply(i, UNSEATED)
                current += d
                moves_accepted += 1
        elif move == "a":
            # (a) move one guest to another table with free capacity
            i = rng.randrange(n)
            a = assign[i]
            if a < 0:
                continue
            b = rng.randrange(m)
            if b == a or seat[b] >= cap[b]:
                continue
            d = delta(i, a, b)
            moves_evaluated += 1
            if d <= 0 or rng.random() < exp(-d / t_now):
                apply(i, b)
                current += d
                moves_accepted += 1
        else:
            # (b) swap two guests at different tables (capacity unchanged)
            i = rng.randrange(n)
            k = rng.randrange(n)
            a = assign[i]
            b = assign[k]
            if a < 0 or b < 0 or a == b:
                continue
            d1 = delta(i, a, b)
            apply(i, b)
            d = d1 + delta(k, b, a)
            moves_evaluated += 1
            if d <= 0 or rng.random() < exp(-d / t_now):
                apply(k, a)
                current += d
                moves_accepted += 1
            else:
                apply(i, a)

        if current < best:
            best = current
            best_assign = assign[:]

    stats = {
        "iterations_run": iterations_run,
        "moves_evaluated": moves_evaluated,
        "moves_accepted": moves_accepted,
        "greedy_cost": greedy_cost,
        "final_cost": best,
        "stopped_by": stopped_by,
    }
    return best_assign, best, stats


def _build_output(p: _Problem, assign: list[int]) -> OptimizerOutput:
    guests, tables = p.guests, p.tables
    assignments = {
        guests[i].guest_id: tables[assign[i]].table_id for i in range(p.n) if assign[i] >= 0
    }
    unseated_idx = [i for i in range(p.n) if assign[i] < 0]
    violations: list[dict[str, Any]] = []

    for i in range(p.n):
        j = assign[i]
        if j < 0:
            continue
        g, t = guests[i], tables[j]
        if g.needs_warm and not t.is_warm:
            violations.append({"type": "needs_warm", "guest_ids": [g.guest_id], "table_id": t.table_id})
        if t.near_draught:
            if g.away_from_draught:
                violations.append(
                    {"type": "away_from_draught", "guest_ids": [g.guest_id], "table_id": t.table_id}
                )
            elif g.age_group == "senior":
                violations.append(
                    {
                        "type": "away_from_draught",
                        "guest_ids": [g.guest_id],
                        "table_id": t.table_id,
                        "reason": "senior",
                    }
                )

    for j in range(p.m):
        wc_here = [i for i in range(p.n) if assign[i] == j and p.wc[i]]
        excess = len(wc_here) - p.slots[j]
        if excess > 0:
            for i in wc_here[-excess:]:
                violations.append(
                    {
                        "type": "wheelchair",
                        "guest_ids": [guests[i].guest_id],
                        "table_id": tables[j].table_id,
                    }
                )

    for a, b in p.apart_pairs:
        if assign[a] >= 0 and assign[a] == assign[b]:
            violations.append(
                {
                    "type": "keep_apart",
                    "guest_ids": [guests[a].guest_id, guests[b].guest_id],
                    "table_id": tables[assign[a]].table_id,
                }
            )
    for a, b in p.together_pairs:
        if assign[a] >= 0 and assign[b] >= 0 and assign[a] != assign[b]:
            violations.append(
                {
                    "type": "keep_together",
                    "guest_ids": [guests[a].guest_id, guests[b].guest_id],
                    "table_id": None,
                }
            )

    for i in unseated_idx:
        violations.append(
            {
                "type": "wheelchair" if p.wc[i] else "capacity",
                "guest_ids": [guests[i].guest_id],
                "table_id": None,
            }
        )

    unsatisfied: set[str] = {guests[i].guest_id for i in unseated_idx}
    for v in violations:
        for gid in v.get("guest_ids", ()):
            unsatisfied.add(gid)
    score = round(1.0 - len(unsatisfied) / p.n, 4)
    return OptimizerOutput(
        assignments=assignments,
        unseated=sorted(guests[i].guest_id for i in unseated_idx),
        violations=violations,
        score=float(score),
    )


def _to_index_assignment(p: _Problem, assignments: dict[str, str]) -> list[int]:
    tidx = {t.table_id: j for j, t in enumerate(p.tables)}
    return [tidx.get(assignments.get(g.guest_id, ""), UNSEATED) for g in p.guests]


def compute_cost(inp: OptimizerInput, assignments: dict[str, str]) -> int:
    """Total cost of an assignment under this module's weights (lower is better)."""
    p = _Problem(inp)
    return _full_cost(p, _to_index_assignment(p, assignments))


def greedy_assignments(inp: OptimizerInput) -> dict[str, str]:
    """The greedy starting solution, before simulated annealing."""
    p = _Problem(inp)
    assign = _greedy(p)
    return {
        p.guests[i].guest_id: p.tables[assign[i]].table_id for i in range(p.n) if assign[i] >= 0
    }


def optimize(inp: OptimizerInput) -> OptimizerOutput:
    """Seat guests via greedy construction + simulated annealing.

    A teammate may replace ONLY this file and MUST keep this exact signature.
    See the module docstring for the cost weights.
    """
    global LAST_RUN_STATS
    p = _Problem(inp)
    if p.n == 0:
        LAST_RUN_STATS = {
            "iterations_run": 0,
            "moves_evaluated": 0,
            "moves_accepted": 0,
            "greedy_cost": 0,
            "final_cost": 0,
            "stopped_by": "cap",
        }
        return OptimizerOutput(assignments={}, unseated=[], violations=[], score=1.0)
    assign = _greedy(p)
    if p.m > 0:
        assign, _, stats = _anneal(p, assign)
        LAST_RUN_STATS = stats
    else:
        cost = _full_cost(p, assign)
        LAST_RUN_STATS = {
            "iterations_run": 0,
            "moves_evaluated": 0,
            "moves_accepted": 0,
            "greedy_cost": cost,
            "final_cost": cost,
            "stopped_by": "cap",
        }
    return _build_output(p, assign)
