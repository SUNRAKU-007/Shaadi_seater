import React, { useMemo, useState } from 'react';

export default function ConflictsPanel({ guests, conflicts, api, eventId, onRefresh, onNotify }) {
  const [type, setType] = useState('keep_apart');
  const [guestA, setGuestA] = useState('');
  const [guestB, setGuestB] = useState('');
  const [busy, setBusy] = useState(false);

  const guestMap = useMemo(
    () => Object.fromEntries(guests.map((g) => [g.guest_id, g])),
    [guests]
  );

  async function handleAdd(e) {
    e.preventDefault();
    if (!guestA || !guestB || guestA === guestB) {
      onNotify('Select two different guests.', true);
      return;
    }
    setBusy(true);
    try {
      await api.createConflict(eventId, { type, guest_a: guestA, guest_b: guestB });
      onNotify(`Saved ${type} rule.`);
      setGuestA('');
      setGuestB('');
      await onRefresh();
    } catch (err) {
      onNotify(err.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(c) {
    setBusy(true);
    try {
      await api.deleteConflict(eventId, c.guest_a, c.guest_b);
      onNotify('Removed conflict rule.');
      await onRefresh();
    } catch (err) {
      onNotify(err.message, true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="panel-card p-4">
        <h2 className="mb-3 text-xl font-semibold text-evergreen">Add Guest Relationship Rule</h2>
        <form onSubmit={handleAdd} className="grid gap-3 sm:grid-cols-4">
          <select className="input-field" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="keep_apart">Keep apart (hard rule)</option>
            <option value="keep_together">Keep together (preference)</option>
          </select>
          <select
            className="input-field"
            required
            value={guestA}
            onChange={(e) => setGuestA(e.target.value)}
          >
            <option value="">Select guest A…</option>
            {guests.map((g) => (
              <option key={g.guest_id} value={g.guest_id}>
                {g.name} ({g.guest_id})
              </option>
            ))}
          </select>
          <select
            className="input-field"
            required
            value={guestB}
            onChange={(e) => setGuestB(e.target.value)}
          >
            <option value="">Select guest B…</option>
            {guests.map((g) => (
              <option key={g.guest_id} value={g.guest_id}>
                {g.name} ({g.guest_id})
              </option>
            ))}
          </select>
          <button type="submit" className="btn-primary" disabled={busy || guests.length < 2}>
            Save Rule
          </button>
        </form>
      </div>

      <div className="panel-card overflow-hidden">
        <div className="border-b border-linen px-4 py-2.5 text-sm font-medium text-evergreen">
          Configured Rules ({conflicts.length})
        </div>
        {conflicts.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-muted">No conflict or pairing rules configured.</p>
        ) : (
          <ul className="divide-y divide-linen/70 text-sm">
            {conflicts.map((c) => {
              const nameA = guestMap[c.guest_a]?.name || c.guest_a;
              const nameB = guestMap[c.guest_b]?.name || c.guest_b;
              const apart = c.type === 'keep_apart';
              return (
                <li
                  key={`${c.guest_a}-${c.guest_b}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        apart ? 'bg-burgundy/15 text-burgundy' : 'bg-pine/15 text-evergreen'
                      }`}
                    >
                      {apart ? 'keep_apart' : 'keep_together'}
                    </span>
                    <span className="font-medium">{nameA}</span>
                    <span className="text-xs text-muted">{apart ? '✕' : '♥'}</span>
                    <span className="font-medium">{nameB}</span>
                  </div>
                  <button
                    type="button"
                    className="btn-danger"
                    disabled={busy}
                    onClick={() => handleDelete(c)}
                  >
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

