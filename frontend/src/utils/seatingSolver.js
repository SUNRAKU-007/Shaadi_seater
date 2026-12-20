export const RULE_TYPES = {
  same_table: {
    label: 'Must Share Same Table',
    short: 'Same Table',
    tone: 'harmony',
  },
  adjacent: {
    label: 'Keep Adjacent / Nearby',
    short: 'Nearby',
    tone: 'nearby',
  },
  separate: {
    label: 'Separate (Avoid)',
    short: 'Separate',
    tone: 'conflict',
  },
};

export function getInitials(name) {
  const clean = (name || '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function getShortName(name) {
  const clean = (name || '').replace(/\s*\([^)]*\)\s*/g, '').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return clean || 'Guest';
  const first = parts[0];
  if (['Dr.', 'Dada', 'Dadi', 'Nana', 'Nani'].includes(first) && parts[1]) {
    return `${first} ${parts[1]}`;
  }
  return `${first} ${parts[parts.length - 1][0]}.`;
}

function areTablesAdjacent(tableMap, idA, idB) {
  if (!idA || !idB) return false;
  if (idA === idB) return true;
  const a = tableMap.get(idA);
  const b = tableMap.get(idB);
  if (!a || !b) return false;
  if (Array.isArray(a.neighbors) && a.neighbors.includes(idB)) return true;
  if (Array.isArray(b.neighbors) && b.neighbors.includes(idA)) return true;
  return Math.abs((a.proximityToStage || 0) - (b.proximityToStage || 0)) <= 1;
}

