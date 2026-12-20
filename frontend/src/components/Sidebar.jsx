import React from 'react';

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Overview', icon: '⌂', section: 'Plan' },
  { id: 'guests', label: 'Guests & Rules', icon: '◎', section: 'Plan' },
  { id: 'venue', label: 'Venue Designer', icon: '⊞', section: 'Design' },
  { id: 'seating', label: 'Seating Workspace', icon: '◉', section: 'Design' },
  { id: 'optimize', label: 'Optimize & History', icon: '✦', section: 'Finalize' },
  { id: 'arrangement', label: 'Final Arrangement', icon: '▤', section: 'Finalize' },
];

export default function Sidebar({
  activeView,
  onSelectView,
  mode,
  eventId,
  guestCount,
  violationCount,
  isOpen,
  onCloseMobile,
  onOpenConnect,
  onSwitchToDemo,
  onSignOut,
}) {
  let lastSection = '';

  return (
    <>
      <div
        className={`sidebar-backdrop${isOpen ? ' open' : ''}`}
        onClick={onCloseMobile}
        aria-hidden="true"
      />
      <aside className={`sidebar${isOpen ? ' open' : ''}`} aria-label="Main navigation">
        <div className="sidebar-brand">
          <div className="brand-mark">ShaadiSeater</div>
          <div className="brand-sub">Seating Studio</div>
        </div>

        <div className="sidebar-event">
          <div className="sidebar-event-label">Current Event</div>
          <div className="sidebar-event-name">
            {mode === 'api' ? eventId : 'Sharma & Gill Reception'}
          </div>
          <div className="sidebar-event-mode">
            <span className={`status-dot${mode === 'api' ? ' live' : ''}`} aria-hidden="true" />
            <span>{mode === 'api' ? 'Connected to Live API' : 'Local Workspace'}</span>
          </div>
        </div>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => {
            const showSection = item.section !== lastSection;
            lastSection = item.section;
            const isActive = activeView === item.id;
            return (
              <React.Fragment key={item.id}>
                {showSection && <div className="nav-section-label">{item.section}</div>}
                <button
                  type="button"
                  className={`nav-item${isActive ? ' active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => {
                    onSelectView(item.id);
                    onCloseMobile();
                  }}
                >
                  <span className="nav-item-left">
                    <span className="nav-icon" aria-hidden="true">
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                  </span>
                  {item.id === 'guests' && guestCount > 0 && (
                    <span className="nav-badge">{guestCount}</span>
                  )}
                  {item.id === 'seating' && violationCount > 0 && (
                    <span className="nav-badge danger" title={`${violationCount} conflicts`}>
                      {violationCount}
                    </span>
                  )}
                </button>
              </React.Fragment>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          {mode === 'api' ? (
            <>
              <button
                type="button"
                className="btn btn-sm"
                style={{ width: '100%' }}
                onClick={onSwitchToDemo}
              >
                Use Local Workspace
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ width: '100%' }}
                onClick={onSignOut}
              >
                Sign out
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-gold btn-sm"
              style={{ width: '100%' }}
              onClick={onOpenConnect}
            >
              Connect Live API
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
