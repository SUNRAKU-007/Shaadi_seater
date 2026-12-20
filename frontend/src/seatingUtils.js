export const VIOLATION_LABELS = {
  needs_warm: 'Needs warm table',
  away_from_draught: 'Away from draught',
  keep_apart: 'Keep apart',
  keep_together: 'Keep together',
  wheelchair: 'Wheelchair space',
  capacity: 'Table capacity',
};

export function formatTimestamp(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function formatScorePercent(score) {
  if (typeof score !== 'number' || Number.isNaN(score)) return 0;
  return Math.round(score * 100);
}

export function formatMode(mode) {
  if (mode === 'minimal_change') return 'Minimal change';
  if (mode === 'full') return 'Full';
  return mode || '—';
}

export function describeGuestViolation(violation, guestId, guestMap) {
  const guestIds = Array.isArray(violation.guest_ids) ? violation.guest_ids : [];
  const otherNames = guestIds
    .filter((id) => id !== guestId)
    .map((id) => guestMap.get(id)?.name || id);
  const othersText = otherNames.length > 0 ? otherNames.join(', ') : 'another guest';

  switch (violation.type) {
    case 'needs_warm':
      return 'needs a warm table';
    case 'away_from_draught':
      return 'should be away from the draught';
    case 'keep_apart':
      return `keep apart from ${othersText}`;
    case 'keep_together':
      return `keep together with ${othersText}`;
    case 'wheelchair':
      return 'wheelchair space missing';
    case 'capacity':
      return 'table is over capacity';
    default:
      return violation.reason || violation.type || 'seating constraint violated';
  }
}

export function buildGuestViolationMap(violations, guestMap) {
  const map = new Map();
  if (!Array.isArray(violations)) return map;

  for (const v of violations) {
    const ids = Array.isArray(v.guest_ids) ? v.guest_ids : [];
    for (const gid of ids) {
      const msg = describeGuestViolation(v, gid, guestMap);
      if (!map.has(gid)) {
        map.set(gid, []);
      }
      const list = map.get(gid);
      if (!list.includes(msg)) {
        list.push(msg);
      }
    }
  }
  return map;
}

export function describeViolationSummary(violation, guestMap, tableMap) {
  const guestIds = Array.isArray(violation.guest_ids) ? violation.guest_ids : [];
  const names = guestIds.map((id) => guestMap.get(id)?.name || id);
  const tableName = violation.table_id
    ? tableMap.get(violation.table_id)?.name || violation.table_id
    : null;
  const atTable = tableName ? ` at ${tableName}` : '';

  switch (violation.type) {
    case 'needs_warm':
      return `${names.join(', ')} needs a warm table${atTable}`;
    case 'away_from_draught':
      return `${names.join(', ')} should be away from the draught${atTable}`;
    case 'keep_apart':
      return `${names.join(' and ')} should be kept apart${atTable}`;
    case 'keep_together':
      return `${names.join(' and ')} should be seated together`;
    case 'wheelchair':
      return `${names.join(', ')} needs wheelchair space${atTable}`;
    case 'capacity':
      return `${tableName || 'Table'} exceeds seat capacity${
        names.length > 0 ? ` (${names.join(', ')})` : ''
      }`;
    default:
      return violation.reason || `${names.join(', ')}${atTable}`;
  }
}

export function formatNothingToOptimize(err) {
  const missing = err?.details?.missing;
  if (Array.isArray(missing) && missing.length > 0) {
    const labels = missing.map((item) => {
      if (item === 'guests' || item === 'active_guests') return 'at least one active (non-declined) guest';
      if (item === 'tables') return 'at least one table';
      return String(item).replace(/_/g, ' ');
    });
    return `Nothing to optimize yet: please add ${labels.join(' and ')} first.`;
  }
  return err?.message || 'Nothing to optimize yet: add active guests and tables first.';
}

function escapeCsvCell(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildSeatingCsv({ arrangement, tables, guestMap, guestViolationMap }) {
  const rows = [['table', 'guest', 'household', 'notes']];
  const assignments = arrangement?.assignments || {};
  const byTable = new Map();

  for (const [guestId, tableId] of Object.entries(assignments)) {
    if (!byTable.has(tableId)) {
      byTable.set(tableId, []);
    }
    byTable.get(tableId).push(guestId);
  }

  const orderedTableIds = tables.map((t) => t.table_id);
  for (const tid of byTable.keys()) {
    if (!orderedTableIds.includes(tid)) {
      orderedTableIds.push(tid);
    }
  }

  const tableMap = new Map(tables.map((t) => [t.table_id, t]));

  function buildNotes(guest, guestId) {
    const parts = [];
    if (guest?.needs_warm) parts.push('warm');
    if (guest?.needs_wheelchair_space) parts.push('wheelchair');
    if (guest?.away_from_draught) parts.push('away from draught');
    if (guest?.age_group) parts.push(guest.age_group);
    const vList = guestViolationMap.get(guestId);
    if (vList && vList.length > 0) {
      parts.push(`Alert: ${vList.join('; ')}`);
    }
    return parts.join('; ');
  }

  for (const tableId of orderedTableIds) {
    const gIds = byTable.get(tableId) || [];
    const tableName = tableMap.get(tableId)?.name || tableId;
    const sortedIds = [...gIds].sort((a, b) =>
      (guestMap.get(a)?.name || a).localeCompare(guestMap.get(b)?.name || b)
    );
    for (const guestId of sortedIds) {
      const guest = guestMap.get(guestId);
      rows.push([
        tableName,
        guest?.name || guestId,
        guest?.household_id || '',
        buildNotes(guest, guestId),
      ]);
    }
  }

  const unseated = Array.isArray(arrangement?.unseated) ? arrangement.unseated : [];
  for (const guestId of unseated) {
    const guest = guestMap.get(guestId);
    rows.push([
      'Unseated',
      guest?.name || guestId,
      guest?.household_id || '',
      buildNotes(guest, guestId),
    ]);
  }

  return rows.map((row) => row.map(escapeCsvCell).join(',')).join('\n');
}
