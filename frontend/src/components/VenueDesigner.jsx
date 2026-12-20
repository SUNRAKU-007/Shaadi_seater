import React, { useMemo, useRef, useState } from 'react';
import { VENUE_OBJECT_TEMPLATES } from '../utils/venueLayoutStore.js';
import ErrorBanner from './ErrorBanner.jsx';

const GRID_SIZE = 20;

function snap(val, enabled) {
  return enabled ? Math.round(val / GRID_SIZE) * GRID_SIZE : Math.round(val);
}

function getSeatDots(shape, capacity) {
  const count = Math.max(1, Math.min(24, Number(capacity) || 8));
  const dots = [];
  if (shape === 'rect') {
    const w = 136;
    const h = 62;
    const top = Math.ceil(count / 2);
    const bottom = count - top;
    for (let i = 0; i < top; i++) {
      const x = top === 1 ? 0 : -w / 2 + 18 + (i * (w - 36)) / (top - 1);
      dots.push({ x, y: -h / 2 - 11 });
    }
    for (let i = 0; i < bottom; i++) {
      const x = bottom === 1 ? 0 : -w / 2 + 18 + (i * (w - 36)) / (bottom - 1);
      dots.push({ x, y: h / 2 + 11 });
    }
  } else {
    const r = count > 10 ? 58 : 48;
    for (let i = 0; i < count; i++) {
      const a = (2 * Math.PI * i) / count - Math.PI / 2;
      dots.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
    }
  }
  return dots;
}

