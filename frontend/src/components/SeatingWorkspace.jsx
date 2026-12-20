import React, { useMemo, useRef, useState } from 'react';
import { getInitials } from '../utils/seatingSolver.js';

const HARD_TYPES = new Set(['keep_apart', 'capacity', 'wheelchair']);

function computeSeatPositions(shape, capacity) {
  const count = Math.max(1, Number(capacity) || 8);
  const pts = [];
  if (shape === 'rect') {
    const w = 152;
    const h = 68;
    const top = Math.ceil(count / 2);
    const bottom = count - top;
    for (let i = 0; i < top; i++) {
      const x = top === 1 ? 0 : -w / 2 + 20 + (i * (w - 40)) / (top - 1);
      pts.push({ x, y: -h / 2 - 17 });
    }
    for (let i = 0; i < bottom; i++) {
      const x = bottom === 1 ? 0 : -w / 2 + 20 + (i * (w - 40)) / (bottom - 1);
      pts.push({ x, y: h / 2 + 17 });
    }
  } else {
    const r = count > 10 ? 68 : count > 8 ? 60 : 54;
    for (let i = 0; i < count; i++) {
      const a = (2 * Math.PI * i) / count - Math.PI / 2;
      pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
    }
  }
  return pts;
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
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 36, y: 24 });
  const [panDrag, setPanDrag] = useState(null);

  const [panelMode, setPanelMode] = useState('unseated'); // 'unseated' | 'guest' | 'table'
  const [selectedGuestId, setSelectedGuestId] = useState(null);
  const [selectedTableId, setSelectedTableId] = useState(null);
  const [assigningGuestId, setAssigningGuestId] = useState(null);
  const [swappingFromId, setSwappingFromId] = useState(null);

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

  // Compute live hard violations & soft warnings per guest
  const liveIssuesByGuest = useMemo(() => {
    const map = new Map();
    const ensure = (gid) => {
      if (!map.has(gid)) map.set(gid, { hard: [], soft: [] });
      return map.get(gid);
    };

    // Backend-reported violations (if present)
    if (Array.isArray(arrangement?.violations)) {
      for (const v of arrangement.violations) {
        const bucket = HARD_TYPES.has(v.type) ? 'hard' : 'soft';
        const gids = Array.isArray(v.guest_ids) ? v.guest_ids : [];
        const msg = v.reason || `${(v.type || 'constraint').replace(/_/g, ' ')}`;
        for (const gid of gids) {
          const entry = ensure(gid);
          if (!entry[bucket].includes(msg)) entry[bucket].push(msg);
        }
      }
    }

    // Client-side live checks for immediate feedback when dragging/reassigning
    for (const c of conflicts) {
      const ta = assignments[c.guest_a];
      const tb = assignments[c.guest_b];
      if (!ta || !tb) continue;
      const na = guestMap.get(c.guest_a)?.name || c.guest_a;
      const nb = guestMap.get(c.guest_b)?.name || c.guest_b;
      if (c.type === 'keep_apart' && ta === tb) {
        const ma = `Seated at same table as ${nb} (Keep Apart)`;
        const mb = `Seated at same table as ${na} (Keep Apart)`;
        if (!ensure(c.guest_a).hard.includes(ma)) ensure(c.guest_a).hard.push(ma);
        if (!ensure(c.guest_b).hard.includes(mb)) ensure(c.guest_b).hard.push(mb);
      } else if (c.type === 'keep_together' && ta !== tb) {
        const ma = `Not at same table as ${nb} (Keep Together)`;
        const mb = `Not at same table as ${na} (Keep Together)`;
        if (!ensure(c.guest_a).soft.includes(ma)) ensure(c.guest_a).soft.push(ma);
        if (!ensure(c.guest_b).soft.includes(mb)) ensure(c.guest_b).soft.push(mb);
      }
    }

    for (const t of tables) {
      const tid = t.table_id || t.id;
      const seated = guestsByTable.get(tid) || [];
      if (seated.length > Number(t.capacity || 0)) {
        for (const g of seated) {
          const gid = g.guest_id || g.id;
          const m = `Table ${t.name} is over capacity`;
          if (!ensure(gid).hard.includes(m)) ensure(gid).hard.push(m);
        }
      }
      const wcNeeded = seated.filter((g) => g.needs_wheelchair_space);
      if (wcNeeded.length > Number(t.wheelchair_slots || 0)) {
        for (const g of wcNeeded) {
          const gid = g.guest_id || g.id;
          const m = `Table ${t.name} lacks wheelchair slots`;
          if (!ensure(gid).hard.includes(m)) ensure(gid).hard.push(m);
        }
      }
      for (const g of seated) {
        const gid = g.guest_id || g.id;
        if (g.needs_warm && !(t.is_warm || t.isWarm)) {
          const m = 'Prefers a warm table';
          if (!ensure(gid).soft.includes(m)) ensure(gid).soft.push(m);
        }
        if (g.away_from_draught && t.near_draught) {
          const m = 'Prefers away from AC draught';
          if (!ensure(gid).soft.includes(m)) ensure(gid).soft.push(m);
        }
      }
    }

    return map;
  }, [arrangement, conflicts, assignments, guestMap, tables, guestsByTable]);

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

  function handleSeatClick(guest, tid) {
    // Active swap flow
    if (swappingFromId) {
      const gid = guest ? guest.guest_id || guest.id : null;
      if (gid && gid === swappingFromId) {
        setSwappingFromId(null);
        return;
      }
      if (gid) {
        onSwapGuests(swappingFromId, gid);
      } else {
        onAssignGuest(swappingFromId, tid);
      }
      setSelectedGuestId(swappingFromId);
      setSwappingFromId(null);
      setPanelMode('guest');
      return;
    }

    // Active assign flow from unseated list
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

  const visibleUnseated = unseatedGuests.filter((g) => {
    if (!matchingGuestIds) return true;
    return matchingGuestIds.has(g.guest_id || g.id);
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="canvas-topbar">
        <div>
          <h1 className="page-title" style={{ fontSize: '28px' }}>
            Seating Workspace
          </h1>
          <p className="helper-text" style={{ margin: '2px 0 0' }}>
            Click any seat to inspect or reassign &middot;{' '}
            {activeGuests.length - unseatedGuests.length} seated, {unseatedGuests.length} unseated
          </p>
        </div>

        <div className="form-actions">
          <input
            type="search"
            className="input input-sm"
            style={{ width: '220px' }}
            placeholder="Find guest on floor…"
            aria-label="Search guest on floor plan"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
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
        <div className="banner banner-info" role="status">
          <span>
            {assigningGuestId ? (
              <>
                Click an <strong>open seat</strong> on any table to seat{' '}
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

      {mode === 'api' && (
        <div
          className="helper-text"
          style={{ marginBottom: '8px' }}
        >
          Manual seat adjustments in Live API mode are previewed locally until you run Re-optimize
          (the backend persists optimized arrangements).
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
            onPointerLeave={() => setPanDrag(null)}
            role="application"
            aria-label="Interactive seating chart"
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
                    strokeDasharray={obj.kind === 'entrance' ? '5 4' : undefined}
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

              {/* Tables & Interactive Seats */}
              {tables.map((t, idx) => {
                const tid = t.table_id || t.id;
                const pos = layout.tables[tid] || {
                  x: 240 + (idx % 4) * 200,
                  y: 230 + Math.floor(idx / 4) * 185,
                  shape: 'round',
                  rotation: 0,
                };
                const seated = guestsByTable.get(tid) || [];
                const cap = Number(t.capacity) || 8;
                const slots = Math.max(cap, seated.length);
                const seatCoords = computeSeatPositions(pos.shape, slots);
                const isTableSel = panelMode === 'table' && selectedTableId === tid;
                const tableLabel = (t.name || tid).split('·')[0].trim();

                return (
                  <g
                    key={tid}
                    transform={`translate(${pos.x}, ${pos.y}) rotate(${pos.rotation || 0})`}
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
                          x={-76}
                          y={-34}
                          width={152}
                          height={68}
                          rx={10}
                          fill={t.is_warm || t.isWarm ? '#faf3e4' : '#fffdf9'}
                          stroke={isTableSel ? '#6e1f2d' : '#cfc5b5'}
                          strokeWidth={isTableSel ? 2.5 : 1.5}
                        />
                      ) : (
                        <circle
                          r={38}
                          fill={t.is_warm || t.isWarm ? '#faf3e4' : '#fffdf9'}
                          stroke={isTableSel ? '#6e1f2d' : '#cfc5b5'}
                          strokeWidth={isTableSel ? 2.5 : 1.5}
                        />
                      )}
                      <text
                        y={-4}
                        textAnchor="middle"
                        fontSize="11.5"
                        fontWeight="600"
                        fill="#1e1b18"
                      >
                        {tableLabel.length > 14 ? `${tableLabel.slice(0, 12)}…` : tableLabel}
                      </text>
                      <text
                        y={12}
                        textAnchor="middle"
                        fontSize="10.5"
                        fill={seated.length > cap ? '#a3262a' : '#766d63'}
                        fontWeight={seated.length > cap ? '600' : '400'}
                      >
                        {seated.length} / {cap}
                      </text>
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
                                : '#f3eee6';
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
                            opacity: isDimmed ? 0.25 : 1,
                          }}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => handleSeatClick(guest, tid)}
                        >
                          <title>
                            {guest
                              ? `${guest.name}${hasHard ? ' — Hard conflict' : hasSoft ? ' — Preference warning' : ''}`
                              : `Open seat at ${t.name}`}
                          </title>
                          <circle
                            r={13}
                            fill={fill}
                            stroke={stroke}
                            strokeWidth={isSel || hasHard || isMatch ? 2.2 : 1.3}
                            strokeDasharray={!guest ? '3 2' : undefined}
                          />
                          {guest && (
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

          {/* Compact Legend */}
          <div className="canvas-legend" aria-label="Seat legend">
            <span>
              <span className="legend-dot" style={{ background: '#fffdf9', border: '1px dashed #b9ae9c' }} />
              Open
            </span>
            <span>
              <span className="legend-dot" style={{ background: '#f3eee6', border: '1px solid #8e7d6d' }} />
              Occupied
            </span>
            <span>
              <span className="legend-dot" style={{ background: '#fceeee', border: '1.5px solid #a3262a' }} />
              Conflict
            </span>
            <span>
              <span className="legend-dot" style={{ background: '#fcf4e3', border: '1.5px solid #c48617' }} />
              Warning
            </span>
            <span>
              <span className="legend-dot" style={{ background: '#a8843f' }} />
              Match
            </span>
          </div>

          <div className="canvas-floating-controls">
            <button
              type="button"
              className="btn btn-sm btn-icon"
              aria-label="Zoom out"
              onClick={() => setZoom((z) => Math.max(0.45, Number((z - 0.1).toFixed(2))))}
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
              onClick={() => setZoom((z) => Math.min(2, Number((z + 0.1).toFixed(2))))}
            >
              +
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setZoom(1);
                setPan({ x: 36, y: 24 });
              }}
            >
              Reset
            </button>
          </div>
        </div>

        {/* Calm Contextual Right Panel */}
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
                {visibleUnseated.length === 0 ? (
                  <p className="muted" style={{ fontSize: '13px', margin: 0 }}>
                    {unseatedGuests.length === 0
                      ? 'Every active guest is currently seated.'
                      : 'No unseated guests match your search.'}
                  </p>
                ) : (
                  <>
                    <p className="helper-text" style={{ marginTop: 0 }}>
                      Select a guest below, then click any open seat or table to assign them.
                    </p>
                    {visibleUnseated.map((g) => {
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
                          <span className="pill">{isPicked ? 'Assigning…' : 'Seat'}</span>
                        </button>
                      );
                    })}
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
                              <strong>Preference Warning:</strong> {msg}
                            </div>
                          </div>
                        ))}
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
                          Unseat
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
                            <span className="pill pill-danger">Conflict</span>
                          ) : iss?.soft?.length > 0 ? (
                            <span className="pill pill-warning">Warning</span>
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