export function evaluatePlan(tables, guests, rules) {
  const tableMap = new Map(tables.map((t) => [t.id, t]));
  const guestMap = new Map(guests.map((g) => [g.id, g]));

  const guestsByTable = new Map(tables.map((t) => [t.id, []]));
  const unassignedGuests = [];

  for (const g of guests) {
    if (g.tableId && guestsByTable.has(g.tableId)) {
      guestsByTable.get(g.tableId).push(g);
    } else {
      unassignedGuests.push(g);
    }
  }

  const guestStatuses = new Map();
  for (const g of guests) {
    guestStatuses.set(g.id, {
      conflicts: [],
      harmonies: [],
      vipWarning: null,
    });
  }

  // Evaluate VIP Warm Family Table priority
  const vipPriorityGuests = guests.filter((g) => g.mustSitWarmVip);
  const vipTables = tables.filter((t) => t.isVip);
  const vipTableIds = new Set(vipTables.map((t) => t.id));
  let vipsSeatedTogetherCount = 0;

  if (vipPriorityGuests.length > 0) {
    const vipTableCounts = new Map();
    for (const g of vipPriorityGuests) {
      if (g.tableId && vipTableIds.has(g.tableId)) {
        vipsSeatedTogetherCount += 1;
        vipTableCounts.set(g.tableId, (vipTableCounts.get(g.tableId) || 0) + 1);
      } else {
        guestStatuses.get(g.id).vipWarning =
          'Marked "Must Sit Together (Warm Family Table)" but not seated at a VIP table near stage';
      }
    }
  }

  // Evaluate each relationship rule
  const ruleResults = rules.map((rule) => {
    const members = (rule.guestIds || []).map((id) => guestMap.get(id)).filter(Boolean);
    const seatedMembers = members.filter((m) => m.tableId && tableMap.has(m.tableId));

    if (members.length < 2) {
      return { rule, status: 'pending', message: 'Needs at least 2 guests' };
    }

    if (seatedMembers.length < members.length) {
      return {
        rule,
        status: 'pending',
        message: 'Waiting for all guests in this rule to be seated',
      };
    }

    const tableIds = seatedMembers.map((m) => m.tableId);
    const uniqueTables = new Set(tableIds);

    if (rule.type === 'same_table') {
      if (uniqueTables.size === 1) {
        const tName = tableMap.get(tableIds[0])?.name || tableIds[0];
        for (const m of seatedMembers) {
          guestStatuses.get(m.id).harmonies.push(
            rule.note || `Seated together at ${tName}`
          );
        }
        return { rule, status: 'satisfied', message: `All together at ${tName}` };
      }
      for (const m of seatedMembers) {
        const others = seatedMembers
          .filter((o) => o.id !== m.id && o.tableId !== m.tableId)
          .map((o) => o.name);
        guestStatuses.get(m.id).conflicts.push(
          `Should share a table with ${others.join(', ')}`
        );
      }
      return {
        rule,
        status: 'violated',
        message: `Split across ${uniqueTables.size} tables`,
      };
    }

    if (rule.type === 'adjacent') {
      let allNear = true;
      for (let i = 0; i < seatedMembers.length; i += 1) {
        for (let j = i + 1; j < seatedMembers.length; j += 1) {
          if (!areTablesAdjacent(tableMap, seatedMembers[i].tableId, seatedMembers[j].tableId)) {
            allNear = false;
          }
        }
      }
      if (allNear) {
        for (const m of seatedMembers) {
          guestStatuses.get(m.id).harmonies.push(rule.note || 'Seated nearby as requested');
        }
        return { rule, status: 'satisfied', message: 'Seated on same or adjacent tables' };
      }
      for (const m of seatedMembers) {
        guestStatuses.get(m.id).conflicts.push(
          rule.note || 'Requested to be at an adjacent table'
        );
      }
      return { rule, status: 'violated', message: 'Tables are too far apart' };
    }

    if (rule.type === 'separate') {
      const counts = new Map();
      for (const tid of tableIds) {
        counts.set(tid, (counts.get(tid) || 0) + 1);
      }
      const clashingTableIds = [...counts.entries()]
        .filter(([, count]) => count > 1)
        .map(([tid]) => tid);

      if (clashingTableIds.length === 0) {
        return { rule, status: 'satisfied', message: 'Kept at separate tables' };
      }
      for (const m of seatedMembers) {
        if (clashingTableIds.includes(m.tableId)) {
          const clashWith = seatedMembers
            .filter((o) => o.id !== m.id && o.tableId === m.tableId)
            .map((o) => o.name);
          guestStatuses.get(m.id).conflicts.push(
            `Avoid seating with ${clashWith.join(', ')}`
          );
        }
      }
      const tNames = clashingTableIds.map((tid) => tableMap.get(tid)?.name || tid).join(', ');
      return {
        rule,
        status: 'violated',
        message: `Clashing at ${tNames}`,
      };
    }

    return { rule, status: 'pending', message: '' };
  });

  // Compute per-table metrics including Warmth / Comfort Score
  const tableMetrics = new Map();
  let tablesFilled = 0;

  for (const table of tables) {
    const seated = guestsByTable.get(table.id) || [];
    if (seated.length > 0) tablesFilled += 1;

    const conflictsAtTable = seated.reduce(
      (sum, g) => sum + (guestStatuses.get(g.id)?.conflicts.length || 0),
      0
    );
    const harmoniesAtTable = seated.reduce(
      (sum, g) => sum + (guestStatuses.get(g.id)?.harmonies.length || 0),
      0
    );

    let warmthScore = 72;
    if (seated.length === 0) {
      warmthScore = 0;
    } else {
      // Shared households, relation affinity, and side cohesion boost warmth
      const relationCounts = new Map();
      const sideCounts = new Map();
      const householdCounts = new Map();
      let vipCount = 0;

      for (const g of seated) {
        relationCounts.set(g.relation, (relationCounts.get(g.relation) || 0) + 1);
        sideCounts.set(g.side, (sideCounts.get(g.side) || 0) + 1);
        if (g.household) {
          householdCounts.set(g.household, (householdCounts.get(g.household) || 0) + 1);
        }
        if (g.isVip || g.mustSitWarmVip) vipCount += 1;
      }

      const maxSideShare = Math.max(...sideCounts.values()) / seated.length;
      const sharedHouseholds = [...householdCounts.values()].filter((c) => c >= 2).length;
      const hasBothParents =
        seated.some((g) => g.side === 'bride' && g.relation === 'Parents') &&
        seated.some((g) => g.side === 'groom' && g.relation === 'Parents');

      warmthScore = 62;
      if (table.isVip && hasBothParents) warmthScore += 22;
      else if (maxSideShare >= 0.75) warmthScore += 14;
      else if (seated.every((g) => g.relation === 'Close Friends' || g.relation === 'Cousins')) {
        warmthScore += 14;
      } else {
        warmthScore += 8;
      }

      warmthScore += Math.min(12, sharedHouseholds * 4);
      warmthScore += Math.min(10, harmoniesAtTable * 3);
      if (table.isWarm && vipCount > 0) warmthScore += 6;
      warmthScore -= conflictsAtTable * 18;
      if (seated.length > table.capacity) warmthScore -= 25;

      warmthScore = Math.max(15, Math.min(100, Math.round(warmthScore)));
    }

    // Dynamic category hint if table is non-VIP
    let dynamicCategory = table.category;
    if (!table.isVip && seated.length > 0) {
      const brideCount = seated.filter((g) => g.side === 'bride').length;
      const groomCount = seated.filter((g) => g.side === 'groom').length;
      const friendsCount = seated.filter((g) => g.relation === 'Close Friends').length;
      if (friendsCount / seated.length >= 0.65) dynamicCategory = 'Friends';
      else if (brideCount / seated.length >= 0.75) dynamicCategory = "Bride's Relatives";
      else if (groomCount / seated.length >= 0.75) dynamicCategory = "Groom's Relatives";
      else dynamicCategory = 'Mixed / Mutual';
    }

    tableMetrics.set(table.id, {
      seated,
      occupancy: seated.length,
      capacity: table.capacity,
      overCapacity: seated.length > table.capacity,
      warmthScore,
      conflictCount: conflictsAtTable,
      harmonyCount: harmoniesAtTable,
      category: dynamicCategory,
    });
  }

  const violatedRules = ruleResults.filter((r) => r.status === 'violated');
  const satisfiedRules = ruleResults.filter((r) => r.status === 'satisfied');
  const vipWarningsCount = guests.filter((g) => guestStatuses.get(g.id)?.vipWarning).length;

  const kpis = {
    totalGuests: guests.length,
    seatedCount: guests.length - unassignedGuests.length,
    unassignedCount: unassignedGuests.length,
    tablesFilled,
    totalTables: tables.length,
    vipsTogetherPct:
      vipPriorityGuests.length === 0
        ? 100
        : Math.round((vipsSeatedTogetherCount / vipPriorityGuests.length) * 100),
    conflictCount: violatedRules.length + vipWarningsCount,
    rulesSatisfiedCount: satisfiedRules.length,
    totalRules: rules.length,
  };

  return {
    kpis,
    tableMetrics,
    guestStatuses,
    ruleResults,
    unassignedGuests,
  };
}

