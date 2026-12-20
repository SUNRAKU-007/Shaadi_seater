import React from 'react';

const TABS = [
  { id: 'guests', label: 'Guests' },
  { id: 'tables', label: 'Tables' },
  { id: 'conflicts', label: 'Conflicts' },
  { id: 'seating', label: 'Seating' },
];

export default function Header({ eventId, activeTab, onSelectTab, onSignOut }) {
  return (
    <header className="app-header">
      <div className="header-top">
        <div className="brand">
          <h1 className="brand-title">ShaadiSeater</h1>
          <span className="event-badge" aria-label={`Current event ${eventId}`}>
            Event: <strong>{eventId}</strong>
          </span>
        </div>
        <button type="button" className="btn btn-sm" onClick={onSignOut}>
          Sign out
        </button>
      </div>

      <nav className="tab-bar" role="tablist" aria-label="Planner sections">
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`tab-btn${isActive ? ' active' : ''}`}
              onClick={() => onSelectTab(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
