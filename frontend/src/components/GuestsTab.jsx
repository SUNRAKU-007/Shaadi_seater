import React, { useEffect, useMemo, useState } from 'react';
import {
  createGuest,
  deleteGuest,
  isValidId,
  listGuests,
  patchGuest,
} from '../api.js';
import { RELATION_TAGS, SIDES } from '../data/mockWeddingData.js';
import { getGuestMetaMap, saveGuestMeta } from '../utils/liveOverlayStore.js';
import CsvUpload from './CsvUpload.jsx';
import ErrorBanner from './ErrorBanner.jsx';
import LoadingSpinner from './LoadingSpinner.jsx';

const INITIAL_FORM = {
  guest_id: '',
  name: '',
  household_id: '',
  age_group: 'adult',
  rsvp_status: 'confirmed',
  needs_warm: false,
  needs_wheelchair_space: false,
  away_from_draught: false,
  side: 'mutual',
  relation: '',
  mustSitWarmVip: false,
};

export default function GuestsTab({ eventId }) {
  const [guests, setGuests] = useState([]);
  const [metaMap, setMetaMap] = useState(() => getGuestMetaMap(eventId));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [rsvpFilter, setRsvpFilter] = useState('all');
  const [sideFilter, setSideFilter] = useState('all');

  const [form, setForm] = useState(INITIAL_FORM);
  const [saving, setSaving] = useState(false);
  const [busyGuestIds, setBusyGuestIds] = useState({});
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  async function loadGuests() {
    setLoading(true);
    setError('');
    try {
      const data = await listGuests(eventId);
      setGuests(Array.isArray(data?.items) ? data.items : []);
      setMetaMap(getGuestMetaMap(eventId));
    } catch (err) {
      setError(err.message || 'Failed to load guests.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setMetaMap(getGuestMetaMap(eventId));
    loadGuests();
  }, [eventId]);

  function handleMetaChange(guestId, patch) {
    const nextMap = saveGuestMeta(eventId, guestId, patch);
    setMetaMap({ ...nextMap });
  }

  const filteredGuests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return guests.filter((g) => {
      const meta = metaMap[g.guest_id] || {};
      const side = meta.side || 'mutual';
      if (rsvpFilter !== 'all' && g.rsvp_status !== rsvpFilter) {
        return false;
      }
      if (sideFilter !== 'all' && side !== sideFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (g.name || '').toLowerCase().includes(q) ||
        (g.household_id || '').toLowerCase().includes(q) ||
        (g.guest_id || '').toLowerCase().includes(q) ||
        (meta.relation || '').toLowerCase().includes(q)
      );
    });
  }, [guests, metaMap, search, rsvpFilter, sideFilter]);

  async function handleAddGuest(e) {
    e.preventDefault();
    setError('');

    const trimmedName = form.name.trim();
    const trimmedId = form.guest_id.trim();

    if (!trimmedName) {
      setError('Guest name is required.');
      return;
    }
    if (trimmedId && !isValidId(trimmedId)) {
      setError('Guest ID may only contain letters, digits, underscores (_), and hyphens (-).');
      return;
    }

    // Send only fields accepted by the backend REST API
    const payload = {
      name: trimmedName,
      household_id: form.household_id.trim(),
      needs_warm: Boolean(form.needs_warm),
      needs_wheelchair_space: Boolean(form.needs_wheelchair_space),
      away_from_draught: Boolean(form.away_from_draught),
      age_group: form.age_group,
      rsvp_status: form.rsvp_status,
    };
    if (trimmedId) {
      payload.guest_id = trimmedId;
    }

    setSaving(true);
    try {
      const created = await createGuest(eventId, payload);
      const createdId = created?.guest_id || trimmedId;
      if (createdId) {
        const nextMap = saveGuestMeta(eventId, createdId, {
          side: form.side,
          relation: form.relation,
          isVip: Boolean(form.mustSitWarmVip),
          mustSitWarmVip: Boolean(form.mustSitWarmVip),
          warmthPriority: form.mustSitWarmVip ? 5 : 3,
        });
        setMetaMap({ ...nextMap });
      }

      if (created && created.guest_id) {
        setGuests((prev) => [...prev, created]);
      } else {
        await loadGuests();
      }
      setForm(INITIAL_FORM);
    } catch (err) {
      setError(err.message || 'Failed to add guest.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePatch(guestId, patch) {
    setError('');
    setBusyGuestIds((prev) => ({ ...prev, [guestId]: true }));
    try {
      const updated = await patchGuest(eventId, guestId, patch);
      setGuests((prev) =>
        prev.map((g) => (g.guest_id === guestId ? { ...g, ...(updated || patch) } : g))
      );
    } catch (err) {
      setError(err.message || 'Failed to update guest.');
    } finally {
      setBusyGuestIds((prev) => {
        const next = { ...prev };
        delete next[guestId];
        return next;
      });
    }
  }

  async function handleDelete(guestId) {
    setError('');
    setBusyGuestIds((prev) => ({ ...prev, [guestId]: true }));
    try {
      await deleteGuest(eventId, guestId);
      setGuests((prev) => prev.filter((g) => g.guest_id !== guestId));
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err.message || 'Failed to delete guest.');
    } finally {
      setBusyGuestIds((prev) => {
        const next = { ...prev };
        delete next[guestId];
        return next;
      });
    }
  }

  return (
    <div>
      <div className="section-header">
        <h2 className="section-title">Guests ({guests.length})</h2>
        <button type="button" className="btn btn-sm" onClick={loadGuests} disabled={loading}>
          Refresh
        </button>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <section className="card" aria-labelledby="add-guest-heading">
        <h3 id="add-guest-heading" className="card-title" style={{ marginBottom: '12px' }}>
          Add Guest
        </h3>
        <form onSubmit={handleAddGuest}>
          <div className="form-grid">
            <div className="form-group">
              <label htmlFor="guest-name">Name *</label>
              <input
                id="guest-name"
                type="text"
                className="input"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Full name"
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="guest-id">Guest ID (optional)</label>
              <input
                id="guest-id"
                type="text"
                className="input"
                value={form.guest_id}
                onChange={(e) => setForm((f) => ({ ...f, guest_id: e.target.value }))}
                placeholder="Auto-generated if blank"
              />
            </div>

            <div className="form-group">
              <label htmlFor="guest-household">Household</label>
              <input
                id="guest-household"
                type="text"
                className="input"
                value={form.household_id}
                onChange={(e) => setForm((f) => ({ ...f, household_id: e.target.value }))}
                placeholder="e.g. hh_sharma"
              />
            </div>

            <div className="form-group">
              <label htmlFor="guest-side">Wedding Side</label>
              <select
                id="guest-side"
                className="select"
                value={form.side}
                onChange={(e) => setForm((f) => ({ ...f, side: e.target.value }))}
              >
                {Object.entries(SIDES).map(([key, info]) => (
                  <option key={key} value={key}>
                    {info.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="guest-relation">Relation</label>
              <select
                id="guest-relation"
                className="select"
                value={form.relation}
                onChange={(e) => setForm((f) => ({ ...f, relation: e.target.value }))}
              >
                <option value="">Select relation...</option>
                {RELATION_TAGS.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="guest-age">Age Group</label>
              <select
                id="guest-age"
                className="select"
                value={form.age_group}
                onChange={(e) => setForm((f) => ({ ...f, age_group: e.target.value }))}
              >
                <option value="child">Child</option>
                <option value="adult">Adult</option>
                <option value="senior">Senior</option>
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="guest-rsvp">RSVP</label>
              <select
                id="guest-rsvp"
                className="select"
                value={form.rsvp_status}
                onChange={(e) => setForm((f) => ({ ...f, rsvp_status: e.target.value }))}
              >
                <option value="confirmed">Confirmed</option>
                <option value="pending">Pending</option>
                <option value="declined">Declined</option>
              </select>
            </div>
          </div>

          <div className="checkbox-row">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={form.mustSitWarmVip}
                onChange={(e) => setForm((f) => ({ ...f, mustSitWarmVip: e.target.checked }))}
              />
              ★ Warm VIP / Family Table
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={form.needs_warm}
                onChange={(e) => setForm((f) => ({ ...f, needs_warm: e.target.checked }))}
              />
              Needs warm table
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={form.needs_wheelchair_space}
                onChange={(e) =>
                  setForm((f) => ({ ...f, needs_wheelchair_space: e.target.checked }))
                }
              />
              Needs wheelchair space
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={form.away_from_draught}
                onChange={(e) => setForm((f) => ({ ...f, away_from_draught: e.target.checked }))}
              />
              Away from draught
            </label>
          </div>

          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Adding...' : 'Add guest'}
          </button>
        </form>
      </section>

      <CsvUpload eventId={eventId} onUploaded={loadGuests} />

      <section className="card" aria-labelledby="guest-list-heading">
        <div className="card-header">
          <h3 id="guest-list-heading" className="card-title">
            Guest List
          </h3>
          <span className="helper-text">
            Showing {filteredGuests.length} of {guests.length}
          </span>
        </div>

        <div className="filter-bar">
          <label htmlFor="guest-search" className="helper-text">
            Search
          </label>
          <input
            id="guest-search"
            type="search"
            className="input"
            placeholder="Name, household, relation, or ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <label htmlFor="guest-side-filter" className="helper-text">
            Side
          </label>
          <select
            id="guest-side-filter"
            className="select"
            value={sideFilter}
            onChange={(e) => setSideFilter(e.target.value)}
          >
            <option value="all">All sides</option>
            <option value="bride">Bride&apos;s Side</option>
            <option value="groom">Groom&apos;s Side</option>
            <option value="mutual">Mutual</option>
          </select>

          <label htmlFor="guest-rsvp-filter" className="helper-text">
            RSVP
          </label>
          <select
            id="guest-rsvp-filter"
            className="select"
            value={rsvpFilter}
            onChange={(e) => setRsvpFilter(e.target.value)}
          >
            <option value="all">All statuses</option>
            <option value="confirmed">Confirmed</option>
            <option value="pending">Pending</option>
            <option value="declined">Declined</option>
          </select>
        </div>

        {loading ? (
          <LoadingSpinner label="Loading guests..." />
        ) : filteredGuests.length === 0 ? (
          <div className="empty-state">
            <p>
              {guests.length === 0
                ? 'No guests added yet. Use the form above or upload a CSV.'
                : 'No guests match your search or filters.'}
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Household</th>
                  <th>Side &amp; Relation</th>
                  <th>Preferences, VIP &amp; Age</th>
                  <th>RSVP</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredGuests.map((guest) => {
                  const busy = Boolean(busyGuestIds[guest.guest_id]);
                  const meta = metaMap[guest.guest_id] || {};
                  const side = meta.side || 'mutual';
                  const relation = meta.relation || '';
                  const isWarmVip = Boolean(meta.mustSitWarmVip);

                  return (
                    <tr key={guest.guest_id}>
                      <td>
                        <div>
                          <strong>{guest.name}</strong>
                        </div>
                        <div className="mono muted">{guest.guest_id}</div>
                      </td>
                      <td>{guest.household_id || <span className="muted">—</span>}</td>
                      <td>
                        <div className="chips">
                          <select
                            aria-label={`Wedding side for ${guest.name}`}
                            className="select select-compact"
                            value={side}
                            onChange={(e) =>
                              handleMetaChange(guest.guest_id, { side: e.target.value })
                            }
                          >
                            {Object.entries(SIDES).map(([key, info]) => (
                              <option key={key} value={key}>
                                {info.short}
                              </option>
                            ))}
                          </select>

                          <select
                            aria-label={`Relation for ${guest.name}`}
                            className="select select-compact"
                            value={relation}
                            onChange={(e) =>
                              handleMetaChange(guest.guest_id, { relation: e.target.value })
                            }
                          >
                            <option value="">Relation...</option>
                            {RELATION_TAGS.map((tag) => (
                              <option key={tag} value={tag}>
                                {tag}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>
                      <td>
                        <div className="chips">
                          <button
                            type="button"
                            className={`chip chip-toggle vip-pill${isWarmVip ? '' : ' inactive'}`}
                            aria-pressed={isWarmVip}
                            title="Toggle Warm VIP / Family Table priority"
                            onClick={() =>
                              handleMetaChange(guest.guest_id, {
                                mustSitWarmVip: !isWarmVip,
                                isVip: !isWarmVip,
                                warmthPriority: !isWarmVip ? 5 : 3,
                              })
                            }
                          >
                            ★ Warm VIP
                          </button>
                          <button
                            type="button"
                            className={`chip chip-toggle chip-warm${guest.needs_warm ? '' : ' inactive'}`}
                            aria-pressed={Boolean(guest.needs_warm)}
                            disabled={busy}
                            title="Toggle needs warm table"
                            onClick={() =>
                              handlePatch(guest.guest_id, { needs_warm: !guest.needs_warm })
                            }
                          >
                            Warm
                          </button>
                          <button
                            type="button"
                            className={`chip chip-toggle chip-wheelchair${
                              guest.needs_wheelchair_space ? '' : ' inactive'
                            }`}
                            aria-pressed={Boolean(guest.needs_wheelchair_space)}
                            disabled={busy}
                            title="Toggle needs wheelchair space"
                            onClick={() =>
                              handlePatch(guest.guest_id, {
                                needs_wheelchair_space: !guest.needs_wheelchair_space,
                              })
                            }
                          >
                            Wheelchair
                          </button>
                          <button
                            type="button"
                            className={`chip chip-toggle chip-draught${
                              guest.away_from_draught ? '' : ' inactive'
                            }`}
                            aria-pressed={Boolean(guest.away_from_draught)}
                            disabled={busy}
                            title="Toggle away from draught"
                            onClick={() =>
                              handlePatch(guest.guest_id, {
                                away_from_draught: !guest.away_from_draught,
                              })
                            }
                          >
                            No draught
                          </button>
                          <span className="chip chip-age">{guest.age_group || 'adult'}</span>
                        </div>
                      </td>
                      <td>
                        <select
                          aria-label={`RSVP status for ${guest.name}`}
                          className="select select-compact"
                          value={guest.rsvp_status || 'pending'}
                          disabled={busy}
                          onChange={(e) =>
                            handlePatch(guest.guest_id, { rsvp_status: e.target.value })
                          }
                        >
                          <option value="confirmed">Confirmed</option>
                          <option value="pending">Pending</option>
                          <option value="declined">Declined</option>
                        </select>
                      </td>
                      <td>
                        {confirmDeleteId === guest.guest_id ? (
                          <span className="inline-confirm">
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={busy}
                              onClick={() => handleDelete(guest.guest_id)}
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
                            onClick={() => setConfirmDeleteId(guest.guest_id)}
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
