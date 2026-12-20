import React, { useMemo, useState } from 'react';

function initials(name) {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  return (parts[0][0] + (parts[1]?.[0] || '')).toUpperCase();
}

function getSeatRadius(capacity) {
  if (capacity <= 4) return 58;
  if (capacity <= 6) return 64;
  if (capacity <= 10) return 72;
  if (capacity <= 14) return 82;
  return 90;
}

function getTableDiameter(capacity) {
  if (capacity <= 4) return 82;
  if (capacity <= 6) return 90;
  if (capacity <= 10) return 102;
  if (capacity <= 14) return 114;
  return 126;
}

export default function FloorPlan({ tables, guests, arrangement, conflicts }) {
  const [selectedTableId, setSelectedTableId] = useState(null);
  const [hoveredSeat, setHoveredSeat] = useState(null);

  const guestMap = useMemo(
    () => Object.fromEntries(guests.map((g) => [g.guest_id, g])),
    [guests]
  );

  const assignments = arrangement?.assignments || {};
  const unseatedIds = arrangement?.unseated || [];
  const violations = arrangement?.violations || [];

  const violatedGuests = useMemo(() => {
    const map = {};
    for (const v of violations) {
      for (const gid of v.guest_ids || []) {
        (map[gid] ||= []).push(v);
      }
    }
    return map;
  }, [violations]);

  const seatsByTable = useMemo(() => {
    const map = {};
    for (const t of tables) map[t.table_id] = [];
    for (const [gid, tid] of Object.entries(assignments)) {
      if (map[tid]) map[tid].push(gid);
    }
    for (const tid of Object.keys(map)) {
      map[tid].sort();
    }
    return map;
  }, [tables, assignments]);

  const selectedTable = tables.find((t) => t.table_id === selectedTableId) || null;
  const activeCount = guests.filter((g) => g.rsvp_status !== 'declined').length;

  return (
    <div className="space-y-4">
      <div className="panel-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-linen px-4 py-3">
          <div>
            <h2 className="text-xl font-semibold text-evergreen">Banquet Hall Floor Plan</h2>
            <p className="text-xs text-muted">
              {arrangement
                ? `Arrangement v${arrangement.version} (${arrangement.mode}) — hover seats for guest details, click a table to inspect.`
                : 'No arrangement generated yet. Configure tables and guests, then click Generate Seating.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full border-2 border-gold bg-gold-soft" />
              Warm
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full border-2 border-pine bg-emerald-50" />
              Accessible (WC)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full border-2 border-dashed border-sky-700/60 bg-sky-50" />
              Near draught
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full border-2 border-burgundy bg-burgundy/15" />
              Violation
            </span>
          </div>
        </div>

        <div className="floor-linen relative min-h-[360px] p-6">
          {tables.length === 0 ? (
            <div className="flex h-64 items-center justify-center text-sm text-muted">
              Add tables in the Venue tab to preview the floor plan.
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-center gap-10">
              {tables.map((table) => {
                const seatedIds = seatsByTable[table.table_id] || [];
                const cap = Math.max(0, table.capacity);
                const diameter = getTableDiameter(cap);
                const radius = getSeatRadius(cap);
                const containerSize = (radius + 20) * 2;
                const isSelected = selectedTableId === table.table_id;
                const isWarm = table.is_warm;
                const isAccessible = table.wheelchair_slots > 0;
                const wcSeated = seatedIds.filter((gid) => guestMap[gid]?.needs_wheelchair_space).length;
                const seatCount = Math.max(cap, seatedIds.length);
                const visibleSlots = Math.min(seatCount, 24);

                let tableSurface = 'bg-cream border-linen';
                if (isWarm && isAccessible) {
                  tableSurface = 'bg-gold-soft/75 border-gold ring-2 ring-pine/70 ring-offset-2 ring-offset-[#f6f1e6]';
                } else if (isWarm) {
                  tableSurface = 'bg-gold-soft/75 border-gold ring-1 ring-gold/60 ring-offset-2 ring-offset-[#f6f1e6]';
                } else if (isAccessible) {
                  tableSurface = 'bg-emerald-50/85 border-pine ring-1 ring-pine/50 ring-offset-2 ring-offset-[#f6f1e6]';
                }

                return (
                  <div
                    key={table.table_id}
                    className="relative flex items-center justify-center"
                    style={{ width: containerSize, height: containerSize }}
                  >
                    {table.near_draught && (
                      <div
                        className="pointer-events-none absolute rounded-full border border-dashed border-sky-700/50"
                        style={{ width: containerSize - 6, height: containerSize - 6 }}
                        title="Near draught"
                      />
                    )}

                    {/* Circular Table */}
                    <button
                      type="button"
                      onClick={() => setSelectedTableId(isSelected ? null : table.table_id)}
                      className={`relative z-10 flex flex-col items-center justify-center rounded-full border-2 text-center shadow-sm transition hover:scale-[1.03] focus:outline-none ${tableSurface} ${
                        isSelected ? 'shadow-md ring-2 ring-burgundy' : ''
                      }`}
                      style={{ width: diameter, height: diameter }}
                    >
                      <span className="font-display max-w-[82%] truncate text-sm font-bold leading-tight text-evergreen">
                        {table.name}
                      </span>
                      <span className="mt-0.5 text-[11px] font-medium text-ink">
                        {seatedIds.length} / {cap}
                      </span>
                      <div className="mt-0.5 flex items-center gap-1 text-[10px] leading-none">
                        {isWarm && (
                          <span className="rounded bg-gold/25 px-1 py-0.5 font-medium text-evergreen" title="Warm table">
                            W
                          </span>
                        )}
                        {isAccessible && (
                          <span className="rounded bg-pine/20 px-1 py-0.5 font-medium text-evergreen" title={`${wcSeated}/${table.wheelchair_slots} wheelchair slots`}>
                            ♿{table.wheelchair_slots}
                          </span>
                        )}
                        {table.near_draught && (
                          <span className="rounded bg-sky-100 px-1 py-0.5 font-medium text-sky-900" title="Near draught">
                            D
                          </span>
                        )}
                      </div>
                    </button>

                    {/* Perimeter Seats */}
                    {Array.from({ length: visibleSlots }).map((_, idx) => {
                      const angle = (2 * Math.PI * idx) / visibleSlots - Math.PI / 2;
                      const x = containerSize / 2 + radius * Math.cos(angle);
                      const y = containerSize / 2 + radius * Math.sin(angle);
                      const gid = seatedIds[idx];
                      const guest = gid ? guestMap[gid] : null;
                      const gViols = gid ? violatedGuests[gid] || [] : [];
                      const isWc = guest?.needs_wheelchair_space;
                      const isSenior = guest?.age_group === 'senior';
                      const isHovered = hoveredSeat?.tableId === table.table_id && hoveredSeat?.idx === idx;

                      let seatStyle = 'border-dashed border-linen bg-ivory/70 text-muted/40';
                      if (gid) {
                        if (gViols.length > 0) {
                          seatStyle = 'border-burgundy bg-burgundy text-ivory shadow-sm';
                        } else if (isWc) {
                          seatStyle = 'border-pine bg-pine text-ivory shadow-sm';
                        } else if (isSenior) {
                          seatStyle = 'border-gold bg-evergreen text-gold-soft shadow-sm';
                        } else {
                          seatStyle = 'border-evergreen bg-evergreen text-ivory shadow-sm';
                        }
                      }

                      return (
                        <div
                          key={gid || `empty-${idx}`}
                          className="absolute z-20"
                          style={{ left: x, top: y, transform: 'translate(-50%, -50%)' }}
                        >
                          <button
                            type="button"
                            aria-label={guest ? `${guest.name} at ${table.name}` : `Empty seat at ${table.name}`}
                            onMouseEnter={() =>
                              setHoveredSeat({ tableId: table.table_id, idx, guest, gid, table, gViols })
                            }
                            onMouseLeave={() => setHoveredSeat(null)}
                            onFocus={() =>
                              setHoveredSeat({ tableId: table.table_id, idx, guest, gid, table, gViols })
                            }
                            onBlur={() => setHoveredSeat(null)}
                            className={`flex h-7 w-7 items-center justify-center rounded-full border-2 text-[10px] font-semibold transition ${seatStyle} ${
                              isHovered ? 'scale-125 ring-2 ring-gold' : ''
                            }`}
                          >
                            {guest ? initials(guest.name) : ''}
                          </button>

                          {isHovered && guest && (
                            <div className="pointer-events-none absolute bottom-9 left-1/2 z-50 w-52 -translate-x-1/2 rounded-md border border-gold/70 bg-evergreen px-3 py-2 text-left text-xs text-ivory shadow-lg">
                              <div className="font-semibold text-gold-soft">{guest.name}</div>
                              <div className="text-[11px] text-ivory/75">
                                {guest.guest_id}
                                {guest.household_id ? ` · ${guest.household_id}` : ''} · {guest.age_group}
                              </div>
                              <div className="mt-1 flex flex-wrap gap-1 text-[10px]">
                                {guest.needs_warm && (
                                  <span className="rounded bg-gold/30 px-1.5 py-0.5 text-gold-soft">warm</span>
                                )}
                                {guest.needs_wheelchair_space && (
                                  <span className="rounded bg-pine px-1.5 py-0.5 text-ivory">wheelchair</span>
                                )}
                                {guest.away_from_draught && (
                                  <span className="rounded bg-ivory/15 px-1.5 py-0.5 text-ivory">no draught</span>
                                )}
                                <span className="rounded bg-ivory/15 px-1.5 py-0.5 text-ivory">{guest.rsvp_status}</span>
                              </div>
                              {gViols.length > 0 && (
                                <div className="mt-1.5 border-t border-ivory/20 pt-1 text-[10px] text-rose-200">
                                  {gViols.map((v, vi) => (
                                    <div key={vi}>
                                      ⚠ {v.type}
                                      {v.reason ? ` (${v.reason})` : ''}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {seatCount > visibleSlots && (
                      <span className="absolute -bottom-1 z-20 rounded-full border border-linen bg-cream px-1.5 py-0.5 text-[10px] font-medium text-muted">
                        +{seatCount - visibleSlots} more
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Selected Table Inspector */}
        {selectedTable && (
          <div className="border-t border-linen bg-gold-soft/25 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-lg font-semibold text-evergreen">
                  {selectedTable.name}{' '}
                  <span className="font-sans text-xs font-normal text-muted">({selectedTable.table_id})</span>
                </h3>
                <p className="text-xs text-muted">
                  Occupancy {(seatsByTable[selectedTable.table_id] || []).length}/{selectedTable.capacity} · Wheelchair slots{' '}
                  {selectedTable.wheelchair_slots} · {selectedTable.is_warm ? 'Warm' : 'Standard'} ·{' '}
                  {selectedTable.near_draught ? 'Near draught' : 'Sheltered'}
                </p>
              </div>
              <button type="button" className="btn-secondary text-xs" onClick={() => setSelectedTableId(null)}>
                Close
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(seatsByTable[selectedTable.table_id] || []).length === 0 ? (
                <span className="text-xs text-muted">No guests assigned to this table.</span>
              ) : (
                (seatsByTable[selectedTable.table_id] || []).map((gid) => {
                  const g = guestMap[gid];
                  const hasViol = Boolean(violatedGuests[gid]?.length);
                  return (
                    <span
                      key={gid}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs ${
                        hasViol
                          ? 'border-burgundy/40 bg-burgundy/10 text-burgundy'
                          : 'border-linen bg-cream text-ink'
                      }`}
                    >
                      {g?.name || gid}
                      {g?.needs_wheelchair_space && <span className="text-pine">♿</span>}
                      {g?.needs_warm && <span className="text-gold">★</span>}
                    </span>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Unseated Guests + Violations */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="panel-card p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold text-evergreen">Unseated Guests</h3>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                unseatedIds.length > 0 ? 'bg-burgundy/15 text-burgundy' : 'bg-pine/15 text-evergreen'
              }`}
            >
              {unseatedIds.length}
            </span>
          </div>
          {!arrangement ? (
            <p className="mt-2 text-xs text-muted">Run the optimizer to see seating status for {activeCount} active guests.</p>
          ) : unseatedIds.length === 0 ? (
            <p className="mt-2 text-xs text-pine">All active guests are seated.</p>
          ) : (
            <ul className="mt-2 max-h-48 space-y-1.5 overflow-y-auto text-sm">
              {unseatedIds.map((gid) => {
                const g = guestMap[gid];
                const reasons = violations
                  .filter((v) => v.table_id === null && (v.guest_ids || []).includes(gid))
                  .map((v) => v.reason || v.type);
                return (
                  <li
                    key={gid}
                    className="flex items-center justify-between rounded border border-burgundy/20 bg-burgundy/5 px-2.5 py-1.5 text-xs"
                  >
                    <span className="font-medium text-burgundy">
                      {g?.name || gid}{' '}
                      <span className="font-normal text-muted">({gid})</span>
                    </span>
                    <span className="text-muted">{reasons.join(', ') || 'unseated'}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="panel-card p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold text-evergreen">Violations &amp; Warnings</h3>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                violations.length > 0 ? 'bg-gold/30 text-evergreen' : 'bg-pine/15 text-evergreen'
              }`}
            >
              {violations.length}
            </span>
          </div>
          {!arrangement ? (
            <p className="mt-2 text-xs text-muted">
              {conflicts.length} conflict rule(s) configured. Generate seating to inspect violations.
            </p>
          ) : violations.length === 0 ? (
            <p className="mt-2 text-xs text-pine">Zero violations — every preference and rule is satisfied.</p>
          ) : (
            <ul className="mt-2 max-h-48 space-y-1.5 overflow-y-auto text-xs">
              {violations.map((v, idx) => {
                const names = (v.guest_ids || []).map((id) => guestMap[id]?.name || id).join(' & ');
                const isHardType = v.type === 'capacity' || v.type === 'wheelchair' || v.type === 'keep_apart';
                return (
                  <li
                    key={idx}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded border px-2.5 py-1.5 ${
                      isHardType
                        ? 'border-burgundy/25 bg-burgundy/5 text-burgundy'
                        : 'border-gold/40 bg-gold-soft/50 text-evergreen'
                    }`}
                  >
                    <span>
                      <strong className="font-medium">{v.type}</strong>
                      {v.reason ? ` (${v.reason})` : ''}: {names}
                    </span>
                    {v.table_id && <span className="text-muted">@ {v.table_id}</span>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

