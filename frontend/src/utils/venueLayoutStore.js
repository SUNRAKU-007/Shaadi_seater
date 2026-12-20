const LAYOUT_PREFIX = 'shaadi_venue_layout_v1_';

export const DEFAULT_VENUE_OBJECTS = [
  {
    id: 'obj-stage',
    kind: 'stage',
    label: 'Stage & Mandap',
    x: 420,
    y: 70,
    width: 340,
    height: 74,
    rotation: 0,
  },
  {
    id: 'obj-entrance',
    kind: 'entrance',
    label: 'Main Entrance',
    x: 420,
    y: 660,
    width: 180,
    height: 44,
    rotation: 0,
  },
  {
    id: 'obj-food',
    kind: 'food',
    label: 'Food & Chaat Counter',
    x: 880,
    y: 360,
    width: 96,
    height: 220,
    rotation: 0,
  },
];

export const VENUE_OBJECT_TEMPLATES = {
  stage: { label: 'Stage & Mandap', width: 320, height: 74 },
  dance: { label: 'Dance Floor', width: 220, height: 150 },
  food: { label: 'Food Stalls', width: 200, height: 64 },
  bar: { label: 'Mocktail Bar', width: 150, height: 56 },
  entrance: { label: 'Entrance', width: 160, height: 42 },
  photo: { label: 'Photo Booth', width: 130, height: 70 },
};

export function generateDefaultTablePositions(tables) {
  const map = {};
  const cols = Math.max(2, Math.min(4, Math.ceil(Math.sqrt(tables.length || 1))));
  const startX = 240;
  const startY = 230;
  const stepX = 210;
  const stepY = 185;

  tables.forEach((t, idx) => {
    const id = t.id || t.table_id;
    const isVip = Boolean(t.isVip || t.is_warm);
    if (tables.length === 7 && id === 't-vip-1') {
      map[id] = { x: 420, y: 205, shape: 'rect', rotation: 0 };
      return;
    }
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const colOffset =
      tables.length === 7 && idx > 0
        ? [
            { x: 240, y: 345 },
            { x: 600, y: 345 },
            { x: 240, y: 505 },
            { x: 600, y: 505 },
            { x: 345, y: 565 },
            { x: 495, y: 565 },
          ][idx - 1]
        : null;

    if (colOffset) {
      map[id] = {
        x: colOffset.x,
        y: colOffset.y,
        shape: t.shape === 'banquet' ? 'rect' : 'round',
        rotation: 0,
      };
    } else {
      map[id] = {
        x: startX + col * stepX,
        y: startY + row * stepY,
        shape: t.shape === 'banquet' || (isVip && idx === 0) ? 'rect' : 'round',
        rotation: 0,
      };
    }
  });
  return map;
}

export function loadVenueLayout(eventKey, tables) {
  const key = `${LAYOUT_PREFIX}${eventKey || 'demo'}`;
  const defaults = {
    tables: generateDefaultTablePositions(tables),
    objects: DEFAULT_VENUE_OBJECTS,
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
    };
  } catch {
    return defaults;
  }
}

export function saveVenueLayout(eventKey, layout) {
  const key = `${LAYOUT_PREFIX}${eventKey || 'demo'}`;
  try {
    localStorage.setItem(key, JSON.stringify(layout));
  } catch {
    // Ignore storage quota errors
  }
}
