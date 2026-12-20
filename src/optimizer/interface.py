"""Seating optimizer: greedy construction + repair + simulated annealing.

A teammate may replace ONLY this file with a different solver implementation,
but MUST keep this exact signature:

    def optimize(inp: OptimizerInput) -> OptimizerOutput

and the violation types: "needs_warm", "away_from_draught", "keep_apart",
"keep_together", "wheelchair", "capacity".

This is a heuristic solver (greedy construction + augmenting repair moves +
simulated annealing). It does NOT guarantee mathematically optimal solutions.

Hard constraints (NEVER violated in any intermediate or final assignment):
- Every active guest is assigned exactly once or explicitly unseated.
- No table exceeds its individual capacity (handles capacity == 0 and no tables).
- Wheelchair guests at each table never exceed that table's wheelchair_slots.
- keep_apart guest pairs never share a table.

Lexicographic objective priorities (computed dynamically per instance so a
lower-priority tier can NEVER outweigh a higher-priority tier):
1. Maximize seated guests (minimize unseated count) subject to hard constraints.
2. In minimal_change mode, minimize moves away from valid baseline assignments.
3. Minimize soft penalties (lower is better):
   - W_NEEDS_WARM (30): needs_warm guest at a table that is not is_warm.
   - W_AWAY_FROM_DRAUGHT (30): away_from_draught guest at a near_draught table.
   - W_SENIOR_DRAUGHT (20): senior guest (flag unset) at a near_draught table.
   - W_KEEP_TOGETHER (20): per keep_together pair not at the same table.
   - W_HOUSEHOLD_SPLIT (10): per extra table a household occupies.

Score semantics:
- ``score = round(1.0 - len(unsatisfied_guests) / len(guests), 4)``
  where ``unsatisfied_guests`` is the union of all unseated guest IDs and all
  guest IDs appearing in any reported violation (1.0 when there are no guests
  or all guests are satisfied).

Pure Python standard library; deterministic for a given input unless the
wall-clock safety stop is reached.
"""

from collections import deque
import math
import random
import time
from typing import Any

from src.models.arrangement import OptimizerInput, OptimizerOutput

# Soft-constraint weights (Tier 3)
W_KEEP_TOGETHER = 20
W_NEEDS_WARM = 30
W_AWAY_FROM_DRAUGHT = 30
W_SENIOR_DRAUGHT = 20
W_HOUSEHOLD_SPLIT = 10

SA_SEED = 12345
SA_MAX_ITERATIONS = 300_000
SA_TIME_LIMIT_SECONDS = 20.0
SA_START_TEMPERATURE = 50.0
SA_END_TEMPERATURE = 0.1
MAX_EXP_ARG = 700.0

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

        self.cap = [max(0, int(t.capacity)) for t in self.tables]
        self.slots = [max(0, int(t.wheelchair_slots)) for t in self.tables]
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
        self.together_sets = together_sets
        self.apart_pairs = sorted(apart_pairs)
        self.together_pairs = sorted(together_pairs)

        hh_ids = sorted({g.household_id for g in self.guests if g.household_id})
        hmap = {h: k for k, h in enumerate(hh_ids)}
        self.n_households = len(hh_ids)
        self.hh = [hmap[g.household_id] if g.household_id else -1 for g in self.guests]
        self.hh_members: list[list[int]] = [[] for _ in range(self.n_households)]
        for i, h in enumerate(self.hh):
            if h >= 0:
                self.hh_members[h].append(i)
        self.hh_has_together: list[bool] = [
            any(bool(self.together[i]) for i in members) for members in self.hh_members
        ]

        self.minimal = inp.mode == "minimal_change" and inp.baseline_arrangement is not None
        self.baseline: list[int | None] = [None] * n
        if self.minimal and inp.baseline_arrangement is not None:
            for gid, tid in inp.baseline_arrangement.assignments.items():
                i = gidx.get(gid)
                j = tidx.get(tid)
                if i is not None and j is not None and self.cap[j] > 0:
                    self.baseline[i] = j

        # Lexicographic weights: strictly dominate all lower tiers combined.
        # Tier 3 max (soft): warm + draught/senior + household_split + keep_together
        self.soft_upper = (
            n * (W_NEEDS_WARM + max(W_AWAY_FROM_DRAUGHT, W_SENIOR_DRAUGHT) + W_HOUSEHOLD_SPLIT)
            + len(self.together_pairs) * W_KEEP_TOGETHER
        )
        # Tier 2 (minimal_change baseline stability)
        self.w_baseline_move = (self.soft_upper + 1) if self.minimal else 0
        n_baseline = sum(1 for b in self.baseline if b is not None)
        self.baseline_upper = n_baseline * self.w_baseline_move
        # Tier 1 (maximize seated guests)
        self.w_unseated = self.baseline_upper + self.soft_upper + 1
        # Hard-constraint violation weight (only used by external compute_cost;
        # the solver itself never accepts any hard-constraint violation).
        self.w_hard_violation = (n + 1) * self.w_unseated + self.baseline_upper + self.soft_upper + 1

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
                    c += self.w_baseline_move
                row.append(c)
            self.static.append(row)
            self.static_un.append(
                self.w_unseated + (self.w_baseline_move if base is not None else 0)
            )


