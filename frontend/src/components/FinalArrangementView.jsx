import React, { useMemo, useState } from 'react';
import { buildGuestViolationMap, buildSeatingCsv } from '../seatingUtils.js';

export default function FinalArrangementView({
  eventLabel,
  guests,
  tables,
  arrangement,
}) {
  const [lookup, setLookup] = useState('');

  const guestMap = useMemo(
    () => new Map(guests.map((g) => [g.guest_id || g.id, g])),
    [guests]
  );

  const assignments = arrangement?.assignments || {};

  const tableGroups = useMemo(() => {
    const groups = tables.map((t) => ({
      table: t,
      guests: [],
    }));
    const indexById = new Map(groups.map((grp, i) => [grp.table.table_id || grp.table.id, i]));

    for (const g of guests) {
      if (g.rsvp_status === 'declined') continue;
      const gid = g.guest_id || g.id;
      const tid = assignments[gid];
      if (tid && indexById.has(tid)) {
        groups[indexById.get(tid)].guests.push(g);
      }
    }

    for (const grp of groups) {
      grp.guests.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    }
    return groups;
  }, [tables, guests, assignments]);

  const query = lookup.trim().toLowerCase();

  const matchingEntries = useMemo(() => {
    if (!query) return [];
    const results = [];
    for (const grp of tableGroups) {
      for (const g of grp.guests) {
        if (
          (g.name || '').toLowerCase().includes(query) ||
          (g.household_id || '').toLowerCase().includes(query)
        ) {
          results.push({ guest: g, table: grp.table });
        }
      }
    }
    return results;
  }, [query, tableGroups]);

  function handleExportCsv() {
    if (!arrangement) return;
    const violationMap = buildGuestViolationMap(arrangement.violations, guestMap);
    const normalizedMap = new Map(guests.map((g) => [g.guest_id || g.id, g]));
    const normalizedTables = tables.map((t) => ({
      ...t,
      table_id: t.table_id || t.id,
    }));
    const csv = buildSeatingCsv({
      arrangement,
      tables: normalizedTables,
      guestMap: normalizedMap,
      guestViolationMap: violationMap,
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `shaadi-seating-plan-v${arrangement.version ?? 1}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <header className="page-header">
        <div>
          <h1 className="page-title">Final Arrangement</h1>
          <p className="page-subtitle">
            {eventLabel} &middot; Print-ready table-wise guest lists and instant guest lookup.
          </p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn"
            disabled={!arrangement}
            onClick={handleExportCsv}
          >
            Export CSV
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!arrangement}
            onClick={() => window.print()}
          >
            Print Seating Plan
          </button>
        </div>
      </header>

      <div className="toolbar-row no-print">
        <input
          type="search"
          className="input"
          style={{ maxWidth: '340px' }}
          placeholder="Find a guest's table by name or family…"
          aria-label="Lookup guest table"
          value={lookup}
          onChange={(e) => setLookup(e.target.value)}
        />
        {query && (
          <span className="helper-text">
            {matchingEntries.length} matching guest{matchingEntries.length === 1 ? '' : 's'}
          </span>
        )}
      </div>

      {query && matchingEntries.length > 0 && (
        <section className="surface-card surface-card-tight no-print" style={{ marginBottom: '20px' }}>
          <div className="drawer-label" style={{ marginBottom: '8px' }}>
            Guest Lookup Results
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {matchingEntries.slice(0, 8).map(({ guest, table }) => (
              <div
                key={guest.guest_id || guest.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '13.5px',
                }}
              >
                <span>
                  <strong>{guest.name}</strong>{' '}
                  <span className="muted">
                    {guest.household_id ? `(${guest.household_id})` : ''}
                  </span>
                </span>
                <span className="pill pill-gold">{table.name}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {!arrangement ? (
        <section className="surface-card empty-box">
          <h3>No arrangement ready yet</h3>
          <p>Generate a seating arrangement first, then come back here to print or export it.</p>
        </section>
      ) : (
        <div className="table-cards-grid">
          {tableGroups.map(({ table, guests: seated }) => {
            const tid = table.table_id || table.id;
            return (
              <article key={tid} className="arrangement-card">
                <div className="arrangement-card-head">
                  <div className="arrangement-card-title">{table.name}</div>
                  <span className="pill">
                    {seated.length} / {table.capacity}
                  </span>
                </div>
                {seated.length === 0 ? (
                  <p className="muted" style={{ padding: '14px 18px', margin: 0, fontSize: '13px' }}>
                    No guests assigned.
                  </p>
                ) : (
                  <ul className="arrangement-list">
                    {seated.map((g) => {
                      const gid = g.guest_id || g.id;
                      const isMatch =
                        query &&
                        ((g.name || '').toLowerCase().includes(query) ||
                          (g.household_id || '').toLowerCase().includes(query));
                      return (
                        <li key={gid} className={isMatch ? 'match-highlight' : ''}>
                          <span>
                            <strong style={{ fontWeight: 500 }}>{g.name}</strong>
                          </span>
                          <span className="helper-text">{g.household_id || ''}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
