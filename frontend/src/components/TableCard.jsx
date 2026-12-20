import React from 'react';

export default function TableCard({ table, guestIds, guestMap, guestViolationMap }) {
  const capacity = Number(table.capacity) || 0;
  const used = guestIds.length;
  const overCapacity = capacity > 0 && used > capacity;

  const sortedGuestIds = [...guestIds].sort((a, b) =>
    (guestMap.get(a)?.name || a).localeCompare(guestMap.get(b)?.name || b)
  );

  return (
    <article className="table-card" aria-label={`Table ${table.name}`}>
      <div className="table-card-header">
        <div>
          <h4 className="table-card-name">{table.name}</h4>
          <div className="chips" style={{ marginTop: '4px' }}>
            {table.is_warm && (
              <span className="chip chip-warm" title="Warm location">
                &#9728; Warm
              </span>
            )}
            {table.near_draught && (
              <span className="chip chip-draught" title="Near draught">
                &#127788; Draught
              </span>
            )}
            {(Number(table.wheelchair_slots) || 0) > 0 && (
              <span className="chip chip-wheelchair" title="Wheelchair slots">
                &#9855; {table.wheelchair_slots}
              </span>
            )}
          </div>
        </div>

        <span
          className={`table-capacity${overCapacity ? ' over' : ''}`}
          aria-label={`${used} of ${capacity} seats used`}
        >
          {used} / {capacity}
        </span>
      </div>

      {sortedGuestIds.length === 0 ? (
        <div className="muted" style={{ fontSize: '12px', padding: '6px 0' }}>
          No guests assigned
        </div>
      ) : (
        <ul className="table-guest-list">
          {sortedGuestIds.map((gid) => {
            const guest = guestMap.get(gid);
            const name = guest?.name || gid;
            const reasons = guestViolationMap.get(gid) || [];
            const hasViolation = reasons.length > 0;
            const tooltip = hasViolation ? reasons.join('; ') : undefined;

            return (
              <li
                key={gid}
                className={`guest-seat-item${hasViolation ? ' has-violation' : ''}`}
                title={tooltip}
                aria-label={hasViolation ? `${name}: ${tooltip}` : name}
              >
                <span className="guest-seat-name">{name}</span>
                <span className="chips">
                  {guest?.needs_warm && (
                    <span className="chip chip-warm" title="Needs warm table">
                      Warm
                    </span>
                  )}
                  {guest?.needs_wheelchair_space && (
                    <span className="chip chip-wheelchair" title="Needs wheelchair space">
                      WC
                    </span>
                  )}
                  {guest?.away_from_draught && (
                    <span className="chip chip-draught" title="Away from draught">
                      No draught
                    </span>
                  )}
                  {guest?.age_group && (
                    <span className="chip chip-age">{guest.age_group}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}