def _count_hard_violations(p: _Problem, assign: list[int]) -> int:
    """Count capacity, wheelchair_slots, and keep_apart violations in an assignment."""
    violations = 0
    seat = [0] * p.m
    wc_count = [0] * p.m
    for i, j in enumerate(assign):
        if j < 0:
            continue
        seat[j] += 1
        if p.wc[i]:
            wc_count[j] += 1
    for j in range(p.m):
        if seat[j] > p.cap[j]:
            violations += seat[j] - p.cap[j]
        if wc_count[j] > p.slots[j]:
            violations += wc_count[j] - p.slots[j]
    for a, b in p.apart_pairs:
        if assign[a] >= 0 and assign[a] == assign[b]:
            violations += 1
    return violations


def _full_cost(p: _Problem, assign: list[int]) -> int:
    """Recompute the total lexicographic cost from scratch."""
    cost = 0
    seat = [0] * p.m
    wc_count = [0] * p.m
    occupied: list[set[int]] = [set() for _ in range(p.n_households)]

    for i in range(p.n):
        j = assign[i]
        cost += p.static_un[i] if j < 0 else p.static[i][j]
        if j >= 0:
            seat[j] += 1
            if p.hh[i] >= 0:
                occupied[p.hh[i]].add(j)
            if p.wc[i]:
                wc_count[j] += 1

    for a, b in p.apart_pairs:
        if assign[a] >= 0 and assign[a] == assign[b]:
            cost += p.w_hard_violation
    for a, b in p.together_pairs:
        if assign[a] < 0 or assign[a] != assign[b]:
            cost += W_KEEP_TOGETHER
    for tables_used in occupied:
        cost += W_HOUSEHOLD_SPLIT * max(0, len(tables_used) - 1)
    for j in range(p.m):
        if seat[j] > p.cap[j]:
            cost += p.w_hard_violation * (seat[j] - p.cap[j])
        if wc_count[j] > p.slots[j]:
            cost += p.w_hard_violation * (wc_count[j] - p.slots[j])
    return cost


def _greedy(p: _Problem) -> list[int]:
    """Initial hard-feasible solution.

    In minimal_change mode, retains as many valid baseline assignments as
    possible first (prioritizing wheelchair users and constrained guests so
    shrunken capacities or new conflicts invalidate the fewest seats). Then
    places remaining guests greedily with capacity, wheelchair_slots, and
    keep_apart enforced strictly as hard rules.
    """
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
        # Keep baseline seats in priority order: wheelchair first, most keep_apart first.
        base_candidates = [i for i in range(p.n) if p.baseline[i] is not None]
        base_candidates.sort(
            key=lambda i: (0 if p.wc[i] else 1, -len(p.apart[i]), p.guests[i].guest_id)
        )
        for i in base_candidates:
            j = p.baseline[i]
            if j is not None and can_place(i, j):
                place(i, j)

    remaining = [i for i in range(p.n) if assign[i] < 0]
    hh_rem_members: dict[int, list[int]] = {}
    for i in remaining:
        h = p.hh[i]
        if h >= 0:
            hh_rem_members.setdefault(h, []).append(i)

    hh_group_key: dict[int, tuple[int, int, int, int, int, str]] = {}
    for h, mems in hh_rem_members.items():
        if p.hh_has_together[h]:
            hh_group_key[h] = (
                0 if any(p.wc[m] for m in mems) else 1,
                -max(len(p.apart[m]) for m in mems),
                0 if any(p.guests[m].needs_warm for m in mems) else 1,
                0 if any(p.guests[m].away_from_draught for m in mems) else 1,
                0,
                p.guests[mems[0]].household_id or "",
            )

    def _sort_key(i: int) -> tuple[Any, ...]:
        h = p.hh[i]
        if h in hh_group_key:
            return (
                hh_group_key[h],
                0 if p.wc[i] else 1,
                -len(p.apart[i]),
                0 if p.guests[i].needs_warm else 1,
                0 if p.guests[i].away_from_draught else 1,
                p.guests[i].guest_id,
            )
        return (
            (
                0 if p.wc[i] else 1,
                -len(p.apart[i]),
                0 if p.guests[i].needs_warm else 1,
                0 if p.guests[i].away_from_draught else 1,
                1,
                p.guests[i].household_id or "",
            ),
            0,
            0,
            0,
            0,
            p.guests[i].guest_id,
        )

    remaining.sort(key=_sort_key)
    for i in remaining:
        h = p.hh[i]
        valid_tables = [j for j in range(p.m) if can_place(i, j)]
        if not valid_tables:
            continue
        candidate_tables = valid_tables
        if h >= 0:
            mems = p.hh_members[h]
            if len(mems) > 1 and all(assign[m] < 0 for m in mems):
                needed = len(mems)
                fitting = [j for j in valid_tables if p.cap[j] - seat[j] >= needed]
                if fitting:
                    candidate_tables = fitting

        best_j = UNSEATED
        best_key: tuple[int, int, int, int] | None = None
        partners = p.together_sets[i]
        for j in candidate_tables:
            score = p.static[i][j]
            household_here = False
            for q in members[j]:
                if q in partners:
                    score -= W_KEEP_TOGETHER
                if h >= 0 and p.hh[q] == h:
                    household_here = True
            if household_here:
                score -= W_HOUSEHOLD_SPLIT
            # Prefer preserving wheelchair slots when seating non-wheelchair guests.
            wc_waste = 0 if p.wc[i] else (1 if p.slots[j] > wc_used[j] else 0)
            key = (score, wc_waste, -(p.cap[j] - seat[j]), j)
            if best_key is None or key < best_key:
                best_key = key
                best_j = j
        if best_j >= 0:
            place(i, best_j)
    return assign


