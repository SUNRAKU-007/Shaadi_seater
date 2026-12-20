import React from 'react';

const STUDIO_TABS = [
  { id: 'overview', label: 'Venue Overview' },
  { id: 'relationships', label: 'Relationships & Rules' },
];

const API_TABS = [
  { id: 'guests', label: 'Guests' },
  { id: 'tables', label: 'Tables' },
  { id: 'conflicts', label: 'Conflicts' },
  { id: 'relationships', label: 'Relationships' },
  { id: 'seating', label: 'Seating' },
];

export default function Header({
  mode,
  eventId,
  activeTab,
  conflictCount,
  onSelectTab,
  onSwitchMode,
  onSignOut,
}) {
  const tabs = mode === 'api' ? API_TABS : STUDIO_TABS;

  return (
    <header className="app-header">
      <div className="header-top">
        <div className="brand">
          <h1 className="brand-title">ShaadiSeater Solver</h1>
          {mode === 'api' ? (
            <span className="event-badge" aria-label={`Current event ${eventId}`}>
              Live Event: <strong>{eventId}</strong>
            </span>
          ) : (
            <span className="event-badge event-badge-gold">
              Sharma &amp; Gill Reception &middot; <strong>Interactive Planner</strong>
            </span>
          )}
        </div>

        <div className="form-actions">
          {mode === 'studio' ? (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onSwitchMode('api')}
            >
              Connect Live API
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onSwitchMode('studio')}
              >
                Interactive Venue Studio
              </button>
              <button type="button" className="btn btn-sm" onClick={onSignOut}>
                Sign out
              </button>
            </>
          )}
        </div>
      </div>

      <nav className="tab-bar" role="tablist" aria-label="Planner sections">
        {tabs.map((tab) => {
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
              {tab.id === 'relationships' && conflictCount > 0 && (
                <span className="tab-badge" aria-label={`${conflictCount} rule warnings`}>
                  {conflictCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
