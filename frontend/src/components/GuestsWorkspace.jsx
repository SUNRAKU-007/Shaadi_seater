import React, { useMemo, useState } from 'react';
import ErrorBanner from './ErrorBanner.jsx';

const KNOWN_CSV_COLUMNS = [
  'guest_id',
  'name',
  'household_id',
  'needs_warm',
  'needs_wheelchair_space',
  'away_from_draught',
  'age_group',
  'rsvp_status',
];

const EMPTY_GUEST = {
  name: '',
  household_id: '',
  age_group: 'adult',
  rsvp_status: 'confirmed',
  needs_warm: false,
  needs_wheelchair_space: false,
  away_from_draught: false,
};

const PAGE_SIZE = 50;

function downloadCsvTemplate() {
  const header = KNOWN_CSV_COLUMNS.join(',');
  const sample1 = 'g-101,Rajesh Sharma,Sharma Parents,true,false,true,senior,confirmed';
  const sample2 = 'g-102,Ananya Sharma,Sharma Siblings,false,false,false,adult,confirmed';
  const sample3 = 'g-103,Aarav Verma,Verma Family,false,false,false,child,pending';
  const csv = [header, sample1, sample2, sample3].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'shaadi-guests-template.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function GuestsWorkspace({
  mode,
  guests,
  tables = [],
  conflicts = [],
  arrangement = null,
  onAddGuest,
  onUpdateGuest,
  onDeleteGuest,
  onUploadCsv,
  onAddConflict,
  onDeleteConflict,
}) {
  const [subTab, setSubTab] = useState('list'); // 'list' | 'rules'
  const [groupByFamily, setGroupByFamily] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [rsvpFilter, setRsvpFilter] = useState('all');
  const [ageFilter, setAgeFilter] = useState('all');
  const [householdFilter, setHouseholdFilter] = useState('all');
  const [seatFilter, setSeatFilter] = useState('all'); // 'all' | 'seated' | 'unseated'
  const [page, setPage] = useState(1);

  // Selection for bulk operations
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkHousehold, setBulkHousehold] = useState('');

  // Notices & errors
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Progressive disclosure detail drawer
  const [activeGuestId, setActiveGuestId] = useState(null);
  const [editForm, setEditForm] = useState(EMPTY_GUEST);
  const [detailSaving, setDetailSaving] = useState(false);
  const [relType, setRelType] = useState('keep_apart');
  const [relTargetId, setRelTargetId] = useState('');
  const [relBusy, setRelBusy] = useState(false);

  // Add Guest Modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addForm, setAddForm] = useState(EMPTY_GUEST);
  const [addSaving, setAddSaving] = useState(false);

  // CSV Modal with full validation feedback
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvFile, setCsvFile] = useState(null);
  const [csvPreview, setCsvPreview] = useState(null); // { headers, unknownHeaders, rowCount }
  const [csvUploading, setCsvUploading] = useState(false);
  const [csvErrors, setCsvErrors] = useState([]); // [{ row, field, message }]
  const [csvWarnings, setCsvWarnings] = useState([]);

  // Rules tab form
  const [ruleType, setRuleType] = useState('keep_apart');
  const [guestA, setGuestA] = useState('');
  const [guestB, setGuestB] = useState('');
  const [ruleSaving, setRuleSaving] = useState(false);

  const assignments = arrangement?.assignments || {};
  const guestMap = useMemo(
    () => new Map(guests.map((g) => [g.guest_id || g.id, g])),
    [guests]
  );
  const tableMap = useMemo(
    () => new Map(tables.map((t) => [t.table_id || t.id, t])),
    [tables]
  );

  const households = useMemo(() => {
    const set = new Set();
    for (const g of guests) {
      if (g.household_id) set.add(g.household_id);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [guests]);

  const conflictCountByGuest = useMemo(() => {
    const map = new Map();
    for (const c of conflicts) {
      map.set(c.guest_a, (map.get(c.guest_a) || 0) + 1);
      map.set(c.guest_b, (map.get(c.guest_b) || 0) + 1);
    }
    return map;
  }, [conflicts]);

  // Summary counts for calm header strip
  const stats = useMemo(() => {
    let confirmed = 0;
    let declined = 0;
    let seated = 0;
    let accessibility = 0;
    for (const g of guests) {
      const id = g.guest_id || g.id;
      if (g.rsvp_status === 'confirmed') confirmed += 1;
      if (g.rsvp_status === 'declined') declined += 1;
      if (assignments[id] && g.rsvp_status !== 'declined') seated += 1;
      if (g.needs_warm || g.needs_wheelchair_space || g.away_from_draught) accessibility += 1;
    }
    const active = guests.length - declined;
    return {
      total: guests.length,
      confirmed,
      active,
      seated,
      unseated: Math.max(0, active - seated),
      accessibility,
    };
  }, [guests, assignments]);

  const filteredGuests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return guests.filter((g) => {
      const id = g.guest_id || g.id;
      const isSeated = Boolean(assignments[id]) && g.rsvp_status !== 'declined';
      if (rsvpFilter !== 'all' && g.rsvp_status !== rsvpFilter) return false;
      if (ageFilter !== 'all' && g.age_group !== ageFilter) return false;
      if (householdFilter !== 'all' && g.household_id !== householdFilter) return false;
      if (seatFilter === 'seated' && !isSeated) return false;
      if (seatFilter === 'unseated' && (isSeated || g.rsvp_status === 'declined')) return false;
      if (!q) return true;
      return (
        (g.name || '').toLowerCase().includes(q) ||
        (g.household_id || '').toLowerCase().includes(q) ||
        (id || '').toLowerCase().includes(q)
      );
    });
  }, [guests, assignments, search, rsvpFilter, ageFilter, householdFilter, seatFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredGuests.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedGuests = useMemo(() => {
    if (groupByFamily) return filteredGuests;
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredGuests.slice(start, start + PAGE_SIZE);
  }, [filteredGuests, groupByFamily, safePage]);

  const familyGroups = useMemo(() => {
    if (!groupByFamily) return [];
    const groups = new Map();
    for (const g of filteredGuests) {
      const key = g.household_id || 'Unassigned Family';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(g);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredGuests, groupByFamily]);

  const activeGuest = activeGuestId ? guestMap.get(activeGuestId) : null;
  const activeGuestRules = useMemo(() => {
    if (!activeGuestId) return [];
    return conflicts.filter((c) => c.guest_a === activeGuestId || c.guest_b === activeGuestId);
  }, [activeGuestId, conflicts]);

  function openGuestDrawer(guest) {
    const id = guest.guest_id || guest.id;
    setActiveGuestId(id);
    setEditForm({
      name: guest.name || '',
      household_id: guest.household_id || '',
      age_group: guest.age_group || 'adult',
      rsvp_status: guest.rsvp_status || 'confirmed',
      needs_warm: Boolean(guest.needs_warm),
      needs_wheelchair_space: Boolean(guest.needs_wheelchair_space),
      away_from_draught: Boolean(guest.away_from_draught),
    });
    setRelTargetId('');
    setError('');
  }

  async function handleSaveDetail(e) {
    e.preventDefault();
    if (!activeGuestId || !editForm.name.trim()) {
      setError('Guest name is required.');
      return;
    }
    setDetailSaving(true);
    setError('');
    try {
      await onUpdateGuest(activeGuestId, {
        name: editForm.name.trim(),
        household_id: editForm.household_id.trim(),
        age_group: editForm.age_group,
        rsvp_status: editForm.rsvp_status,
        needs_warm: Boolean(editForm.needs_warm),
        needs_wheelchair_space: Boolean(editForm.needs_wheelchair_space),
        away_from_draught: Boolean(editForm.away_from_draught),
      });
      setNotice(`Saved changes for ${editForm.name.trim()}.`);
    } catch (err) {
      setError(err.message || 'Could not update guest.');
    } finally {
      setDetailSaving(false);
    }
  }

  async function handleAddGuestSubmit(e) {
    e.preventDefault();
    setError('');
    if (!addForm.name.trim()) {
      setError('Please enter the guest name.');
      return;
    }
    setAddSaving(true);
    try {
      await onAddGuest({
        name: addForm.name.trim(),
        household_id: addForm.household_id.trim(),
        age_group: addForm.age_group,
        rsvp_status: addForm.rsvp_status,
        needs_warm: Boolean(addForm.needs_warm),
        needs_wheelchair_space: Boolean(addForm.needs_wheelchair_space),
        away_from_draught: Boolean(addForm.away_from_draught),
      });
      setNotice(`Added ${addForm.name.trim()}.`);
      setAddForm(EMPTY_GUEST);
      setAddModalOpen(false);
    } catch (err) {
      setError(err.message || 'Could not add guest.');
    } finally {
      setAddSaving(false);
    }
  }

  async function handleDeleteSingle(guest) {
    const id = guest.guest_id || guest.id;
    if (!window.confirm(`Remove ${guest.name} and their seating rules?`)) return;
    setError('');
    try {
      await onDeleteGuest(id);
      if (activeGuestId === id) setActiveGuestId(null);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setNotice(`Removed ${guest.name}.`);
    } catch (err) {
      setError(err.message || 'Could not remove guest.');
    }
  }

  // Relationship handlers inside Guest Detail Drawer
  async function handleAddGuestRule(e) {
    e.preventDefault();
    if (!activeGuestId || !relTargetId || relTargetId === activeGuestId) return;
    setRelBusy(true);
    setError('');
    try {
      await onAddConflict({
        type: relType,
        guest_a: activeGuestId,
        guest_b: relTargetId,
      });
      setRelTargetId('');
      setNotice('Relationship rule saved.');
    } catch (err) {
      setError(err.message || 'Could not save rule.');
    } finally {
      setRelBusy(false);
    }
  }

  async function handleDeleteRule(c) {
    setError('');
    try {
      await onDeleteConflict(c.guest_a, c.guest_b);
      setNotice('Seating rule removed.');
    } catch (err) {
      setError(err.message || 'Could not remove rule.');
    }
  }

  // Rules tab handler
  async function handleRulesTabAdd(e) {
    e.preventDefault();
    if (!guestA || !guestB || guestA === guestB) {
      setError('Select two different guests.');
      return;
    }
    setRuleSaving(true);
    setError('');
    try {
      await onAddConflict({ type: ruleType, guest_a: guestA, guest_b: guestB });
      setGuestA('');
      setGuestB('');
      setNotice('Seating rule added.');
    } catch (err) {
      setError(err.message || 'Could not add rule.');
    } finally {
      setRuleSaving(false);
    }
  }

  // Bulk selection & operations (reusing existing PATCH/DELETE per guest)
  function toggleSelect(id) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const allVisibleSelected =
    pagedGuests.length > 0 && pagedGuests.every((g) => selectedIds.has(g.guest_id || g.id));

  function toggleSelectAllVisible() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        pagedGuests.forEach((g) => next.delete(g.guest_id || g.id));
      } else {
        pagedGuests.forEach((g) => next.add(g.guest_id || g.id));
      }
      return next;
    });
  }

  async function runBulkPatch(patch, label) {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkBusy(true);
    setError('');
    try {
      for (const id of ids) {
        await onUpdateGuest(id, patch);
      }
      setNotice(`Updated ${ids.length} guest${ids.length === 1 ? '' : 's'} (${label}).`);
      setSelectedIds(new Set());
      setBulkHousehold('');
    } catch (err) {
      setError(err.message || 'Bulk update failed.');
    } finally {
      setBulkBusy(false);
    }
  }

  async function runBulkDelete() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (!window.confirm(`Delete ${ids.length} selected guest(s) and their seating rules?`)) return;
    setBulkBusy(true);
    setError('');
    try {
      for (const id of ids) {
        await onDeleteGuest(id);
      }
      setNotice(`Deleted ${ids.length} guest${ids.length === 1 ? '' : 's'}.`);
      setSelectedIds(new Set());
      if (ids.includes(activeGuestId)) setActiveGuestId(null);
    } catch (err) {
      setError(err.message || 'Bulk delete failed.');
    } finally {
      setBulkBusy(false);
    }
  }

  // CSV file preview & upload with full backend validation feedback
  async function handleSelectCsv(file) {
    setCsvFile(file || null);
    setCsvErrors([]);
    setCsvWarnings([]);
    setCsvPreview(null);
    if (!file) return;

    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length === 0) {
        setCsvPreview({ headers: [], unknownHeaders: [], rowCount: 0 });
        return;
      }
      const headers = lines[0]
        .replace(/^\uFEFF/, '')
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);
      const unknownHeaders = headers.filter((h) => !KNOWN_CSV_COLUMNS.includes(h));
      setCsvPreview({
        headers,
        unknownHeaders,
        missingName: !headers.includes('name'),
        rowCount: Math.max(0, lines.length - 1),
      });
    } catch {
      setCsvPreview(null);
    }
  }

  async function handleCsvSubmit(e) {
    e.preventDefault();
    if (!csvFile) {
      setError('Please choose a CSV file.');
      return;
    }
    setCsvUploading(true);
    setCsvErrors([]);
    setCsvWarnings([]);
    setError('');
    try {
      const result = await onUploadCsv(csvFile);
      const count = typeof result === 'number' ? result : result?.uploaded_count ?? 0;
      const warnings = Array.isArray(result?.warnings) ? result.warnings : [];
      setNotice(
        `Imported ${count} guest${count === 1 ? '' : 's'}.` +
          (warnings.length > 0 ? ` (${warnings.length} column warning(s) noted below.)` : '')
      );
      if (warnings.length > 0) {
        setCsvWarnings(warnings);
      } else {
        setCsvOpen(false);
        setCsvFile(null);
        setCsvPreview(null);
      }
    } catch (err) {
      const rowErrors = err?.details?.row_errors;
      if (Array.isArray(rowErrors) && rowErrors.length > 0) {
        setCsvErrors(rowErrors);
      }
      setError(err.message || 'CSV upload failed validation.');
    } finally {
      setCsvUploading(false);
    }
  }

  function renderGuestRow(g) {
    const id = g.guest_id || g.id;
    const tid = assignments[id];
    const tableObj = tid ? tableMap.get(tid) : null;
    const isSelected = selectedIds.has(id);
    const isActive = activeGuestId === id;
    const ruleCount = conflictCountByGuest.get(id) || 0;
    const rsvpTone =
      g.rsvp_status === 'confirmed'
        ? 'pill-success'
        : g.rsvp_status === 'declined'
          ? 'pill-danger'
          : 'pill-warning';

    return (
      <tr
        key={id}
        style={{
          cursor: 'pointer',
          background: isActive ? 'var(--primary-soft)' : undefined,
        }}
        onClick={() => openGuestDrawer(g)}
      >
        <td style={{ width: '40px' }} onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            checked={isSelected}
            aria-label={`Select ${g.name}`}
            onChange={() => toggleSelect(id)}
          />
        </td>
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
          {g.rsvp_status === 'declined' ? (
            <span className="muted">Excluded</span>
          ) : tableObj ? (
            <span className="pill pill-gold">{tableObj.name}</span>
          ) : (
            <span className="pill">Unseated</span>
          )}
        </td>
        <td>
          <div className="chip-list">
            {g.needs_warm && <span className="pill pill-gold">Warm</span>}
            {g.needs_wheelchair_space && <span className="pill pill-info">Wheelchair</span>}
            {g.away_from_draught && <span className="pill">No draught</span>}
            {ruleCount > 0 && <span className="pill">{ruleCount} rule{ruleCount === 1 ? '' : 's'}</span>}
            {!g.needs_warm &&
              !g.needs_wheelchair_space &&
              !g.away_from_draught &&
              ruleCount === 0 && <span className="muted">—</span>}
          </div>
        </td>
        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => openGuestDrawer(g)}
          >
            Details
          </button>
        </td>
      </tr>
    );
  }

  return (
    <div>
      <header className="page-header">
        <div>
          <h1 className="page-title">Guests &amp; Rules</h1>
          <p className="page-subtitle">
            {stats.total} guests &middot; {stats.confirmed} confirmed &middot; {stats.seated}{' '}
            seated / {stats.unseated} unseated &middot; {stats.accessibility} with comfort needs
          </p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setError('');
              setCsvErrors([]);
              setCsvWarnings([]);
              setCsvOpen(true);
            }}
          >
            Import CSV
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setError('');
              setAddForm(EMPTY_GUEST);
              setAddModalOpen(true);
            }}
          >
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
          {/* Filter Toolbar */}
          <div className="toolbar-row">
            <div className="toolbar-filters">
              <input
                type="search"
                className="input input-sm"
                style={{ maxWidth: '240px' }}
                placeholder="Search name, family, or ID…"
                aria-label="Search guests"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
              <select
                className="select select-sm"
                style={{ maxWidth: '140px' }}
                aria-label="Filter by RSVP status"
                value={rsvpFilter}
                onChange={(e) => {
                  setRsvpFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="all">All RSVPs</option>
                <option value="confirmed">Confirmed</option>
                <option value="pending">Pending</option>
                <option value="declined">Declined</option>
              </select>
              <select
                className="select select-sm"
                style={{ maxWidth: '140px' }}
                aria-label="Filter by age group"
                value={ageFilter}
                onChange={(e) => {
                  setAgeFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="all">All Categories</option>
                <option value="adult">Adult</option>
                <option value="senior">Senior</option>
                <option value="child">Child</option>
              </select>
              <select
                className="select select-sm"
                style={{ maxWidth: '145px' }}
                aria-label="Filter by seating status"
                value={seatFilter}
                onChange={(e) => {
                  setSeatFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="all">Any Seat Status</option>
                <option value="seated">Seated</option>
                <option value="unseated">Unseated</option>
              </select>
              <select
                className="select select-sm"
                style={{ maxWidth: '185px' }}
                aria-label="Filter by family group"
                value={householdFilter}
                onChange={(e) => {
                  setHouseholdFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="all">All Families ({households.length})</option>
                {households.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-actions">
              <label className="check-row" style={{ fontSize: '12.5px' }}>
                <input
                  type="checkbox"
                  checked={groupByFamily}
                  onChange={(e) => setGroupByFamily(e.target.checked)}
                />
                Group by family
              </label>
            </div>
          </div>

          {/* Bulk Operations Bar */}
          {selectedIds.size > 0 && (
            <div
              className="banner banner-info"
              role="region"
              aria-label="Bulk guest actions"
              style={{ alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}
            >
              <strong>{selectedIds.size} selected</strong>
              <div className="form-actions" style={{ marginLeft: 'auto' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={bulkBusy}
                  onClick={() => runBulkPatch({ rsvp_status: 'confirmed' }, 'RSVP confirmed')}
                >
                  Mark Confirmed
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={bulkBusy}
                  onClick={() => runBulkPatch({ rsvp_status: 'declined' }, 'RSVP declined')}
                >
                  Mark Declined
                </button>
                <div style={{ display: 'flex', gap: '4px' }}>
                  <input
                    className="input input-sm"
                    style={{ width: '140px' }}
                    placeholder="Set family…"
                    value={bulkHousehold}
                    onChange={(e) => setBulkHousehold(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={bulkBusy || !bulkHousehold.trim()}
                    onClick={() =>
                      runBulkPatch(
                        { household_id: bulkHousehold.trim() },
                        `family → ${bulkHousehold.trim()}`
                      )
                    }
                  >
                    Apply
                  </button>
                </div>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={bulkBusy}
                  onClick={runBulkDelete}
                >
                  Delete
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setSelectedIds(new Set())}
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {filteredGuests.length === 0 ? (
            <section className="surface-card empty-box">
              <h3>No matching guests</h3>
              <p>
                {guests.length === 0
                  ? 'Add guests one by one or import up to 2,000 guests via CSV.'
                  : 'Try clearing your search or filters.'}
              </p>
              {guests.length === 0 && (
                <div className="form-actions" style={{ justifyContent: 'center' }}>
                  <button type="button" className="btn" onClick={() => setCsvOpen(true)}>
                    Import CSV
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setAddModalOpen(true)}
                  >
                    + Add Guest
                  </button>
                </div>
              )}
            </section>
          ) : groupByFamily ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {familyGroups.map(([familyName, members]) => {
                const seatedCount = members.filter(
                  (m) => m.rsvp_status !== 'declined' && assignments[m.guest_id || m.id]
                ).length;
                return (
                  <section key={familyName} className="surface-card" style={{ padding: 0, overflow: 'hidden' }}>
                    <div
                      style={{
                        padding: '12px 18px',
                        background: 'var(--bg-subtle)',
                        borderBottom: '1px solid var(--border)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <strong style={{ fontSize: '14px' }}>{familyName}</strong>
                      <span className="helper-text">
                        {members.length} member{members.length === 1 ? '' : 's'} &middot;{' '}
                        {seatedCount} seated
                      </span>
                    </div>
                    <div className="table-wrap" style={{ border: 'none' }}>
                      <table className="data-table">
                        <tbody>{members.map(renderGuestRow)}</tbody>
                      </table>
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th style={{ width: '40px' }}>
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          aria-label="Select all guests on this page"
                          onChange={toggleSelectAllVisible}
                        />
                      </th>
                      <th>Guest</th>
                      <th>Family / Group</th>
                      <th>Category</th>
                      <th>RSVP</th>
                      <th>Seating</th>
                      <th>Needs &amp; Rules</th>
                      <th style={{ textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>{pagedGuests.map(renderGuestRow)}</tbody>
                </table>
              </div>

              {filteredGuests.length > PAGE_SIZE && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginTop: '14px',
                  }}
                >
                  <span className="helper-text">
                    Showing {(safePage - 1) * PAGE_SIZE + 1}–
                    {Math.min(safePage * PAGE_SIZE, filteredGuests.length)} of{' '}
                    {filteredGuests.length} guests
                  </span>
                  <div className="form-actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      &larr; Prev
                    </button>
                    <span className="helper-text">
                      Page {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    >
                      Next &rarr;
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <section className="surface-card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Add Seating Rule</h2>
                <p className="card-desc">
                  Define keep-apart (hard conflict) or keep-together (preference) pairs.
                </p>
              </div>
            </div>
            <form onSubmit={handleRulesTabAdd} className="form-grid-3" style={{ alignItems: 'end' }}>
              <div className="field">
                <label htmlFor="rt-type">Rule Type</label>
                <select
                  id="rt-type"
                  className="select"
                  value={ruleType}
                  onChange={(e) => setRuleType(e.target.value)}
                >
                  <option value="keep_apart">Keep Apart (Hard)</option>
                  <option value="keep_together">Keep Together (Soft)</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="rt-a">First Guest</label>
                <select
                  id="rt-a"
                  className="select"
                  value={guestA}
                  onChange={(e) => setGuestA(e.target.value)}
                >
                  <option value="">Select guest…</option>
                  {guests.map((g) => (
                    <option key={g.guest_id || g.id} value={g.guest_id || g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="rt-b">Second Guest</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <select
                    id="rt-b"
                    className="select"
                    value={guestB}
                    onChange={(e) => setGuestB(e.target.value)}
                  >
                    <option value="">Select guest…</option>
                    {guests.map((g) => (
                      <option key={g.guest_id || g.id} value={g.guest_id || g.id}>
                        {g.name}
                      </option>
                    ))}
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
                <p>Add a rule above or open any guest&apos;s detail drawer to link them.</p>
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
                      const isApart = c.type === 'keep_apart';
                      return (
                        <tr key={`${c.guest_a}::${c.guest_b}`}>
                          <td>
                            <span className={`pill ${isApart ? 'pill-danger' : 'pill-success'}`}>
                              {isApart ? 'Keep Apart' : 'Keep Together'}
                            </span>
                          </td>
                          <td>
                            <strong>{guestMap.get(c.guest_a)?.name || c.guest_a}</strong>{' '}
                            <span className="muted">{isApart ? '≠' : '&'}</span>{' '}
                            <strong>{guestMap.get(c.guest_b)?.name || c.guest_b}</strong>
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => handleDeleteRule(c)}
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

      {/* Progressive Disclosure: Expandable Guest Detail Drawer */}
      {activeGuest && (
        <>
          <div className="drawer-backdrop" onClick={() => setActiveGuestId(null)} />
          <aside className="drawer-panel" role="dialog" aria-label={`Details for ${activeGuest.name}`}>
            <div className="drawer-head">
              <div>
                <h2 className="card-title">{activeGuest.name}</h2>
                <div className="helper-text">{activeGuestId}</div>
              </div>
              <button
                type="button"
                className="banner-close"
                aria-label="Close detail panel"
                onClick={() => setActiveGuestId(null)}
              >
                &times;
              </button>
            </div>

            <div className="drawer-body">
              <form onSubmit={handleSaveDetail} className="drawer-section">
                <div className="drawer-label">Guest Profile</div>
                <div className="form-group">
                  <label htmlFor="gd-name">Full Name</label>
                  <input
                    id="gd-name"
                    className="input input-sm"
                    value={editForm.name}
                    onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                    required
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="gd-hh">Family / Household</label>
                  <input
                    id="gd-hh"
                    className="input input-sm"
                    value={editForm.household_id}
                    onChange={(e) => setEditForm({ ...editForm, household_id: e.target.value })}
                  />
                </div>
                <div className="form-grid-2">
                  <div className="form-group">
                    <label htmlFor="gd-age">Category</label>
                    <select
                      id="gd-age"
                      className="select select-sm"
                      value={editForm.age_group}
                      onChange={(e) => setEditForm({ ...editForm, age_group: e.target.value })}
                    >
                      <option value="adult">Adult</option>
                      <option value="senior">Senior</option>
                      <option value="child">Child</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label htmlFor="gd-rsvp">RSVP</label>
                    <select
                      id="gd-rsvp"
                      className="select select-sm"
                      value={editForm.rsvp_status}
                      onChange={(e) => setEditForm({ ...editForm, rsvp_status: e.target.value })}
                    >
                      <option value="confirmed">Confirmed</option>
                      <option value="pending">Pending</option>
                      <option value="declined">Declined</option>
                    </select>
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '14px' }}>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={editForm.needs_warm}
                      onChange={(e) => setEditForm({ ...editForm, needs_warm: e.target.checked })}
                    />
                    Needs warm table
                  </label>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={editForm.needs_wheelchair_space}
                      onChange={(e) =>
                        setEditForm({ ...editForm, needs_wheelchair_space: e.target.checked })
                      }
                    />
                    Needs wheelchair space
                  </label>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={editForm.away_from_draught}
                      onChange={(e) =>
                        setEditForm({ ...editForm, away_from_draught: e.target.checked })
                      }
                    />
                    Keep away from draught
                  </label>
                </div>
                <button type="submit" className="btn btn-primary btn-sm" style={{ width: '100%' }} disabled={detailSaving}>
                  {detailSaving ? 'Saving…' : 'Save Guest Profile'}
                </button>
              </form>

              <div className="drawer-section">
                <div className="drawer-label">Relationships ({activeGuestRules.length})</div>
                {activeGuestRules.length === 0 ? (
                  <p className="helper-text" style={{ marginTop: 0 }}>
                    No keep-together or keep-apart rules for this guest yet.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '12px' }}>
                    {activeGuestRules.map((c) => {
                      const otherId = c.guest_a === activeGuestId ? c.guest_b : c.guest_a;
                      const otherName = guestMap.get(otherId)?.name || otherId;
                      const isApart = c.type === 'keep_apart';
                      return (
                        <div
                          key={`${c.guest_a}::${c.guest_b}`}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            padding: '8px 10px',
                            background: 'var(--bg)',
                            border: '1px solid var(--border)',
                            borderRadius: 'var(--radius-sm)',
                            fontSize: '12.5px',
                          }}
                        >
                          <div>
                            <span className={`pill ${isApart ? 'pill-danger' : 'pill-success'}`} style={{ marginRight: '6px' }}>
                              {isApart ? 'Apart' : 'Together'}
                            </span>
                            <strong>{otherName}</strong>
                          </div>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => handleDeleteRule(c)}
                          >
                            &times;
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <form onSubmit={handleAddGuestRule} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <select
                    className="select select-sm"
                    value={relType}
                    onChange={(e) => setRelType(e.target.value)}
                  >
                    <option value="keep_apart">Keep Apart from…</option>
                    <option value="keep_together">Keep Together with…</option>
                  </select>
                  <select
                    className="select select-sm"
                    value={relTargetId}
                    onChange={(e) => setRelTargetId(e.target.value)}
                  >
                    <option value="">Choose guest…</option>
                    {guests
                      .filter((g) => (g.guest_id || g.id) !== activeGuestId)
                      .map((g) => (
                        <option key={g.guest_id || g.id} value={g.guest_id || g.id}>
                          {g.name}
                        </option>
                      ))}
                  </select>
                  <button
                    type="submit"
                    className="btn btn-sm"
                    disabled={relBusy || !relTargetId}
                  >
                    Add Relationship
                  </button>
                </form>
              </div>

              <button
                type="button"
                className="btn btn-danger btn-sm"
                style={{ width: '100%' }}
                onClick={() => handleDeleteSingle(activeGuest)}
              >
                Delete Guest
              </button>
            </div>
          </aside>
        </>
      )}

      {/* Add Guest Modal */}
      {addModalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setAddModalOpen(false)}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2 className="card-title">Add Guest</h2>
                <p className="card-desc">Add a single guest using the backend-supported fields.</p>
              </div>
              <button
                type="button"
                className="banner-close"
                onClick={() => setAddModalOpen(false)}
              >
                &times;
              </button>
            </div>
            <form onSubmit={handleAddGuestSubmit}>
              <div className="form-group">
                <label htmlFor="add-g-name">Full Name *</label>
                <input
                  id="add-g-name"
                  className="input"
                  placeholder="e.g. Rajesh Sharma"
                  value={addForm.name}
                  onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                  required
                  autoFocus
                />
              </div>
              <div className="form-group">
                <label htmlFor="add-g-hh">Family / Household</label>
                <input
                  id="add-g-hh"
                  className="input"
                  placeholder="e.g. Sharma Parents"
                  value={addForm.household_id}
                  onChange={(e) => setAddForm({ ...addForm, household_id: e.target.value })}
                />
              </div>
              <div className="form-grid-2">
                <div className="form-group">
                  <label htmlFor="add-g-age">Category</label>
                  <select
                    id="add-g-age"
                    className="select"
                    value={addForm.age_group}
                    onChange={(e) => setAddForm({ ...addForm, age_group: e.target.value })}
                  >
                    <option value="adult">Adult</option>
                    <option value="senior">Senior</option>
                    <option value="child">Child</option>
                  </select>
                </div>
                <div className="form-group">
                  <label htmlFor="add-g-rsvp">RSVP Status</label>
                  <select
                    id="add-g-rsvp"
                    className="select"
                    value={addForm.rsvp_status}
                    onChange={(e) => setAddForm({ ...addForm, rsvp_status: e.target.value })}
                  >
                    <option value="confirmed">Confirmed</option>
                    <option value="pending">Pending</option>
                    <option value="declined">Declined</option>
                  </select>
                </div>
              </div>
              <div className="form-group" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={addForm.needs_warm}
                    onChange={(e) => setAddForm({ ...addForm, needs_warm: e.target.checked })}
                  />
                  Needs a warm table
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={addForm.needs_wheelchair_space}
                    onChange={(e) =>
                      setAddForm({ ...addForm, needs_wheelchair_space: e.target.checked })
                    }
                  />
                  Needs wheelchair accessible space
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={addForm.away_from_draught}
                    onChange={(e) =>
                      setAddForm({ ...addForm, away_from_draught: e.target.checked })
                    }
                  />
                  Keep away from AC draught
                </label>
              </div>
              <div className="form-actions" style={{ justifyContent: 'flex-end', marginTop: '18px' }}>
                <button type="button" className="btn" onClick={() => setAddModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={addSaving}>
                  {addSaving ? 'Adding…' : 'Add Guest'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CSV Import Modal with Pre-check + Row-level Error Reporting */}
      {csvOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setCsvOpen(false)}
        >
          <div className="modal-panel" style={{ maxWidth: '620px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2 className="card-title">Import Guests (CSV)</h2>
                <p className="card-desc">
                  Up to 2,000 rows &amp; 1 MB UTF-8.{' '}
                  {mode === 'api'
                    ? 'Validated atomically by POST /guests/upload before writing.'
                    : 'Validated and added to your local workspace.'}
                </p>
              </div>
              <button
                type="button"
                className="banner-close"
                onClick={() => setCsvOpen(false)}
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleCsvSubmit}>
              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <label htmlFor="csv-upload-input" style={{ marginBottom: 0 }}>
                    Choose CSV File
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={downloadCsvTemplate}
                  >
                    Download template
                  </button>
                </div>
                <input
                  id="csv-upload-input"
                  type="file"
                  accept=".csv,text/csv"
                  className="input"
                  onChange={(e) => handleSelectCsv(e.target.files?.[0])}
                />
                <div className="helper-text" style={{ marginTop: '6px' }}>
                  Supported columns: <code>{KNOWN_CSV_COLUMNS.join(', ')}</code>
                </div>
              </div>

              {csvPreview && (
                <div
                  className={`banner ${
                    csvPreview.missingName
                      ? 'banner-error'
                      : csvPreview.unknownHeaders.length > 0
                        ? 'banner-warning'
                        : 'banner-info'
                  }`}
                  style={{ flexDirection: 'column', gap: '4px' }}
                >
                  <div>
                    <strong>{csvPreview.rowCount}</strong> data row(s) detected.
                  </div>
                  {csvPreview.missingName && (
                    <div>Missing required column: <code>name</code></div>
                  )}
                  {csvPreview.unknownHeaders.length > 0 && (
                    <div>
                      <strong>Unsupported column(s) will be ignored by backend:</strong>{' '}
                      {csvPreview.unknownHeaders.join(', ')}
                    </div>
                  )}
                </div>
              )}

              {csvWarnings.length > 0 && (
                <div className="banner banner-warning" style={{ flexDirection: 'column', gap: '4px' }}>
                  <strong>Import completed with warnings:</strong>
                  {csvWarnings.map((w, i) => (
                    <div key={i}>{w}</div>
                  ))}
                </div>
              )}

              {csvErrors.length > 0 && (
                <div className="table-wrap" style={{ maxHeight: '220px', overflowY: 'auto', marginBottom: '16px' }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Row</th>
                        <th>Field</th>
                        <th>Error</th>
                      </tr>
                    </thead>
                    <tbody>
                      {csvErrors.map((errItem, idx) => (
                        <tr key={idx}>
                          <td>{errItem.row}</td>
                          <td><code>{errItem.field}</code></td>
                          <td>{errItem.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="form-actions" style={{ justifyContent: 'flex-end', marginTop: '18px' }}>
                <button type="button" className="btn" onClick={() => setCsvOpen(false)}>
                  Close
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={csvUploading || !csvFile || csvPreview?.missingName}
                >
                  {csvUploading ? 'Validating & Importing…' : 'Import Guests'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