class _State:
    """Mutable hard-feasible state supporting O(deg) deltas and safe rollbacks."""

    def __init__(self, p: _Problem, initial: list[int]) -> None:
        self.p = p
        n, m = p.n, p.m
        self.assign = list(initial)
        self.seat = [0] * m
        self.wc_count = [0] * m
        self.hcount = [[0] * m for _ in range(p.n_households)]
        self.hdistinct = [0] * p.n_households
        self.members: list[list[int]] = [[] for _ in range(m)]
        self.mpos = [-1] * n
        self.unseated: list[int] = []
        self.upos = [-1] * n
        seated_total = 0

        for i in range(n):
            j = self.assign[i]
            if j >= 0:
                self.seat[j] += 1
                seated_total += 1
                self.mpos[i] = len(self.members[j])
                self.members[j].append(i)
                if p.wc[i]:
                    self.wc_count[j] += 1
                h = p.hh[i]
                if h >= 0:
                    if self.hcount[h][j] == 0:
                        self.hdistinct[h] += 1
                    self.hcount[h][j] += 1
            else:
                self.upos[i] = len(self.unseated)
                self.unseated.append(i)
        self.free_seats = sum(p.cap) - seated_total
        self.cost = _full_cost(p, self.assign)

    def can_put(self, i: int, j: int) -> bool:
        """True iff guest i (not already at j) can legally sit at table j."""
        p = self.p
        if j < 0 or self.seat[j] >= p.cap[j]:
            return False
        if p.wc[i] and self.wc_count[j] >= p.slots[j]:
            return False
        assign = self.assign
        for q in p.apart[i]:
            if assign[q] == j:
                return False
        return True

    def can_swap(self, i: int, k: int) -> bool:
        """True iff swapping seated guests i (at a) and k (at b) stays hard-feasible."""
        a = self.assign[i]
        b = self.assign[k]
        if a < 0 or b < 0 or a == b:
            return False
        p = self.p
        wci = 1 if p.wc[i] else 0
        wck = 1 if p.wc[k] else 0
        if self.wc_count[a] - wci + wck > p.slots[a]:
            return False
        if self.wc_count[b] - wck + wci > p.slots[b]:
            return False
        assign = self.assign
        for q in p.apart[i]:
            if q != k and assign[q] == b:
                return False
        for q in p.apart[k]:
            if q != i and assign[q] == a:
                return False
        return True

    def delta(self, i: int, a: int, b: int) -> int:
        """Incremental cost change of moving guest i from table a to b."""
        p = self.p
        assign = self.assign
        d = (p.static[i][b] if b >= 0 else p.static_un[i]) - (
            p.static[i][a] if a >= 0 else p.static_un[i]
        )
        for q in p.apart[i]:
            tq = assign[q]
            if tq >= 0:
                if tq == a:
                    d -= p.w_hard_violation
                elif tq == b:
                    d += p.w_hard_violation
        for q in p.together[i]:
            tq = assign[q]
            split_before = a < 0 or tq != a
            split_after = b < 0 or tq != b
            if split_before != split_after:
                d += W_KEEP_TOGETHER if split_after else -W_KEEP_TOGETHER
        h = p.hh[i]
        if h >= 0:
            counts = self.hcount[h]
            old = self.hdistinct[h]
            new = old
            if a >= 0 and counts[a] == 1:
                new -= 1
            if b >= 0 and counts[b] == 0:
                new += 1
            if new != old:
                d += W_HOUSEHOLD_SPLIT * (max(0, new - 1) - max(0, old - 1))
        if a >= 0 and self.seat[a] > p.cap[a]:
            d -= p.w_hard_violation
        if b >= 0 and self.seat[b] >= p.cap[b]:
            d += p.w_hard_violation
        if p.wc[i]:
            if a >= 0 and self.wc_count[a] > p.slots[a]:
                d -= p.w_hard_violation
            if b >= 0 and self.wc_count[b] >= p.slots[b]:
                d += p.w_hard_violation
        return d

    def apply(self, i: int, b: int) -> None:
        """Move guest i to table b (or UNSEATED) and update auxiliary indices."""
        p = self.p
        a = self.assign[i]
        if a == b:
            return
        h = p.hh[i]
        if a >= 0:
            self.seat[a] -= 1
            self.free_seats += 1
            pos_m = self.mpos[i]
            last_m = self.members[a].pop()
            if last_m != i:
                self.members[a][pos_m] = last_m
                self.mpos[last_m] = pos_m
            self.mpos[i] = -1
            if p.wc[i]:
                self.wc_count[a] -= 1
            if h >= 0:
                self.hcount[h][a] -= 1
                if self.hcount[h][a] == 0:
                    self.hdistinct[h] -= 1
        else:
            pos = self.upos[i]
            last = self.unseated.pop()
            if last != i:
                self.unseated[pos] = last
                self.upos[last] = pos
            self.upos[i] = -1

        if b >= 0:
            self.seat[b] += 1
            self.free_seats -= 1
            self.mpos[i] = len(self.members[b])
            self.members[b].append(i)
            if p.wc[i]:
                self.wc_count[b] += 1
            if h >= 0:
                if self.hcount[h][b] == 0:
                    self.hdistinct[h] += 1
                self.hcount[h][b] += 1
        else:
            self.upos[i] = len(self.unseated)
            self.unseated.append(i)
        self.assign[i] = b

    def apply_checked_sequence(self, moves: list[tuple[int, int]]) -> tuple[bool, int, list[tuple[int, int]]]:
        """Apply a sequence of (guest_idx, target_table) moves and verify final hard feasibility.

        Returns (is_feasible, total_delta, rollback_history). Caller must call
        ``rollback(history)`` when not keeping the move (or when not feasible).
        """
        d = 0
        history: list[tuple[int, int]] = []
        affected_tables: set[int] = set()
        moved_guests: list[int] = []
        for g_idx, dst in moves:
            src = self.assign[g_idx]
            if src == dst:
                continue
            d += self.delta(g_idx, src, dst)
            self.apply(g_idx, dst)
            history.append((g_idx, src))
            moved_guests.append(g_idx)
            if src >= 0:
                affected_tables.add(src)
            if dst >= 0:
                affected_tables.add(dst)

        p = self.p
        for t in affected_tables:
            if self.seat[t] > p.cap[t] or self.wc_count[t] > p.slots[t]:
                return False, d, history
        assign = self.assign
        for g_idx in moved_guests:
            t = assign[g_idx]
            if t < 0:
                continue
            for q in p.apart[g_idx]:
                if assign[q] == t:
                    return False, d, history
        return True, d, history

    def rollback(self, history: list[tuple[int, int]]) -> None:
        for g_idx, old_t in reversed(history):
            self.apply(g_idx, old_t)


