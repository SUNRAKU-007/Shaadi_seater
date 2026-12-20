import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  VENUE_OBJECT_TEMPLATES,
  validateImportedLayout,
} from '../utils/venueLayoutStore.js';
import ErrorBanner from './ErrorBanner.jsx';

const GRID_SIZE = 20;
const ALIGN_THRESHOLD = 6;

function snapToGridVal(val, enabled) {
  return enabled ? Math.round(val / GRID_SIZE) * GRID_SIZE : Math.round(val);
}

function getTableDims(shape, capacity) {
  const cap = Math.max(1, Number(capacity) || 8);
  if (shape === 'rect') {
    const perSide = Math.ceil(cap / 2);
    const width = Math.max(116, perSide * 28 + 20);
    const height = 62;
    return { width, height, radius: 0 };
  }
  const radius = Math.max(32, Math.min(54, 24 + cap * 1.4));
  return { width: radius * 2, height: radius * 2, radius };
}

function getSeatCoords(shape, capacity) {
  const count = Math.max(1, Math.min(30, Number(capacity) || 8));
  const dims = getTableDims(shape, count);
  const pts = [];
  if (shape === 'rect') {
    const top = Math.ceil(count / 2);
    const bottom = count - top;
    for (let i = 0; i < top; i++) {
      const x = top === 1 ? 0 : -dims.width / 2 + 18 + (i * (dims.width - 36)) / (top - 1);
      pts.push({ x, y: -dims.height / 2 - 12 });
    }
    for (let i = 0; i < bottom; i++) {
      const x = bottom === 1 ? 0 : -dims.width / 2 + 18 + (i * (dims.width - 36)) / (bottom - 1);
      pts.push({ x, y: dims.height / 2 + 12 });
    }
  } else {
    const r = dims.radius + 12;
    for (let i = 0; i < count; i++) {
      const a = (2 * Math.PI * i) / count - Math.PI / 2;
      pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
    }
  }
  return pts;
}

const OBJECT_STYLES = {
  stage: { fill: '#f7ecef', stroke: '#b87f8b', text: '#6e1f2d', radius: 10 },
  entrance: { fill: '#edf6f5', stroke: '#7fa8a3', text: '#2d6f6a', radius: 6, dash: '5 4' },
  exit: { fill: '#fceeee', stroke: '#c9888a', text: '#a3262a', radius: 6, dash: '5 4' },
  food: { fill: '#faf3e4', stroke: '#c9af73', text: '#6b501b', radius: 6 },
  dj: { fill: '#eef2f8', stroke: '#849bbd', text: '#2f4d7a', radius: 6 },
  dance: { fill: '#fdf9f0', stroke: '#d6be86', text: '#7d6229', radius: 8, dash: '6 4' },
  bar: { fill: '#f3eee6', stroke: '#b9ae9c', text: '#514a42', radius: 6 },
  photo: { fill: '#f5eef5', stroke: '#b091b0', text: '#5c3c5c', radius: 6 },
};

