import React from 'react';
import { SIDES } from '../data/mockWeddingData.js';
import { getInitials } from '../utils/seatingSolver.js';

export default function GuestInspector({
  guest,
  tables,
  status,
  isSwapSource,
  onClose,
  onStartSwap,
  onCancelSwap,
  onMoveGuest,
  onUpdateGuest,
}) {
  if (!guest) {
    return (
      <aside className="inspector-card inspector-empty" aria-label="Guest inspector">
        <h3>Guest &amp; Seat Inspector</h3>
        <p className="muted">
          Click any seated or unassigned guest to inspect their family relation, dietary &amp;
          accessibility notes, warmth priority, and seating rules.
        </p>
        <p className="helper-text">
          Tip: Drag and drop guests directly between seats or tables, or click a guest and choose{' '}
          <strong>Swap Seat</strong>.
        </p>
      </aside>
    );
  }

  const sideInfo = SIDES[guest.side] || SIDES.mutual;
  const currentTable = tables.find((t) => t.id === guest.tableId) || null;
  const conflicts = status?.conflicts || [];
  const harmonies = status?.harmonies || [];
  const vipWarning = status?.vipWarning;

  return (
    <aside className="inspector-card" aria-label={`Details for ${guest.name}`}>
      <div className="inspector-header">
        <div className="inspector-identity">
          <span
            className={`inspector-avatar avatar-${
              guest.mustSitWarmVip || guest.relation === 'Parents' ? 'vip' : guest.side
            }`}
          >
            {getInitials(guest.name)}
          </span>
          <div>
            <h3 className="inspector-name">{guest.name}</h3>
            <div className="chips" style={{ marginTop: '4px' }}>
              <span className={`side-tag side-${guest.side}`}>{sideInfo.label}</span>
              <span className="chip">{guest.relation}</span>
              {(guest.isVip || guest.mustSitWarmVip) && (
                <span className="vip-pill">★ VIP</span>
              )}
            </div>
          </div>
        </div>
        <button
          type="button"
          className="banner-close"
          onClick={onClose}
          aria-label="Close guest inspector"
        >
          &times;
        </button>
      </div>

      <div className="inspector-section">
        <div className="inspector-row">
          <span className="muted">Household</span>
          <strong>{guest.household || '—'}</strong>
        </div>
        <div className="inspector-row">
          <span className="muted">Current Seat</span>
          <strong>
            {currentTable
              ? `${currentTable.name} · Seat #${(guest.seatIndex ?? 0) + 1}`
              : 'Unassigned'}
          </strong>
        </div>
        <div className="inspector-row">
          <span className="muted">Dietary</span>
          <span>{guest.dietary || 'Standard'}</span>
        </div>
        <div className="inspector-row">
          <span className="muted">Accessibility / Comfort</span>
          <span>{guest.accessibility || 'None noted'}</span>
        </div>
      </div>

      <div className="inspector-section">
        <label className="checkbox-label" style={{ fontWeight: 600 }}>
          <input
            type="checkbox"
            checked={Boolean(guest.mustSitWarmVip)}
            onChange={(e) =>
              onUpdateGuest(guest.id, {
                mustSitWarmVip: e.target.checked,
                isVip: e.target.checked ? true : guest.isVip,
              })
            }
          />
          Must Sit Together (Warm Family Table)
        </label>

        <div className="form-group" style={{ marginTop: '10px', marginBottom: 0 }}>
          <label htmlFor="inspector-warmth">
            Warmth / Priority Level: <strong>{guest.warmthPriority || 3} / 5</strong>
          </label>
          <input
            id="inspector-warmth"
            type="range"
            min="1"
            max="5"
            value={guest.warmthPriority || 3}
            onChange={(e) =>
              onUpdateGuest(guest.id, { warmthPriority: Number(e.target.value) })
            }
          />
        </div>
      </div>

      <div className="inspector-section">
        <div className="inspector-subtitle">Seating Rules &amp; Harmony</div>
        {conflicts.length === 0 && !vipWarning && harmonies.length === 0 ? (
          <p className="helper-text" style={{ margin: 0 }}>
            No conflicts — guest is comfortably seated.
          </p>
        ) : (
          <div className="inspector-alerts">
            {vipWarning && <div className="mini-alert alert-warn">⚠ {vipWarning}</div>}
            {conflicts.map((msg, idx) => (
              <div key={`c-${idx}`} className="mini-alert alert-danger">
                ⚠ {msg}
              </div>
            ))}
            {harmonies.map((msg, idx) => (
              <div key={`h-${idx}`} className="mini-alert alert-ok">
                ✓ {msg}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="inspector-section">
        <div className="form-group">
          <label htmlFor="inspector-move-table">Move to Table</label>
          <select
            id="inspector-move-table"
            className="select"
            value={guest.tableId || ''}
            onChange={(e) => onMoveGuest(guest.id, e.target.value || null)}
          >
            <option value="">Unassigned pool</option>
            {tables.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} {t.isVip ? '(VIP)' : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="form-actions">
          {isSwapSource ? (
            <button type="button" className="btn btn-sm" onClick={onCancelSwap}>
              Cancel swap mode
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onStartSwap(guest.id)}
            >
              Click-to-Swap Seat
            </button>
          )}
          {guest.tableId && (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => onMoveGuest(guest.id, null)}
            >
              Unassign
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