def _unlock_candidates(st: _State, guest_i: int, table_j: int) -> list[int]:
    """Seated guests at ``table_j`` whose removal makes ``guest_i`` fit at ``table_j``.

    Assumes ``table_j`` has capacity >= 1 and (if wheelchair needed) wheelchair_slots >= 1.
    Returns an empty list if removing any single guest is insufficient.
    """
    p = st.p
    if p.cap[table_j] <= 0:
        return []
    if p.wc[guest_i] and p.slots[table_j] <= 0:
        return []
    assign = st.assign
    blockers = [q for q in p.apart[guest_i] if assign[q] == table_j]
    if len(blockers) > 1:
        return []
    need_wc = p.wc[guest_i] and st.wc_count[table_j] >= p.slots[table_j]
    if len(blockers) == 1:
        v = blockers[0]
        if need_wc and not p.wc[v]:
            return []
        return [v]
    if need_wc:
        return [v for v in st.members[table_j] if p.wc[v]]
    return list(st.members[table_j])


def _repair_unseated(st: _State, max_chain_depth: int = 3) -> int:
    """Try to seat unseated guests via direct placement, 1-step relocates,
    multi-step augmenting chains, and multi-blocker vacates.

    Strictly preserves all hard constraints and prefers lowest lexicographic
    cost (fewest baseline moves in minimal_change mode, then soft preferences).
    Returns the number of newly seated guests.
    """
    p = st.p
    if not st.unseated or p.m == 0:
        return 0
    seated_now = 0
    made_progress = True

    while made_progress and st.unseated:
        made_progress = False
        # Process harder unseated guests first (wheelchair, most keep_apart conflicts)
        order = sorted(
            st.unseated,
            key=lambda i: (0 if p.wc[i] else 1, -len(p.apart[i]), p.guests[i].guest_id),
        )
        for u in order:
            if st.assign[u] >= 0:
                continue

            # 1. Direct feasible placement
            best_b = UNSEATED
            best_d = 0
            for b in range(p.m):
                if st.can_put(u, b):
                    d = st.delta(u, UNSEATED, b)
                    if best_b < 0 or d < best_d:
                        best_b = b
                        best_d = d
            if best_b >= 0:
                st.apply(u, best_b)
                st.cost += best_d
                seated_now += 1
                made_progress = True
                continue

            # 2. Single-guest relocate: move v from a -> b, seat u -> a
            best_moves: list[tuple[int, int]] | None = None
            best_reloc_d = 0
            for a in range(p.m):
                if st.seat[a] == 0:
                    continue
                cands = _unlock_candidates(st, u, a)
                if not cands:
                    continue
                # Prefer non-baseline candidates first for speed when ties occur
                for v in cands:
                    for b in range(p.m):
                        if b == a or not st.can_put(v, b):
                            continue
                        ok, d, hist = st.apply_checked_sequence([(v, b), (u, a)])
                        st.rollback(hist)
                        if ok and (best_moves is None or d < best_reloc_d):
                            best_reloc_d = d
                            best_moves = [(v, b), (u, a)]
            if best_moves is not None:
                ok, d, hist = st.apply_checked_sequence(best_moves)
                if ok:
                    st.cost += d
                    seated_now += 1
                    made_progress = True
                    continue
                st.rollback(hist)

            # 3. Multi-blocker vacate: if u has 2..4 keep_apart blockers at table a
            found_multi = False
            for a in range(p.m):
                if p.cap[a] <= 0 or (p.wc[u] and p.slots[a] <= 0):
                    continue
                blockers = [q for q in p.apart[u] if st.assign[q] == a]
                if not (2 <= len(blockers) <= 4):
                    continue
                if p.wc[u] and st.wc_count[a] - sum(1 for v in blockers if p.wc[v]) >= p.slots[a]:
                    continue
                moves: list[tuple[int, int]] = []
                hist_all: list[tuple[int, int]] = []
                possible = True
                for v in blockers:
                    target_b = UNSEATED
                    target_d = 0
                    for b in range(p.m):
                        if b != a and st.can_put(v, b):
                            dv = st.delta(v, a, b)
                            if target_b < 0 or dv < target_d:
                                target_b = b
                                target_d = dv
                    if target_b < 0:
                        possible = False
                        break
                    st.apply(v, target_b)
                    hist_all.append((v, a))
                    moves.append((v, target_b))
                can_seat_u = possible and st.can_put(u, a)
                st.rollback(hist_all)
                if can_seat_u:
                    moves.append((u, a))
                    ok, d, hist = st.apply_checked_sequence(moves)
                    if ok:
                        st.cost += d
                        seated_now += 1
                        made_progress = True
                        found_multi = True
                        break
                    st.rollback(hist)
            if found_multi:
                continue

            # 4. Multi-step augmenting chain BFS (up to max_chain_depth hops)
            chain_moves = _find_augmenting_chain(st, u, max_depth=max_chain_depth)
            if chain_moves is not None:
                ok, d, hist = st.apply_checked_sequence(chain_moves)
                if ok:
                    st.cost += d
                    seated_now += 1
                    made_progress = True
                else:
                    st.rollback(hist)

    return seated_now


