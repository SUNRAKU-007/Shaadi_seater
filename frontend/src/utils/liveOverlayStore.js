const META_PREFIX = 'shaadi_live_guest_meta_v1:';
const RULES_PREFIX = 'shaadi_live_rules_v1:';

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function getGuestMetaMap(eventId) {
  if (!eventId) return {};
  return readJson(`${META_PREFIX}${eventId}`, {});
}

export function saveGuestMeta(eventId, guestId, patch) {
  if (!eventId || !guestId) return {};
  const map = getGuestMetaMap(eventId);
  map[guestId] = { ...(map[guestId] || {}), ...patch };
  writeJson(`${META_PREFIX}${eventId}`, map);
  return map;
}

export function bulkSaveGuestMeta(eventId, entries) {
  if (!eventId || !entries) return {};
  const map = getGuestMetaMap(eventId);
  for (const [guestId, patch] of Object.entries(entries)) {
    if (!guestId) continue;
    map[guestId] = { ...(map[guestId] || {}), ...patch };
  }
  writeJson(`${META_PREFIX}${eventId}`, map);
  return map;
}

export function getLiveExtraRules(eventId) {
  if (!eventId) return [];
  const data = readJson(`${RULES_PREFIX}${eventId}`, []);
  return Array.isArray(data) ? data : [];
}

export function saveLiveExtraRules(eventId, rules) {
  if (!eventId) return;
  writeJson(`${RULES_PREFIX}${eventId}`, Array.isArray(rules) ? rules : []);
}

export function mergeLiveGuest(apiGuest, metaMap, assignmentMap = null, seatIndexMap = null) {
  const meta = metaMap?.[apiGuest.guest_id] || {};
  const tableId = assignmentMap ? assignmentMap[apiGuest.guest_id] || null : null;
  const seatIndex =
    seatIndexMap && seatIndexMap.has(apiGuest.guest_id)
      ? seatIndexMap.get(apiGuest.guest_id)
      : null;

  const accessNotes = [];
  if (apiGuest.needs_warm) accessNotes.push('Needs warm table');
  if (apiGuest.needs_wheelchair_space) accessNotes.push('Wheelchair space');
  if (apiGuest.away_from_draught) accessNotes.push('Away from draught');

  const mustSitWarmVip = Boolean(meta.mustSitWarmVip);
  const isVip = Boolean(meta.isVip || mustSitWarmVip);

  return {
    id: apiGuest.guest_id,
    guest_id: apiGuest.guest_id,
    name: apiGuest.name || apiGuest.guest_id,
    household: apiGuest.household_id || '',
    household_id: apiGuest.household_id || '',
    side: meta.side || 'mutual',
    relation: meta.relation || '',
    isVip,
    mustSitWarmVip,
    warmthPriority:
      typeof meta.warmthPriority === 'number'
        ? meta.warmthPriority
        : mustSitWarmVip
          ? 5
          : apiGuest.age_group === 'senior'
            ? 4
            : 3,
    dietary: apiGuest.age_group ? `Age: ${apiGuest.age_group}` : 'Standard',
    accessibility: accessNotes.join(' · ') || 'None noted',
    needs_warm: Boolean(apiGuest.needs_warm),
    needs_wheelchair_space: Boolean(apiGuest.needs_wheelchair_space),
    away_from_draught: Boolean(apiGuest.away_from_draught),
    age_group: apiGuest.age_group || 'adult',
    rsvp_status: apiGuest.rsvp_status || 'pending',
    tableId,
    seatIndex,
  };
}

export function mapLiveTablesToVisual(apiTables, assignments = {}) {
  if (!Array.isArray(apiTables) || apiTables.length === 0) return [];

  // Choose the first warm table (or first table overall) as the stage-front VIP banquet table
  const vipIndex = apiTables.findIndex((t) => t.is_warm);
  const chosenVipIdx = vipIndex >= 0 ? vipIndex : 0;

  const visualTables = apiTables.map((t, idx) => {
    const isVip = idx === chosenVipIdx;
    return {
      id: t.table_id,
      table_id: t.table_id,
      name: t.name || t.table_id,
      category: isVip ? 'VIP Family / Parents' : t.is_warm ? 'Warm Zone' : 'Banquet Table',
      isVip,
      isWarm: Boolean(t.is_warm),
      nearDraught: Boolean(t.near_draught),
      wheelchairSlots: Number(t.wheelchair_slots) || 0,
      capacity: Number(t.capacity) || 8,
      shape: isVip ? 'banquet' : 'round',
      proximityToStage: isVip ? 1 : idx + 2,
      neighbors: [],
    };
  });

  // Wire simple neighbor links by index order so "Keep Adjacent" evaluates meaningfully
  for (let i = 0; i < visualTables.length; i += 1) {
    const n = [];
    if (i > 0) n.push(visualTables[i - 1].id);
    if (i < visualTables.length - 1) n.push(visualTables[i + 1].id);
    visualTables[i].neighbors = n;
  }

  // Also ensure any table referenced in assignments that isn't in apiTables is represented
  const known = new Set(visualTables.map((t) => t.id));
  for (const tid of new Set(Object.values(assignments || {}))) {
    if (tid && !known.has(tid)) {
      visualTables.push({
        id: tid,
        table_id: tid,
        name: tid,
        category: 'Banquet Table',
        isVip: false,
        isWarm: false,
        nearDraught: false,
        wheelchairSlots: 0,
        capacity: 8,
        shape: 'round',
        proximityToStage: visualTables.length + 1,
        neighbors: [],
      });
    }
  }

  return visualTables;
}

export function buildSeatIndexMap(assignments = {}) {
  const perTableCount = new Map();
  const seatIndexMap = new Map();
  for (const [guestId, tableId] of Object.entries(assignments || {})) {
    const idx = perTableCount.get(tableId) || 0;
    seatIndexMap.set(guestId, idx);
    perTableCount.set(tableId, idx + 1);
  }
  return seatIndexMap;
}

export function mergeConflictsAndRules(apiConflicts = [], extraRules = []) {
  const fromApi = (Array.isArray(apiConflicts) ? apiConflicts : []).map((c) => ({
    id: `api::${c.guest_a}::${c.guest_b}`,
    source: 'api',
    guest_a: c.guest_a,
    guest_b: c.guest_b,
    type: c.type === 'keep_apart' ? 'separate' : 'same_table',
    guestIds: [c.guest_a, c.guest_b],
    note: 'Synced with Live API conflict',
  }));
  return [...fromApi, ...(Array.isArray(extraRules) ? extraRules : [])];
}