export default function VenueDesigner({
  mode,
  tables,
  arrangement,
  layout,
  onChangeLayout,
  onAddTable,
  onUpdateTable,
  onDeleteTable,
}) {
  const svgRef = useRef(null);
  const fileInputRef = useRef(null);

  const [snapGrid, setSnapGrid] = useState(true);
  const [showGuides, setShowGuides] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 40, y: 20 });
  const [selected, setSelected] = useState(null); // { kind: 'table' | 'object', id }
  const [dragState, setDragState] = useState(null);
  const [guides, setGuides] = useState({ x: null, y: null });

  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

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

  // Read-only occupied seat counts per table (geometry stays separate from assignments)
  const occupiedCountByTable = useMemo(() => {
    const map = new Map();
    const assignments = arrangement?.assignments || {};
    for (const tid of Object.values(assignments)) {
      map.set(tid, (map.get(tid) || 0) + 1);
    }
    return map;
  }, [arrangement]);

  const totalCapacity = tables.reduce((s, t) => s + (Number(t.capacity) || 0), 0);
  const totalOccupied = tables.reduce(
    (s, t) => s + Math.min(Number(t.capacity) || 0, occupiedCountByTable.get(t.table_id || t.id) || 0),
    0
  );

  const pushUndo = useCallback((prevLayout) => {
    setUndoStack((s) => [...s.slice(-30), prevLayout]);
    setRedoStack([]);
  }, []);

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, layout]);
    onChangeLayout(prev);
  }, [undoStack, layout, onChangeLayout]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, layout]);
    onChangeLayout(next);
  }, [redoStack, layout, onChangeLayout]);

  const deleteObject = useCallback(
    (objId) => {
      pushUndo(layout);
      onChangeLayout({
        ...layout,
        objects: layout.objects.filter((o) => o.id !== objId),
      });
      setSelected(null);
    },
    [layout, onChangeLayout, pushUndo]
  );

  // Keyboard shortcuts: Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y / Delete
  useEffect(() => {
    function onKeyDown(e) {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected?.kind === 'object') {
        e.preventDefault();
        deleteObject(selected.id);
      } else if (e.key === 'Escape') {
        setSelected(null);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo, selected, deleteObject]);

  function clientToSvg(clientX, clientY) {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom,
    };
  }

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

    tables.forEach((t, idx) => {
      const tid = t.table_id || t.id;
      const pos = layout.tables[tid] || {
        x: 240 + (idx % 4) * 200,
        y: 320 + Math.floor(idx / 4) * 185,
        shape: 'round',
      };
      const dims = getTableDims(pos.shape, t.capacity);
      const pad = 26;
      minX = Math.min(minX, pos.x - dims.width / 2 - pad);
      maxX = Math.max(maxX, pos.x + dims.width / 2 + pad);
      minY = Math.min(minY, pos.y - dims.height / 2 - pad);
      maxY = Math.max(maxY, pos.y + dims.height / 2 + pad);
    });

    if (!Number.isFinite(minX)) {
      setZoom(1);
      setPan({ x: 40, y: 20 });
      return;
    }

    const contentW = Math.max(200, maxX - minX);
    const contentH = Math.max(200, maxY - minY);
    const margin = 56;
    const scaleX = (rect.width - margin * 2) / contentW;
    const scaleY = (rect.height - margin * 2) / contentH;
    const nextZoom = Math.max(0.35, Math.min(1.4, Number(Math.min(scaleX, scaleY).toFixed(2))));

    setZoom(nextZoom);
    setPan({
      x: Math.round(rect.width / 2 - ((minX + maxX) / 2) * nextZoom),
      y: Math.round(rect.height / 2 - ((minY + maxY) / 2) * nextZoom),
    });
  }

  // Compute smart center alignment guides against all other items
  function computeSnap(targetKind, targetId, rawX, rawY) {
    let x = rawX;
    let y = rawY;
    let guideX = null;
    let guideY = null;

    if (showGuides) {
      const anchors = [];
      for (const t of tables) {
        const tid = t.table_id || t.id;
        if (targetKind === 'table' && tid === targetId) continue;
        const p = layout.tables[tid];
        if (p) anchors.push({ x: p.x, y: p.y });
      }
      for (const o of layout.objects) {
        if (targetKind === 'object' && o.id === targetId) continue;
        anchors.push({ x: o.x, y: o.y });
      }

      for (const a of anchors) {
        if (guideX === null && Math.abs(rawX - a.x) <= ALIGN_THRESHOLD) {
          x = a.x;
          guideX = a.x;
        }
        if (guideY === null && Math.abs(rawY - a.y) <= ALIGN_THRESHOLD) {
          y = a.y;
          guideY = a.y;
        }
      }
    }

    if (guideX === null) x = snapToGridVal(x, snapGrid);
    if (guideY === null) y = snapToGridVal(y, snapGrid);

    return { x, y, guideX, guideY };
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

  function handlePointerDownItem(e, kind, id, pos) {
    e.stopPropagation();
    if (e.button !== 0) return;
    const pt = clientToSvg(e.clientX, e.clientY);
    setSelected({ kind, id });
    setDragState({
      mode: 'move',
      kind,
      id,
      offsetX: pt.x - pos.x,
      offsetY: pt.y - pos.y,
      initialLayout: layout,
      moved: false,
    });
  }

  function handlePointerDownResize(e, obj) {
    e.stopPropagation();
    if (e.button !== 0) return;
    const pt = clientToSvg(e.clientX, e.clientY);
    setDragState({
      mode: 'resize',
      id: obj.id,
      startPt: pt,
      origW: obj.width,
      origH: obj.height,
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
    if (!dragState.moved) {
      pushUndo(dragState.initialLayout);
      setDragState((prev) => ({ ...prev, moved: true }));
    }

    if (dragState.mode === 'resize') {
      const dx = pt.x - dragState.startPt.x;
      const dy = pt.y - dragState.startPt.y;
      const nw = Math.max(50, snapToGridVal(dragState.origW + dx * 2, snapGrid));
      const nh = Math.max(32, snapToGridVal(dragState.origH + dy * 2, snapGrid));
      onChangeLayout({
        ...layout,
        objects: layout.objects.map((o) =>
          o.id === dragState.id ? { ...o, width: nw, height: nh } : o
        ),
      });
      return;
    }

    const { x, y, guideX, guideY } = computeSnap(
      dragState.kind,
      dragState.id,
      pt.x - dragState.offsetX,
      pt.y - dragState.offsetY
    );
    setGuides({ x: guideX, y: guideY });

    if (dragState.kind === 'table') {
      const cur = layout.tables[dragState.id] || { shape: 'round', rotation: 0 };
      onChangeLayout({
        ...layout,
        tables: {
          ...layout.tables,
          [dragState.id]: { ...cur, x, y },
        },
      });
    } else {
      onChangeLayout({
        ...layout,
        objects: layout.objects.map((o) =>
          o.id === dragState.id ? { ...o, x, y } : o
        ),
      });
    }
  }

  function handlePointerUp() {
    setDragState(null);
    setGuides({ x: null, y: null });
  }

  function handleWheel(e) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    setZoom((z) => Math.max(0.35, Math.min(2.2, Number((z + delta).toFixed(2)))));
  }

  function handleAddObject(kind) {
    const tpl = VENUE_OBJECT_TEMPLATES[kind];
    if (!tpl) return;
    pushUndo(layout);
    const obj = {
      id: `obj-${Date.now()}`,
      kind,
      label: tpl.label,
      x: snapToGridVal(460 + (layout.objects.length % 4) * 20, snapGrid),
      y: snapToGridVal(260 + (layout.objects.length % 4) * 20, snapGrid),
      width: tpl.width,
      height: tpl.height,
      rotation: 0,
    };
    onChangeLayout({ ...layout, objects: [...layout.objects, obj] });
    setSelected({ kind: 'object', id: obj.id });
  }

  function duplicateObject(obj) {
    pushUndo(layout);
    const copy = {
      ...obj,
      id: `obj-${Date.now()}`,
      x: obj.x + 28,
      y: obj.y + 28,
    };
    onChangeLayout({ ...layout, objects: [...layout.objects, copy] });
    setSelected({ kind: 'object', id: copy.id });
  }

  function updateTableLayout(tableId, patch) {
    pushUndo(layout);
    const cur = layout.tables[tableId] || { x: 420, y: 340, shape: 'round', rotation: 0 };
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

  function handleExportJson() {
    const blob = new Blob([JSON.stringify(layout, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'shaadi-venue-layout.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setNotice('Exported venue layout JSON.');
  }

  async function handleImportJson(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const text = await file.text();
      const parsed = validateImportedLayout(JSON.parse(text));
      pushUndo(layout);
      onChangeLayout(parsed);
      setNotice('Restored venue layout from JSON.');
    } catch (err) {
      setError(err.message || 'Could not import layout file.');
    } finally {
      e.target.value = '';
    }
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
              x: snapToGridVal(460, snapGrid),
              y: snapToGridVal(360, snapGrid),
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* Clean Figma-style Top Bar */}
      <div className="canvas-topbar">
        <div>
          <h1 className="page-title" style={{ fontSize: '28px' }}>
            Venue Designer
          </h1>
          <p className="helper-text" style={{ margin: '2px 0 0' }}>
            {tables.length} tables &middot; {totalOccupied} occupied / {totalCapacity} seats &middot;{' '}
            {mode === 'api'
              ? 'Table metadata syncs to API · geometry saved locally'
              : 'Geometry saved automatically in browser'}
          </p>
        </div>

        <div className="form-actions">
          <button
            type="button"
            className="btn btn-sm"
            title="Undo (Ctrl+Z)"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
          >
            Undo
          </button>
          <button
            type="button"
            className="btn btn-sm"
            title="Redo (Ctrl+Shift+Z)"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
          >
            Redo
          </button>

          <select
            className="select select-sm"
            style={{ width: 'auto' }}
            aria-label="Add venue object"
            value=""
            onChange={(e) => {
              if (e.target.value) handleAddObject(e.target.value);
            }}
          >
            <option value="">+ Venue Object…</option>
            {Object.entries(VENUE_OBJECT_TEMPLATES).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="btn btn-sm"
            onClick={handleExportJson}
            title="Download floor geometry as JSON"
          >
            Export JSON
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => fileInputRef.current?.click()}
            title="Restore floor geometry from JSON"
          >
            Import JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={handleImportJson}
          />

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

      {notice && (
        <div className="banner banner-success" role="status" style={{ marginBottom: '10px', padding: '8px 14px' }}>
          <span>{notice}</span>
          <button
            type="button"
            className="banner-close"
            onClick={() => setNotice('')}
            aria-label="Dismiss notice"
          >
            &times;
          </button>
        </div>
      )}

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
            aria-label="Interactive wedding venue designer canvas"
          >
            <defs>
              <pattern
                id="designer-grid"
                width={GRID_SIZE}
                height={GRID_SIZE}
                patternUnits="userSpaceOnUse"
              >
                <path
                  d={`M ${GRID_SIZE} 0 L 0 0 0 ${GRID_SIZE}`}
                  fill="none"
                  stroke="#ede6da"
                  strokeWidth="0.75"
                />
              </pattern>
            </defs>

            <rect width="100%" height="100%" fill="#fffdf9" />

            <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
              {/* Infinite Grid */}
              <rect
                x="-1200"
                y="-1200"
                width="3600"
                height="3000"
                fill={snapGrid ? 'url(#designer-grid)' : 'transparent'}
              />

              {/* Smart Center Alignment Guides */}
              {guides.x !== null && (
                <line
                  x1={guides.x}
                  y1={-1200}
                  x2={guides.x}
                  y2={1800}
                  stroke="#a8843f"
                  strokeWidth={1.2}
                  strokeDasharray="4 4"
                />
              )}
              {guides.y !== null && (
                <line
                  x1={-1200}
                  y1={guides.y}
                  x2={2400}
                  y2={guides.y}
                  stroke="#a8843f"
                  strokeWidth={1.2}
                  strokeDasharray="4 4"
                />
              )}

              {/* Venue Objects (Stage, Entrance, Exits, Food, DJ, Dance Floor, Bar, Photo) */}
              {layout.objects.map((obj) => {
                const isSel = selected?.kind === 'object' && selected.id === obj.id;
                const st = OBJECT_STYLES[obj.kind] || OBJECT_STYLES.bar;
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
                      rx={st.radius}
                      fill={st.fill}
                      stroke={isSel ? '#6e1f2d' : st.stroke}
                      strokeWidth={isSel ? 2.4 : 1.4}
                      strokeDasharray={st.dash}
                    />
                    <text
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fontSize="11"
                      fontWeight="600"
                      letterSpacing="0.06em"
                      fill={st.text}
                    >
                      {obj.label.toUpperCase()}
                    </text>

                    {/* Direct Resize Handle when selected */}
                    {isSel && (
                      <rect
                        x={obj.width / 2 - 5}
                        y={obj.height / 2 - 5}
                        width={10}
                        height={10}
                        rx={2}
                        fill="#6e1f2d"
                        stroke="#fffdf9"
                        strokeWidth={1.5}
                        style={{ cursor: 'nwse-resize' }}
                        onPointerDown={(e) => handlePointerDownResize(e, obj)}
                      />
                    )}
                  </g>
                );
              })}

              {/* Tables + Individual Occupied / Available Seats */}
              {tables.map((t, idx) => {
                const tid = t.table_id || t.id;
                const pos = layout.tables[tid] || {
                  x: 240 + (idx % 4) * 210,
                  y: 320 + Math.floor(idx / 4) * 185,
                  shape: 'round',
                  rotation: 0,
                };
                const dims = getTableDims(pos.shape, t.capacity);
                const seats = getSeatCoords(pos.shape, t.capacity);
                const occupied = occupiedCountByTable.get(tid) || 0;
                const isSel = selected?.kind === 'table' && selected.id === tid;
                const isWarm = Boolean(t.is_warm || t.isWarm);
                const labelShort = (t.name || tid).split('·')[0].trim();

                return (
                  <g
                    key={tid}
                    transform={`translate(${pos.x}, ${pos.y}) rotate(${pos.rotation || 0})`}
                    style={{ cursor: 'move' }}
                    onPointerDown={(e) => handlePointerDownItem(e, 'table', tid, pos)}
                  >
                    {/* Selection Halo */}
                    {isSel &&
                      (pos.shape === 'rect' ? (
                        <rect
                          x={-dims.width / 2 - 22}
                          y={-dims.height / 2 - 22}
                          width={dims.width + 44}
                          height={dims.height + 44}
                          rx={14}
                          fill="rgba(110, 31, 45, 0.04)"
                          stroke="#6e1f2d"
                          strokeWidth={1.1}
                          strokeDasharray="4 3"
                          pointerEvents="none"
                        />
                      ) : (
                        <circle
                          r={dims.radius + 23}
                          fill="rgba(110, 31, 45, 0.04)"
                          stroke="#6e1f2d"
                          strokeWidth={1.1}
                          strokeDasharray="4 3"
                          pointerEvents="none"
                        />
                      ))}

                    {/* Individual Seats */}
                    {seats.map((pt, i) => {
                      const isOcc = i < occupied;
                      return (
                        <circle
                          key={i}
                          cx={pt.x}
                          cy={pt.y}
                          r={6}
                          fill={isOcc ? '#ecd7db' : '#fffdf9'}
                          stroke={isSel ? '#6e1f2d' : isOcc ? '#8c3b49' : '#c6bcac'}
                          strokeWidth={isOcc ? 1.5 : 1.2}
                          strokeDasharray={!isOcc ? '2.5 2' : undefined}
                        />
                      );
                    })}

                    {/* Table Body */}
                    {pos.shape === 'rect' ? (
                      <rect
                        x={-dims.width / 2}
                        y={-dims.height / 2}
                        width={dims.width}
                        height={dims.height}
                        rx={8}
                        fill={isWarm ? '#faf3e4' : '#ffffff'}
                        stroke={isSel ? '#6e1f2d' : isWarm ? '#a8843f' : '#cfc5b5'}
                        strokeWidth={isSel ? 2.5 : 1.5}
                      />
                    ) : (
                      <circle
                        r={dims.radius}
                        fill={isWarm ? '#faf3e4' : '#ffffff'}
                        stroke={isSel ? '#6e1f2d' : isWarm ? '#a8843f' : '#cfc5b5'}
                        strokeWidth={isSel ? 2.5 : 1.5}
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
                      fontSize="10"
                      fill={occupied > Number(t.capacity) ? '#a3262a' : '#766d63'}
                    >
                      {occupied}/{t.capacity} seated
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>

          {/* Visual State Legend */}
          <div className="canvas-legend" aria-label="Object state legend">
            <span>
              <span className="legend-dot" style={{ background: '#ecd7db', border: '1.5px solid #8c3b49' }} />
              Occupied seat
            </span>
            <span>
              <span className="legend-dot" style={{ background: '#fffdf9', border: '1px dashed #b9ae9c' }} />
              Available seat
            </span>
            <span>
              <span className="legend-dot" style={{ background: 'transparent', border: '2px solid #6e1f2d' }} />
              Selected
            </span>
          </div>

          {/* Floating Canvas Controls */}
          <div className="canvas-floating-controls">
            <button
              type="button"
              className="btn btn-sm btn-icon"
              aria-label="Zoom out"
              onClick={() => setZoom((z) => Math.max(0.35, Number((z - 0.1).toFixed(2))))}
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
            <label className="check-row" style={{ marginLeft: '6px', paddingRight: '4px', fontSize: '12px' }}>
              <input
                type="checkbox"
                checked={snapGrid}
                onChange={(e) => setSnapGrid(e.target.checked)}
              />
              Grid
            </label>
            <label className="check-row" style={{ paddingRight: '4px', fontSize: '12px' }}>
              <input
                type="checkbox"
                checked={showGuides}
                onChange={(e) => setShowGuides(e.target.checked)}
              />
              Guides
            </label>
          </div>
        </div>

        {/* Properties Side Panel */}
        <aside className="canvas-side-panel" aria-label="Selected object properties">
          <div className="canvas-side-head">
            <strong className="card-title-sans">
              {selectedTable
                ? 'Table Properties'
                : selectedObject
                  ? 'Venue Object'
                  : 'Properties & Layers'}
            </strong>
            {selected && (
              <button
                type="button"
                className="banner-close"
                aria-label="Deselect"
                onClick={() => setSelected(null)}
              >
                &times;
              </button>
            )}
          </div>

          <div className="canvas-side-body">
            {!selected && (
              <div>
                <p className="helper-text" style={{ marginTop: 0 }}>
                  Select any item on the canvas to edit its geometry, rotation, or table properties.
                  Hold <strong>Ctrl + Scroll</strong> to zoom, drag background to pan.
                </p>

                <div className="drawer-label" style={{ marginTop: '18px' }}>
                  Venue Objects ({layout.objects.length})
                </div>
                {layout.objects.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    className="unseated-item"
                    onClick={() => setSelected({ kind: 'object', id: o.id })}
                  >
                    <span style={{ fontSize: '13px', fontWeight: 500 }}>{o.label}</span>
                    <span className="pill" style={{ textTransform: 'capitalize' }}>
                      {o.kind}
                    </span>
                  </button>
                ))}

                <div className="drawer-label" style={{ marginTop: '18px' }}>
                  Tables ({tables.length})
                </div>
                {tables.map((t) => {
                  const tid = t.table_id || t.id;
                  const occ = occupiedCountByTable.get(tid) || 0;
                  return (
                    <button
                      key={tid}
                      type="button"
                      className="unseated-item"
                      onClick={() => setSelected({ kind: 'table', id: tid })}
                    >
                      <span style={{ fontSize: '13px', fontWeight: 500 }}>{t.name}</span>
                      <span className="pill">
                        {occ}/{t.capacity}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {selectedTable && (() => {
              const tid = selectedTable.table_id || selectedTable.id;
              const pos = layout.tables[tid] || { x: 0, y: 0, shape: 'round', rotation: 0 };
              const occ = occupiedCountByTable.get(tid) || 0;
              return (
                <div>
                  <div className="drawer-section">
                    <div className="form-group">
                      <label htmlFor="vd-t-name">Table Name</label>
                      <input
                        id="vd-t-name"
                        className="input input-sm"
                        value={selectedTable.name || ''}
                        onChange={(e) => onUpdateTable(tid, { name: e.target.value })}
                      />
                    </div>
                    <div className="form-grid-2">
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="vd-t-cap">Capacity</label>
                        <input
                          id="vd-t-cap"
                          type="number"
                          min={1}
                          max={30}
                          className="input input-sm"
                          value={selectedTable.capacity || 8}
                          onChange={(e) =>
                            onUpdateTable(tid, { capacity: Math.max(1, Number(e.target.value) || 1) })
                          }
                        />
                      </div>
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="vd-t-wc">Wheelchair</label>
                        <input
                          id="vd-t-wc"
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
                    <div className="helper-text" style={{ marginTop: '8px' }}>
                      Seats: <strong>{occ}</strong> occupied,{' '}
                      <strong>{Math.max(0, (selectedTable.capacity || 0) - occ)}</strong> available
                    </div>
                  </div>

                  <div className="drawer-section">
                    <div className="drawer-label">Geometry</div>
                    <div className="form-group">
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
                    <div className="form-grid-2">
                      <div className="form-group">
                        <label htmlFor="vd-t-x">X</label>
                        <input
                          id="vd-t-x"
                          type="number"
                          className="input input-sm"
                          value={Math.round(pos.x)}
                          onChange={(e) => updateTableLayout(tid, { x: Number(e.target.value) || 0 })}
                        />
                      </div>
                      <div className="form-group">
                        <label htmlFor="vd-t-y">Y</label>
                        <input
                          id="vd-t-y"
                          type="number"
                          className="input input-sm"
                          value={Math.round(pos.y)}
                          onChange={(e) => updateTableLayout(tid, { y: Number(e.target.value) || 0 })}
                        />
                      </div>
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <label htmlFor="vd-t-rot" style={{ marginBottom: 0 }}>
                          Rotation: <strong>{pos.rotation || 0}°</strong>
                        </label>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() =>
                            updateTableLayout(tid, { rotation: ((pos.rotation || 0) + 90) % 360 })
                          }
                        >
                          +90°
                        </button>
                      </div>
                      <input
                        id="vd-t-rot"
                        type="range"
                        min={0}
                        max={345}
                        step={15}
                        style={{ width: '100%', marginTop: '6px' }}
                        value={pos.rotation || 0}
                        onChange={(e) =>
                          updateTableLayout(tid, { rotation: Number(e.target.value) })
                        }
                      />
                    </div>
                  </div>

                  <div className="drawer-section">
                    <div className="drawer-label">Environment</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <label className="check-row">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedTable.is_warm || selectedTable.isWarm)}
                          onChange={(e) =>
                            onUpdateTable(tid, {
                              is_warm: e.target.checked,
                              isWarm: e.target.checked,
                            })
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
                  </div>

                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    style={{ width: '100%' }}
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
                  <label htmlFor="vd-o-label">Label</label>
                  <input
                    id="vd-o-label"
                    className="input input-sm"
                    value={selectedObject.label}
                    onChange={(e) => updateObject(selectedObject.id, { label: e.target.value })}
                  />
                </div>
                <div className="form-grid-2">
                  <div className="form-group">
                    <label htmlFor="vd-o-x">X</label>
                    <input
                      id="vd-o-x"
                      type="number"
                      className="input input-sm"
                      value={Math.round(selectedObject.x)}
                      onChange={(e) =>
                        updateObject(selectedObject.id, { x: Number(e.target.value) || 0 })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="vd-o-y">Y</label>
                    <input
                      id="vd-o-y"
                      type="number"
                      className="input input-sm"
                      value={Math.round(selectedObject.y)}
                      onChange={(e) =>
                        updateObject(selectedObject.id, { y: Number(e.target.value) || 0 })
                      }
                    />
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-group">
                    <label htmlFor="vd-o-w">Width</label>
                    <input
                      id="vd-o-w"
                      type="number"
                      min={50}
                      max={800}
                      className="input input-sm"
                      value={selectedObject.width}
                      onChange={(e) =>
                        updateObject(selectedObject.id, {
                          width: Math.max(50, Number(e.target.value) || 100),
                        })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="vd-o-h">Height</label>
                    <input
                      id="vd-o-h"
                      type="number"
                      min={32}
                      max={600}
                      className="input input-sm"
                      value={selectedObject.height}
                      onChange={(e) =>
                        updateObject(selectedObject.id, {
                          height: Math.max(32, Number(e.target.value) || 50),
                        })
                      }
                    />
                  </div>
                </div>
                <div className="form-group">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label htmlFor="vd-o-rot" style={{ marginBottom: 0 }}>
                      Rotation: <strong>{selectedObject.rotation || 0}°</strong>
                    </label>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() =>
                        updateObject(selectedObject.id, {
                          rotation: ((selectedObject.rotation || 0) + 90) % 360,
                        })
                      }
                    >
                      +90°
                    </button>
                  </div>
                  <input
                    id="vd-o-rot"
                    type="range"
                    min={0}
                    max={345}
                    step={15}
                    style={{ width: '100%', marginTop: '6px' }}
                    value={selectedObject.rotation || 0}
                    onChange={(e) =>
                      updateObject(selectedObject.id, { rotation: Number(e.target.value) })
                    }
                  />
                </div>
                <div className="form-actions" style={{ marginTop: '14px' }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ flex: 1 }}
                    onClick={() => duplicateObject(selectedObject)}
                  >
                    Duplicate
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    style={{ flex: 1 }}
                    onClick={() => deleteObject(selectedObject.id)}
                  >
                    Remove
                  </button>
                </div>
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
                <label htmlFor="vd-new-name">Table Name *</label>
                <input
                  id="vd-new-name"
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
                  <label htmlFor="vd-new-cap">Capacity</label>
                  <input
                    id="vd-new-cap"
                    type="number"
                    min={1}
                    max={30}
                    className="input"
                    value={newTable.capacity}
                    onChange={(e) => setNewTable({ ...newTable, capacity: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="vd-new-shape">Shape</label>
                  <select
                    id="vd-new-shape"
                    className="select"
                    value={newTable.shape}
                    onChange={(e) => setNewTable({ ...newTable, shape: e.target.value })}
                  >
                    <option value="round">Round</option>
                    <option value="rect">Rectangular</option>
                  </select>
                </div>
                <div className="form-group">
                  <label htmlFor="vd-new-wc">Wheelchair</label>
                  <input
                    id="vd-new-wc"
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