def _find_augmenting_chain(
    st: _State, u: int, max_depth: int = 3, max_expansions: int = 1200
) -> list[tuple[int, int]] | None:
    """BFS for a short relocation chain ``u -> t0, v0 -> t1, ..., vk -> t_free``."""
    p = st.p
    if st.free_seats <= 0:
        return None
    # Queue entries: (guest_to_place, current_table_of_guest, path_moves, visited_tables)
    # path_moves are ordered from last hop backwards or forward; we apply movers then u.
    queue: deque[tuple[int, int, list[tuple[int, int]], frozenset[int]]] = deque()
    for t0 in range(p.m):
        if st.seat[t0] == 0:
            continue
        cands = _unlock_candidates(st, u, t0)
        if not cands:
            continue
        # Prioritize non-baseline guests to minimize disruption in minimal_change mode.
        if p.minimal:
            cands.sort(key=lambda g: (1 if p.baseline[g] is not None else 0, g))
        for v0 in cands[:6]:
            queue.append((v0, t0, [(u, t0)], frozenset((t0,))))

    expansions = 0
    while queue and expansions < max_expansions:
        expansions += 1
        mover, src_table, path, visited = queue.popleft()
        depth = len(path)
        # First check if mover can land directly at a table with a free seat.
        for dst in range(p.m):
            if dst in visited:
                continue
            if st.can_put(mover, dst):
                return list(reversed(path + [(mover, dst)]))
        if depth >= max_depth:
            continue
        for dst in range(p.m):
            if dst in visited or st.seat[dst] == 0:
                continue
            cands = _unlock_candidates(st, mover, dst)
            if not cands:
                continue
            if p.minimal:
                cands.sort(key=lambda g: (1 if p.baseline[g] is not None else 0, g))
            for nxt in cands[:3]:
                queue.append((nxt, dst, path + [(mover, dst)], visited | {dst}))
    return None


