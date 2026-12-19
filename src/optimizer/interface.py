from collections import defaultdict
from typing import Any

from src.models.arrangement import OptimizerInput, OptimizerOutput
from src.models.guest import GuestResponse
from src.models.table import TableResponse


def optimize(inp: OptimizerInput) -> OptimizerOutput:
    """Deterministic greedy seating optimizer stub.

    A teammate will replace ONLY this file with the real solver implementation
    and MUST keep this exact signature:
        def optimize(inp: OptimizerInput) -> OptimizerOutput
    """
    guests_by_id: dict[str, GuestResponse] = {g.guest_id: g for g in inp.guests}
    tables_by_id: dict[str, TableResponse] = {t.table_id: t for t in inp.tables}

    if not inp.guests:
        return OptimizerOutput(assignments={}, unseated=[], violations=[], score=1.0)

    keep_apart: dict[str, set[str]] = defaultdict(set)
    keep_together: dict[str, set[str]] = defaultdict(set)
    for c in inp.conflicts:
        if c.guest_a not in guests_by_id or c.guest_b not in guests_by_id:
            continue
        if c.type == "keep_apart":
            keep_apart[c.guest_a].add(c.guest_b)
            keep_apart[c.guest_b].add(c.guest_a)
        elif c.type == "keep_together":
            keep_together[c.guest_a].add(c.guest_b)
            keep_together[c.guest_b].add(c.guest_a)

    # Track per-table occupancy deterministically
    seated_at: dict[str, list[str]] = {t.table_id: [] for t in sorted(inp.tables, key=lambda x: x.table_id)}
    wheelchair_used: dict[str, int] = {t.table_id: 0 for t in inp.tables}
    assignments: dict[str, str] = {}

    def _has_keep_apart_conflict(guest_id: str, table_id: str) -> bool:
        return any(other in keep_apart[guest_id] for other in seated_at[table_id])

    def _can_place(guest: GuestResponse, table: TableResponse) -> bool:
        if len(seated_at[table.table_id]) >= table.capacity:
            return False
        if guest.needs_wheelchair_space and wheelchair_used[table.table_id] >= table.wheelchair_slots:
            return False
        if _has_keep_apart_conflict(guest.guest_id, table.table_id):
            return False
        return True

    def _place(guest: GuestResponse, table_id: str) -> None:
        assignments[guest.guest_id] = table_id
        seated_at[table_id].append(guest.guest_id)
        if guest.needs_wheelchair_space:
            wheelchair_used[table_id] += 1

    # 1. In minimal_change mode, retain every baseline assignment that is still valid
    if inp.mode == "minimal_change" and inp.baseline_arrangement is not None:
        for guest_id in sorted(inp.baseline_arrangement.assignments.keys()):
            table_id = inp.baseline_arrangement.assignments[guest_id]
            guest = guests_by_id.get(guest_id)
            table = tables_by_id.get(table_id)
            if guest is None or table is None:
                continue
            if _can_place(guest, table):
                _place(guest, table_id)

    # 2. Place remaining guests deterministically:
    #    wheelchair -> keep_apart -> needs_warm -> away_from_draught -> household/id
    remaining = [g for g in inp.guests if g.guest_id not in assignments]
    remaining.sort(
        key=lambda g: (
            0 if g.needs_wheelchair_space else 1,
            -len(keep_apart[g.guest_id]),
            0 if g.needs_warm else 1,
            0 if g.away_from_draught else 1,
            g.household_id or "",
            g.guest_id,
        )
    )

    sorted_tables = sorted(inp.tables, key=lambda t: t.table_id)
    unseated: list[str] = []

    def _table_score(guest: GuestResponse, table: TableResponse) -> tuple[int, int, str]:
        score = 0
        if guest.needs_warm and table.is_warm:
            score += 20
        elif guest.needs_warm and not table.is_warm:
            score -= 10
        if guest.away_from_draught and table.near_draught:
            score -= 15
        elif guest.away_from_draught and not table.near_draught:
            score += 10
        # Soft pull toward keep_together partners already at this table
        for other in seated_at[table.table_id]:
            if other in keep_together[guest.guest_id]:
                score += 25
            if guest.household_id and guests_by_id[other].household_id == guest.household_id:
                score += 12
        # Prefer tables with more open seats to balance when tied
        remaining_seats = table.capacity - len(seated_at[table.table_id])
        return (-score, -remaining_seats, table.table_id)

    for guest in remaining:
        candidates = [t for t in sorted_tables if _can_place(guest, t)]
        if candidates:
            best = min(candidates, key=lambda t: _table_score(guest, t))
            _place(guest, best.table_id)
        else:
            unseated.append(guest.guest_id)

    # 3. Record violations for any unmet preferences or rules
    violations: list[dict[str, Any]] = []
    for guest_id in sorted(assignments.keys()):
        guest = guests_by_id[guest_id]
        table = tables_by_id[assignments[guest_id]]
        if guest.needs_warm and not table.is_warm:
            violations.append(
                {
                    "type": "needs_warm",
                    "guest_ids": [guest_id],
                    "table_id": table.table_id,
                }
            )
        if guest.away_from_draught and table.near_draught:
            violations.append(
                {
                    "type": "away_from_draught",
                    "guest_ids": [guest_id],
                    "table_id": table.table_id,
                }
            )

    seen_pairs: set[tuple[str, str]] = set()
    for c in inp.conflicts:
        if c.guest_a not in assignments or c.guest_b not in assignments:
            continue
        pair = (min(c.guest_a, c.guest_b), max(c.guest_a, c.guest_b))
        if pair in seen_pairs:
            continue
        seen_pairs.add(pair)
        same_table = assignments[c.guest_a] == assignments[c.guest_b]
        if c.type == "keep_apart" and same_table:
            violations.append(
                {
                    "type": "keep_apart",
                    "guest_ids": [pair[0], pair[1]],
                    "table_id": assignments[c.guest_a],
                }
            )
        elif c.type == "keep_together" and not same_table:
            violations.append(
                {
                    "type": "keep_together",
                    "guest_ids": [pair[0], pair[1]],
                    "table_id": None,
                }
            )

    for guest_id in unseated:
        guest = guests_by_id[guest_id]
        v_type = "wheelchair" if guest.needs_wheelchair_space else "capacity"
        violations.append(
            {
                "type": v_type,
                "guest_ids": [guest_id],
                "table_id": None,
            }
        )

    score = max(0.0, 1.0 - 0.05 * len(violations) - 0.2 * len(unseated) / len(inp.guests))
    score = round(score, 4)

    return OptimizerOutput(
        assignments=assignments,
        unseated=sorted(unseated),
        violations=violations,
        score=score,
    )