export function moveOrSwapGuest(guests, tables, sourceGuestId, targetTableId, targetSeatIndex = null) {
  const source = guests.find((g) => g.id === sourceGuestId);
  if (!source) return guests;

  // Unassign guest
  if (!targetTableId) {
    return guests.map((g) =>
      g.id === sourceGuestId ? { ...g, tableId: null, seatIndex: null } : g
    );
  }

  const targetTable = tables.find((t) => t.id === targetTableId);
  if (!targetTable) return guests;

  // Check if a specific seat was targeted
  if (targetSeatIndex !== null && targetSeatIndex !== undefined) {
    const occupant = guests.find(
      (g) => g.tableId === targetTableId && g.seatIndex === targetSeatIndex && g.id !== sourceGuestId
    );
    if (occupant) {
      // Swap seats between source and occupant
      return guests.map((g) => {
        if (g.id === sourceGuestId) {
          return { ...g, tableId: targetTableId, seatIndex: targetSeatIndex };
        }
        if (g.id === occupant.id) {
          return { ...g, tableId: source.tableId, seatIndex: source.seatIndex };
        }
        return g;
      });
    }
    return guests.map((g) =>
      g.id === sourceGuestId ? { ...g, tableId: targetTableId, seatIndex: targetSeatIndex } : g
    );
  }

  // Dropped on table card generally -> pick first open seat
  if (source.tableId === targetTableId) return guests;

  const usedSeats = new Set(
    guests
      .filter((g) => g.tableId === targetTableId && g.seatIndex !== null)
      .map((g) => g.seatIndex)
  );

  let nextSeat = null;
  for (let i = 0; i < targetTable.capacity; i += 1) {
    if (!usedSeats.has(i)) {
      nextSeat = i;
      break;
    }
  }

  if (nextSeat === null) {
    // Table is full; place at overflow index so user sees warning, or return unchanged
    return guests;
  }

  return guests.map((g) =>
    g.id === sourceGuestId ? { ...g, tableId: targetTableId, seatIndex: nextSeat } : g
  );
}