def _anneal(p: _Problem, initial: list[int]) -> tuple[list[int], int, dict[str, Any]]:
    """Simulated annealing with incremental cost and strict hard-constraint checks.

    Returns (best feasible assignment seen, its cost, run stats).
    """
    n, m = p.n, p.m
    hh, together = p.hh, p.together
    hh_members = p.hh_members
    n_households = p.n_households

    st = _State(p, initial)
    greedy_cost = st.cost

    # Deterministic repair pass right after greedy construction.
    repair_seated = _repair_unseated(st) if st.unseated else 0
    current = st.cost
    best = current
    best_assign = st.assign[:]

    rng = random.Random(SA_SEED)
    exp = math.exp
    temp = SA_START_TEMPERATURE
    alpha = (SA_END_TEMPERATURE / SA_START_TEMPERATURE) ** (1.0 / SA_MAX_ITERATIONS)
    started = time.monotonic()

    iterations_run = 0
    moves_evaluated = 0
    moves_accepted = 0
    stopped_by = "cap"

    def _accept(d: int, t_now: float) -> bool:
        if d <= 0:
            return True
        ratio = d / t_now
        if ratio > MAX_EXP_ARG:
            return False
        return rng.random() < exp(-ratio)

    for it in range(SA_MAX_ITERATIONS):
        if it and (it & 1023) == 0 and time.monotonic() - started > SA_TIME_LIMIT_SECONDS:
            stopped_by = "time"
            break
        iterations_run += 1
        t_now = temp
        temp *= alpha
        r = rng.random()

        if st.free_seats == 0:
            if st.unseated and r < 0.05:
                move = "r"
            elif r < 0.13:
                move = "e"
            elif r < 0.21:
                move = "f"
            else:
                move = "b"
        elif st.unseated:
            if r < 0.14:
                move = "c"
            elif r < 0.26:
                move = "r"
            elif r < 0.34:
                move = "e"
            elif r < 0.42:
                move = "f"
            elif r < 0.70:
                move = "a"
            else:
                move = "b"
        else:
            if r < 0.08:
                move = "e"
            elif r < 0.16:
                move = "f"
            elif r < 0.56:
                move = "a"
            else:
                move = "b"

        if move == "r":
            # (r) atomic repair move: relocate one guest v (a -> b) to seat unseated u -> a
            if not st.unseated or m < 2:
                continue
            u = st.unseated[rng.randrange(len(st.unseated))]
            a = rng.randrange(m)
            if st.seat[a] == 0:
                continue
            cands = _unlock_candidates(st, u, a)
            if not cands:
                continue
            v = cands[rng.randrange(len(cands))]
            b = rng.randrange(m)
            if b == a or not st.can_put(v, b):
                continue
            ok, d, history = st.apply_checked_sequence([(v, b), (u, a)])
            if not ok:
                st.rollback(history)
                continue
            moves_evaluated += 1
            if _accept(d, t_now):
                current += d
                st.cost = current
                moves_accepted += 1
                repair_seated += 1
            else:
                st.rollback(history)
        elif move == "e":
            # (e) household block swap: whole household at A <-> same-size block at B
            if n_households == 0 or m < 2:
                continue
            h1 = rng.randrange(n_households)
            if st.hdistinct[h1] != 1:
                continue
            mems1 = hh_members[h1]
            k = len(mems1)
            a = st.assign[mems1[0]]
            if a < 0 or st.hcount[h1][a] != k:
                continue
            b = rng.randrange(m)
            if b == a or st.seat[b] < k:
                continue
            # Choose either a same-size household wholly at B or k guests with no keep_together partners.
            # Allow choosing singles even when a same-size household is present so non-warm fillers
            # cannot get permanently trapped alongside a warm household.
            block_b: list[int] | None = None
            hh_opts: list[list[int]] = []
            seen_h: set[int] = set()
            for g_b in st.members[b]:
                hb = hh[g_b]
                if hb >= 0 and hb not in seen_h:
                    seen_h.add(hb)
                    if st.hdistinct[hb] == 1 and len(hh_members[hb]) == k and st.hcount[hb][b] == k:
                        hh_opts.append(hh_members[hb])
            if hh_opts and rng.random() < 0.5:
                block_b = hh_opts[rng.randrange(len(hh_opts))]
            if block_b is None:
                cands = [g_b for g_b in st.members[b] if not together[g_b]]
                if len(cands) >= k:
                    block_b = cands if len(cands) == k else rng.sample(cands, k)
                elif hh_opts:
                    block_b = hh_opts[rng.randrange(len(hh_opts))]
                else:
                    continue
            moves = [(u, b) for u in mems1] + [(v, a) for v in block_b]
            ok, d, history = st.apply_checked_sequence(moves)
            if not ok:
                st.rollback(history)
                continue
            moves_evaluated += 1
            if _accept(d, t_now):
                current += d
                st.cost = current
                moves_accepted += 1
            else:
                st.rollback(history)
        elif move == "f":
            # (f) household gather: swap outlying members of a split household into its target table
            if n_households == 0 or m < 2:
                continue
            h1 = rng.randrange(n_households)
            if st.hdistinct[h1] < 2:
                continue
            mems1 = hh_members[h1]
            counts_h1 = st.hcount[h1]
            target = -1
            target_cnt = 0
            for u in mems1:
                tu = st.assign[u]
                if tu >= 0 and counts_h1[tu] > target_cnt:
                    target = tu
                    target_cnt = counts_h1[tu]
            if target < 0:
                continue
            outliers = [u for u in mems1 if st.assign[u] >= 0 and st.assign[u] != target]
            if not outliers:
                continue
            cands = [
                v
                for v in st.members[target]
                if hh[v] != h1 and all(st.assign[q] != target for q in together[v])
            ]
            if not cands:
                continue
            swap_n = min(len(outliers), len(cands))
            chosen_outliers = outliers if len(outliers) == swap_n else outliers[:swap_n]
            chosen_cands = cands if len(cands) == swap_n else rng.sample(cands, swap_n)
            moves = []
            for u, v in zip(chosen_outliers, chosen_cands):
                src = st.assign[u]
                moves.append((u, target))
                moves.append((v, src))
            ok, d, history = st.apply_checked_sequence(moves)
            if not ok:
                st.rollback(history)
                continue
            moves_evaluated += 1
            if _accept(d, t_now):
                current += d
                st.cost = current
                moves_accepted += 1
            else:
                st.rollback(history)
        elif move == "c":
            # (c) seat an unseated guest at a legally compatible table with space
            i = st.unseated[rng.randrange(len(st.unseated))]
            b = rng.randrange(m)
            if not st.can_put(i, b):
                continue
            d = st.delta(i, UNSEATED, b)
            moves_evaluated += 1
            if _accept(d, t_now):
                st.apply(i, b)
                current += d
                st.cost = current
                moves_accepted += 1
        elif move == "a":
            # (a) move one guest to another legally compatible table with free capacity
            i = rng.randrange(n)
            a = st.assign[i]
            if a < 0:
                continue
            b = rng.randrange(m)
            if b == a or not st.can_put(i, b):
                continue
            d = st.delta(i, a, b)
            moves_evaluated += 1
            if _accept(d, t_now):
                st.apply(i, b)
                current += d
                st.cost = current
                moves_accepted += 1
        else:
            # (b) swap two guests at different tables (capacity, wheelchair, keep_apart checked)
            i = rng.randrange(n)
            k = rng.randrange(n)
            if not st.can_swap(i, k):
                continue
            a = st.assign[i]
            b = st.assign[k]
            d1 = st.delta(i, a, b)
            st.apply(i, b)
            d = d1 + st.delta(k, b, a)
            moves_evaluated += 1
            if _accept(d, t_now):
                st.apply(k, a)
                current += d
                st.cost = current
                moves_accepted += 1
            else:
                st.apply(i, a)

        if current < best:
            best = current
            best_assign = st.assign[:]

    # Final deterministic repair pass on the best solution if any guest remains unseated.
    if any(t < 0 for t in best_assign):
        final_st = _State(p, best_assign)
        extra = _repair_unseated(final_st)
        if extra > 0 and final_st.cost < best:
            repair_seated += extra
            best = final_st.cost
            best_assign = final_st.assign[:]

    hard_viols = _count_hard_violations(p, best_assign)
    baseline_moves = (
        sum(
            1
            for i, base in enumerate(p.baseline)
            if base is not None and best_assign[i] != base
        )
        if p.minimal
        else 0
    )
    stats = {
        "iterations_run": iterations_run,
        "moves_evaluated": moves_evaluated,
        "moves_accepted": moves_accepted,
        "greedy_cost": greedy_cost,
        "final_cost": best,
        "repair_seated": repair_seated,
        "unseated_count": sum(1 for t in best_assign if t < 0),
        "hard_violations": hard_viols,
        "baseline_moves": baseline_moves,
        "stopped_by": stopped_by,
    }
    return best_assign, best, stats


