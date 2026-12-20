import React from 'react';
import {
  describeViolationSummary,
  formatMode,
  formatScorePercent,
  formatTimestamp,
} from '../seatingUtils.js';
import ErrorBanner from './ErrorBanner.jsx';

const HARD_TYPES = new Set(['keep_apart', 'capacity', 'wheelchair']);

export default function OptimizeView({
  mode,
  guests,
  tables,
  arrangement,
  history,
  jobState,
  error,
  onClearError,
  onRunOptimize,
  onOpenSeating,
}) {
  const guestMap = new Map(guests.map((g) => [g.guest_id || g.id, g]));
  const tableMap = new Map(tables.map((t) => [t.table_id || t.id, t]));
  const isBusy = jobState?.status === 'QUEUED' || jobState?.status === 'RUNNING';

  const violations = Array.isArray(arrangement?.violations) ? arrangement.violations : [];
  const hardViolations = violations.filter((v) => HARD_TYPES.has(v.type));
  const softViolations = violations.filter((v) => !HARD_TYPES.has(v.type));
  const unseatedIds = Array.isArray(arrangement?.unseated) ? arrangement.unseated : [];
  const seatedCount = arrangement ? Object.keys(arrangement.assignments || {}).length : 0;

  // Stepper state
  const stepIndex = !jobState
    ? arrangement
      ? 3
      : 0
    : jobState.status === 'QUEUED'
      ? 1
      : jobState.status === 'RUNNING'
        ? 2
        : jobState.status === 'SUCCEEDED'
          ? 3
          : -1;

  return (
    <div>
      <header className="page-header">
        <div>
          <h1 className="page-title">Optimize &amp; History</h1>
          <p className="page-subtitle">
            {mode === 'api'
              ? 'Run asynchronous seating optimization jobs powered by your backend solver.'
              : 'Generate balanced seating arrangements and review version history locally.'}
          </p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn"
            disabled={isBusy}
            onClick={() => onRunOptimize('minimal_change')}
          >
            Re-optimize (Minimal Change)
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={isBusy}
            onClick={() => onRunOptimize('full')}
          >
            {isBusy ? 'Optimizing…' : 'Run Full Optimization'}
          </button>
        </div>
      </header>

      <ErrorBanner message={error} onDismiss={onClearError} />

      {/* Progress Stepper */}
      <section className="surface-card" style={{ marginBottom: '20px' }}>
        <div className="card-head">
          <div>
            <h2 className="card-title">Optimization Status</h2>
            <p className="card-desc">
              {isBusy
                ? `Job ${jobState.jobId || ''} is currently ${jobState.status} (${formatMode(jobState.mode)} mode).`
                : arrangement
                  ? `Latest result: Version ${arrangement.version ?? 1} · ${formatMode(arrangement.mode)} · Score ${formatScorePercent(arrangement.score)}%`
                  : 'Click "Run Full Optimization" to assign all active guests automatically.'}
            </p>
          </div>
          {arrangement && (
            <button type="button" className="btn btn-sm" onClick={onOpenSeating}>
              Edit on Floor Plan
            </button>
          )}
        </div>

        <div className="stepper" aria-label="Optimization progress">
          {[
            { label: 'Queued', idx: 1 },
            { label: 'Optimizing', idx: 2 },
            { label: 'Complete', idx: 3 },
          ].map((s) => {
            const state =
              stepIndex === -1
                ? 'failed'
                : stepIndex > s.idx
                  ? 'done'
                  : stepIndex === s.idx
                    ? isBusy
                      ? 'active'
                      : 'done'
                    : '';
            return (
              <div key={s.label} className={`step-node ${state}`}>
                <div className="step-circle">{state === 'done' ? '✓' : state === 'failed' ? '!' : s.idx}</div>
                <div className="step-label">{s.label}</div>
              </div>
            );
          })}
        </div>

        {arrangement && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
              gap: '12px',
              paddingTop: '16px',
              borderTop: '1px solid var(--border)',
            }}
          >
            <div>
              <div className="helper-text">Seated</div>
              <strong style={{ fontSize: '20px', fontFamily: 'var(--font-display)' }}>
                {seatedCount}
              </strong>
            </div>
            <div>
              <div className="helper-text">Unseated</div>
              <strong
                style={{
                  fontSize: '20px',
                  fontFamily: 'var(--font-display)',
                  color: unseatedIds.length > 0 ? 'var(--warning)' : 'var(--text)',
                }}
              >
                {unseatedIds.length}
              </strong>
            </div>
            <div>
              <div className="helper-text">Hard Conflicts</div>
              <strong
                style={{
                  fontSize: '20px',
                  fontFamily: 'var(--font-display)',
                  color: hardViolations.length > 0 ? 'var(--danger)' : 'var(--success)',
                }}
              >
                {hardViolations.length}
              </strong>
            </div>
            <div>
              <div className="helper-text">Soft Warnings</div>
              <strong
                style={{
                  fontSize: '20px',
                  fontFamily: 'var(--font-display)',
                  color: softViolations.length > 0 ? 'var(--warning)' : 'var(--text)',
                }}
              >
                {softViolations.length}
              </strong>
            </div>
          </div>
        )}
      </section>

      {/* Violations & Unseated Report */}
      {arrangement && (
        <div className="dashboard-grid" style={{ marginBottom: '20px' }}>
          <section className="surface-card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Constraints &amp; Warnings</h2>
                <p className="card-desc">
                  Hard conflicts must be resolved; soft preferences are nice-to-have.
                </p>
              </div>
            </div>

            {violations.length === 0 ? (
              <div className="pill pill-success">All constraints and preferences satisfied</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {hardViolations.map((v, i) => (
                  <div key={`hv-${i}`} className="banner banner-error" style={{ margin: 0 }}>
                    <span>
                      <strong>Hard:</strong> {describeViolationSummary(v, guestMap, tableMap)}
                    </span>
                  </div>
                ))}
                {softViolations.map((v, i) => (
                  <div key={`sv-${i}`} className="banner banner-warning" style={{ margin: 0 }}>
                    <span>
                      <strong>Soft:</strong> {describeViolationSummary(v, guestMap, tableMap)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="surface-card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Unseated Guests ({unseatedIds.length})</h2>
                <p className="card-desc">Guests still awaiting a table assignment.</p>
              </div>
            </div>

            {unseatedIds.length === 0 ? (
              <div className="pill pill-success">Every active guest has a seat</div>
            ) : (
              <div className="chip-list">
                {unseatedIds.map((gid) => (
                  <span key={gid} className="pill pill-warning">
                    {guestMap.get(gid)?.name || gid}
                  </span>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Version History */}
      <section className="surface-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '20px 24px 14px' }}>
          <h2 className="card-title">Arrangement History</h2>
          <p className="card-desc">Compare previous optimization runs for this event.</p>
        </div>

        {history.length === 0 ? (
          <div className="empty-box" style={{ paddingTop: '16px' }}>
            <p style={{ margin: 0 }}>No historical versions recorded yet.</p>
          </div>
        ) : (
          <div className="table-wrap" style={{ border: 'none', borderTop: '1px solid var(--border)' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Version</th>
                  <th>Created</th>
                  <th>Mode</th>
                  <th>Seated</th>
                  <th>Unseated</th>
                  <th>Violations</th>
                  <th>Score</th>
                </tr>
              </thead>
              <tbody>
                {history.map((item) => (
                  <tr key={item.arrangement_sk || item.version}>
                    <td>
                      <strong>v{item.version}</strong>
                    </td>
                    <td>{formatTimestamp(item.created_at)}</td>
                    <td>{formatMode(item.mode)}</td>
                    <td>{item.seated_count ?? '—'}</td>
                    <td>{item.unseated_count ?? '—'}</td>
                    <td>
                      {item.violation_count > 0 ? (
                        <span className="pill pill-danger">{item.violation_count}</span>
                      ) : (
                        <span className="pill pill-success">0</span>
                      )}
                    </td>
                    <td>{formatScorePercent(item.score)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
