import React, { useRef, useState } from 'react';

const EMPTY_FORM = {
  name: '',
  household_id: '',
  age_group: 'adult',
  rsvp_status: 'confirmed',
  needs_warm: false,
  needs_wheelchair_space: false,
  away_from_draught: false,
};

export default function GuestsPanel({ guests, api, eventId, onRefresh, onNotify }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [csvNote, setCsvNote] = useState(null);
  const fileRef = useRef(null);

  const filtered = guests.filter((g) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      g.name.toLowerCase().includes(q) ||
      g.guest_id.toLowerCase().includes(q) ||
      (g.household_id || '').toLowerCase().includes(q)
    );
  });

  function startEdit(guest) {
    setEditingId(guest.guest_id);
    setForm({
      name: guest.name,
      household_id: guest.household_id || '',
      age_group: guest.age_group,
      rsvp_status: guest.rsvp_status,
      needs_warm: Boolean(guest.needs_warm),
      needs_wheelchair_space: Boolean(guest.needs_wheelchair_space),
      away_from_draught: Boolean(guest.away_from_draught),
    });
  }

  function resetForm() {
    setEditingId(null);
    setForm(EMPTY_FORM);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        name: form.name.trim(),
        household_id: form.household_id.trim(),
        age_group: form.age_group,
        rsvp_status: form.rsvp_status,
        needs_warm: form.needs_warm,
        needs_wheelchair_space: form.needs_wheelchair_space,
        away_from_draught: form.away_from_draught,
      };
      if (editingId) {
        await api.updateGuest(eventId, editingId, payload);
        onNotify(`Updated guest '${payload.name}'.`);
      } else {
        await api.createGuest(eventId, payload);
        onNotify(`Added guest '${payload.name}'.`);
      }
      resetForm();
      await onRefresh();
    } catch (err) {
      onNotify(err.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function handleRsvpToggle(guest) {
    setBusy(true);
    const next = guest.rsvp_status === 'declined' ? 'confirmed' : 'declined';
    try {
      await api.updateGuest(eventId, guest.guest_id, { rsvp_status: next });
      onNotify(`Marked ${guest.name} as ${next}. Re-optimize (minimal change) to update seating.`);
      await onRefresh();
    } catch (err) {
      onNotify(err.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(guest) {
    setBusy(true);
    try {
      await api.deleteGuest(eventId, guest.guest_id);
      if (editingId === guest.guest_id) resetForm();
      onNotify(`Deleted guest '${guest.name}'.`);
      await onRefresh();
    } catch (err) {
      onNotify(err.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function handleCsvUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setCsvNote(null);
    try {
      const res = await api.uploadGuestsCsv(eventId, file);
      setCsvNote({ message: res.message, warnings: res.warnings || [] });
      onNotify(`Uploaded ${res.uploaded_count} guest(s) from CSV.`);
      await onRefresh();
    } catch (err) {
      onNotify(err.message, true);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <div className="space-y-4">
      <div className="panel-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-semibold text-evergreen">
            {editingId ? `Edit Guest (${editingId})` : 'Add Guest'}
          </h2>
          <div className="flex items-center gap-2">
            <input ref={fileRef} type="file" accept=".csv,text/csv" onChange={handleCsvUpload} className="hidden" />
            <button
              type="button"
              className="btn-secondary text-xs"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              Upload CSV
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <input
            className="input-field"
            type="text"
            placeholder="Full name"
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <input
            className="input-field"
            type="text"
            placeholder="Household / family ID"
            value={form.household_id}
            onChange={(e) => setForm({ ...form, household_id: e.target.value })}
          />
          <select
            className="input-field"
            value={form.age_group}
            onChange={(e) => setForm({ ...form, age_group: e.target.value })}
          >
            <option value="adult">Adult</option>
            <option value="senior">Senior</option>
            <option value="child">Child</option>
          </select>
          <select
            className="input-field"
            value={form.rsvp_status}
            onChange={(e) => setForm({ ...form, rsvp_status: e.target.value })}
          >
            <option value="confirmed">RSVP: Confirmed</option>
            <option value="pending">RSVP: Pending</option>
            <option value="declined">RSVP: Declined</option>
          </select>

          <div className="flex flex-wrap items-center gap-4 text-sm sm:col-span-2 lg:col-span-3">
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.needs_warm}
                onChange={(e) => setForm({ ...form, needs_warm: e.target.checked })}
                className="accent-gold"
              />
              Needs warm table
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.needs_wheelchair_space}
                onChange={(e) => setForm({ ...form, needs_wheelchair_space: e.target.checked })}
                className="accent-pine"
              />
              Wheelchair space
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.away_from_draught}
                onChange={(e) => setForm({ ...form, away_from_draught: e.target.checked })}
                className="accent-evergreen"
              />
              Away from draught
            </label>
          </div>

          <div className="flex items-center justify-end gap-2">
            {editingId && (
              <button type="button" className="btn-secondary" onClick={resetForm}>
                Cancel
              </button>
            )}
            <button type="submit" className="btn-primary" disabled={busy}>
              {editingId ? 'Save Changes' : 'Add Guest'}
            </button>
          </div>
        </form>

        {csvNote && (
          <div className="mt-3 rounded border border-gold/40 bg-gold-soft/50 px-3 py-2 text-xs text-evergreen">
            <div>{csvNote.message}</div>
            {csvNote.warnings.length > 0 && (
              <ul className="mt-1 list-disc pl-4 text-burgundy">
                {csvNote.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="panel-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-linen px-4 py-2.5">
          <span className="text-sm font-medium text-evergreen">
            Guest List ({guests.length})
          </span>
          <input
            className="input-field w-56 text-xs"
            type="text"
            placeholder="Filter by name, ID, household…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-linen bg-ivory text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2">Guest</th>
                <th className="px-4 py-2">Household</th>
                <th className="px-4 py-2">Age</th>
                <th className="px-4 py-2">Preferences</th>
                <th className="px-4 py-2">RSVP</th>
                <th className="px-4 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-linen/70">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-xs text-muted">
                    No guests found.
                  </td>
                </tr>
              ) : (
                filtered.map((g) => (
                  <tr key={g.guest_id} className={g.rsvp_status === 'declined' ? 'bg-ivory/60 opacity-65' : ''}>
                    <td className="px-4 py-2">
                      <div className="font-medium text-ink">{g.name}</div>
                      <div className="text-[11px] text-muted">{g.guest_id}</div>
                    </td>
                    <td className="px-4 py-2 text-xs text-muted">{g.household_id || '—'}</td>
                    <td className="px-4 py-2 text-xs capitalize">{g.age_group}</td>
                    <td className="px-4 py-2">
                      <div className="flex flex-wrap gap-1 text-[11px]">
                        {g.needs_warm && (
                          <span className="rounded-full bg-gold-soft px-2 py-0.5 text-evergreen">Warm</span>
                        )}
                        {g.needs_wheelchair_space && (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-evergreen">Wheelchair</span>
                        )}
                        {g.away_from_draught && (
                          <span className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-900">No draught</span>
                        )}
                        {!g.needs_warm && !g.needs_wheelchair_space && !g.away_from_draught && (
                          <span className="text-muted">—</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${
                          g.rsvp_status === 'confirmed'
                            ? 'bg-pine/15 text-evergreen'
                            : g.rsvp_status === 'declined'
                            ? 'bg-burgundy/15 text-burgundy'
                            : 'bg-gold-soft text-evergreen'
                        }`}
                      >
                        {g.rsvp_status}
                      </span>
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex items-center justify-end gap-1.5">
                        <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => startEdit(g)}>
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn-secondary px-2 py-1 text-xs"
                          disabled={busy}
                          onClick={() => handleRsvpToggle(g)}
                        >
                          {g.rsvp_status === 'declined' ? 'Restore' : 'Decline'}
                        </button>
                        <button
                          type="button"
                          className="btn-danger"
                          disabled={busy}
                          onClick={() => handleDelete(g)}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

