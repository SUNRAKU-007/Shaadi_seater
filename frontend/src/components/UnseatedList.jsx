import React from 'react';

export default function UnseatedList({ unseatedIds, guestMap }) {
  const ids = Array.isArray(unseatedIds) ? unseatedIds : [];

  return (
    <section className="card" aria-labelledby="unseated-heading">
      <h3 id="unseated-heading" className="card-title" style={{ marginBottom: '10px' }}>
        Unseated Guests ({ids.length})
      </h3>

      {ids.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          All active guests have been assigned a seat.
        </p>
      ) : (
        <ul className="table-guest-list">
          {ids.map((gid) => {
            const guest = guestMap.get(gid);
            return (
              <li key={gid} className="guest-seat-item">
                <div>
                  <span className="guest-seat-name">{guest?.name || gid}</span>
                  {guest?.household_id && (
                    <span className="muted" style={{ marginLeft: '8px', fontSize: '12px' }}>
                      {guest.household_id}
                    </span>
                  )}
                </div>
                <div className="chips">
                  {guest?.needs_warm && <span className="chip chip-warm">Warm</span>}
                  {guest?.needs_wheelchair_space && (
                    <span className="chip chip-wheelchair">WC</span>
                  )}
                  {guest?.away_from_draught && (
                    <span className="chip chip-draught">No draught</span>
                  )}
                  {guest?.age_group && <span className="chip chip-age">{guest.age_group}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