/**
 * Lightweight solver prioritizing:
 * 1) Bride & Groom parents + "Must Sit Together (Warm Family Table)" VIPs on VIP table(s) near stage
 * 2) "Must Share Same Table" rules
 * 3) Avoiding "Separate" conflicts & honoring "Keep Adjacent"
 * 4) Grouping remaining guests by side and relationship
 */
export function autoArrangeSeats(tables, guests, rules) {
  const orderedTables = [...tables].sort(
    (a, b) => (a.proximityToStage || 99) - (b.proximityToStage || 99)
  );
  const tableSeats = new Map(orderedTables.map((t) => [t.id, []]));
  const placed = new Map(); // guestId -> tableId

  const separatePairs = [];
  const sameTableGroups = [];
  const adjacentPairs = [];

  for (const r of rules) {
    const ids = r.guestIds || [];
    if (ids.length < 2) continue;
    if (r.type === 'separate') {
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          separatePairs.push([ids[i], ids[j]]);
        }
      }
    } else if (r.type === 'same_table') {
      sameTableGroups.push([...ids]);
    } else if (r.type === 'adjacent') {
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          adjacentPairs.push([ids[i], ids[j]]);
        }
      }
    }
  }

  function hasSeparateConflict(guestIds, tableId) {
    const existing = tableSeats.get(tableId) || [];
    const candidateSet = new Set(guestIds);
    for (const [a, b] of separatePairs) {
      if ((candidateSet.has(a) && existing.includes(b)) || (candidateSet.has(b) && existing.includes(a))) {
        return true;
      }
      if (candidateSet.has(a) && candidateSet.has(b)) {
        return true;
      }
    }
    return false;
  }

  function placeGuest(guestId, tableId) {
    if (placed.has(guestId)) return true;
    const table = orderedTables.find((t) => t.id === tableId);
    const seats = tableSeats.get(tableId);
    if (!table || !seats || seats.length >= table.capacity) return false;
    seats.push(guestId);
    placed.set(guestId, tableId);
    return true;
  }

  const guestMap = new Map(guests.map((g) => [g.id, g]));

  // Priority 1: Bride & Groom parents + Must Sit Together VIPs on VIP / closest warm tables
  const vipPriority = guests
    .filter((g) => g.mustSitWarmVip || g.relation === 'Parents')
    .sort((a, b) => (b.warmthPriority || 0) - (a.warmthPriority || 0));

  const vipPreferredTables = [
    ...orderedTables.filter((t) => t.isVip),
    ...orderedTables.filter((t) => !t.isVip && t.isWarm),
    ...orderedTables.filter((t) => !t.isVip && !t.isWarm),
  ];

  for (const g of vipPriority) {
    if (placed.has(g.id)) continue;
    for (const t of vipPreferredTables) {
      const seats = tableSeats.get(t.id);
      if (seats.length < t.capacity && !hasSeparateConflict([g.id], t.id)) {
        placeGuest(g.id, t.id);
        break;
      }
    }
  }

  // Priority 2: "Must Share Same Table" groups
  for (const group of sameTableGroups) {
    const validIds = group.filter((id) => guestMap.has(id));
    const alreadySeated = validIds.find((id) => placed.has(id));
    const unplaced = validIds.filter((id) => !placed.has(id));
    if (unplaced.length === 0) continue;

    if (alreadySeated) {
      const targetTid = placed.get(alreadySeated);
      const targetTable = orderedTables.find((t) => t.id === targetTid);
      const seats = tableSeats.get(targetTid);
      if (
        targetTable &&
        seats.length + unplaced.length <= targetTable.capacity &&
        !hasSeparateConflict(unplaced, targetTid)
      ) {
        unplaced.forEach((id) => placeGuest(id, targetTid));
        continue;
      }
    }

    // Pick best fitting non-VIP table (or VIP if group includes VIPs)
    const needsVip = validIds.some((id) => guestMap.get(id)?.mustSitWarmVip);
    const candidateTables = orderedTables.filter((t) => (needsVip ? true : !t.isVip));
    const chosen =
      candidateTables.find(
        (t) =>
          tableSeats.get(t.id).length + unplaced.length <= t.capacity &&
          !hasSeparateConflict(unplaced, t.id)
      ) ||
      orderedTables.find(
        (t) =>
          tableSeats.get(t.id).length + unplaced.length <= t.capacity &&
          !hasSeparateConflict(unplaced, t.id)
      );

    if (chosen) {
      unplaced.forEach((id) => placeGuest(id, chosen.id));
    }
  }

  // Priority 3 & 4: Group remaining guests by household, then side & relation, honoring adjacent & avoiding separate
  const remaining = guests
    .filter((g) => !placed.has(g.id))
    .sort((a, b) => {
      if ((b.warmthPriority || 0) !== (a.warmthPriority || 0)) {
        return (b.warmthPriority || 0) - (a.warmthPriority || 0);
      }
      if (a.side !== b.side) return a.side.localeCompare(b.side);
      if (a.relation !== b.relation) return a.relation.localeCompare(b.relation);
      return (a.household || '').localeCompare(b.household || '');
    });

  const tableMap = new Map(orderedTables.map((t) => [t.id, t]));

  for (const g of remaining) {
    if (placed.has(g.id)) continue;

    let bestTableId = null;
    let bestScore = -Infinity;

    for (const t of orderedTables) {
      const seats = tableSeats.get(t.id);
      if (seats.length >= t.capacity) continue;
      if (hasSeparateConflict([g.id], t.id)) continue;

      let score = 0;
      const seatedGuests = seats.map((id) => guestMap.get(id)).filter(Boolean);

      // Avoid putting non-VIP guests on the dedicated VIP table unless needed
      if (t.isVip && !g.mustSitWarmVip) score -= 40;
      if (!t.isVip && g.isVip && t.isWarm) score += 15;

      // Category & side affinity
      if (g.relation === 'Close Friends' && t.category === 'Friends') score += 28;
      if (g.side === 'bride' && t.category.includes('Bride')) score += 22;
      if (g.side === 'groom' && t.category.includes('Groom')) score += 22;
      if (g.side === 'mutual' && (t.category.includes('Mixed') || t.category === 'Friends')) {
        score += 20;
      }

      // Physical & accessibility preference alignment (Warm, Wheelchair, No draught)
      if (g.needs_warm && t.isWarm) score += 24;
      if (g.needs_warm && t.isWarm === false) score -= 14;
      if (g.away_from_draught && t.nearDraught) score -= 22;
      if (g.needs_wheelchair_space) {
        const usedWheelchair = seatedGuests.filter((o) => o.needs_wheelchair_space).length;
        if ((t.wheelchairSlots || 0) > usedWheelchair) score += 26;
        else if (typeof t.wheelchairSlots === 'number') score -= 24;
      }

      // Household & relation matching with already seated guests
      for (const other of seatedGuests) {
        if (g.household && other.household === g.household) score += 25;
        if (other.relation === g.relation) score += 8;
        if (other.side === g.side) score += 5;
      }

      // Adjacent rule bonus
      for (const [a, b] of adjacentPairs) {
        const partnerId = a === g.id ? b : b === g.id ? a : null;
        if (partnerId && placed.has(partnerId)) {
          if (areTablesAdjacent(tableMap, t.id, placed.get(partnerId))) {
            score += 30;
          }
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestTableId = t.id;
      }
    }

    if (bestTableId) {
      placeGuest(g.id, bestTableId);
    }
  }

  // Return updated guests array with deterministic seat indices
  return guests.map((g) => {
    const tid = placed.get(g.id) || null;
    if (!tid) return { ...g, tableId: null, seatIndex: null };
    const seatIndex = tableSeats.get(tid).indexOf(g.id);
    return { ...g, tableId: tid, seatIndex };
  });
}