export default function VenueDesigner({
  tables,
  layout,
  onChangeLayout,
  onAddTable,
  onUpdateTable,
  onDeleteTable,
}) {
  const svgRef = useRef(null);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 40, y: 20 });
  const [selected, setSelected] = useState(null); // { kind: 'table' | 'object', id }
  const [dragState, setDragState] = useState(null);
  const [error, setError] = useState('');
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);

  // Add Table modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newTable, setNewTable] = useState({
    name: '',
    capacity: 8,
    shape: 'round',
    is_warm: false,
    near_draught: false,
    wheelchair_slots: 0,
  });

  function pushUndo(prevLayout) {
    setUndoStack((s) => [...s.slice(-24), prevLayout]);
    setRedoStack([]);
  }

  function handleUndo() {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, layout]);
    onChangeLayout(prev);
  }

  function handleRedo() {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, layout]);
    onChangeLayout(next);
  }

  function clientToSvg(clientX, clientY) {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom,
    };
  }

  function handlePointerDownBg(e) {
    if (e.button !== 0) return;
    setSelected(null);
    setDragState({
      mode: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      originPan: pan,
    });
  }

  function handlePointerDownItem(e, kind, id, currentPos) {
    e.stopPropagation();
    if (e.button !== 0) return;
    const pt = clientToSvg(e.clientX, e.clientY);
    setSelected({ kind, id });
    setDragState({
      mode: 'item',
      kind,
      id,
      offsetX: pt.x - currentPos.x,
      offsetY: pt.y - currentPos.y,
      initialLayout: layout,
      moved: false,
    });
  }

  function handlePointerMove(e) {
    if (!dragState) return;
    if (dragState.mode === 'pan') {
      setPan({
        x: dragState.originPan.x + (e.clientX - dragState.startX),
        y: dragState.originPan.y + (e.clientY - dragState.startY),
      });
      return;
    }

    const pt = clientToSvg(e.clientX, e.clientY);
    const nx = snap(pt.x - dragState.offsetX, snapToGrid);
    const ny = snap(pt.y - dragState.offsetY, snapToGrid);

    if (!dragState.moved) {
      pushUndo(dragState.initialLayout);
      setDragState((prev) => ({ ...prev, moved: true }));
    }

    if (dragState.kind === 'table') {
      const existing = layout.tables[dragState.id] || { shape: 'round', rotation: 0 };
      onChangeLayout({
        ...layout,
        tables: {
          ...layout.tables,
          [dragState.id]: { ...existing, x: nx, y: ny },
        },
      });
    } else {
      onChangeLayout({
        ...layout,
        objects: layout.objects.map((o) =>
          o.id === dragState.id ? { ...o, x: nx, y: ny } : o
        ),
      });
    }
  }

  function handlePointerUp() {
    setDragState(null);
  }

  function handleWheel(e) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    setZoom((z) => Math.max(0.45, Math.min(2, Number((z + delta).toFixed(2)))));
  }

  function handleAddObject(kind) {
    const tpl = VENUE_OBJECT_TEMPLATES[kind];
    if (!tpl) return;
    pushUndo(layout);
    const obj = {
      id: `obj-${Date.now()}`,
      kind,
      label: tpl.label,
      x: snap(420 + (layout.objects.length % 4) * 24, snapToGrid),
      y: snap(260 + (layout.objects.length % 4) * 24, snapToGrid),
      width: tpl.width,
      height: tpl.height,
      rotation: 0,
    };
    onChangeLayout({ ...layout, objects: [...layout.objects, obj] });
    setSelected({ kind: 'object', id: obj.id });
  }

  function updateTableLayout(tableId, patch) {
    pushUndo(layout);
    const cur = layout.tables[tableId] || { x: 400, y: 300, shape: 'round', rotation: 0 };
    onChangeLayout({
      ...layout,
      tables: { ...layout.tables, [tableId]: { ...cur, ...patch } },
    });
  }

  function updateObject(objId, patch) {
    pushUndo(layout);
    onChangeLayout({
      ...layout,
      objects: layout.objects.map((o) => (o.id === objId ? { ...o, ...patch } : o)),
    });
  }

  function deleteObject(objId) {
    pushUndo(layout);
    onChangeLayout({
      ...layout,
      objects: layout.objects.filter((o) => o.id !== objId),
    });
    setSelected(null);
  }

  async function handleCreateTable(e) {
    e.preventDefault();
    setError('');
    if (!newTable.name.trim()) {
      setError('Table name is required.');
      return;
    }
    try {
      const created = await onAddTable({
        name: newTable.name.trim(),
        capacity: Number(newTable.capacity) || 8,
        is_warm: Boolean(newTable.is_warm),
        near_draught: Boolean(newTable.near_draught),
        wheelchair_slots: Number(newTable.wheelchair_slots) || 0,
      });
      const tid = created?.table_id || created?.id;
      if (tid) {
        pushUndo(layout);
        onChangeLayout({
          ...layout,
          tables: {
            ...layout.tables,
            [tid]: {
              x: snap(420, snapToGrid),
              y: snap(340, snapToGrid),
              shape: newTable.shape,
              rotation: 0,
            },
          },
        });
        setSelected({ kind: 'table', id: tid });
      }
      setAddModalOpen(false);
      setNewTable({
        name: '',
        capacity: 8,
        shape: 'round',
        is_warm: false,
        near_draught: false,
        wheelchair_slots: 0,
      });
    } catch (err) {
      setError(err.message || 'Could not create table.');
    }
  }

  const selectedTable = useMemo(() => {
    if (selected?.kind !== 'table') return null;
    return tables.find((t) => (t.table_id || t.id) === selected.id) || null;
  }, [selected, tables]);

  const selectedObject = useMemo(() => {
    if (selected?.kind !== 'object') return null;
    return layout.objects.find((o) => o.id === selected.id) || null;
  }, [selected, layout.objects]);

  const totalCapacity = tables.reduce((s, t) => s + (Number(t.capacity) || 0), 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="canvas-topbar">
        <div>
          <h1 className="page-title" style={{ fontSize: '28px' }}>
            Venue Designer
          </h1>
          <p className="helper-text" style={{ margin: '2px 0 0' }}>
            Drag tables and objects to arrange your floor plan &middot; {tables.length} tables,{' '}
            {totalCapacity} total seats
          </p>
        </div>

        <div className="form-actions">
          <button type="button" className="btn btn-sm" onClick={handleUndo} disabled={undoStack.length === 0}>
            Undo
          </button>
          <button type="button" className="btn btn-sm" onClick={handleRedo} disabled={redoStack.length === 0}>
            Redo
          </button>
          <label className="check-row" style={{ marginLeft: '6px' }}>
            <input
              type="checkbox"
              checked={snapToGrid}
              onChange={(e) => setSnapToGrid(e.target.checked)}
            />
            Snap Grid
          </label>
          <select
            className="select select-sm"
            style={{ width: 'auto' }}
            aria-label="Add venue object"
            value=""
            onChange={(e) => {
              if (e.target.value) handleAddObject(e.target.value);
            }}
          >
            <option value="">+ Add Venue Object…</option>
            {Object.entries(VENUE_OBJECT_TEMPLATES).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              setError('');
              setAddModalOpen(true);
            }}
          >
            + Add Table
          </button>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="canvas-frame">
        <div className="svg-stage-wrap">
          <svg
            ref={svgRef}
            className={`svg-stage${dragState?.mode === 'pan' ? ' dragging' : ''}`}
            onPointerDown={handlePointerDownBg}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
            onWheel={handleWheel}
            role="application"
            aria-label="Interactive venue floor plan editor"
          >
            <defs>
              <pattern
                id="venue-grid"
                width={GRID_SIZE}
                height={GRID_SIZE}
                patternUnits="userSpaceOnUse"
              >
                <path
                  d={`M ${GRID_SIZE} 0 L 0 0 0 ${GRID_SIZE}`}
                  fill="none"
                  stroke="#ede6da"
                  strokeWidth="0.8"
                />
              </pattern>
            </defs>

            <rect width="100%" height="100%" fill="#fffdf9" />
            <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
              <rect
                x="-600"
                y="-600"
                width="2600"
                height="2000"
                fill={snapToGrid ? 'url(#venue-grid)' : 'transparent'}
              />

              {/* Venue Objects (Stage, Entrance, Food Stalls, etc.) */}
              {layout.objects.map((obj) => {
                const isSel = selected?.kind === 'object' && selected.id === obj.id;
                const fill =
                  obj.kind === 'stage'
                    ? '#f7ecef'
                    : obj.kind === 'dance'
                      ? '#faf3e4'
                      : '#f2ede4';
                const stroke = isSel
                  ? '#6e1f2d'
                  : obj.kind === 'stage'
                    ? '#c89aa3'
                    : obj.kind === 'dance'
                      ? '#d9c18a'
                      : '#d3c9b9';
                return (
                  <g
                    key={obj.id}
                    transform={`translate(${obj.x}, ${obj.y}) rotate(${obj.rotation || 0})`}
                    style={{ cursor: 'move' }}
                    onPointerDown={(e) => handlePointerDownItem(e, 'object', obj.id, obj)}
                  >
                    <rect
                      x={-obj.width / 2}
                      y={-obj.height / 2}
                      width={obj.width}
                      height={obj.height}
                      rx={obj.kind === 'stage' ? 10 : 6}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={isSel ? 2.5 : 1.5}
                      strokeDasharray={obj.kind === 'entrance' ? '5 4' : undefined}
                    />
                    <text
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fontSize="12"
                      fontWeight="600"
                      letterSpacing="0.06em"
                      fill={obj.kind === 'stage' ? '#6e1f2d' : '#514a42'}
                    >
                      {obj.label.toUpperCase()}
                    </text>
                  </g>
                );
              })}

              {/* Tables */}
              {tables.map((t, idx) => {
                const tid = t.table_id || t.id;
                const pos = layout.tables[tid] || {
                  x: 240 + (idx % 4) * 190,
                  y: 230 + Math.floor(idx / 4) * 170,
                  shape: 'round',
                  rotation: 0,
                };
                const isSel = selected?.kind === 'table' && selected.id === tid;
                const isWarm = Boolean(t.is_warm || t.isWarm);
                const dots = getSeatDots(pos.shape, t.capacity);
                const labelShort = (t.name || tid).split('·')[0].trim();

                return (
                  <g
                    key={tid}
                    transform={`translate(${pos.x}, ${pos.y}) rotate(${pos.rotation || 0})`}
                    style={{ cursor: 'move' }}
                    onPointerDown={(e) => handlePointerDownItem(e, 'table', tid, pos)}
                  >
                    {/* Preview Seat Dots */}
                    {dots.map((d, i) => (
                      <circle
                        key={i}
                        cx={d.x}
                        cy={d.y}
                        r={5.5}
                        fill="#faf7f2"
                        stroke={isSel ? '#6e1f2d' : '#c9bfaF'}
                        strokeWidth={1.3}
                      />
                    ))}

                    {pos.shape === 'rect' ? (
                      <rect
                        x={-68}
                        y={-31}
                        width={136}
                        height={62}
                        rx={8}
                        fill={isWarm ? '#faf3e4' : '#ffffff'}
                        stroke={isSel ? '#6e1f2d' : isWarm ? '#a8843f' : '#cfc5b5'}
                        strokeWidth={isSel ? 2.5 : 1.6}
                      />
                    ) : (
                      <circle
                        r={36}
                        fill={isWarm ? '#faf3e4' : '#ffffff'}
                        stroke={isSel ? '#6e1f2d' : isWarm ? '#a8843f' : '#cfc5b5'}
                        strokeWidth={isSel ? 2.5 : 1.6}
                      />
                    )}

                    <text
                      y={-5}
                      textAnchor="middle"
                      fontSize="11.5"
                      fontWeight="600"
                      fill="#1e1b18"
                    >
                      {labelShort.length > 14 ? `${labelShort.slice(0, 12)}…` : labelShort}
                    </text>
                    <text
                      y={11}
                      textAnchor="middle"
                      fontSize="10.5"
                      fill="#766d63"
                    >
                      {t.capacity} seats{isWarm ? ' · Warm' : ''}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>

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
                setPan({ x: 40, y: 20 });
              }}
            >
              Reset
            </button>
          </div>
        </div>

        {/* Clean Properties Side Panel */}
        <aside className="canvas-side-panel" aria-label="Selected item properties">
          <div className="canvas-side-head">
            <strong className="card-title-sans">
              {selectedTable
                ? 'Table Properties'
                : selectedObject
                  ? 'Object Properties'
                  : 'Inspector'}
            </strong>
            {selected && (
              <button
                type="button"
                className="banner-close"
                aria-label="Clear selection"
                onClick={() => setSelected(null)}
              >
                &times;
              </button>
            )}
          </div>

          <div className="canvas-side-body">
            {!selected && (
              <div className="helper-text" style={{ lineHeight: 1.6 }}>
                <p style={{ marginTop: 0 }}>
                  Click any <strong>table</strong> or <strong>venue object</strong> on the canvas to
                  edit its capacity, shape, rotation, or comfort zone.
                </p>
                <p>
                  Tip: Drag empty space to pan, or hold <strong>Ctrl + Scroll</strong> to zoom.
                  Layout positions save automatically in your browser.
                </p>
              </div>
            )}

            {selectedTable && (() => {
              const tid = selectedTable.table_id || selectedTable.id;
              const pos = layout.tables[tid] || { shape: 'round', rotation: 0 };
              return (
                <div>
                  <div className="form-group">
                    <label htmlFor="prop-table-name">Table Name</label>
                    <input
                      id="prop-table-name"
                      className="input input-sm"
                      value={selectedTable.name || ''}
                      onChange={(e) => onUpdateTable(tid, { name: e.target.value })}
                    />
                  </div>

                  <div className="form-grid-2">
                    <div className="form-group">
                      <label htmlFor="prop-table-cap">Capacity</label>
                      <input
                        id="prop-table-cap"
                        type="number"
                        min={1}
                        max={24}
                        className="input input-sm"
                        value={selectedTable.capacity || 8}
                        onChange={(e) =>
                          onUpdateTable(tid, { capacity: Math.max(1, Number(e.target.value) || 1) })
                        }
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor="prop-table-wc">Wheelchair Slots</label>
                      <input
                        id="prop-table-wc"
                        type="number"
                        min={0}
                        max={selectedTable.capacity || 8}
                        className="input input-sm"
                        value={selectedTable.wheelchair_slots ?? 0}
                        onChange={(e) =>
                          onUpdateTable(tid, {
                            wheelchair_slots: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                      />
                    </div>
                  </div>

                  <div className="form-group">
                    <label>Shape</label>
                    <div className="segmented" style={{ width: '100%' }}>
                      <button
                        type="button"
                        className={`seg-btn${pos.shape === 'round' ? ' active' : ''}`}
                        style={{ flex: 1 }}
                        onClick={() => updateTableLayout(tid, { shape: 'round' })}
                      >
                        Round
                      </button>
                      <button
                        type="button"
                        className={`seg-btn${pos.shape === 'rect' ? ' active' : ''}`}
                        style={{ flex: 1 }}
                        onClick={() => updateTableLayout(tid, { shape: 'rect' })}
                      >
                        Rectangular
                      </button>
                    </div>
                  </div>

                  <div className="form-group">
                    <label htmlFor="prop-table-rot">
                      Rotation: <strong>{pos.rotation || 0}°</strong>
                    </label>
                    <input
                      id="prop-table-rot"
                      type="range"
                      min={0}
                      max={345}
                      step={15}
                      style={{ width: '100%' }}
                      value={pos.rotation || 0}
                      onChange={(e) =>
                        updateTableLayout(tid, { rotation: Number(e.target.value) })
                      }
                    />
                  </div>

                  <div className="form-group" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedTable.is_warm || selectedTable.isWarm)}
                        onChange={(e) =>
                          onUpdateTable(tid, { is_warm: e.target.checked, isWarm: e.target.checked })
                        }
                      />
                      Warm zone (near stage / heaters)
                    </label>
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedTable.near_draught)}
                        onChange={(e) => onUpdateTable(tid, { near_draught: e.target.checked })}
                      />
                      Near AC draught / doorway
                    </label>
                  </div>

                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    style={{ width: '100%', marginTop: '12px' }}
                    onClick={async () => {
                      if (!window.confirm(`Delete ${selectedTable.name}?`)) return;
                      await onDeleteTable(tid);
                      setSelected(null);
                    }}
                  >
                    Delete Table
                  </button>
                </div>
              );
            })()}

            {selectedObject && (
              <div>
                <div className="form-group">
                  <label htmlFor="prop-obj-label">Label</label>
                  <input
                    id="prop-obj-label"
                    className="input input-sm"
                    value={selectedObject.label}
                    onChange={(e) => updateObject(selectedObject.id, { label: e.target.value })}
                  />
                </div>
                <div className="form-grid-2">
                  <div className="form-group">
                    <label htmlFor="prop-obj-w">Width</label>
                    <input
                      id="prop-obj-w"
                      type="number"
                      min={40}
                      max={600}
                      className="input input-sm"
                      value={selectedObject.width}
                      onChange={(e) =>
                        updateObject(selectedObject.id, {
                          width: Math.max(40, Number(e.target.value) || 80),
                        })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="prop-obj-h">Height</label>
                    <input
                      id="prop-obj-h"
                      type="number"
                      min={30}
                      max={400}
                      className="input input-sm"
                      value={selectedObject.height}
                      onChange={(e) =>
                        updateObject(selectedObject.id, {
                          height: Math.max(30, Number(e.target.value) || 40),
                        })
                      }
                    />
                  </div>
                </div>
                <div className="form-group">
                  <label htmlFor="prop-obj-rot">
                    Rotation: <strong>{selectedObject.rotation || 0}°</strong>
                  </label>
                  <input
                    id="prop-obj-rot"
                    type="range"
                    min={0}
                    max={345}
                    step={15}
                    style={{ width: '100%' }}
                    value={selectedObject.rotation || 0}
                    onChange={(e) =>
                      updateObject(selectedObject.id, { rotation: Number(e.target.value) })
                    }
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  style={{ width: '100%' }}
                  onClick={() => deleteObject(selectedObject.id)}
                >
                  Remove Object
                </button>
              </div>
            )}
          </div>
        </aside>
      </div>

      {addModalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setAddModalOpen(false)}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2 className="card-title">Add Table</h2>
              <button
                type="button"
                className="banner-close"
                onClick={() => setAddModalOpen(false)}
              >
                &times;
              </button>
            </div>
            <form onSubmit={handleCreateTable}>
              <div className="form-group">
                <label htmlFor="new-table-name">Table Name *</label>
                <input
                  id="new-table-name"
                  className="input"
                  placeholder="e.g. Table 8 · Lotus"
                  value={newTable.name}
                  onChange={(e) => setNewTable({ ...newTable, name: e.target.value })}
                  required
                  autoFocus
                />
              </div>
              <div className="form-grid-3">
                <div className="form-group">
                  <label htmlFor="new-table-cap">Capacity</label>
                  <input
                    id="new-table-cap"
                    type="number"
                    min={1}
                    max={24}
                    className="input"
                    value={newTable.capacity}
                    onChange={(e) => setNewTable({ ...newTable, capacity: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="new-table-shape">Shape</label>
                  <select
                    id="new-table-shape"
                    className="select"
                    value={newTable.shape}
                    onChange={(e) => setNewTable({ ...newTable, shape: e.target.value })}
                  >
                    <option value="round">Round</option>
                    <option value="rect">Rectangular</option>
                  </select>
                </div>
                <div className="form-group">
                  <label htmlFor="new-table-wc">Wheelchair Slots</label>
                  <input
                    id="new-table-wc"
                    type="number"
                    min={0}
                    className="input"
                    value={newTable.wheelchair_slots}
                    onChange={(e) =>
                      setNewTable({ ...newTable, wheelchair_slots: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="form-group" style={{ display: 'flex', gap: '18px', flexWrap: 'wrap' }}>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={newTable.is_warm}
                    onChange={(e) => setNewTable({ ...newTable, is_warm: e.target.checked })}
                  />
                  Warm table
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={newTable.near_draught}
                    onChange={(e) => setNewTable({ ...newTable, near_draught: e.target.checked })}
                  />
                  Near draught
                </label>
              </div>
              <div className="form-actions" style={{ justifyContent: 'flex-end', marginTop: '18px' }}>
                <button type="button" className="btn" onClick={() => setAddModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Create Table
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
