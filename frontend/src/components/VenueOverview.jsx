import React, { useEffect, useMemo, useState } from 'react';
import { RELATION_TAGS } from '../data/mockWeddingData.js';
import { getInitials } from '../utils/seatingSolver.js';
import GuestInspector from './GuestInspector.jsx';
import SeatPickerModal from './SeatPickerModal.jsx';
import TableNode from './TableNode.jsx';

const TABLES_PER_PAGE = 12;

export default function VenueOverview({
  tables,
  guests,
  evaluation,
  onMoveOrSwap,
  onUpdateGuest,
  onCreateGuestAtSeat,
  onAutoArrange,
  onOpenRelationships,
  autoArrangeLabel = '✦ Auto-Arrange Seats',
  autoArrangeDisabled = false,
  hideKpiStrip = false,
}) {
  const isLargeEvent = tables.length > 16;
  const [viewMode, setViewMode] = useState(isLargeEvent ? 'grid' : 'floor');
  const [search, setSearch] = useState('');
  const [sideFilter, setSideFilter] = useState('all');
  const [relationFilter, setRelationFilter] = useState('all');
  const [vipOnly, setVipOnly] = useState(false);
  const [unassignedOnly, setUnassignedOnly] = useState(false);

  const [page, setPage] = useState(1);
  const [showAllTables, setShowAllTables] = useState(false);
  const [jumpTableId, setJumpTableId] = useState('');

  const [selectedGuestId, setSelectedGuestId] = useState(() => guests[0]?.id || null);
  const [swapSourceId, setSwapSourceId] = useState(null);
  const [pickerTarget, setPickerTarget] = useState(null);
  const [unassignedDragOver, setUnassignedDragOver] = useState(false);

  useEffect(() => {
    setPage(1);
  }, [search, sideFilter, relationFilter, vipOnly, unassignedOnly, tables.length]);

  useEffect(() => {
    if (tables.length > 16) {
      setViewMode('grid');
    }
  }, [tables.length]);

  const { kpis, tableMetrics, guestStatuses, unassignedGuests } = evaluation;

  const hasActiveFilter = Boolean(
    search.trim() || sideFilter !== 'all' || relationFilter !== 'all' || vipOnly || unassignedOnly
  );

  const matchingGuestIds = useMemo(() => {
    const q = search.trim().toLowerCase();
    const ids = new Set();
    for (const g of guests) {
      if (sideFilter !== 'all' && g.side !== sideFilter) continue;
      if (relationFilter !== 'all' && g.relation !== relationFilter) continue;
      if (vipOnly && !g.isVip && !g.mustSitWarmVip) continue;
      if (unassignedOnly && g.tableId) continue;
      if (
        q &&
        !(
          (g.name || '').toLowerCase().includes(q) ||
          (g.relation || '').toLowerCase().includes(q) ||
          (g.household || '').toLowerCase().includes(q) ||
          (g.id || '').toLowerCase().includes(q)
        )
      ) {
        continue;
      }
      ids.add(g.id);
    }
    return ids;
  }, [guests, search, sideFilter, relationFilter, vipOnly, unassignedOnly]);

  const selectedGuest = useMemo(
    () => guests.find((g) => g.id === selectedGuestId) || null,
    [guests, selectedGuestId]
  );

  const swapSourceGuest = useMemo(
    () => guests.find((g) => g.id === swapSourceId) || null,
    [guests, swapSourceId]
  );

  const vipTables = useMemo(() => {
    const list = tables.filter((t) => t.isVip);
    if (jumpTableId) {
      return list.filter((t) => t.id === jumpTableId);
    }
    if (hasActiveFilter && isLargeEvent) {
      return list.filter((t) =>
        (tableMetrics.get(t.id)?.seated || []).some((g) => matchingGuestIds.has(g.id))
      );
    }
    return list;
  }, [tables, jumpTableId, hasActiveFilter, isLargeEvent, tableMetrics, matchingGuestIds]);

  const filteredRegularTables = useMemo(() => {
    let list = tables.filter((t) => !t.isVip);
    if (jumpTableId) {
      list = list.filter((t) => t.id === jumpTableId);
    } else if (hasActiveFilter && isLargeEvent) {
      list = list.filter((t) =>
        (tableMetrics.get(t.id)?.seated || []).some((g) => matchingGuestIds.has(g.id))
      );
    }
    return list;
  }, [tables, jumpTableId, hasActiveFilter, isLargeEvent, tableMetrics, matchingGuestIds]);

  const totalPages = Math.max(1, Math.ceil(filteredRegularTables.length / TABLES_PER_PAGE));
  const safePage = Math.min(page, totalPages);

  const visibleRegularTables = useMemo(() => {
    if (showAllTables || filteredRegularTables.length <= TABLES_PER_PAGE) {
      return filteredRegularTables;
    }
    const start = (safePage - 1) * TABLES_PER_PAGE;
    return filteredRegularTables.slice(start, start + TABLES_PER_PAGE);
  }, [filteredRegularTables, showAllTables, safePage]);

  function handleSelectSeat(guest, tableId, seatIndex) {
    if (swapSourceId && onMoveOrSwap) {
      if (guest && guest.id === swapSourceId) {
        setSwapSourceId(null);
        return;
      }
      onMoveOrSwap(swapSourceId, tableId, seatIndex);
      setSelectedGuestId(swapSourceId);
      setSwapSourceId(null);
      return;
    }

    if (guest) {
      setSelectedGuestId(guest.id);
    } else if (onMoveOrSwap) {
      setPickerTarget({ tableId, seatIndex });
    }
  }

  function handleDropOnSeat(draggedGuestId, tableId, seatIndex) {
    if (!onMoveOrSwap) return;
    onMoveOrSwap(draggedGuestId, tableId, seatIndex);
    setSelectedGuestId(draggedGuestId);
    setSwapSourceId(null);
  }

  function handleDropOnTable(draggedGuestId, tableId) {
    if (!onMoveOrSwap) return;
    onMoveOrSwap(draggedGuestId, tableId, null);
    setSelectedGuestId(draggedGuestId);
    setSwapSourceId(null);
  }

  function handleDropOnUnassigned(e) {
    e.preventDefault();
    setUnassignedDragOver(false);
    if (!onMoveOrSwap) return;
    const draggedGuestId = e.dataTransfer.getData('text/plain');
    if (draggedGuestId) {
      onMoveOrSwap(draggedGuestId, null, null);
      setSelectedGuestId(draggedGuestId);
    }
  }

  function clearFilters() {
    setSearch('');
    setSideFilter('all');
    setRelationFilter('all');
    setVipOnly(false);
    setUnassignedOnly(false);
    setJumpTableId('');
  }

  const visibleUnassigned = unassignedGuests.filter(
    (g) => !hasActiveFilter || matchingGuestIds.has(g.id)
  );

  return (
    <div className="venue-overview">
      {/* KPI Strip */}
      {!hideKpiStrip && (
        <section className="kpi-strip" aria-label="Seating overview metrics">
          <div className="kpi-card">
            <div className="kpi-label">Total Guests</div>
            <div className="kpi-value">{kpis.totalGuests}</div>
            <div className="kpi-sub">Bride, Groom &amp; Mutual</div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">Seated / Unassigned</div>
            <div className="kpi-value">
              {kpis.seatedCount} <span className="kpi-slash">/</span>{' '}
              <span className={kpis.unassignedCount > 0 ? 'text-warn' : ''}>
                {kpis.unassignedCount}
              </span>
            </div>
            <div className="kpi-sub">
              {kpis.unassignedCount === 0 ? 'Everyone has a seat' : 'Drag from pool to seat'}
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">Tables Filled</div>
            <div className="kpi-value">
              {kpis.tablesFilled} / {kpis.totalTables}
            </div>
            <div className="kpi-sub">Stage-front VIP + banquet</div>
          </div>

          <div className="kpi-card kpi-vip">
            <div className="kpi-label">VIPs Seated Together</div>
            <div className="kpi-value">{kpis.vipsTogetherPct}%</div>
            <div className="kpi-sub">Parents &amp; warm elders near stage</div>
          </div>

          <div className={`kpi-card ${kpis.conflictCount > 0 ? 'kpi-danger' : 'kpi-ok'}`}>
            <div className="kpi-label">Rule Conflicts</div>
            <div className="kpi-value">{kpis.conflictCount}</div>
            <div className="kpi-sub">
              {kpis.rulesSatisfiedCount}/{kpis.totalRules} rules satisfied
            </div>
          </div>
        </section>
      )}

      {/* Toolbar: Filters + View Toggle + Auto-Arrange */}
      <section className="card venue-toolbar" aria-label="Venue controls and filters">
        <div className="toolbar-top">
          <div className="filter-group">
            <input
              type="search"
              className="input"
              aria-label="Search guests by name, relation, or household"
              placeholder="Search guest, relation, family..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />

            <select
              className="select"
              aria-label="Filter by wedding side"
              value={sideFilter}
              onChange={(e) => setSideFilter(e.target.value)}
            >
              <option value="all">All Sides</option>
              <option value="bride">Bride&apos;s Side</option>
              <option value="groom">Groom&apos;s Side</option>
              <option value="mutual">Mutual / Both</option>
            </select>

            <select
              className="select"
              aria-label="Filter by relation group"
              value={relationFilter}
              onChange={(e) => setRelationFilter(e.target.value)}
            >
              <option value="all">All Relations</option>
              {RELATION_TAGS.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>

            {tables.length > 8 && (
              <select
                className="select"
                aria-label="Jump to table"
                value={jumpTableId}
                onChange={(e) => setJumpTableId(e.target.value)}
              >
                <option value="">All Tables ({tables.length})</option>
                {tables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}

            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={vipOnly}
                onChange={(e) => setVipOnly(e.target.checked)}
              />
              VIP Only
            </label>

            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={unassignedOnly}
                onChange={(e) => setUnassignedOnly(e.target.checked)}
              />
              Unassigned
            </label>

            {(hasActiveFilter || jumpTableId) && (
              <button type="button" className="btn btn-sm" onClick={clearFilters}>
                Clear ({matchingGuestIds.size})
              </button>
            )}
          </div>

          <div className="toolbar-actions">
            <div className="segmented" role="group" aria-label="Layout view mode">
              <button
                type="button"
                className={`seg-btn${viewMode === 'floor' ? ' active' : ''}`}
                onClick={() => setViewMode('floor')}
              >
                Floor Plan
              </button>
              <button
                type="button"
                className={`seg-btn${viewMode === 'grid' ? ' active' : ''}`}
                onClick={() => setViewMode('grid')}
              >
                Compact Grid
              </button>
            </div>

            {onOpenRelationships && (
              <button type="button" className="btn" onClick={onOpenRelationships}>
                Manage Rules
              </button>
            )}

            {onAutoArrange && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={autoArrangeDisabled}
                onClick={onAutoArrange}
              >
                {autoArrangeLabel}
              </button>
            )}
          </div>
        </div>

        {/* Legend */}
        <div className="venue-legend" aria-label="Color and badge legend">
          <span className="legend-item">
            <span className="seat-side-dot dot-vip" /> Gold: Parents / Warm VIP
          </span>
          <span className="legend-item">
            <span className="seat-side-dot dot-bride" /> Rose: Bride&apos;s Side
          </span>
          <span className="legend-item">
            <span className="seat-side-dot dot-groom" /> Indigo: Groom&apos;s Side
          </span>
          <span className="legend-item">
            <span className="seat-side-dot dot-mutual" /> Teal: Mutual / Both
          </span>
          <span className="legend-item">
            <span className="legend-pill pill-harmony">✓</span> Rule satisfied
          </span>
          <span className="legend-item">
            <span className="legend-pill pill-conflict">!</span> Conflict / VIP alert
          </span>
        </div>
      </section>

      {swapSourceGuest && (
        <div className="banner banner-info" role="status">
          <span>
            <strong>Swap mode active:</strong> Click any occupied seat to swap with{' '}
            <strong>{swapSourceGuest.name}</strong>, or click an open seat to move them there.
          </span>
          <button type="button" className="btn btn-sm" onClick={() => setSwapSourceId(null)}>
            Cancel
          </button>
        </div>
      )}

      {/* Main Split: Floor Canvas + Inspector */}
      <div className="venue-workspace">
        <div className="venue-canvas">
          {/* Stage / Mandap */}
          <div className="mandap-banner" aria-label="Stage and Mandap location">
            <div className="mandap-ornament" aria-hidden="true">
              ✦ ❖ ✦
            </div>
            <div className="mandap-title">STAGE &amp; MANDAP</div>
            <div className="mandap-sub">
              Front of Venue &middot; Parents &amp; VIP Family Tables Prioritized Closest
            </div>
          </div>

          {/* VIP Stage-Front Row */}
          {!unassignedOnly && vipTables.length > 0 && (
            <div className="vip-zone">
              {vipTables.map((table) => (
                <TableNode
                  key={table.id}
                  table={table}
                  metrics={tableMetrics.get(table.id)}
                  guestStatuses={guestStatuses}
                  viewMode={viewMode}
                  selectedGuestId={selectedGuestId}
                  swapSourceId={swapSourceId}
                  matchingGuestIds={matchingGuestIds}
                  hasActiveFilter={hasActiveFilter}
                  onSelectGuest={handleSelectSeat}
                  onDropOnSeat={handleDropOnSeat}
                  onDropOnTable={handleDropOnTable}
                />
              ))}
            </div>
          )}

          {/* Pagination Bar for Large Events */}
          {!unassignedOnly && filteredRegularTables.length > TABLES_PER_PAGE && (
            <div className="pagination-bar" role="navigation" aria-label="Table pagination">
              <span className="helper-text">
                Showing{' '}
                <strong>
                  {showAllTables
                    ? `all ${filteredRegularTables.length}`
                    : `${(safePage - 1) * TABLES_PER_PAGE + 1}–${Math.min(
                        safePage * TABLES_PER_PAGE,
                        filteredRegularTables.length
                      )} of ${filteredRegularTables.length}`}
                </strong>{' '}
                banquet tables
              </span>
              <div className="form-actions">
                {!showAllTables && (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      &larr; Prev
                    </button>
                    <span className="helper-text">
                      Page {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    >
                      Next &rarr;
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowAllTables((v) => !v)}
                >
                  {showAllTables ? 'Paginate (12/page)' : 'Show all'}
                </button>
              </div>
            </div>
          )}

          {/* Regular Tables Grid */}
          {!unassignedOnly && visibleRegularTables.length > 0 && (
            <div className={viewMode === 'floor' ? 'floor-tables-grid' : 'compact-tables-grid'}>
              {visibleRegularTables.map((table) => (
                <TableNode
                  key={table.id}
                  table={table}
                  metrics={tableMetrics.get(table.id)}
                  guestStatuses={guestStatuses}
                  viewMode={viewMode}
                  selectedGuestId={selectedGuestId}
                  swapSourceId={swapSourceId}
                  matchingGuestIds={matchingGuestIds}
                  hasActiveFilter={hasActiveFilter}
                  onSelectGuest={handleSelectSeat}
                  onDropOnSeat={handleDropOnSeat}
                  onDropOnTable={handleDropOnTable}
                />
              ))}
            </div>
          )}

          {/* Unassigned Guests Pool */}
          <section
            className={`card unassigned-tray${unassignedDragOver ? ' table-drag-over' : ''}`}
            aria-labelledby="unassigned-pool-heading"
            onDragOver={(e) => {
              e.preventDefault();
              setUnassignedDragOver(true);
            }}
            onDragLeave={() => setUnassignedDragOver(false)}
            onDrop={handleDropOnUnassigned}
          >
            <div className="card-header">
              <h3 id="unassigned-pool-heading" className="card-title">
                Unassigned Guests ({unassignedGuests.length})
              </h3>
              <span className="helper-text">
                {onMoveOrSwap
                  ? 'Drag a guest onto any table or seat — or drop here to unassign'
                  : 'Click a guest to inspect details'}
              </span>
            </div>

            {visibleUnassigned.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                {unassignedGuests.length === 0
                  ? 'All guests are currently seated.'
                  : 'No unassigned guests match your current filters.'}
              </p>
            ) : (
              <div className="unassigned-chips">
                {visibleUnassigned.slice(0, 60).map((g) => {
                  const sideKey = g.mustSitWarmVip ? 'vip' : g.side;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      draggable={Boolean(onMoveOrSwap)}
                      className={`unassigned-pill seat-side-${sideKey}${
                        selectedGuestId === g.id ? ' seat-selected' : ''
                      }`}
                      onClick={() => {
                        if (swapSourceId && swapSourceId !== g.id && onMoveOrSwap) {
                          onMoveOrSwap(swapSourceId, null, null);
                          setSwapSourceId(null);
                        } else {
                          setSelectedGuestId(g.id);
                        }
                      }}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', g.id);
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                    >
                      <span className="seat-avatar" aria-hidden="true">
                        {getInitials(g.name)}
                        <span className={`seat-side-dot dot-${sideKey}`} />
                      </span>
                      <span>
                        <strong>{g.name}</strong>
                        {g.relation && (
                          <span className="muted" style={{ marginLeft: '6px', fontSize: '12px' }}>
                            {g.relation}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
                {visibleUnassigned.length > 60 && (
                  <span className="helper-text">
                    +{visibleUnassigned.length - 60} more unassigned guests (use search to filter)
                  </span>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Inspector Sidebar */}
        <GuestInspector
          guest={selectedGuest}
          tables={tables}
          status={selectedGuest ? guestStatuses.get(selectedGuest.id) : null}
          isSwapSource={Boolean(selectedGuest && swapSourceId === selectedGuest.id)}
          onClose={() => setSelectedGuestId(null)}
          onStartSwap={onMoveOrSwap ? (id) => setSwapSourceId(id) : null}
          onCancelSwap={() => setSwapSourceId(null)}
          onMoveGuest={onMoveOrSwap ? (guestId, tid) => onMoveOrSwap(guestId, tid, null) : null}
          onUpdateGuest={onUpdateGuest}
        />
      </div>

      {pickerTarget && (
        <SeatPickerModal
          target={pickerTarget}
          tables={tables}
          guests={guests}
          onAssignGuest={(guestId, tid, sIdx) => {
            if (onMoveOrSwap) onMoveOrSwap(guestId, tid, sIdx);
            setSelectedGuestId(guestId);
          }}
          onCreateGuestAtSeat={
            onCreateGuestAtSeat
              ? async (guestData, tid, sIdx) => {
                  const createdId = await onCreateGuestAtSeat(guestData, tid, sIdx);
                  if (createdId) setSelectedGuestId(createdId);
                }
              : null
          }
          onClose={() => setPickerTarget(null)}
        />
      )}
    </div>
  );
}
