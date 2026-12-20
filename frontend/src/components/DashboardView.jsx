import React from 'react';
import { formatTimestamp } from '../seatingUtils.js';

export default function DashboardView({
  mode,
  guests,
  tables,
  conflicts,
  arrangement,
  history,
  hardViolationsCount,
  softWarningsCount,
  jobState,
  onNavigate,
  onQuickOptimize,
}) {
  const activeGuests = guests.filter((g) => g.rsvp_status !== 'declined');
  const totalGuests = activeGuests.length;
  const totalCapacity = tables.reduce((sum, t) => sum + (Number(t.capacity) || 0), 0);

  const assignments = arrangement?.assignments || {};
  const seatedCount = activeGuests.filter((g) => {
    const id = g.guest_id || g.id;
    return Boolean(assignments[id]);
  }).length;
  const unseatedCount = Math.max(0, totalGuests - seatedCount);
  const availableSeats = Math.max(0, totalCapacity - seatedCount);
  const seatedPct = totalGuests > 0 ? Math.round((seatedCount / totalGuests) * 100) : 0;

  const totalViolations = hardViolationsCount + softWarningsCount;
  const isOptimizing = jobState?.status === 'QUEUED' || jobState?.status === 'RUNNING';

  const steps = [
    {
      title: 'Add guests & seating rules',
      desc:
        totalGuests > 0
          ? `${totalGuests} active guests and ${conflicts.length} rule${conflicts.length === 1 ? '' : 's'} configured.`
          : 'Import a CSV or add guests one by one.',
      done: totalGuests > 0,
      action: 'Open Guests',
      view: 'guests',
    },
    {
      title: 'Design venue floor plan',
      desc:
        tables.length > 0
          ? `${tables.length} tables providing ${totalCapacity} seats.`
          : 'Add round or rectangular tables and stage objects.',
      done: tables.length > 0,
      action: 'Design Venue',
      view: 'venue',
    },
    {
      title: 'Generate optimal seating',
      desc: arrangement
        ? `Version ${arrangement.version ?? 1} ready · ${seatedPct}% seated.`
        : 'Run the optimizer to assign everyone automatically.',
      done: Boolean(arrangement && seatedCount > 0),
      action: 'Optimize',
      view: 'optimize',
    },
    {
      title: 'Fine-tune & print final plan',
      desc: 'Review seats visually, resolve any warnings, and export for the venue.',
      done: Boolean(arrangement && unseatedCount === 0 && hardViolationsCount === 0),
      action: 'Final Plan',
      view: 'arrangement',
    },
  ];

  return (
    <div>
      <header className="page-header">
        <div>
          <h1 className="page-title">Event Overview</h1>
          <p className="page-subtitle">
            {mode === 'api'
              ? 'Live wedding seating status synced with your backend event.'
              : 'Your calm command center for guests, floor layout, and seating harmony.'}
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn" onClick={() => onNavigate('seating')}>
            Open Seating Workspace
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={isOptimizing}
            onClick={onQuickOptimize}
          >
            {isOptimizing ? 'Optimizing…' : 'Generate Arrangement'}
          </button>
        </div>
      </header>

      {/* 4 Clean Primary KPIs */}
      <section className="kpi-grid" aria-label="Key event metrics">
        <div className="kpi-tile">
          <div className="kpi-label">Active Guests</div>
          <div className="kpi-num">{totalGuests}</div>
          <div className="kpi-foot">
            {guests.length - activeGuests.length > 0
              ? `${guests.length - activeGuests.length} declined excluded`
              : `${conflicts.length} seating rules`}
          </div>
        </div>

        <div className="kpi-tile">
          <div className="kpi-label">Seated / Unseated</div>
          <div className="kpi-num accent">
            {seatedCount}
            <span style={{ color: 'var(--border-strong)', margin: '0 6px', fontWeight: 400 }}>
              /
            </span>
            <span style={{ color: unseatedCount > 0 ? 'var(--warning)' : 'var(--text-muted)' }}>
              {unseatedCount}
            </span>
          </div>
          <div className="kpi-foot">{seatedPct}% of active guests assigned</div>
        </div>

        <div className="kpi-tile">
          <div className="kpi-label">Tables &amp; Capacity</div>
          <div className="kpi-num">{tables.length}</div>
          <div className="kpi-foot">
            {availableSeats} open of {totalCapacity} total seats
          </div>
        </div>

        <div className="kpi-tile">
          <div className="kpi-label">Constraints</div>
          <div
            className={`kpi-num ${
              hardViolationsCount > 0 ? 'danger' : softWarningsCount > 0 ? 'warn' : 'success'
            }`}
          >
            {totalViolations}
          </div>
          <div className="kpi-foot">
            {hardViolationsCount} hard · {softWarningsCount} soft warnings
          </div>
        </div>
      </section>

      <div className="dashboard-grid">
        {/* Left: Progress & Optimization Health */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <section className="surface-card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Seating Readiness</h2>
                <p className="card-desc">
                  Track how close your arrangement is to ready-to-print.
                </p>
              </div>
              <span
                className={`pill ${
                  isOptimizing
                    ? 'pill-info'
                    : arrangement && hardViolationsCount === 0 && unseatedCount === 0
                      ? 'pill-success'
                      : 'pill-gold'
                }`}
              >
                {isOptimizing
                  ? `Job: ${jobState.status}`
                  : arrangement
                    ? `Arrangement v${arrangement.version ?? 1}`
                    : 'Not yet generated'}
              </span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
              <span>Guests seated</span>
              <strong>
                {seatedCount} of {totalGuests} ({seatedPct}%)
              </strong>
            </div>
            <div className="progress-track" aria-hidden="true">
              <div
                className={`progress-fill ${seatedPct === 100 ? 'success' : ''}`}
                style={{ width: `${seatedPct}%` }}
              />
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                gap: '12px',
                marginTop: '18px',
                paddingTop: '16px',
                borderTop: '1px solid var(--border)',
              }}
            >
              <div>
                <div className="helper-text">Capacity Fit</div>
                <strong style={{ fontSize: '14px' }}>
                  {totalCapacity >= totalGuests
                    ? `+${totalCapacity - totalGuests} spare`
                    : `${totalGuests - totalCapacity} short`}
                </strong>
              </div>
              <div>
                <div className="helper-text">Hard Conflicts</div>
                <strong
                  style={{
                    fontSize: '14px',
                    color: hardViolationsCount > 0 ? 'var(--danger)' : 'var(--success)',
                  }}
                >
                  {hardViolationsCount === 0 ? 'None' : `${hardViolationsCount} active`}
                </strong>
              </div>
              <div>
                <div className="helper-text">Soft Preferences</div>
                <strong
                  style={{
                    fontSize: '14px',
                    color: softWarningsCount > 0 ? 'var(--warning)' : 'var(--text)',
                  }}
                >
                  {softWarningsCount === 0 ? 'All met' : `${softWarningsCount} notes`}
                </strong>
              </div>
            </div>
          </section>

          <section className="surface-card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Recent Activity</h2>
                <p className="card-desc">Latest saved seating arrangement versions.</p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onNavigate('optimize')}
              >
                View History
              </button>
            </div>

            {history.length === 0 ? (
              <p className="muted" style={{ margin: 0, fontSize: '13.5px' }}>
                No saved optimization runs yet. Click <strong>Generate Arrangement</strong> to
                create your first version.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {history.slice(0, 4).map((item) => (
                  <div
                    key={item.arrangement_sk || item.version}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '12px',
                      padding: '10px 14px',
                      background: 'var(--bg)',
                      border: '1px solid var(--border)',
                      borderRadius: 'var(--radius-sm)',
                    }}
                  >
                    <div>
                      <strong style={{ fontSize: '13.5px' }}>
                        Version {item.version}
                      </strong>
                      <div className="helper-text">
                        {formatTimestamp(item.created_at)} &middot; {item.mode}
                      </div>
                    </div>
                    <div className="chip-list">
                      <span className="pill">{item.seated_count ?? seatedCount} seated</span>
                      {item.violation_count > 0 ? (
                        <span className="pill pill-danger">{item.violation_count} issues</span>
                      ) : (
                        <span className="pill pill-success">Clean</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right: Calm Step-by-Step Workflow */}
        <section className="surface-card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Planning Checklist</h2>
              <p className="card-desc">Follow these four steps for a stress-free seating plan.</p>
            </div>
          </div>

          <div className="quick-steps">
            {steps.map((s, idx) => (
              <div key={s.title} className="quick-step">
                <div className="quick-step-left">
                  <span className={`step-index${s.done ? ' done' : ''}`}>
                    {s.done ? '✓' : idx + 1}
                  </span>
                  <div>
                    <div className="quick-step-title">{s.title}</div>
                    <div className="quick-step-desc">{s.desc}</div>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onNavigate(s.view)}
                >
                  {s.action}
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
