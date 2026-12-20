import React, { useMemo, useState } from 'react';
import { SIDES } from '../data/mockWeddingData.js';
import { RULE_TYPES } from '../utils/seatingSolver.js';

export default function RuleBuilder({ guests, onAddRule }) {
  const [type, setType] = useState('same_table');
  const [selectedIds, setSelectedIds] = useState([]);
  const [search, setSearch] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const guestMap = useMemo(() => new Map(guests.map((g) => [g.id, g])), [guests]);

  const candidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return guests.filter((g) => {
      if (selectedIds.includes(g.id)) return false;
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        (g.relation || '').toLowerCase().includes(q) ||
        (g.household || '').toLowerCase().includes(q)
      );
    });
  }, [guests, selectedIds, search]);

  function handleSelectGuest(guestId) {
    setSelectedIds((prev) => (prev.includes(guestId) ? prev : [...prev, guestId]));
    setSearch('');
    setError('');
  }

  function handleRemoveGuest(guestId) {
    setSelectedIds((prev) => prev.filter((id) => id !== guestId));
  }

  function handleSubmit(e) {
    e.preventDefault();
    if (selectedIds.length < 2) {
      setError('Select at least two guests to create a seating rule.');
      return;
    }

    onAddRule({
      id: `r-${Date.now()}`,
      type,
      guestIds: selectedIds,
      note: note.trim(),
    });

    setSelectedIds([]);
    setNote('');
    setError('');
  }

  return (
    <section className="card" aria-labelledby="rule-builder-heading">
      <h3 id="rule-builder-heading" className="card-title" style={{ marginBottom: '12px' }}>
        Add Relationship Rule (Pair or Group)
      </h3>

      {error && (
        <div className="banner banner-error" role="alert">
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="form-grid">
          <div className="form-group">
            <label htmlFor="rule-type-select">Rule Type</label>
            <select
              id="rule-type-select"
              className="select"
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              {Object.entries(RULE_TYPES).map(([key, cfg]) => (
                <option key={key} value={key}>
                  {cfg.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group picker">
            <label htmlFor="rule-guest-search">Add Guests to Rule</label>
            <input
              id="rule-guest-search"
              type="text"
              className="input"
              placeholder="Search by name, relation, or family..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search.trim().length > 0 && (
              <div className="picker-dropdown" role="listbox" aria-label="Matching guests">
                {candidates.length === 0 ? (
                  <div className="picker-empty">No matching guests</div>
                ) : (
                  candidates.slice(0, 12).map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      className="picker-option"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectGuest(g.id);
                      }}
                    >
                      <span>
                        <strong>{g.name}</strong>{' '}
                        <span className="muted">({g.relation})</span>
                      </span>
                      <span className={`side-tag side-${g.side}`}>
                        {SIDES[g.side]?.short || g.side}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <div className="form-group">
            <label htmlFor="rule-note-input">Note (optional)</label>
            <input
              id="rule-note-input"
              type="text"
              className="input"
              placeholder="e.g. Keep cousins together"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>

        <div className="selected-rule-guests">
          {selectedIds.length === 0 ? (
            <span className="helper-text">
              Type a guest name above to add 2 or more guests to this rule.
            </span>
          ) : (
            selectedIds.map((id) => {
              const g = guestMap.get(id);
              return (
                <span key={id} className={`selected-guest-chip side-${g?.side || 'mutual'}`}>
                  {g?.name || id}
                  <button
                    type="button"
                    aria-label={`Remove ${g?.name || id}`}
                    onClick={() => handleRemoveGuest(id)}
                  >
                    &times;
                  </button>
                </span>
              );
            })
          )}
        </div>

        <button
          type="submit"
          className="btn btn-primary"
          style={{ marginTop: '10px' }}
          disabled={selectedIds.length < 2}
        >
          Add Rule
        </button>
      </form>
    </section>
  );
}
