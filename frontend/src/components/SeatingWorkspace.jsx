import React, { useMemo, useRef, useState } from 'react';
import { getInitials } from '../utils/seatingSolver.js';

const HARD_TYPES = new Set(['keep_apart', 'capacity', 'wheelchair']);

function getTableDims(shape, capacity) {
  const cap = Math.max(1, Number(capacity) || 8);
  if (shape === 'rect') {
    const perSide = Math.ceil(cap / 2);
    const width = Math.max(128, perSide * 32 + 24);
    const height = 66;
    return { width, height, radius: 0 };
  }
  const radius = Math.max(36, Math.min(60, 26 + cap * 1.6));
  return { width: radius * 2, height: radius * 2, radius };
}

function computeSeatPositions(shape, capacity) {
  const count = Math.max(1, Number(capacity) || 8);
  const dims = getTableDims(shape, count);
  const pts = [];
  if (shape === 'rect') {
    const top = Math.ceil(count / 2);
    const bottom = count - top;
    for (let i = 0; i < top; i++) {
      const x = top === 1 ? 0 : -dims.width / 2 + 20 + (i * (dims.width - 40)) / (top - 1);
      pts.push({ x, y: -dims.height / 2 - 17 });
    }
    for (let i = 0; i < bottom; i++) {
      const x = bottom === 1 ? 0 : -dims.width / 2 + 20 + (i * (dims.width - 40)) / (bottom - 1);
      pts.push({ x, y: dims.height / 2 + 17 });
    }
  } else {
    const r = dims.radius + 17;
    for (let i = 0; i < count; i++) {
      const a = (2 * Math.PI * i) / count - Math.PI / 2;
      pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
    }
  }
  return pts;
}

function rotatePoint(dx, dy, deg) {
  const rad = ((deg || 0) * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: dx * c - dy * s, y: dx * s + dy * c };
}

