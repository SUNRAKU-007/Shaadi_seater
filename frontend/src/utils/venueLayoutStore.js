const LAYOUT_PREFIX = 'shaadi_venue_layout_v1_';

export const VENUE_OBJECT_TEMPLATES = {
  stage: { label: 'Stage & Mandap', width: 340, height: 78 },
  entrance: { label: 'Main Entrance', width: 170, height: 42 },
  exit: { label: 'Emergency Exit', width: 130, height: 38 },
  food: { label: 'Food Counters', width: 220, height: 64 },
  dj: { label: 'DJ Booth', width: 140, height: 68 },
  dance: { label: 'Dance Floor', width: 240, height: 150 },
  bar: { label: 'Mocktail Bar', width: 160, height: 54 },
  photo: { label: 'Photo Booth', width: 130, height: 68 },
};

export const DEFAULT_VENUE_OBJECTS = [
  {
    id: 'obj-stage',
    kind: 'stage',
    label: 'Stage & Mandap',
    x: 460,
    y: 72,
    width: 360,
    height: 78,
    rotation: 0,
  },
  {
    id: 'obj-dj',
    kind: 'dj',
    label: 'DJ Booth',
    x: 150,
    y: 120,
    width: 140,
    height: 64,
    rotation: 0,
  },
  {
    id: 'obj-dance',
    kind: 'dance',
    label: 'Dance Floor',
    x: 460,
    y: 196,
    width: 240,
    height: 110,
    rotation: 0,
  },
  {
    id: 'obj-food',
    kind: 'food',
    label: 'Food & Chaat Counter',
    x: 840,
    y: 390,
    width: 84,
    height: 240,
    rotation: 0,
  },
  {
    id: 'obj-entrance',
    kind: 'entrance',
    label: 'Main Entrance',
    x: 460,
    y: 690,
    width: 180,
    height: 42,
    rotation: 0,
  },
  {
    id: 'obj-exit',
    kind: 'exit',
    label: 'Exit',
    x: 840,
    y: 620,
    width: 110,
    height: 36,
    rotation: 0,
  },
];

export function generateDefaultTablePositions(tables) {
  const map = {};
  const cols = Math.max(2, Math.min(4, Math.ceil(Math.sqrt(tables.length || 1))));
  const startX = 240;
  const startY = 320;
  const stepX = 210;
  const stepY = 185;

  tables.forEach((t, idx) => {
    const id = t.id || t.table_id;
    const isVip = Boolean(t.isVip || t.is_warm);
    if (tables.length === 7) {
      const preset = [
        { x: 460, y: 318, shape: 'rect' },
        { x: 250, y: 430, shape: 'round' },
        { x: 670, y: 430, shape: 'round' },
        { x: 250, y: 580, shape: 'round' },
        { x: 670, y: 580, shape: 'round' },
        { x: 390, y: 580, shape: 'round' },
        { x: 530, y: 580, shape: 'round' },
      ][idx];
      if (preset) {
        map[id] = { x: preset.x, y: preset.y, shape: preset.shape, rotation: 0 };
        return;
      }
    }
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    map[id] = {
      x: startX + col * stepX,
      y: startY + row * stepY,
      shape: t.shape === 'banquet' || (isVip && idx === 0) ? 'rect' : 'round',
      rotation: 0,
    };
  });
  return map;
}

export function loadVenueLayout(eventKey, tables) {
  const key = `${LAYOUT_PREFIX}${eventKey || 'demo'}`;
  const defaults = {
    tables: generateDefaultTablePositions(tables),
    objects: DEFAULT_VENUE_OBJECTS,
    savedAt: null,
  };
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    const mergedTables = { ...defaults.tables };
    if (parsed && typeof parsed.tables === 'object') {
      for (const [tid, pos] of Object.entries(parsed.tables)) {
        if (pos && typeof pos.x === 'number' && typeof pos.y === 'number') {
          mergedTables[tid] = {
            x: pos.x,
            y: pos.y,
            shape: pos.shape === 'rect' ? 'rect' : 'round',
            rotation: Number(pos.rotation) || 0,
          };
        }
      }
    }
    return {
      tables: mergedTables,
      objects: Array.isArray(parsed?.objects) ? parsed.objects : defaults.objects,
      savedAt: parsed?.savedAt || null,
    };
  } catch {
    return defaults;
  }
}

export function saveVenueLayout(eventKey, layout) {
  const key = `${LAYOUT_PREFIX}${eventKey || 'demo'}`;
  const payload = {
    tables: layout.tables || {},
    objects: layout.objects || [],
    savedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
  return payload.savedAt;
}

export function validateImportedLayout(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid layout JSON file.');
  }
  const tables = {};
  if (raw.tables && typeof raw.tables === 'object') {
    for (const [id, pos] of Object.entries(raw.tables)) {
      if (pos && typeof pos.x === 'number' && typeof pos.y === 'number') {
        tables[id] = {
          x: pos.x,
          y: pos.y,
          shape: pos.shape === 'rect' ? 'rect' : 'round',
          rotation: Number(pos.rotation) || 0,
        };
      }
    }
  }
  const objects = Array.isArray(raw.objects)
    ? raw.objects
        .filter((o) => o && typeof o.x === 'number' && typeof o.y === 'number')
        .map((o, i) => ({
          id: String(o.id || `obj-imp-${i}`),
          kind: VENUE_OBJECT_TEMPLATES[o.kind] ? o.kind : 'food',
          label: String(o.label || 'Object'),
          x: o.x,
          y: o.y,
          width: Math.max(40, Number(o.width) || 140),
          height: Math.max(30, Number(o.height) || 60),
          rotation: Number(o.rotation) || 0,
        }))
    : [];
  return { tables, objects, savedAt: new Date().toISOString() };
}
