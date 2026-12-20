import React, { useMemo, useState } from 'react';

export default function GuestPicker({
  id,
  label,
  guests,
  value,
  excludeGuestId,
  onChange,
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);

  const selectedGuest = useMemo(
    () => guests.find((g) => g.guest_id === value) || null,
    [guests, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return guests.filter((g) => {
      if (excludeGuestId && g.guest_id === excludeGuestId) return false;
      if (!q) return true;
      return (
        (g.name || '').toLowerCase().includes(q) ||
        (g.household_id || '').toLowerCase().includes(q) ||
        (g.guest_id || '').toLowerCase().includes(q)
      );
    });
  }, [guests, query, excludeGuestId]);

  const displayValue = open ? query : selectedGuest ? selectedGuest.name : query;

  return (
    <div className="form-group picker">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        className="input"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        placeholder="Type to search guest..."
        value={displayValue}
        onFocus={() => {
          setQuery(selectedGuest ? selectedGuest.name : '');
          setOpen(true);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          if (value) {
            onChange('');
          }
        }}
        onBlur={() => {
          // Delay close so click on option registers
          setTimeout(() => setOpen(false), 150);
        }}
      />

      {open && (
        <div className="picker-dropdown" role="listbox" aria-label={label}>
          {filtered.length === 0 ? (
            <div className="picker-empty">No matching guests</div>
          ) : (
            filtered.slice(0, 50).map((guest) => (
              <button
                key={guest.guest_id}
                type="button"
                role="option"
                aria-selected={guest.guest_id === value}
                className={`picker-option${guest.guest_id === value ? ' selected' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(guest.guest_id);
                  setQuery(guest.name);
                  setOpen(false);
                }}
              >
                <span>{guest.name}</span>
                <span className="muted" style={{ fontSize: '11px' }}>
                  {guest.household_id || guest.guest_id}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