def _unseated_reason(
    p: _Problem,
    i: int,
    assign: list[int],
    seat: list[int],
    wc_used: list[int],
) -> tuple[str, str]:
    """Return an honest (violation_type, reason) for an unseated guest."""
    if p.m == 0:
        return "capacity", "no_tables"
    if sum(p.cap) == 0:
        return "capacity", "no_capacity"

    if p.wc[i]:
        if all(wc_used[j] >= p.slots[j] for j in range(p.m)):
            return "wheelchair", "insufficient_wheelchair_slots"
        tables_with_seat = [j for j in range(p.m) if seat[j] < p.cap[j]]
        if not tables_with_seat:
            return "capacity", "insufficient_capacity"
        if all(wc_used[j] >= p.slots[j] for j in tables_with_seat):
            return "wheelchair", "no_compatible_wheelchair_table"
        return "keep_apart", "keep_apart_conflict"

    tables_with_seat = [j for j in range(p.m) if seat[j] < p.cap[j]]
    if not tables_with_seat:
        return "capacity", "insufficient_capacity"
    if all(any(assign[q] == j for q in p.apart[i]) for j in tables_with_seat):
        return "keep_apart", "keep_apart_conflict"
    return "capacity", "insufficient_capacity"


def _build_output(p: _Problem, assign: list[int]) -> OptimizerOutput:
    guests, tables = p.guests, p.tables
    assignments = {
        guests[i].guest_id: tables[assign[i]].table_id for i in range(p.n) if assign[i] >= 0
    }
    unseated_idx = [i for i in range(p.n) if assign[i] < 0]
    violations: list[dict[str, Any]] = []

    seat = [0] * p.m
    wc_used = [0] * p.m
    for i, j in enumerate(assign):
        if j >= 0:
            seat[j] += 1
            if p.wc[i]:
                wc_used[j] += 1

    # Soft preference violations for seated guests
    for i in range(p.n):
        j = assign[i]
        if j < 0:
            continue
        g, t = guests[i], tables[j]
        if g.needs_warm and not t.is_warm:
            violations.append(
                {"type": "needs_warm", "guest_ids": [g.guest_id], "table_id": t.table_id}
            )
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

    # Report any table-level hard violations honestly (should always be empty).
    for j in range(p.m):
        if seat[j] > p.cap[j]:
            seated_here = [i for i in range(p.n) if assign[i] == j]
            for i in seated_here[p.cap[j] :]:
                violations.append(
                    {
                        "type": "capacity",
                        "guest_ids": [guests[i].guest_id],
                        "table_id": tables[j].table_id,
                    }
                )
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
        vtype, reason = _unseated_reason(p, i, assign, seat, wc_used)
        violations.append(
            {
                "type": vtype,
                "guest_ids": [guests[i].guest_id],
                "table_id": None,
                "reason": reason,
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
    """Total lexicographic cost of an assignment (lower is better)."""
    p = _Problem(inp)
    return _full_cost(p, _to_index_assignment(p, assignments))


def greedy_assignments(inp: OptimizerInput) -> dict[str, str]:
    """The greedy starting solution, before repair and simulated annealing."""
    p = _Problem(inp)
    assign = _greedy(p)
    return {
        p.guests[i].guest_id: p.tables[assign[i]].table_id for i in range(p.n) if assign[i] >= 0
    }


def optimize(inp: OptimizerInput) -> OptimizerOutput:
    """Seat guests via greedy construction + repair + simulated annealing.

    A teammate may replace ONLY this file and MUST keep this exact signature.
    Heuristic solver: does not guarantee mathematically optimal solutions.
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
            "repair_seated": 0,
            "unseated_count": 0,
            "hard_violations": 0,
            "baseline_moves": 0,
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
            "repair_seated": 0,
            "unseated_count": p.n,
            "hard_violations": 0,
            "baseline_moves": 0,
            "stopped_by": "cap",
        }
    return _build_output(p, assign)