export default function SeatingWorkspace({
  tables,
  guests,
  conflicts,
  layout,
  arrangement,
  onAssignGuest,
  onUnassignGuest,
  onSwapGuests,
  onOptimize,
  isOptimizing,
  mode,
}) {
  const svgRef = useRef(null);
  const [search, setSearch] = useState('');
  const [unseatedSearch, setUnseatedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'hard' | 'soft'
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 36, y: 24 });
  const [panDrag, setPanDrag] = useState(null);

  const [panelMode, setPanelMode] = useState('unseated'); // 'unseated' | 'guest' | 'table'
  const [selectedGuestId, setSelectedGuestId] = useState(null);
  const [selectedTableId, setSelectedTableId] = useState(null);
  const [assigningGuestId, setAssigningGuestId] = useState(null);
  const [swappingFromId, setSwappingFromId] = useState(null);
  const [hoverInfo, setHoverInfo] = useState(null); // { guest, table, x, y, hard, soft }

  const activeGuests = useMemo(
    () => guests.filter((g) => g.rsvp_status !== 'declined'),
    [guests]
  );

  const guestMap = useMemo(
    () => new Map(activeGuests.map((g) => [g.guest_id || g.id, g])),
    [activeGuests]
  );

  const tableMap = useMemo(
    () => new Map(tables.map((t) => [t.table_id || t.id, t])),
    [tables]
  );

  const assignments = arrangement?.assignments || {};

  // Group guests by table
  const guestsByTable = useMemo(() => {
    const map = new Map();
    for (const t of tables) {
      map.set(t.table_id || t.id, []);
    }
    for (const g of activeGuests) {
      const gid = g.guest_id || g.id;
      const tid = assignments[gid];
      if (tid && map.has(tid)) {
        map.get(tid).push(g);
      }
    }
    return map;
  }, [tables, activeGuests, assignments]);

  const unseatedGuests = useMemo(
    () => activeGuests.filter((g) => !assignments[g.guest_id || g.id]),
    [activeGuests, assignments]
  );

  // Compute live hard violations & soft warnings per guest & per table
  const { liveIssuesByGuest, tableIssueCounts } = useMemo(() => {
    const byGuest = new Map();
    const byTable = new Map();
    const ensureG = (gid) => {
      if (!byGuest.has(gid)) byGuest.set(gid, { hard: [], soft: [] });
      return byGuest.get(gid);
    };
    const ensureT = (tid) => {
      if (!byTable.has(tid)) byTable.set(tid, { hard: 0, soft: 0 });
      return byTable.get(tid);
    };

    if (Array.isArray(arrangement?.violations)) {
      for (const v of arrangement.violations) {
        const bucket = HARD_TYPES.has(v.type) ? 'hard' : 'soft';
        const gids = Array.isArray(v.guest_ids) ? v.guest_ids : [];
        const msg = v.reason || `${(v.type || 'constraint').replace(/_/g, ' ')}`;
        for (const gid of gids) {
          const entry = ensureG(gid);
          if (!entry[bucket].includes(msg)) entry[bucket].push(msg);
        }
      }
    }

    for (const c of conflicts) {
      const ta = assignments[c.guest_a];
      const tb = assignments[c.guest_b];
      if (!ta || !tb) continue;
      const na = guestMap.get(c.guest_a)?.name || c.guest_a;
      const nb = guestMap.get(c.guest_b)?.name || c.guest_b;
      if (c.type === 'keep_apart' && ta === tb) {
        const ma = `Seated with ${nb} (Keep Apart)`;
        const mb = `Seated with ${na} (Keep Apart)`;
        if (!ensureG(c.guest_a).hard.includes(ma)) ensureG(c.guest_a).hard.push(ma);
        if (!ensureG(c.guest_b).hard.includes(mb)) ensureG(c.guest_b).hard.push(mb);
      } else if (c.type === 'keep_together' && ta !== tb) {
        const ma = `Separated from ${nb} (Keep Together)`;
        const mb = `Separated from ${na} (Keep Together)`;
        if (!ensureG(c.guest_a).soft.includes(ma)) ensureG(c.guest_a).soft.push(ma);
        if (!ensureG(c.guest_b).soft.includes(mb)) ensureG(c.guest_b).soft.push(mb);
      }
    }

    for (const t of tables) {
      const tid = t.table_id || t.id;
      const seated = guestsByTable.get(tid) || [];
      if (seated.length > Number(t.capacity || 0)) {
        for (const g of seated) {
          const gid = g.guest_id || g.id;
          const m = `Table ${t.name} is over capacity`;
          if (!ensureG(gid).hard.includes(m)) ensureG(gid).hard.push(m);
        }
      }
      const wcNeeded = seated.filter((g) => g.needs_wheelchair_space);
      if (wcNeeded.length > Number(t.wheelchair_slots || 0)) {
        for (const g of wcNeeded) {
          const gid = g.guest_id || g.id;
          const m = `Needs wheelchair slot at ${t.name}`;
          if (!ensureG(gid).hard.includes(m)) ensureG(gid).hard.push(m);
        }
      }
      for (const g of seated) {
        const gid = g.guest_id || g.id;
        if (g.needs_warm && !(t.is_warm || t.isWarm)) {
          const m = 'Prefers a warm table';
          if (!ensureG(gid).soft.includes(m)) ensureG(gid).soft.push(m);
        }
        if (g.away_from_draught && t.near_draught) {
          const m = 'Prefers away from AC draught';
          if (!ensureG(gid).soft.includes(m)) ensureG(gid).soft.push(m);
        }
      }

      const tc = ensureT(tid);
      for (const g of seated) {
        const iss = byGuest.get(g.guest_id || g.id);
        if (iss?.hard?.length) tc.hard += 1;
        else if (iss?.soft?.length) tc.soft += 1;
      }
    }

    return { liveIssuesByGuest: byGuest, tableIssueCounts: byTable };
  }, [arrangement, conflicts, assignments, guestMap, tables, guestsByTable]);

  // Precompute table layouts + absolute seat world coordinates (for conflict connector lines)
  const { tablePosMap, seatWorldPos } = useMemo(() => {
    const tPos = new Map();
    const sPos = new Map();
    tables.forEach((t, idx) => {
      const tid = t.table_id || t.id;
      const pos = layout.tables[tid] || {
        x: 240 + (idx % 4) * 210,
        y: 320 + Math.floor(idx / 4) * 185,
        shape: 'round',
        rotation: 0,
      };
      tPos.set(tid, pos);
      const seated = guestsByTable.get(tid) || [];
      const slots = Math.max(Number(t.capacity) || 8, seated.length);
      const localCoords = computeSeatPositions(pos.shape, slots);
      seated.forEach((g, sIdx) => {
        const lc = localCoords[sIdx];
        if (!lc) return;
        const rot = rotatePoint(lc.x, lc.y, pos.rotation);
        sPos.set(g.guest_id || g.id, { x: pos.x + rot.x, y: pos.y + rot.y });
      });
    });
    return { tablePosMap: tPos, seatWorldPos: sPos };
  }, [tables, layout.tables, guestsByTable]);

  // Relationship lines ONLY for the currently selected guest (clean & readable on 400+ guest venues!)
  const activeLines = useMemo(() => {
    if (panelMode !== 'guest' || !selectedGuestId) return [];
    const lines = [];
    for (const c of conflicts) {
      if (c.guest_a !== selectedGuestId && c.guest_b !== selectedGuestId) continue;
      const pa = seatWorldPos.get(c.guest_a);
      const pb = seatWorldPos.get(c.guest_b);
      if (!pa || !pb) continue;
      lines.push({
        key: `${c.guest_a}-${c.guest_b}`,
        x1: pa.x,
        y1: pa.y,
        x2: pb.x,
        y2: pb.y,
        type: c.type,
      });
    }
    return lines;
  }, [panelMode, selectedGuestId, conflicts, seatWorldPos]);

  const matchingGuestIds = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const set = new Set();
    for (const g of activeGuests) {
      const gid = g.guest_id || g.id;
      if (
        (g.name || '').toLowerCase().includes(q) ||
        (g.household_id || '').toLowerCase().includes(q)
      ) {
        set.add(gid);
      }
    }
    return set;
  }, [search, activeGuests]);

  const visibleUnseated = useMemo(() => {
    const q = unseatedSearch.trim().toLowerCase();
    return unseatedGuests.filter((g) => {
      if (!q) return true;
      return (
        (g.name || '').toLowerCase().includes(q) ||
        (g.household_id || '').toLowerCase().includes(q)
      );
    });
  }, [unseatedGuests, unseatedSearch]);

  function fitToScreen() {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const o of layout.objects) {
      minX = Math.min(minX, o.x - o.width / 2);
      maxX = Math.max(maxX, o.x + o.width / 2);
      minY = Math.min(minY, o.y - o.height / 2);
      maxY = Math.max(maxY, o.y + o.height / 2);
    }
    for (const t of tables) {
      const tid = t.table_id || t.id;
      const pos = tablePosMap.get(tid);
      if (!pos) continue;
      const dims = getTableDims(pos.shape, t.capacity);
      const pad = 34;
      minX = Math.min(minX, pos.x - dims.width / 2 - pad);
      maxX = Math.max(maxX, pos.x + dims.width / 2 + pad);
      minY = Math.min(minY, pos.y - dims.height / 2 - pad);
      maxY = Math.max(maxY, pos.y + dims.height / 2 + pad);
    }

    if (!Number.isFinite(minX)) return;
    const margin = 48;
    const nextZoom = Math.max(
      0.28,
      Math.min(
        1.4,
        Number(
          Math.min(
            (rect.width - margin * 2) / Math.max(200, maxX - minX),
            (rect.height - margin * 2) / Math.max(200, maxY - minY)
          ).toFixed(2)
        )
      )
    );
    setZoom(nextZoom);
    setPan({
      x: Math.round(rect.width / 2 - ((minX + maxX) / 2) * nextZoom),
      y: Math.round(rect.height / 2 - ((minY + maxY) / 2) * nextZoom),
    });
  }

  function handleWheel(e) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    setZoom((z) => Math.max(0.28, Math.min(2.2, Number((z + delta).toFixed(2)))));
  }

  function handleSeatClick(guest, tid) {
    if (swappingFromId) {
      const gid = guest ? guest.guest_id || guest.id : null;
      if (gid && gid === swappingFromId) {
        setSwappingFromId(null);
        return;
      }
      if (gid) onSwapGuests(swappingFromId, gid);
      else onAssignGuest(swappingFromId, tid);
      setSelectedGuestId(swappingFromId);
      setSwappingFromId(null);
      setPanelMode('guest');
      return;
    }

    if (assigningGuestId) {
      if (!guest) {
        onAssignGuest(assigningGuestId, tid);
        setSelectedGuestId(assigningGuestId);
        setAssigningGuestId(null);
        setPanelMode('guest');
        return;
      }
      onSwapGuests(assigningGuestId, guest.guest_id || guest.id);
      setAssigningGuestId(null);
      return;
    }

    if (guest) {
      setSelectedGuestId(guest.guest_id || guest.id);
      setPanelMode('guest');
    } else {
      setSelectedTableId(tid);
      setPanelMode('table');
    }
  }

  const selectedGuest = selectedGuestId ? guestMap.get(selectedGuestId) : null;
  const selectedTable = selectedTableId ? tableMap.get(selectedTableId) : null;
  const selectedIssues = selectedGuestId
    ? liveIssuesByGuest.get(selectedGuestId) || { hard: [], soft: [] }
    : { hard: [], soft: [] };

  const showSeatInitials = zoom >= 0.65; // LOD for 400+ guest clarity & performance
  const hardTableTotal = Array.from(tableIssueCounts.values()).filter((c) => c.hard > 0).length;
  const softTableTotal = Array.from(tableIssueCounts.values()).filter((c) => c.soft > 0).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* Calm Single-Row Topbar */}
      <div className="canvas-topbar">
        <div>
          <h1 className="page-title" style={{ fontSize: '28px' }}>
            Seating Workspace
          </h1>
          <p className="helper-text" style={{ margin: '2px 0 0' }}>
            {activeGuests.length - unseatedGuests.length} seated &middot; {unseatedGuests.length}{' '}
            unseated &middot; {tables.length} tables
            {mode === 'api' ? ' · Local preview until Re-optimize' : ''}
          </p>
        </div>

        <div className="form-actions">
          <input
            type="search"
            className="input input-sm"
            style={{ width: '210px' }}
            placeholder="Find guest on floor…"
            aria-label="Search guest on floor plan"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <div className="segmented" role="group" aria-label="Filter tables by issue">
            <button
              type="button"
              className={`seg-btn${statusFilter === 'all' ? ' active' : ''}`}
              onClick={() => setStatusFilter('all')}
            >
              All
            </button>
            <button
              type="button"
              className={`seg-btn${statusFilter === 'hard' ? ' active' : ''}`}
              onClick={() => setStatusFilter('hard')}
            >
              Conflicts ({hardTableTotal})
            </button>
            <button
              type="button"
              className={`seg-btn${statusFilter === 'soft' ? ' active' : ''}`}
              onClick={() => setStatusFilter('soft')}
            >
              Warnings ({softTableTotal})
            </button>
          </div>

          <button
            type="button"
            className={`btn btn-sm${panelMode === 'unseated' ? ' btn-gold' : ''}`}
            onClick={() => {
              setPanelMode('unseated');
              setAssigningGuestId(null);
              setSwappingFromId(null);
            }}
          >
            Unseated ({unseatedGuests.length})
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={isOptimizing}
            onClick={onOptimize}
          >
            {isOptimizing ? 'Optimizing…' : 'Auto-Optimize'}
          </button>
        </div>
      </div>

      {(assigningGuestId || swappingFromId) && (
        <div className="banner banner-info" role="status" style={{ marginBottom: '10px', padding: '8px 14px' }}>
          <span>
            {assigningGuestId ? (
              <>
                Click any <strong>open seat</strong> or <strong>table</strong> to assign{' '}
                <strong>{guestMap.get(assigningGuestId)?.name}</strong>.
              </>
            ) : (
              <>
                Click any seat to swap or move{' '}
                <strong>{guestMap.get(swappingFromId)?.name}</strong>.
              </>
            )}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setAssigningGuestId(null);
              setSwappingFromId(null);
            }}
          >
            Cancel
          </button>
        </div>
      )}

      <div className="canvas-frame">
        <div className="svg-stage-wrap">
          <svg
            ref={svgRef}
            className={`svg-stage${panDrag ? ' dragging' : ''}`}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              setPanDrag({ sx: e.clientX, sy: e.clientY, op: pan });
            }}
            onPointerMove={(e) => {
              if (!panDrag) return;
              setPan({
                x: panDrag.op.x + (e.clientX - panDrag.sx),
                y: panDrag.op.y + (e.clientY - panDrag.sy),
              });
            }}
            onPointerUp={() => setPanDrag(null)}
            onPointerLeave={() => {
              setPanDrag(null);
              setHoverInfo(null);
            }}
            onWheel={handleWheel}
            role="application"
            aria-label="Theatre-style interactive wedding seating chart"
          >
            <rect width="100%" height="100%" fill="#faf7f2" />
            <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
              {/* Venue Objects */}
              {layout.objects.map((obj) => (
                <g
                  key={obj.id}
                  transform={`translate(${obj.x}, ${obj.y}) rotate(${obj.rotation || 0})`}
                >
                  <rect
                    x={-obj.width / 2}
                    y={-obj.height / 2}
                    width={obj.width}
                    height={obj.height}
                    rx={obj.kind === 'stage' ? 10 : 6}
                    fill={obj.kind === 'stage' ? '#f7ecef' : '#f2ede4'}
                    stroke={obj.kind === 'stage' ? '#c89aa3' : '#d8cebf'}
                    strokeWidth={1.4}
                    strokeDasharray={obj.kind === 'entrance' || obj.kind === 'exit' ? '5 4' : undefined}
                  />
                  <text
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontSize="11"
                    fontWeight="600"
                    letterSpacing="0.06em"
                    fill={obj.kind === 'stage' ? '#6e1f2d' : '#6b6259'}
                  >
                    {obj.label.toUpperCase()}
                  </text>
                </g>
              ))}

              {/* Relationship Connector Lines (Selected Guest Only for clarity) */}
              {activeLines.map((ln) => (
                <line
                  key={ln.key}
                  x1={ln.x1}
                  y1={ln.y1}
                  x2={ln.x2}
                  y2={ln.y2}
                  stroke={ln.type === 'keep_apart' ? '#a3262a' : '#1f6b45'}
                  strokeWidth={2}
                  strokeDasharray={ln.type === 'keep_apart' ? '6 4' : undefined}
                  pointerEvents="none"
                  opacity={0.75}
                />
              ))}

              {/* Tables & Individual Seats */}
              {tables.map((t) => {
                const tid = t.table_id || t.id;
                const pos = tablePosMap.get(tid);
                if (!pos) return null;
                const dims = getTableDims(pos.shape, t.capacity);
                const seated = guestsByTable.get(tid) || [];
                const cap = Number(t.capacity) || 8;
                const slots = Math.max(cap, seated.length);
                const seatCoords = computeSeatPositions(pos.shape, slots);
                const tc = tableIssueCounts.get(tid) || { hard: 0, soft: 0 };
                const isTableSel = panelMode === 'table' && selectedTableId === tid;
                const occPct = Math.min(100, Math.round((seated.length / cap) * 100));

                const filterDim =
                  (statusFilter === 'hard' && tc.hard === 0) ||
                  (statusFilter === 'soft' && tc.soft === 0);
                const tableLabel = (t.name || tid).split('·')[0].trim();

                return (
                  <g
                    key={tid}
                    transform={`translate(${pos.x}, ${pos.y}) rotate(${pos.rotation || 0})`}
                    style={{ opacity: filterDim ? 0.2 : 1 }}
                  >
                    {/* Table Body */}
                    <g
                      style={{ cursor: 'pointer' }}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => {
                        if (assigningGuestId) {
                          onAssignGuest(assigningGuestId, tid);
                          setSelectedGuestId(assigningGuestId);
                          setAssigningGuestId(null);
                          setPanelMode('guest');
                        } else {
                          setSelectedTableId(tid);
                          setPanelMode('table');
                        }
                      }}
                    >
                      {pos.shape === 'rect' ? (
                        <rect
                          x={-dims.width / 2}
                          y={-dims.height / 2}
                          width={dims.width}
                          height={dims.height}
                          rx={10}
                          fill={t.is_warm || t.isWarm ? '#faf3e4' : '#fffdf9'}
                          stroke={
                            isTableSel
                              ? '#6e1f2d'
                              : tc.hard > 0
                                ? '#a3262a'
                                : tc.soft > 0
                                  ? '#c48617'
                                  : '#cfc5b5'
                          }
                          strokeWidth={isTableSel || tc.hard > 0 ? 2.4 : 1.5}
                        />
                      ) : (
                        <circle
                          r={dims.radius}
                          fill={t.is_warm || t.isWarm ? '#faf3e4' : '#fffdf9'}
                          stroke={
                            isTableSel
                              ? '#6e1f2d'
                              : tc.hard > 0
                                ? '#a3262a'
                                : tc.soft > 0
                                  ? '#c48617'
                                  : '#cfc5b5'
                          }
                          strokeWidth={isTableSel || tc.hard > 0 ? 2.4 : 1.5}
                        />
                      )}

                      <text
                        y={-6}
                        textAnchor="middle"
                        fontSize="11.5"
                        fontWeight="600"
                        fill="#1e1b18"
                      >
                        {tableLabel.length > 14 ? `${tableLabel.slice(0, 12)}…` : tableLabel}
                      </text>
                      <text
                        y={9}
                        textAnchor="middle"
                        fontSize="10"
                        fill={seated.length > cap ? '#a3262a' : '#766d63'}
                        fontWeight={seated.length > cap ? '600' : '400'}
                      >
                        {seated.length} / {cap}
                      </text>

                      {/* Mini Occupancy Bar */}
                      <rect
                        x={-20}
                        y={16}
                        width={40}
                        height={3.5}
                        rx={2}
                        fill="#e6dfd4"
                      />
                      <rect
                        x={-20}
                        y={16}
                        width={(40 * occPct) / 100}
                        height={3.5}
                        rx={2}
                        fill={
                          seated.length > cap
                            ? '#a3262a'
                            : occPct === 100
                              ? '#1f6b45'
                              : '#6e1f2d'
                        }
                      />
                    </g>

                    {/* Individual Seats */}
                    {seatCoords.map((pt, sIdx) => {
                      const guest = seated[sIdx] || null;
                      const gid = guest ? guest.guest_id || guest.id : null;
                      const issues = gid ? liveIssuesByGuest.get(gid) : null;
                      const hasHard = Boolean(issues?.hard?.length);
                      const hasSoft = Boolean(issues?.soft?.length);
                      const isSel = Boolean(gid && panelMode === 'guest' && selectedGuestId === gid);
                      const isMatch = Boolean(gid && matchingGuestIds?.has(gid));
                      const isDimmed = Boolean(matchingGuestIds && (!gid || !isMatch));

                      const fill = !guest
                        ? '#fffdf9'
                        : isSel
                          ? '#6e1f2d'
                          : isMatch
                            ? '#a8843f'
                            : hasHard
                              ? '#fceeee'
                              : hasSoft
                                ? '#fcf4e3'
                                : '#efe7dc';
                      const stroke = isSel
                        ? '#6e1f2d'
                        : isMatch
                          ? '#8a6825'
                          : hasHard
                            ? '#a3262a'
                            : hasSoft
                              ? '#c48617'
                              : guest
                                ? '#8e7d6d'
                                : '#c9bfaF';
                      const textFill = isSel || isMatch ? '#fffdf9' : '#1e1b18';

                      return (
                        <g
                          key={gid || `open-${tid}-${sIdx}`}
                          transform={`translate(${pt.x}, ${pt.y})`}
                          style={{
                            cursor: 'pointer',
                            opacity: isDimmed ? 0.22 : 1,
                          }}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => handleSeatClick(guest, tid)}
                          onMouseEnter={(e) => {
                            const rect = svgRef.current?.getBoundingClientRect();
                            if (!rect) return;
                            setHoverInfo({
                              guest,
                              table: t,
                              hard: issues?.hard || [],
                              soft: issues?.soft || [],
                              x: e.clientX - rect.left,
                              y: e.clientY - rect.top,
                            });
                          }}
                          onMouseMove={(e) => {
                            const rect = svgRef.current?.getBoundingClientRect();
                            if (!rect) return;
                            setHoverInfo((prev) =>
                              prev
                                ? { ...prev, x: e.clientX - rect.left, y: e.clientY - rect.top }
                                : null
                            );
                          }}
                          onMouseLeave={() => setHoverInfo(null)}
                        >
                          <circle
                            r={13}
                            fill={fill}
                            stroke={stroke}
                            strokeWidth={isSel || hasHard || isMatch ? 2.2 : 1.3}
                            strokeDasharray={!guest ? '3 2' : undefined}
                          />
                          {guest && showSeatInitials && (
                            <text
                              textAnchor="middle"
                              dominantBaseline="middle"
                              fontSize="9.5"
                              fontWeight="600"
                              fill={textFill}
                            >
                              {getInitials(guest.name)}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </g>
                );
              })}
            </g>
          </svg>

          {/* Crisp Floating Hover Tooltip */}
          {hoverInfo && (
            <div
              style={{
                position: 'absolute',
                left: Math.min(hoverInfo.x + 14, 520),
                top: Math.max(10, hoverInfo.y - 12),
                pointerEvents: 'none',
                background: '#1e1b18',
                color: '#fffdf9',
                padding: '7px 11px',
                borderRadius: '6px',
                fontSize: '12px',
                lineHeight: 1.4,
                boxShadow: '0 6px 18px rgba(30,27,24,0.22)',
                maxWidth: '240px',
                zIndex: 10,
              }}
            >
              {hoverInfo.guest ? (
                <>
                  <div style={{ fontWeight: 600 }}>{hoverInfo.guest.name}</div>
                  <div style={{ opacity: 0.75, fontSize: '11px' }}>
                    {hoverInfo.guest.household_id || 'Individual'} &middot; {hoverInfo.table.name}
                  </div>
                  {hoverInfo.hard.length > 0 && (
                    <div style={{ color: '#ffb4b4', fontSize: '11px', marginTop: '3px' }}>
                      Hard: {hoverInfo.hard[0]}
                    </div>
                  )}
                  {hoverInfo.hard.length === 0 && hoverInfo.soft.length > 0 && (
                    <div style={{ color: '#ffd98e', fontSize: '11px', marginTop: '3px' }}>
                      Soft: {hoverInfo.soft[0]}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div style={{ fontWeight: 600 }}>Available Seat</div>
                  <div style={{ opacity: 0.75, fontSize: '11px' }}>{hoverInfo.table.name}</div>
                </>
              )}
            </div>
          )}

          {/* Compact Legend */}
          <div className="canvas-legend" aria-label="Seat legend">
            <span>
              <span className="legend-dot" style={{ background: '#fffdf9', border: '1px dashed #b9ae9c' }} />
              Open
            </span>
            <span>
              <span className="legend-dot" style={{ background: '#efe7dc', border: '1px solid #8e7d6d' }} />
              Occupied
            </span>
            <span>
              <span className="legend-dot" style={{ background: '#6e1f2d' }} />
              Selected
            </span>
            <span>
              <span className="legend-dot" style={{ background: '#fceeee', border: '1.5px solid #a3262a' }} />
              Hard
            </span>
            <span>
              <span className="legend-dot" style={{ background: '#fcf4e3', border: '1.5px solid #c48617' }} />
              Soft
            </span>
          </div>

          <div className="canvas-floating-controls">
            <button
              type="button"
              className="btn btn-sm btn-icon"
              aria-label="Zoom out"
              onClick={() => setZoom((z) => Math.max(0.28, Number((z - 0.1).toFixed(2))))}
            >
              −
            </button>
            <span style={{ fontSize: '12px', minWidth: '42px', textAlign: 'center' }}>
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              className="btn btn-sm btn-icon"
              aria-label="Zoom in"
              onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.1).toFixed(2))))}
            >
              +
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={fitToScreen}>
              Fit
            </button>
          </div>
        </div>

        {/* Contextual Side Panel */}
        <aside className="canvas-side-panel" aria-label="Seating details panel">
          <div className="canvas-side-head">
            <strong className="card-title-sans">
              {panelMode === 'guest' && selectedGuest
                ? 'Guest Details'
                : panelMode === 'table' && selectedTable
                  ? 'Table Details'
                  : `Unseated Guests (${unseatedGuests.length})`}
            </strong>
            {panelMode !== 'unseated' && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setPanelMode('unseated')}
              >
                Unseated
              </button>
            )}
          </div>

          <div className="canvas-side-body">
            {panelMode === 'unseated' && (
              <>
                <input
                  type="search"
                  className="input input-sm"
                  placeholder="Search unseated guests…"
                  aria-label="Search unseated guests"
                  style={{ marginBottom: '12px' }}
                  value={unseatedSearch}
                  onChange={(e) => setUnseatedSearch(e.target.value)}
                />
                {visibleUnseated.length === 0 ? (
                  <p className="muted" style={{ fontSize: '13px', margin: 0 }}>
                    {unseatedGuests.length === 0
                      ? 'Every active guest is currently seated.'
                      : 'No unseated guests match your search.'}
                  </p>
                ) : (
                  <>
                    <p className="helper-text" style={{ marginTop: 0 }}>
                      Select a guest, then click an open seat or table.
                    </p>
                    {visibleUnseated.slice(0, 100).map((g) => {
                      const gid = g.guest_id || g.id;
                      const isPicked = assigningGuestId === gid;
                      return (
                        <button
                          key={gid}
                          type="button"
                          className={`unseated-item${isPicked ? ' selected' : ''}`}
                          onClick={() => setAssigningGuestId(isPicked ? null : gid)}
                        >
                          <div>
                            <div style={{ fontWeight: 600, fontSize: '13px' }}>{g.name}</div>
                            <div className="helper-text">{g.household_id || 'Individual'}</div>
                          </div>
                          <span className="pill">{isPicked ? 'Pick seat' : 'Assign'}</span>
                        </button>
                      );
                    })}
                    {visibleUnseated.length > 100 && (
                      <div className="helper-text" style={{ marginTop: '8px' }}>
                        Showing 100 of {visibleUnseated.length} — refine your search above.
                      </div>
                    )}
                  </>
                )}
              </>
            )}

            {panelMode === 'guest' && selectedGuest && (() => {
              const gid = selectedGuest.guest_id || selectedGuest.id;
              const currentTid = assignments[gid];
              const currentTable = currentTid ? tableMap.get(currentTid) : null;
              return (
                <div>
                  <div className="drawer-section">
                    <h3 className="card-title" style={{ fontSize: '24px' }}>
                      {selectedGuest.name}
                    </h3>
                    <div className="chip-list" style={{ marginTop: '8px' }}>
                      {selectedGuest.household_id && (
                        <span className="pill">{selectedGuest.household_id}</span>
                      )}
                      <span className="pill" style={{ textTransform: 'capitalize' }}>
                        {selectedGuest.age_group || 'adult'}
                      </span>
                      {selectedGuest.needs_warm && (
                        <span className="pill pill-gold">Warm table</span>
                      )}
                      {selectedGuest.needs_wheelchair_space && (
                        <span className="pill pill-info">Wheelchair</span>
                      )}
                      {selectedGuest.away_from_draught && (
                        <span className="pill">No draught</span>
                      )}
                    </div>
                  </div>

                  <div className="drawer-section">
                    <div className="drawer-label">Constraint Status</div>
                    {selectedIssues.hard.length === 0 && selectedIssues.soft.length === 0 ? (
                      <div className="pill pill-success">No conflicts or warnings</div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {selectedIssues.hard.map((msg, i) => (
                          <div key={`h-${i}`} className="banner banner-error" style={{ margin: 0, padding: '8px 10px' }}>
                            <div>
                              <strong>Hard Conflict:</strong> {msg}
                            </div>
                          </div>
                        ))}
                        {selectedIssues.soft.map((msg, i) => (
                          <div key={`s-${i}`} className="banner banner-warning" style={{ margin: 0, padding: '8px 10px' }}>
                            <div>
                              <strong>Soft Warning:</strong> {msg}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {activeLines.length > 0 && (
                      <div className="helper-text" style={{ marginTop: '8px' }}>
                        Showing {activeLines.length} relationship line
                        {activeLines.length === 1 ? '' : 's'} on the canvas.
                      </div>
                    )}
                  </div>

                  <div className="drawer-section">
                    <div className="form-group">
                      <label htmlFor="seat-assign-select">Assigned Table</label>
                      <select
                        id="seat-assign-select"
                        className="select select-sm"
                        value={currentTid || ''}
                        onChange={(e) => {
                          if (e.target.value) onAssignGuest(gid, e.target.value);
                          else onUnassignGuest(gid);
                        }}
                      >
                        <option value="">Unseated</option>
                        {tables.map((t) => {
                          const tid = t.table_id || t.id;
                          const occ = (guestsByTable.get(tid) || []).length;
                          return (
                            <option key={tid} value={tid}>
                              {t.name} ({occ}/{t.capacity})
                            </option>
                          );
                        })}
                      </select>
                      {currentTable && (
                        <span className="helper-text">
                          Currently at <strong>{currentTable.name}</strong>
                        </span>
                      )}
                    </div>

                    <div className="form-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => setSwappingFromId(gid)}
                      >
                        Swap Seat
                      </button>
                      {currentTid && (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => {
                            onUnassignGuest(gid);
                            setPanelMode('unseated');
                          }}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

            {panelMode === 'table' && selectedTable && (() => {
              const tid = selectedTable.table_id || selectedTable.id;
              const seated = guestsByTable.get(tid) || [];
              return (
                <div>
                  <div className="drawer-section">
                    <h3 className="card-title" style={{ fontSize: '24px' }}>
                      {selectedTable.name}
                    </h3>
                    <div className="chip-list" style={{ marginTop: '8px' }}>
                      <span className="pill">
                        {seated.length} / {selectedTable.capacity} seated
                      </span>
                      {(selectedTable.is_warm || selectedTable.isWarm) && (
                        <span className="pill pill-gold">Warm Zone</span>
                      )}
                      {selectedTable.near_draught && (
                        <span className="pill pill-warning">Near Draught</span>
                      )}
                      {Number(selectedTable.wheelchair_slots) > 0 && (
                        <span className="pill pill-info">
                          {selectedTable.wheelchair_slots} wheelchair
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="drawer-label">Seated Guests ({seated.length})</div>
                  {seated.length === 0 ? (
                    <p className="muted" style={{ fontSize: '13px' }}>
                      No guests seated here yet.
                    </p>
                  ) : (
                    seated.map((g) => {
                      const gid = g.guest_id || g.id;
                      const iss = liveIssuesByGuest.get(gid);
                      return (
                        <button
                          key={gid}
                          type="button"
                          className="unseated-item"
                          onClick={() => {
                            setSelectedGuestId(gid);
                            setPanelMode('guest');
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: 600, fontSize: '13px' }}>{g.name}</div>
                            <div className="helper-text">{g.household_id || 'Individual'}</div>
                          </div>
                          {iss?.hard?.length > 0 ? (
                            <span className="pill pill-danger">Hard</span>
                          ) : iss?.soft?.length > 0 ? (
                            <span className="pill pill-warning">Soft</span>
                          ) : (
                            <span className="pill pill-success">OK</span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              );
            })()}
          </div>
        </aside>
      </div>
    </div>
  );
}
