import React, { useMemo, useState } from 'react';
import ErrorBanner from './ErrorBanner.jsx';

const EMPTY_GUEST = {
  name: '',
  household_id: '',
  age_group: 'adult',
  rsvp_status: 'confirmed',
  needs_warm: false,
  needs_wheelchair_space: false,
  away_from_draught: false,
};

export default function GuestsWorkspace({
  mode,
  guests,
  conflicts,
  onAddGuest,
  onUpdateGuest,
  onDeleteGuest,
  onUploadCsv,
  onAddConflict,
  onDeleteConflict,
}) {
  const [subTab, setSubTab] = useState('list'); // 'list' | 'rules'
  const [search, setSearch] = useState('');
  const [rsvpFilter, setRsvpFilter] = useState('all');
  const [householdFilter, setHouseholdFilter] = useState('all');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Guest Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingGuestId, setEditingGuestId] = useState(null);
  const [form, setForm] = useState(EMPTY_GUEST);
  const [saving, setSaving] = useState(false);

  // CSV Modal
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvFile, setCsvFile] = useState(null);
  const [csvUploading, setCsvUploading] = useState(false);

  // Rule Form
  const [ruleType, setRuleType] = useState('keep_apart');
  const [guestA, setGuestA] = useState('');
  const [guestB, setGuestB] = useState('');
  const [ruleSaving, setRuleSaving] = useState(false);

  const households = useMemo(() => {
    const set = new Set();
    for (const g of guests) {
      if (g.household_id) set.add(g.household_id);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [guests]);

  const guestMap = useMemo(
    () => new Map(guests.map((g) => [g.guest_id || g.id, g])),
    [guests]
  );

  const filteredGuests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return guests.filter((g) => {
      if (rsvpFilter !== 'all' && g.rsvp_status !== rsvpFilter) return false;
      if (householdFilter !== 'all' && g.household_id !== householdFilter) return false;
      if (!q) return true;
      return (
        (g.name || '').toLowerCase().includes(q) ||
        (g.household_id || '').toLowerCase().includes(q) ||
        (g.guest_id || g.id || '').toLowerCase().includes(q)
      );
    });
  }, [guests, search, rsvpFilter, householdFilter]);

  function openAddModal() {
    setEditingGuestId(null);
    setForm(EMPTY_GUEST);
    setError('');
    setModalOpen(true);
  }

  function openEditModal(guest) {
    setEditingGuestId(guest.guest_id || guest.id);
    setForm({
      name: guest.name || '',
      household_id: guest.household_id || '',
      age_group: guest.age_group || 'adult',
      rsvp_status: guest.rsvp_status || 'confirmed',
      needs_warm: Boolean(guest.needs_warm),
      needs_wheelchair_space: Boolean(guest.needs_wheelchair_space),
      away_from_draught: Boolean(guest.away_from_draught),
    });
    setError('');
    setModalOpen(true);
  }

  async function handleSaveGuest(e) {
    e.preventDefault();
    setError('');
    if (!form.name.trim()) {
      setError('Please enter the guest name.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        household_id: form.household_id.trim(),
        age_group: form.age_group,
        rsvp_status: form.rsvp_status,
        needs_warm: Boolean(form.needs_warm),
        needs_wheelchair_space: Boolean(form.needs_wheelchair_space),
        away_from_draught: Boolean(form.away_from_draught),
      };
      if (editingGuestId) {
        await onUpdateGuest(editingGuestId, payload);
        setNotice(`Updated ${payload.name}.`);
      } else {
        await onAddGuest(payload);
        setNotice(`Added ${payload.name}.`);
      }
      setModalOpen(false);
    } catch (err) {
      setError(err.message || 'Could not save guest.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRemoveGuest(guest) {
    const id = guest.guest_id || guest.id;
    if (!window.confirm(`Remove ${guest.name} and their seating rules?`)) return;
    setError('');
    try {
      await onDeleteGuest(id);
      setNotice(`Removed ${guest.name}.`);
    } catch (err) {
      setError(err.message || 'Could not delete guest.');
    }
  }

  async function handleCsvSubmit(e) {
    e.preventDefault();
    if (!csvFile) {
      setError('Please select a CSV file.');
      return;
    }
    setCsvUploading(true);
    setError('');
    try {
      const count = await onUploadCsv(csvFile);
      setNotice(`Imported ${count} guest${count === 1 ? '' : 's'} from CSV.`);
      setCsvFile(null);
      setCsvOpen(false);
    } catch (err) {
      setError(err.message || 'Failed to upload CSV.');
    } finally {
      setCsvUploading(false);
    }
  }

  async function handleCreateRule(e) {
    e.preventDefault();
    setError('');
    if (!guestA || !guestB) {
      setError('Please pick two guests for this rule.');
      return;
    }
    if (guestA === guestB) {
      setError('Choose two different guests.');
      return;
    }
    setRuleSaving(true);
    try {
      await onAddConflict({ type: ruleType, guest_a: guestA, guest_b: guestB });
      setGuestA('');
      setGuestB('');
      setNotice('Seating rule added.');
    } catch (err) {
      setError(err.message || 'Could not add seating rule.');
    } finally {
      setRuleSaving(false);
    }
  }

  async function handleRemoveRule(c) {
    setError('');
    try {
      await onDeleteConflict(c.guest_a, c.guest_b);
      setNotice('Seating rule removed.');
    } catch (err) {
      setError(err.message || 'Could not remove rule.');
    }
  }

  return (
    <div>
      <header className="page-header">
        <div>
          <h1 className="page-title">Guests &amp; Rules</h1>
          <p className="page-subtitle">
            Manage your guest list, household groups, accessibility preferences, and keep-together
            or keep-apart rules.
          </p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setError('');
              setCsvOpen(true);
            }}
          >
            Import CSV
          </button>
          <button type="button" className="btn btn-primary" onClick={openAddModal}>
            + Add Guest
          </button>
        </div>
      </header>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {notice && (
        <div className="banner banner-success" role="status">
          <span>{notice}</span>
          <button
            type="button"
            className="banner-close"
            onClick={() => setNotice('')}
            aria-label="Dismiss notice"
          >
            &times;
          </button>
        </div>
      )}

      <div className="subtabs" role="tablist" aria-label="Guest workspace tabs">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'list'}
          className={`subtab-btn${subTab === 'list' ? ' active' : ''}`}
          onClick={() => setSubTab('list')}
        >
          Guest List ({guests.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'rules'}
          className={`subtab-btn${subTab === 'rules' ? ' active' : ''}`}
          onClick={() => setSubTab('rules')}
        >
          Seating Rules ({conflicts.length})
        </button>
      </div>

      {subTab === 'list' ? (
        <>
          <div className="toolbar-row">
            <div className="toolbar-filters">
              <input
                type="search"
                className="input"
                style={{ maxWidth: '280px' }}
                placeholder="Search by name or household…"
                aria-label="Search guests"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                className="select"
                style={{ maxWidth: '160px' }}
                aria-label="Filter by RSVP status"
                value={rsvpFilter}
                onChange={(e) => setRsvpFilter(e.target.value)}
              >
                <option value="all">All RSVPs</option>
                <option value="confirmed">Confirmed</option>
                <option value="pending">Pending</option>
                <option value="declined">Declined</option>
              </select>
              <select
                className="select"
                style={{ maxWidth: '200px' }}
                aria-label="Filter by household"
                value={householdFilter}
                onChange={(e) => setHouseholdFilter(e.target.value)}
              >
                <option value="all">All Families / Groups</option>
                {households.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </div>
            <span className="helper-text">
              Showing {filteredGuests.length} of {guests.length}
            </span>
          </div>

          {filteredGuests.length === 0 ? (
            <section className="surface-card empty-box">
              <h3>No guests found</h3>
              <p>
                {guests.length === 0
                  ? 'Add your first guest or import a CSV spreadsheet to get started.'
                  : 'Try clearing your search or filters.'}
              </p>
              {guests.length === 0 && (
                <button type="button" className="btn btn-primary" onClick={openAddModal}>
                  + Add Guest
                </button>
              )}
            </section>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Guest</th>
                    <th>Family / Household</th>
                    <th>Age Group</th>
                    <th>RSVP</th>
                    <th>Preferences</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredGuests.map((g) => {
                    const id = g.guest_id || g.id;
                    const rsvpTone =
                      g.rsvp_status === 'confirmed'
                        ? 'pill-success'
                        : g.rsvp_status === 'declined'
                          ? 'pill-danger'
                          : 'pill-warning';
                    return (
                      <tr key={id}>
                        <td>
                          <div className="guest-name-cell">{g.name}</div>
                          <div className="guest-sub-cell">{id}</div>
                        </td>
                        <td>{g.household_id || <span className="muted">—</span>}</td>
                        <td style={{ textTransform: 'capitalize' }}>{g.age_group || 'adult'}</td>
                        <td>
                          <span className={`pill ${rsvpTone}`} style={{ textTransform: 'capitalize' }}>
                            {g.rsvp_status || 'confirmed'}
                          </span>
                        </td>
                        <td>
                          <div className="chip-list">
                            {g.needs_warm && <span className="pill pill-gold">Warm table</span>}
                            {g.needs_wheelchair_space && (
                              <span className="pill pill-info">Wheelchair</span>
                            )}
                            {g.away_from_draught && (
                              <span className="pill">No draught</span>
                            )}
                            {!g.needs_warm &&
                              !g.needs_wheelchair_space &&
                              !g.away_from_draught && <span className="muted">None</span>}
                          </div>
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ marginRight: '6px' }}
                            onClick={() => openEditModal(g)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => handleRemoveGuest(g)}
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
        </>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <section className="surface-card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Add Seating Rule</h2>
                <p className="card-desc">
                  Choose whether two guests should sit at the same table or be kept apart.
                </p>
              </div>
            </div>

            <form onSubmit={handleCreateRule} className="form-grid-3" style={{ alignItems: 'end' }}>
              <div className="field">
                <label htmlFor="rule-type-select">Rule Type</label>
                <select
                  id="rule-type-select"
                  className="select"
                  value={ruleType}
                  onChange={(e) => setRuleType(e.target.value)}
                >
                  <option value="keep_apart">Keep Apart (Hard Conflict)</option>
                  <option value="keep_together">Keep Together (Preference)</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="rule-guest-a">First Guest</label>
                <select
                  id="rule-guest-a"
                  className="select"
                  value={guestA}
                  onChange={(e) => setGuestA(e.target.value)}
                >
                  <option value="">Select guest…</option>
                  {guests.map((g) => {
                    const id = g.guest_id || g.id;
                    return (
                      <option key={id} value={id}>
                        {g.name}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="field">
                <label htmlFor="rule-guest-b">Second Guest</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <select
                    id="rule-guest-b"
                    className="select"
                    value={guestB}
                    onChange={(e) => setGuestB(e.target.value)}
                  >
                    <option value="">Select guest…</option>
                    {guests.map((g) => {
                      const id = g.guest_id || g.id;
                      return (
                        <option key={id} value={id}>
                          {g.name}
                        </option>
                      );
                    })}
                  </select>
                  <button type="submit" className="btn btn-primary" disabled={ruleSaving}>
                    Add
                  </button>
                </div>
              </div>
            </form>
          </section>

          <section className="surface-card" style={{ padding: 0, overflow: 'hidden' }}>
            {conflicts.length === 0 ? (
              <div className="empty-box">
                <h3>No seating rules yet</h3>
                <p>Add a rule above to keep families together or avoid awkward seating pairs.</p>
              </div>
            ) : (
              <div className="table-wrap" style={{ border: 'none' }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Type</th>
                      <th>Guests</th>
                      <th style={{ textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {conflicts.map((c) => {
                      const nameA = guestMap.get(c.guest_a)?.name || c.guest_a;
                      const nameB = guestMap.get(c.guest_b)?.name || c.guest_b;
                      const isApart = c.type === 'keep_apart';
                      return (
                        <tr key={`${c.guest_a}::${c.guest_b}`}>
                          <td>
                            <span className={`pill ${isApart ? 'pill-danger' : 'pill-success'}`}>
                              {isApart ? 'Keep Apart' : 'Keep Together'}
                            </span>
                          </td>
                          <td>
                            <strong>{nameA}</strong>{' '}
                            <span className="muted">{isApart ? '≠' : '&'}</span>{' '}
                            <strong>{nameB}</strong>
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => handleRemoveRule(c)}
                            >
                              Remove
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
      )}

      {/* Add / Edit Guest Modal */}
      {modalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="guest-modal-title"
          onClick={() => setModalOpen(false)}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2 id="guest-modal-title" className="card-title">
                  {editingGuestId ? 'Edit Guest' : 'Add Guest'}
                </h2>
                <p className="card-desc">
                  All fields map directly to the Shaadi Seating Solver guest schema.
                </p>
              </div>
              <button
                type="button"
                className="banner-close"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveGuest}>
              <div className="form-group">
                <label htmlFor="guest-name-input">Full Name *</label>
                <input
                  id="guest-name-input"
                  className="input"
                  placeholder="e.g. Rajesh Sharma"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                  autoFocus
                />
              </div>

              <div className="form-group">
                <label htmlFor="guest-household-input">Family / Household Group</label>
                <input
                  id="guest-household-input"
                  className="input"
                  placeholder="e.g. Sharma Parents"
                  value={form.household_id}
                  onChange={(e) => setForm({ ...form, household_id: e.target.value })}
                />
              </div>

              <div className="form-grid-2">
                <div className="form-group">
                  <label htmlFor="guest-age-select">Age Group</label>
                  <select
                    id="guest-age-select"
                    className="select"
                    value={form.age_group}
                    onChange={(e) => setForm({ ...form, age_group: e.target.value })}
                  >
                    <option value="adult">Adult</option>
                    <option value="senior">Senior</option>
                    <option value="child">Child</option>
                  </select>
                </div>

                <div className="form-group">
                  <label htmlFor="guest-rsvp-select">RSVP Status</label>
                  <select
                    id="guest-rsvp-select"
                    className="select"
                    value={form.rsvp_status}
                    onChange={(e) => setForm({ ...form, rsvp_status: e.target.value })}
                  >
                    <option value="confirmed">Confirmed</option>
                    <option value="pending">Pending</option>
                    <option value="declined">Declined</option>
                  </select>
                </div>
              </div>

              <div
                className="form-group"
                style={{
                  padding: '14px',
                  background: 'var(--bg)',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <div className="helper-text" style={{ fontWeight: 600 }}>
                  Comfort &amp; Accessibility Needs
                </div>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={form.needs_warm}
                    onChange={(e) => setForm({ ...form, needs_warm: e.target.checked })}
                  />
                  Needs a warm table (near heaters / stage)
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={form.needs_wheelchair_space}
                    onChange={(e) =>
                      setForm({ ...form, needs_wheelchair_space: e.target.checked })
                    }
                  />
                  Requires wheelchair accessible space
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={form.away_from_draught}
                    onChange={(e) => setForm({ ...form, away_from_draught: e.target.checked })}
                  />
                  Keep away from AC draught / doorways
                </label>
              </div>

              <div className="form-actions" style={{ justifyContent: 'flex-end', marginTop: '20px' }}>
                <button type="button" className="btn" onClick={() => setModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : editingGuestId ? 'Save Changes' : 'Add Guest'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CSV Upload Modal */}
      {csvOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="csv-modal-title"
          onClick={() => setCsvOpen(false)}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2 id="csv-modal-title" className="card-title">
                  Import Guests from CSV
                </h2>
                <p className="card-desc">
                  {mode === 'api'
                    ? 'Uploads directly to your event via POST /guests/upload.'
                    : 'Parses locally in your browser workspace.'}
                </p>
              </div>
              <button
                type="button"
                className="banner-close"
                onClick={() => setCsvOpen(false)}
                aria-label="Close modal"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleCsvSubmit}>
              <div className="form-group">
                <label htmlFor="csv-file-input">Select CSV File</label>
                <input
                  id="csv-file-input"
                  type="file"
                  accept=".csv,text/csv"
                  className="input"
                  onChange={(e) => setCsvFile(e.target.files?.[0] || null)}
                />
                <span className="helper-text">
                  Recommended columns: <code>name, household_id, age_group, rsvp_status, needs_warm, needs_wheelchair_space, away_from_draught</code>
                </span>
              </div>

              <div className="form-actions" style={{ justifyContent: 'flex-end', marginTop: '20px' }}>
                <button type="button" className="btn" onClick={() => setCsvOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={csvUploading}>
                  {csvUploading ? 'Importing…' : 'Upload CSV'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
