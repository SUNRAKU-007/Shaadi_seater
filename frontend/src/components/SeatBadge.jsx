import React, { useState } from 'react';
import { SIDES } from '../data/mockWeddingData.js';
import { getInitials, getShortName } from '../utils/seatingSolver.js';

export default function SeatBadge({
  guest,
  tableId,
  seatIndex,
  status,
  isSelected,
  isSwapSource,
  isDimmed,
  style,
  compact = false,
  onSelectGuest,
  onDragStartGuest,
  onDropOnSeat,
}) {
  const [dragOver, setDragOver] = useState(false);

  const hasConflict = Boolean(status?.conflicts?.length > 0 || status?.vipWarning);
  const hasHarmony = Boolean(!hasConflict && status?.harmonies?.length > 0);

  function handleDragOver(e) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (!dragOver) setDragOver(true);
  }

  function handleDragLeave() {
    setDragOver(false);
  }

  function handleDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const draggedGuestId = e.dataTransfer.getData('text/plain');
    if (draggedGuestId && onDropOnSeat) {
      onDropOnSeat(draggedGuestId, tableId, seatIndex);
    }
  }

  if (!guest) {
    return (
      <button
        type="button"
        className={`seat-node seat-empty${compact ? ' seat-compact' : ''}${
          dragOver ? ' seat-drag-over' : ''
        }`}
        style={style}
        title="Assign guest to this seat"
        aria-label={`Assign guest to open seat ${seatIndex + 1}`}
        onClick={(e) => {
          e.stopPropagation();
          if (onSelectGuest) onSelectGuest(null, tableId, seatIndex);
        }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <span className="seat-empty-plus">+</span>
        {compact && <span className="seat-name muted">Assign guest</span>}
      </button>
    );
  }

  const isGoldVip = Boolean(guest.mustSitWarmVip || guest.relation === 'Parents');
  const sideKey = isGoldVip ? 'vip' : guest.side || 'mutual';
  const sideLabel = SIDES[guest.side]?.label || 'Mutual';

  const tooltipLines = [
    `${guest.name} (${sideLabel} · ${guest.relation})`,
    guest.mustSitWarmVip ? '★ Warm Family VIP Priority' : null,
    ...(status?.conflicts || []).map((c) => `⚠ ${c}`),
    status?.vipWarning ? `⚠ ${status.vipWarning}` : null,
    ...(status?.harmonies || []).map((h) => `✓ ${h}`),
  ].filter(Boolean);

  return (
    <button
      type="button"
      draggable
      className={[
        'seat-node',
        compact ? 'seat-compact' : '',
        `seat-side-${sideKey}`,
        isSelected ? 'seat-selected' : '',
        isSwapSource ? 'seat-swap-source' : '',
        isDimmed ? 'seat-dimmed' : '',
        hasConflict ? 'seat-conflict' : '',
        dragOver ? 'seat-drag-over' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={style}
      title={tooltipLines.join('\n')}
      aria-label={`${guest.name}, ${sideLabel}, ${guest.relation}`}
      onClick={(e) => {
        e.stopPropagation();
        if (onSelectGuest) onSelectGuest(guest, tableId, seatIndex);
      }}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', guest.id);
        e.dataTransfer.effectAllowed = 'move';
        if (onDragStartGuest) onDragStartGuest(guest.id);
      }}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <span className="seat-avatar" aria-hidden="true">
        {getInitials(guest.name)}
        <span className={`seat-side-dot dot-${sideKey}`} />
      </span>

      <span className="seat-label-wrap">
        <span className="seat-name">{getShortName(guest.name)}</span>
        {compact && (
          <span className="seat-meta">
            {guest.relation}
          </span>
        )}
      </span>

      {hasConflict && (
        <span className="seat-status-pill pill-conflict" title="Seating rule conflict">
          !
        </span>
      )}
      {hasHarmony && (
        <span className="seat-status-pill pill-harmony" title="Rule satisfied">
          ✓
        </span>
      )}
    </button>
  );
}
