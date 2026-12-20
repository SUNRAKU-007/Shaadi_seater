import React, { useEffect, useMemo, useState } from 'react';
import { RELATION_TAGS, SIDES } from '../data/mockWeddingData.js';
import { getInitials } from '../utils/seatingSolver.js';

export default function SeatPickerModal({
  target,
  tables,
  guests,
  onAssignGuest,
  onCreateGuestAtSeat,
  onClose,
}) {
  const [search, setSearch] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState('');
  const [side, setSide] = useState('mutual');
  const [relation, setRelation] = useState('Close Friends');
  const [mustSitWarmVip, setMustSitWarmVip] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const tableMap = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables]);
  const targetTable = target ? tableMap.get(target.tableId) : null;

  const unassigned = useMemo(
    () => guests.filter((g) => !g.tableId),
    [guests]
  );

  const seatedMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return guests
      .filter((g) => {
        if (!g.tableId) return false;
        if (g.tableId === target.tableId && g.seatIndex === target.seatIndex) return false;
        if (!q) return true;
        const currentTableName = tableMap.get(g.tableId)?.name || '';
        return (
          (g.name || '').toLowerCase().includes(q) ||
          (g.relation || '').toLowerCase().includes(q) ||
          (g.household || '').toLowerCase().includes(q) ||
          currentTableName.toLowerCase().includes(q)
        );
      })
      .slice(0, 14);
  }, [guests, search, target, tableMap]);

  if (!target) return null;

  async function handleCreateSubmit(e) {
    e.preventDefault();
    setFormError('');
    const trimmed = name.trim();
    if (!trimmed) {
      setFormError('Please enter a guest name.');
      return;
    }
    if (!onCreateGuestAtSeat) return;

    setSubmitting(true);
    try {
      await onCreateGuestAtSeat(
        {
          name: trimmed,
          side,
          relation,
          isVip: Boolean(mustSitWarmVip),
          mustSitWarmVip: Boolean(mustSitWarmVip),
          warmthPriority: mustSitWarmVip ? 5 : 3,
        },
        target.tableId,
        target.seatIndex
      );
      onClose();
    } catch (err) {
      setFormError(err?.message || 'Could not add guest.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="seat-picker-title"
      onClick={onClose}
    >
      <div className="seat-picker-modal" onClick={(e) => e.stopPropagation()}>
        <div className="seat-picker-head">
          <div>
            <h3 id="seat-picker-title" className="card-title">
              Assign Guest to Seat #{target.seatIndex + 1}
            </h3>
            <span className="helper-text">
              {targetTable ? targetTable.name : target.tableId}
            </span>
          </div>
          <button
            type="button"
            className="banner-close"
            onClick={onClose}
            aria-label="Close seat picker"
          >
            &times;
          </button>
        </div>

        {/* 1. Unassigned Guests */}
        <div className="seat-picker-section">
          <div className="inspector-subtitle">
            Unassigned Guests ({unassigned.length})
          </div>
          {unassigned.length === 0 ? (
            <p className="helper-text" style={{ margin: 0 }}>
              No unassigned guests waiting. Move a seated guest or add a new guest below.
            </p>
          ) : (
            <div className="seat-picker-list">
              {unassigned.map((g) => {
                const sideKey = g.mustSitWarmVip ? 'vip' : g.side || 'mutual';
                return (
                  <button
                    key={g.id}
                    type="button"
                    className="seat-picker-row"
                    onClick={() => {
                      onAssignGuest(g.id, target.tableId, target.seatIndex);
                      onClose();
                    }}
                  >
                    <span className="seat-picker-row-left">
                      <span className={`seat-avatar seat-side-${sideKey}`}>
                        {getInitials(g.name)}
                        <span className={`seat-side-dot dot-${sideKey}`} />
                      </span>
                      <span>
                        <strong>{g.name}</strong>
                        <span className="muted" style={{ marginLeft: '6px', fontSize: '12px' }}>
                          {g.relation || SIDES[g.side]?.short || 'Mutual'}
                        </span>
                      </span>
                    </span>
                    <span className="category-pill">Assign</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 2. Search / Quick Pick Seated Guests */}
        <div className="seat-picker-section">
          <label htmlFor="seat-picker-search" className="inspector-subtitle" style={{ display: 'block' }}>
            Move an Existing Seated Guest
          </label>
          <input
            id="seat-picker-search"
            type="search"
            className="input"
            placeholder="Search by guest name, relation, or current table..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ marginBottom: '8px' }}
          />
          <div className="seat-picker-list seat-picker-scroll">
            {seatedMatches.length === 0 ? (
              <p className="helper-text" style={{ margin: '4px 0' }}>
                No matching seated guests.
              </p>
            ) : (
              seatedMatches.map((g) => {
                const sideKey = g.mustSitWarmVip || g.relation === 'Parents' ? 'vip' : g.side || 'mutual';
                const currentTableName = tableMap.get(g.tableId)?.name || g.tableId;
                return (
                  <button
                    key={g.id}
                    type="button"
                    className="seat-picker-row"
                    onClick={() => {
                      onAssignGuest(g.id, target.tableId, target.seatIndex);
                      onClose();
                    }}
                  >
                    <span className="seat-picker-row-left">
                      <span className={`seat-avatar seat-side-${sideKey}`}>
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
                    </span>
                    <span className="category-pill">{currentTableName}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* 3. Add New Guest Directly to This Seat */}
        {onCreateGuestAtSeat && (
          <div className="seat-picker-section">
            {!showAddForm ? (
              <button
                type="button"
                className="btn btn-sm"
                style={{ width: '100%' }}
                onClick={() => setShowAddForm(true)}
              >
                + Add New Guest to This Seat
              </button>
            ) : (
              <form onSubmit={handleCreateSubmit} className="seat-picker-add-form">
                <div className="inspector-subtitle">Add New Guest to This Seat</div>
                {formError && (
                  <div className="mini-alert alert-danger" style={{ marginBottom: '8px' }}>
                    {formError}
                  </div>
                )}
                <div className="form-group">
                  <label htmlFor="new-seat-guest-name">Guest Name *</label>
                  <input
                    id="new-seat-guest-name"
                    type="text"
                    className="input"
                    placeholder="Full name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    autoFocus
                    required
                  />
                </div>

                <div className="seat-picker-two-col">
                  <div className="form-group">
                    <label htmlFor="new-seat-guest-side">Side</label>
                    <select
                      id="new-seat-guest-side"
                      className="select"
                      value={side}
                      onChange={(e) => setSide(e.target.value)}
                    >
                      {Object.entries(SIDES).map(([key, info]) => (
                        <option key={key} value={key}>
                          {info.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="form-group">
                    <label htmlFor="new-seat-guest-relation">Relation</label>
                    <select
                      id="new-seat-guest-relation"
                      className="select"
                      value={relation}
                      onChange={(e) => setRelation(e.target.value)}
                    >
                      {RELATION_TAGS.map((tag) => (
                        <option key={tag} value={tag}>
                          {tag}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <label className="checkbox-label" style={{ marginBottom: '10px' }}>
                  <input
                    type="checkbox"
                    checked={mustSitWarmVip}
                    onChange={(e) => setMustSitWarmVip(e.target.checked)}
                  />
                  ★ Warm VIP / Family Table priority
                </label>

                <div className="form-actions">
                  <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
                    {submitting ? 'Adding...' : 'Add & Seat Guest'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setShowAddForm(false)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
