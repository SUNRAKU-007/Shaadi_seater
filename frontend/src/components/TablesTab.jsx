import React, { useEffect, useMemo, useState } from 'react';
import {
  createTable,
  deleteTable,
  isValidId,
  listGuests,
  listTables,
  patchTable,
} from '../api.js';
import ErrorBanner from './ErrorBanner.jsx';
import LoadingSpinner from './LoadingSpinner.jsx';

const INITIAL_FORM = {
  table_id: '',
  name: '',
  capacity: 8,
  wheelchair_slots: 0,
  is_warm: false,
  near_draught: false,
};

export default function TablesTab({ eventId }) {
  const [tables, setTables] = useState([]);
  const [guests, setGuests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [form, setForm] = useState(INITIAL_FORM);
  const [saving, setSaving] = useState(false);
  const [busyTableIds, setBusyTableIds] = useState({});
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  async function loadData() {
    setLoading(true);
    setError('');
    try {
      const [tablesRes, guestsRes] = await Promise.all([
        listTables(eventId),
        listGuests(eventId),
      ]);
      setTables(Array.isArray(tablesRes?.items) ? tablesRes.items : []);
      setGuests(Array.isArray(guestsRes?.items) ? guestsRes.items : []);
    } catch (err) {
      setError(err.message || 'Failed to load tables.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [eventId]);

  const totalSeats = useMemo(
    () => tables.reduce((sum, t) => sum + (Number(t.capacity) || 0), 0),
    [tables]
  );

  const activeGuestsCount = useMemo(
    () => guests.filter((g) => g.rsvp_status !== 'declined').length,
    [guests]
  );

  const shortOnSeats = totalSeats < activeGuestsCount;

  async function handleAddTable(e) {
    e.preventDefault();
    setError('');

    const trimmedName = form.name.trim();
    const trimmedId = form.table_id.trim();
    const capacity = Number(form.capacity);
    const wheelchairSlots = Number(form.wheelchair_slots);

    if (!trimmedName) {
      setError('Table name is required.');
      return;
    }
    if (trimmedId && !isValidId(trimmedId)) {
      setError('Table ID may only contain letters, digits, underscores (_), and hyphens (-).');
      return;
    }
    if (!Number.isInteger(capacity) || capacity < 1) {
      setError('Capacity must be a whole number of at least 1.');
      return;
    }
    if (!Number.isInteger(wheelchairSlots) || wheelchairSlots < 0 || wheelchairSlots > capacity) {
      setError('Wheelchair slots must be between 0 and the table capacity.');
      return;
    }

    const payload = {
      name: trimmedName,
      capacity,
      is_warm: Boolean(form.is_warm),
      near_draught: Boolean(form.near_draught),
      wheelchair_slots: wheelchairSlots,
    };
    if (trimmedId) {
      payload.table_id = trimmedId;
    }

    setSaving(true);
    try {
      const created = await createTable(eventId, payload);
      if (created && created.table_id) {
        setTables((prev) => [...prev, created]);
      } else {
        await loadData();
      }
      setForm(INITIAL_FORM);
    } catch (err) {
      setError(err.message || 'Failed to add table.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePatch(tableId, patch) {
    setError('');
    setBusyTableIds((prev) => ({ ...prev, [tableId]: true }));
    try {
      const updated = await patchTable(eventId, tableId, patch);
      setTables((prev) =>
        prev.map((t) => (t.table_id === tableId ? { ...t, ...(updated || patch) } : t))
      );
    } catch (err) {
      setError(err.message || 'Failed to update table.');
    } finally {
      setBusyTableIds((prev) => {
        const next = { ...prev };
        delete next[tableId];
        return next;
      });
    }
  }

  async function handleDelete(tableId) {
    setError('');
    setBusyTableIds((prev) => ({ ...prev, [tableId]: true }));
    try {
      await deleteTable(eventId, tableId);
      setTables((prev) => prev.filter((t) => t.table_id !== tableId));
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err.message || 'Failed to delete table.');
    } finally {
      setBusyTableIds((prev) => {
        const next = { ...prev };
        delete next[tableId];
        return next;
      });
    }
  }

  return (
    <div>
      <div className="section-header">
        <h2 className="section-title">Tables ({tables.length})</h2>
        <button type="button" className="btn btn-sm" onClick={loadData} disabled={loading}>
          Refresh
        </button>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {!loading && (
        <div
          className={`banner ${shortOnSeats ? 'banner-warning' : 'banner-success'}`}
          role="status"
        >
          <div>
            <strong>Capacity check:</strong> {totalSeats} total seat{totalSeats === 1 ? '' : 's'}{' '}
            across {tables.length} table{tables.length === 1 ? '' : 's'} vs.{' '}
            <strong>{activeGuestsCount}</strong> active (non-declined) guest
            {activeGuestsCount === 1 ? '' : 's'}.
            {shortOnSeats && (
              <span>
                {' '}
                Warning: you are short by {activeGuestsCount - totalSeats} seat
                {activeGuestsCount - totalSeats === 1 ? '' : 's'}.
              </span>
            )}
          </div>
        </div>
      )}

      <section className="card" aria-labelledby="add-table-heading">
        <h3 id="add-table-heading" className="card-title" style={{ marginBottom: '12px' }}>
          Add Table
        </h3>
        <form onSubmit={handleAddTable}>
          <div className="form-grid">
            <div className="form-group">
              <label htmlFor="table-name">Table Name *</label>
              <input
                id="table-name"
                type="text"
                className="input"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Marigold 1"
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="table-id">Table ID (optional)</label>
              <input
                id="table-id"
                type="text"
                className="input"
                value={form.table_id}
                onChange={(e) => setForm((f) => ({ ...f, table_id: e.target.value }))}
                placeholder="Auto-generated if blank"
              />
            </div>

            <div className="form-group">
              <label htmlFor="table-capacity">Capacity *</label>
              <input
                id="table-capacity"
                type="number"
                min="1"
                step="1"
                className="input"
                value={form.capacity}
                onChange={(e) => setForm((f) => ({ ...f, capacity: e.target.value }))}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="table-wheelchair">Wheelchair Slots</label>
              <input
                id="table-wheelchair"
                type="number"
                min="0"
                step="1"
                className="input"
                value={form.wheelchair_slots}
                onChange={(e) => setForm((f) => ({ ...f, wheelchair_slots: e.target.value }))}
              />
            </div>
          </div>

          <div className="checkbox-row">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={form.is_warm}
                onChange={(e) => setForm((f) => ({ ...f, is_warm: e.target.checked }))}
              />
              Warm location
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={form.near_draught}
                onChange={(e) => setForm((f) => ({ ...f, near_draught: e.target.checked }))}
              />
              Near draught
            </label>
          </div>

          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Adding...' : 'Add table'}
          </button>
        </form>
      </section>

      <section className="card" aria-labelledby="tables-list-heading">
        <h3 id="tables-list-heading" className="card-title" style={{ marginBottom: '12px' }}>
          Tables List
        </h3>

        {loading ? (
          <LoadingSpinner label="Loading tables..." />
        ) : tables.length === 0 ? (
          <div className="empty-state">
            <p>No tables added yet. Add your first table using the form above.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Capacity</th>
                  <th>Wheelchair Slots</th>
                  <th>Attributes (click to toggle)</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {tables.map((table) => {
                  const busy = Boolean(busyTableIds[table.table_id]);
                  return (
                    <tr key={table.table_id}>
                      <td>
                        <div>
                          <strong>{table.name}</strong>
                        </div>
                        <div className="mono muted">{table.table_id}</div>
                      </td>
                      <td>{table.capacity}</td>
                      <td>{table.wheelchair_slots ?? 0}</td>
                      <td>
                        <div className="chips">
                          <button
                            type="button"
                            className={`chip chip-toggle chip-warm${table.is_warm ? '' : ' inactive'}`}
                            aria-pressed={Boolean(table.is_warm)}
                            disabled={busy}
                            onClick={() =>
                              handlePatch(table.table_id, { is_warm: !table.is_warm })
                            }
                          >
                            Warm
                          </button>
                          <button
                            type="button"
                            className={`chip chip-toggle chip-draught${
                              table.near_draught ? '' : ' inactive'
                            }`}
                            aria-pressed={Boolean(table.near_draught)}
                            disabled={busy}
                            onClick={() =>
                              handlePatch(table.table_id, { near_draught: !table.near_draught })
                            }
                          >
                            Near draught
                          </button>
                        </div>
                      </td>
                      <td>
                        {confirmDeleteId === table.table_id ? (
                          <span className="inline-confirm">
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={busy}
                              onClick={() => handleDelete(table.table_id)}
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={busy}
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            disabled={busy}
                            onClick={() => setConfirmDeleteId(table.table_id)}
                          >
                            Delete
                          </button>
                        )}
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
