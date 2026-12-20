import React, { useEffect, useMemo, useState } from 'react';
import {
  createConflict,
  deleteConflict,
  listConflicts,
  listGuests,
} from '../api.js';
import ErrorBanner from './ErrorBanner.jsx';
import GuestPicker from './GuestPicker.jsx';
import LoadingSpinner from './LoadingSpinner.jsx';

export default function ConflictsTab({ eventId }) {
  const [conflicts, setConflicts] = useState([]);
  const [guests, setGuests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [type, setType] = useState('keep_apart');
  const [guestA, setGuestA] = useState('');
  const [guestB, setGuestB] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyKey, setBusyKey] = useState(null);

  async function loadData() {
    setLoading(true);
    setError('');
    try {
      const [conflictsRes, guestsRes] = await Promise.all([
        listConflicts(eventId),
        listGuests(eventId),
      ]);
      setConflicts(Array.isArray(conflictsRes?.items) ? conflictsRes.items : []);
      setGuests(Array.isArray(guestsRes?.items) ? guestsRes.items : []);
    } catch (err) {
      setError(err.message || 'Failed to load conflicts.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [eventId]);

  const guestNameMap = useMemo(() => {
    const map = new Map();
    for (const g of guests) {
      map.set(g.guest_id, g.name || g.guest_id);
    }
    return map;
  }, [guests]);

  async function handleAddConflict(e) {
    e.preventDefault();
    setError('');

    if (!guestA || !guestB) {
      setError('Please select two guests.');
      return;
    }
    if (guestA === guestB) {
      setError('Please choose two different guests.');
      return;
    }

    setSaving(true);
    try {
      const created = await createConflict(eventId, {
        type,
        guest_a: guestA,
        guest_b: guestB,
      });
      if (created && created.guest_a && created.guest_b) {
        setConflicts((prev) => [
          ...prev.filter(
            (c) =>
              !(
                (c.guest_a === created.guest_a && c.guest_b === created.guest_b) ||
                (c.guest_a === created.guest_b && c.guest_b === created.guest_a)
              )
          ),
          created,
        ]);
      } else {
        await loadData();
      }
      setGuestA('');
      setGuestB('');
    } catch (err) {
      setError(err.message || 'Failed to add rule.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(c) {
    const key = `${c.guest_a}::${c.guest_b}`;
    setError('');
    setBusyKey(key);
    try {
      await deleteConflict(eventId, c.guest_a, c.guest_b);
      setConflicts((prev) =>
        prev.filter((item) => !(item.guest_a === c.guest_a && item.guest_b === c.guest_b))
      );
    } catch (err) {
      setError(err.message || 'Failed to delete rule.');
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div>
      <div className="section-header">
        <h2 className="section-title">Seating Rules &amp; Conflicts ({conflicts.length})</h2>
        <button type="button" className="btn btn-sm" onClick={loadData} disabled={loading}>
          Refresh
        </button>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <section className="card" aria-labelledby="add-conflict-heading">
        <h3 id="add-conflict-heading" className="card-title" style={{ marginBottom: '12px' }}>
          Add Seating Rule
        </h3>

        <form onSubmit={handleAddConflict}>
          <div className="form-grid">
            <div className="form-group">
              <label htmlFor="conflict-type">Rule Type</label>
              <select
                id="conflict-type"
                className="select"
                value={type}
                onChange={(e) => setType(e.target.value)}
              >
                <option value="keep_apart">Keep apart</option>
                <option value="keep_together">Keep together</option>
              </select>
            </div>

            <GuestPicker
              id="conflict-guest-a"
              label="First Guest"
              guests={guests}
              value={guestA}
              excludeGuestId={guestB}
              onChange={setGuestA}
            />

            <GuestPicker
              id="conflict-guest-b"
              label="Second Guest"
              guests={guests}
              value={guestB}
              excludeGuestId={guestA}
              onChange={setGuestB}
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={saving || guests.length < 2}
          >
            {saving ? 'Adding...' : 'Add rule'}
          </button>
        </form>
      </section>

      <section className="card" aria-labelledby="conflicts-list-heading">
        <h3 id="conflicts-list-heading" className="card-title" style={{ marginBottom: '12px' }}>
          Active Rules
        </h3>

        {loading ? (
          <LoadingSpinner label="Loading conflicts..." />
        ) : conflicts.length === 0 ? (
          <div className="empty-state">
            <p>No keep-apart or keep-together rules defined yet.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Rule</th>
                  <th>Guest A</th>
                  <th>Guest B</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {conflicts.map((c) => {
                  const key = `${c.guest_a}::${c.guest_b}`;
                  const isApart = c.type === 'keep_apart';
                  return (
                    <tr key={key}>
                      <td>
                        <span className={`chip ${isApart ? 'chip-apart' : 'chip-together'}`}>
                          {isApart ? 'Keep apart' : 'Keep together'}
                        </span>
                      </td>
                      <td>
                        <strong>{guestNameMap.get(c.guest_a) || c.guest_a}</strong>
                      </td>
                      <td>
                        <strong>{guestNameMap.get(c.guest_b) || c.guest_b}</strong>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={busyKey === key}
                          onClick={() => handleDelete(c)}
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
