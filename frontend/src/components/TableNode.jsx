import React, { useState } from 'react';
import SeatBadge from './SeatBadge.jsx';

function getBanquetSeatPosition(index, total) {
  const topCount = Math.ceil(total / 2);
  const bottomCount = total - topCount;

  if (index < topCount) {
    const step = topCount > 1 ? 76 / (topCount - 1) : 0;
    const x = topCount > 1 ? 12 + index * step : 50;
    return { left: `${x.toFixed(1)}%`, top: '14%' };
  }

  const bottomIndex = index - topCount;
  const step = bottomCount > 1 ? 76 / (bottomCount - 1) : 0;
  const x = bottomCount > 1 ? 12 + bottomIndex * step : 50;
  return { left: `${x.toFixed(1)}%`, top: '86%' };
}

function getRoundSeatPosition(index, total) {
  // Start at top (-90deg) and space evenly around the circle
  const angle = (2 * Math.PI * index) / total - Math.PI / 2;
  const rx = 40;
  const ry = 40;
  const x = 50 + rx * Math.cos(angle);
  const y = 50 + ry * Math.sin(angle);
  return {
    left: `${x.toFixed(1)}%`,
    top: `${y.toFixed(1)}%`,
  };
}

export default function TableNode({
  table,
  metrics,
  guestStatuses,
  viewMode,
  selectedGuestId,
  swapSourceId,
  matchingGuestIds,
  hasActiveFilter,
  onSelectGuest,
  onSelectTable,
  onDropOnSeat,
  onDropOnTable,
}) {
  const [tableDragOver, setTableDragOver] = useState(false);

  const seated = metrics?.seated || [];
  const capacity = table.capacity || 8;
  const warmthScore = metrics?.warmthScore ?? 0;
  const conflictCount = metrics?.conflictCount ?? 0;
  const category = metrics?.category || table.category;

  const seatSlots = Array.from({ length: Math.max(capacity, seated.length) }, () => null);
  const overflow = [];
  for (const g of seated) {
    if (
      typeof g.seatIndex === 'number' &&
      g.seatIndex >= 0 &&
      g.seatIndex < seatSlots.length &&
      !seatSlots[g.seatIndex]
    ) {
      seatSlots[g.seatIndex] = g;
    } else {
      overflow.push(g);
    }
  }
  for (const g of overflow) {
    const emptyIdx = seatSlots.findIndex((s) => s === null);
    if (emptyIdx !== -1) seatSlots[emptyIdx] = g;
    else seatSlots.push(g);
  }

  function handleTableDragOver(e) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (!tableDragOver) setTableDragOver(true);
  }

  function handleTableDrop(e) {
    e.preventDefault();
    setTableDragOver(false);
    const draggedGuestId = e.dataTransfer.getData('text/plain');
    if (draggedGuestId && onDropOnTable) {
      onDropOnTable(draggedGuestId, table.id);
    }
  }

  const warmthTone =
    warmthScore >= 85 ? 'warmth-high' : warmthScore >= 65 ? 'warmth-mid' : 'warmth-low';
  const shortTitle = table.name.includes('·')
    ? table.name.split('·')[1].trim()
    : table.name;
  const tableNumber = table.name.includes('·')
    ? table.name.split('·')[0].trim()
    : '';

  if (viewMode === 'grid') {
    return (
      <article
        className={[
          'venue-table-card',
          table.isVip ? 'is-vip-table' : '',
          tableDragOver ? 'table-drag-over' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onDragOver={handleTableDragOver}
        onDragLeave={() => setTableDragOver(false)}
        onDrop={handleTableDrop}
        onClick={() => onSelectTable && onSelectTable(table)}
      >
        <div className="venue-table-card-head">
          <div>
            <div className="venue-table-title-row">
              <h3 className="venue-table-name">{table.name}</h3>
              {table.isVip && <span className="vip-pill">★ Family VIP / Parents</span>}
            </div>
            <div className="venue-table-sub">
              <span className="category-pill">{category}</span>
              {table.isWarm && <span className="warm-pill">Warm Zone</span>}
            </div>
          </div>

          <div className="venue-table-right">
            <span className={`occupancy-pill${metrics?.overCapacity ? ' over' : ''}`}>
              {seated.length} / {capacity}
            </span>
            <span className={`warmth-pill ${warmthTone}`} title="Warmth & Comfort Score">
              ♥ {warmthScore}%
            </span>
          </div>
        </div>

        {conflictCount > 0 && (
          <div className="table-conflict-strip">
            ⚠ {conflictCount} seating rule warning{conflictCount === 1 ? '' : 's'} at this table
          </div>
        )}

        <div className="compact-seat-grid">
          {seatSlots.map((guest, idx) => (
            <SeatBadge
              key={guest ? guest.id : `empty-${table.id}-${idx}`}
              guest={guest}
              tableId={table.id}
              seatIndex={idx}
              status={guest ? guestStatuses.get(guest.id) : null}
              isSelected={Boolean(guest && guest.id === selectedGuestId)}
              isSwapSource={Boolean(guest && guest.id === swapSourceId)}
              isDimmed={Boolean(
                guest && hasActiveFilter && !matchingGuestIds.has(guest.id)
              )}
              compact
              onSelectGuest={onSelectGuest}
              onDropOnSeat={onDropOnSeat}
            />
          ))}
        </div>
      </article>
    );
  }

  // Floor Plan (Visual Top-Down Round / Banquet) View
  const isBanquet = table.shape === 'banquet' || table.isVip;

  return (
    <article
      className={[
        'floor-table-wrapper',
        table.isVip ? 'is-vip-table' : '',
        isBanquet ? 'is-banquet' : 'is-round',
        tableDragOver ? 'table-drag-over' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onDragOver={handleTableDragOver}
      onDragLeave={() => setTableDragOver(false)}
      onDrop={handleTableDrop}
      aria-label={`${table.name}, ${seated.length} of ${capacity} seats filled`}
    >
      <div className={`radial-stage ${isBanquet ? 'radial-banquet' : 'radial-round'}`}>
        <div
          className={`table-center-surface ${table.isVip ? 'surface-vip' : ''}`}
          onClick={() => onSelectTable && onSelectTable(table)}
        >
          {tableNumber && <span className="table-center-num">{tableNumber}</span>}
          <span className="table-center-title">{shortTitle}</span>
          {table.isVip ? (
            <span className="vip-pill" style={{ marginTop: '4px' }}>
              ★ Family VIP / Parents
            </span>
          ) : (
            <span className="category-pill" style={{ marginTop: '4px' }}>
              {category}
            </span>
          )}
          <div className="table-center-stats">
            <span className={`occupancy-pill${metrics?.overCapacity ? ' over' : ''}`}>
              {seated.length}/{capacity}
            </span>
            <span className={`warmth-pill ${warmthTone}`} title="Warmth & Comfort Score">
              ♥ {warmthScore}%
            </span>
            {conflictCount > 0 && (
              <span className="conflict-count-pill" title="Rule conflicts at this table">
                ⚠ {conflictCount}
              </span>
            )}
          </div>
        </div>

        {seatSlots.map((guest, idx) => (
          <SeatBadge
            key={guest ? guest.id : `empty-${table.id}-${idx}`}
            guest={guest}
            tableId={table.id}
            seatIndex={idx}
            status={guest ? guestStatuses.get(guest.id) : null}
            isSelected={Boolean(guest && guest.id === selectedGuestId)}
            isSwapSource={Boolean(guest && guest.id === swapSourceId)}
            isDimmed={Boolean(guest && hasActiveFilter && !matchingGuestIds.has(guest.id))}
            style={
              isBanquet
                ? getBanquetSeatPosition(idx, seatSlots.length)
                : getRoundSeatPosition(idx, seatSlots.length)
            }
            onSelectGuest={onSelectGuest}
            onDropOnSeat={onDropOnSeat}
          />
        ))}
      </div>
    </article>
  );
}
