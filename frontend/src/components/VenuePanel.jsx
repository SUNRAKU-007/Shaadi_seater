import React, { useState } from 'react';

const EMPTY_TABLE = {
  name: '',
  capacity: 10,
  wheelchair_slots: 0,
  is_warm: false,
  near_draught: false,
};

export default function VenuePanel({ tables, guests, api, eventId, onRefresh, onNotify }) {
  const [form, setForm] = useState(EMPTY_TABLE);
  const [editingId, setEditingId] = useState(null);
  const [busy, setBusy] = useState(false);

  const totalSeats = tables.reduce((s, t) => s + t.capacity, 0);
  const totalWcSlots = tables.reduce((s, t) => s + t.wheelchair_slots, 0);
  const warmSeats = tables.filter((t) => t.is_warm).reduce((s, t) => s + t.capacity, 0);
  const activeGuests = guests.filter((g) => g.rsvp_status !== 'declined');
  const wcNeeded = activeGuests.filter((g) => g.needs_wheelchair_space).length;

  function startEdit(table) {
    setEditingId(table.table_id);
    setForm({
      name: table.name,
      capacity: table.capacity,
      wheelchair_slots: table.wheelchair_slots,
      is_warm: Boolean(table.is_warm),
      near_draught: Boolean(table.near_draught),
    });
  }

  function resetForm() {
    setEditingId(null);
    setForm(EMPTY_TABLE);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        name: form.name.trim(),
        capacity: Number(form.capacity),
        wheelchair_slots: Number(form.wheelchair_slots),
        is_warm: form.is_warm,
        near_draught: form.near_draught,
      };
      if (editingId) {
        await api.updateTable(eventId, editingId, payload);
        onNotify(`Updated table '${payload.name}'.`);
      } else {
        await api.createTable(eventId, payload);
        onNotify(`Added table '${payload.name}'.`);
      }
      resetForm();
      await onRefresh();
    } catch (err) {
      onNotify(err.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(table) {
    setBusy(true);
    try {
      await api.deleteTable(eventId, table.table_id);
      if (editingId === table.table_id) resetForm();
      onNotify(`Removed table '${table.name}'. Re-optimize to reassign guests.`);
      await onRefresh();
    } catch (err) {
      onNotify(err.message, true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="panel-card px-4 py-3">
          <div className="text-xs text-muted">Total Capacity</div>
          <div className="font-display text-2xl font-bold text-evergreen">
            {totalSeats}{' '}
            <span className="font-sans text-xs font-normal text-muted">/ {activeGuests.length} active</span>
          </div>
        </div>
        <div className="panel-card px-4 py-3">
          <div className="text-xs text-muted">Wheelchair Slots</div>
          <div
            className={`font-display text-2xl font-bold ${
              totalWcSlots < wcNeeded ? 'text-burgundy' : 'text-pine'
            }`}
          >
            {totalWcSlots}{' '}
            <span className="font-sans text-xs font-normal text-muted">/ {wcNeeded} needed</span>
          </div>
        </div>
        <div className="panel-card px-4 py-3">
          <div className="text-xs text-muted">Warm Seats</div>
          <div className="font-display text-2xl font-bold text-gold">{warmSeats}</div>
        </div>
        <div className="panel-card px-4 py-3">
          <div className="text-xs text-muted">Tables</div>
          <div className="font-display text-2xl font-bold text-evergreen">{tables.length}</div>
        </div>
      </div>

      <div className="panel-card p-4">
        <h2 className="mb-3 text-xl font-semibold text-evergreen">
          {editingId ? `Edit Table (${editingId})` : 'Add Table'}
        </h2>
        <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-1 flex-col gap-1 text-xs text-muted min-w-[180px]">
            Table name
            <input
              className="input-field"
              type="text"
              placeholder="e.g. Hearth Table 1"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">
            Capacity
            <input
              className="input-field w-24"
              type="number"
              min={1}
              max={500}
              required
              value={form.capacity}
              onChange={(e) => setForm({ ...form, capacity: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">
            WC Slots
            <input
              className="input-field w-24"
              type="number"
              min={0}
              max={500}
              required
              value={form.wheelchair_slots}
              onChange={(e) => setForm({ ...form, wheelchair_slots: e.target.value })}
            />
          </label>
          <label className="inline-flex h-9 items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={form.is_warm}
              onChange={(e) => setForm({ ...form, is_warm: e.target.checked })}
              className="accent-gold"
            />
            Warm
          </label>
          <label className="inline-flex h-9 items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={form.near_draught}
              onChange={(e) => setForm({ ...form, near_draught: e.target.checked })}
              className="accent-evergreen"
            />
            Near draught
          </label>
          <div className="flex gap-2">
            {editingId && (
              <button type="button" className="btn-secondary" onClick={resetForm}>
                Cancel
              </button>
            )}
            <button type="submit" className="btn-primary" disabled={busy}>
              {editingId ? 'Save Table' : 'Add Table'}
            </button>
          </div>
        </form>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tables.length === 0 ? (
          <div className="panel-card col-span-full p-6 text-center text-xs text-muted">
            No tables configured yet.
          </div>
        ) : (
          tables.map((t) => (
            <div
              key={t.table_id}
              className={`panel-card flex flex-col justify-between p-4 border-l-4 ${
                t.is_warm
                  ? 'border-l-gold'
                  : t.wheelchair_slots > 0
                  ? 'border-l-pine'
                  : 'border-l-linen'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-lg font-semibold text-evergreen">{t.name}</h3>
                    <div className="text-[11px] text-muted">{t.table_id}</div>
                  </div>
                  <span className="rounded-full bg-ivory px-2.5 py-0.5 text-xs font-medium text-evergreen">
                    {t.capacity} seats
                  </span>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px]">
                  {t.is_warm && <span className="rounded-full bg-gold-soft px-2 py-0.5 text-evergreen">Warm</span>}
                  {t.wheelchair_slots > 0 && (
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-evergreen">
                      ♿ {t.wheelchair_slots} slot{t.wheelchair_slots === 1 ? '' : 's'}
                    </span>
                  )}
                  {t.near_draught && (
                    <span className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-900">Near draught</span>
                  )}
                  {!t.is_warm && t.wheelchair_slots === 0 && !t.near_draught && (
                    <span className="text-muted">Standard table</span>
                  )}
                </div>
              </div>
              <div className="mt-3 flex justify-end gap-1.5">
                <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => startEdit(t)}>
                  Edit
                </button>
                <button type="button" className="btn-danger" disabled={busy} onClick={() => handleDelete(t)}>
                  Remove
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

