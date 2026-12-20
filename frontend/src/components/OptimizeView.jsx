import React, { useEffect, useMemo, useState } from 'react';
import {
  describeViolationSummary,
  formatMode,
  formatScorePercent,
  formatTimestamp,
} from '../seatingUtils.js';
import ErrorBanner from './ErrorBanner.jsx';

const HARD_TYPES = new Set(['keep_apart', 'capacity', 'wheelchair']);

const STATUS_META = {
  QUEUED: { label: 'Queued', tone: 'pill-info', desc: 'Waiting for the optimizer to start…' },
  RUNNING: { label: 'Running', tone: 'pill-info', desc: 'Finding the best table assignments…' },
  SUCCEEDED: { label: 'Succeeded', tone: 'pill-success', desc: 'Optimization completed and saved.' },
  FAILED: { label: 'Failed', tone: 'pill-danger', desc: 'The optimizer reported a failure.' },
};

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
  onOpenFinal,
}) {
  const [elapsedSec, setElapsedSec] = useState(0);

  const isBusy = jobState?.status === 'QUEUED' || jobState?.status === 'RUNNING';
  const isFailed = jobState?.status === 'FAILED';
  const isSucceeded = jobState?.status === 'SUCCEEDED';

  // Honest elapsed timer while job is active (never fake percentages)
  useEffect(() => {
    if (!isBusy || !jobState?.startedAt) {
      setElapsedSec(0);
      return;
    }
    const tick = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - jobState.startedAt) / 1000)));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [isBusy, jobState?.startedAt]);

  const guestMap = useMemo(
    () => new Map(guests.map((g) => [g.guest_id || g.id, g])),
    [guests]
  );
  const tableMap = useMemo(
    () => new Map(tables.map((t) => [t.table_id || t.id, t])),
    [tables]
  );

  const activeGuestsCount = useMemo(
    () => guests.filter((g) => g.rsvp_status !== 'declined').length,
    [guests]
  );

  const assignments = arrangement?.assignments || {};
  const seatedCount = Object.keys(assignments).length;
  const unseatedIds = Array.isArray(arrangement?.unseated) ? arrangement.unseated : [];
  const totalCapacity = useMemo(
    () => tables.reduce((s, t) => s + (Number(t.capacity) || 0), 0),
    [tables]
  );
  const utilizationPct =
    totalCapacity > 0 ? Math.min(100, Math.round((seatedCount / totalCapacity) * 100)) : 0;

  const tableUtilization = useMemo(() => {
    const counts = new Map();
    for (const tid of Object.values(assignments)) {
      counts.set(tid, (counts.get(tid) || 0) + 1);
    }
    return tables.map((t) => {
      const tid = t.table_id || t.id;
      const cap = Number(t.capacity) || 0;
      const occ = counts.get(tid) || 0;
      const pct = cap > 0 ? Math.round((occ / cap) * 100) : 0;
      return { id: tid, name: t.name, cap, occ, pct, over: occ > cap };
    });
  }, [tables, assignments]);

  const violations = Array.isArray(arrangement?.violations) ? arrangement.violations : [];
  const hardViolations = violations.filter((v) => HARD_TYPES.has(v.type));
  const softViolations = violations.filter((v) => !HARD_TYPES.has(v.type));

  const statusInfo = jobState?.status ? STATUS_META[jobState.status] : null;

  // Stepper strictly driven by real backend status
  const activeStep = isFailed
    ? -1
    : jobState?.status === 'QUEUED'
      ? 1
      : jobState?.status === 'RUNNING'
        ? 2
        : isSucceeded || (arrangement && !jobState)
          ? 3
          : 0;

  return (
    <div>
      <header className="page-header">
        <div>
          <h1 className="page-title">Optimize &amp; History</h1>
          <p className="page-subtitle">
            {mode === 'api'
              ? 'Generate a seating arrangement using your asynchronous backend solver.'
              : 'Generate a balanced seating arrangement locally and track version history.'}
          </p>
        </div>
        <div className="page-actions">
          {arrangement && (
            <>
              <button type="button" className="btn" onClick={onOpenSeating}>
                Inspect Floor Plan
              </button>
              <button type="button" className="btn" onClick={onOpenFinal}>
                Print / Export
              </button>
            </>
          )}
        </div>
      </header>

      <ErrorBanner message={error} onDismiss={onClearError} />

      {/* 1. Optimization Initiation Card */}
      <section className="surface-card" style={{ marginBottom: '20px' }}>
        <div className="card-head">
          <div>
            <h2 className="card-title">Start Optimization</h2>
            <p className="card-desc">
              {activeGuestsCount} active guests &middot; {tables.length} tables ({totalCapacity}{' '}
              total seats)
            </p>
          </div>
          {statusInfo && <span className={`pill ${statusInfo.tone}`}>{statusInfo.label}</span>}
        </div>

        <div className="form-grid-2" style={{ gap: '16px', marginBottom: '18px' }}>
          <div
            style={{
              padding: '16px',
              background: 'var(--bg)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-sm)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: '12px',
            }}
          >
            <div>
              <strong style={{ fontSize: '14px' }}>Full Optimization</strong>
              <p className="helper-text" style={{ margin: '4px 0 0' }}>
                Arranges every active guest from scratch to satisfy rules, families, and comfort
                needs. Best for your first plan or major guest list changes.
              </p>
            </div>
            <div>
              <button
                type="button"
                className="btn btn-primary"
                disabled={isBusy}
                onClick={() => onRunOptimize('full')}
              >
                {isBusy && jobState?.mode === 'full' ? (
                  <>
                    <span className="spinner" style={{ width: '14px', height: '14px', borderTopColor: '#fff' }} />
                    Optimizing…
                  </>
                ) : (
                  'Run Full Optimization'
                )}
              </button>
            </div>
          </div>

          <div
            style={{
              padding: '16px',
              background: 'var(--bg)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-sm)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: '12px',
            }}
          >
            <div>
              <strong style={{ fontSize: '14px' }}>Minimal Change Re-optimize</strong>
              <p className="helper-text" style={{ margin: '4px 0 0' }}>
                Keeps existing table assignments wherever possible and only moves guests when a
                new guest, table change, or conflict requires it.
              </p>
            </div>
            <div>
              <button
                type="button"
                className="btn"
                disabled={isBusy}
                onClick={() => onRunOptimize('minimal_change')}
              >
                {isBusy && jobState?.mode === 'minimal_change' ? 'Re-optimizing…' : 'Minimal Change'}
              </button>
            </div>
          </div>
        </div>

        {/* 2. Honest Job Status Stepper (no invented percentages) */}
        <div className="stepper" aria-label="Optimization job status">
          {[
            { label: 'Queued', idx: 1 },
            { label: 'Running', idx: 2 },
            { label: isFailed ? 'Failed' : 'Succeeded', idx: 3 },
          ].map((s) => {
            const state = isFailed
              ? s.idx === 3
                ? 'failed'
                : 'done'
              : activeStep > s.idx
                ? 'done'
                : activeStep === s.idx
                  ? isBusy
                    ? 'active'
                    : 'done'
                  : '';
            return (
              <div key={s.label} className={`step-node ${state}`}>
                <div className="step-circle">
                  {state === 'done' ? '✓' : state === 'failed' ? '!' : s.idx}
                </div>
                <div className="step-label">{s.label}</div>
              </div>
            );
          })}
        </div>

        {isBusy && (
          <div className="banner banner-info" role="status" aria-live="polite" style={{ marginBottom: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <span className="spinner" aria-hidden="true" />
              <span>
                <strong>{jobState.status}</strong> ({formatMode(jobState.mode)}) &middot; Elapsed{' '}
                <strong>{elapsedSec}s</strong> &middot; Checking status every 2 seconds…
              </span>
            </div>
          </div>
        )}

        {isFailed && (
          <div className="banner banner-error" role="alert" style={{ marginBottom: 0 }}>
            <div>
              <strong>Optimization failed.</strong>{' '}
              {jobState.error || error || 'No new arrangement was saved. Please review your inputs and try again.'}
            </div>
          </div>
        )}

        {isSucceeded && (
          <div className="banner banner-success" role="status" style={{ marginBottom: 0 }}>
            <div>
              <strong>Optimization succeeded.</strong> Your new arrangement (v
              {arrangement?.version ?? 'latest'}) is saved and ready to inspect below.
            </div>
            <button type="button" className="btn btn-sm" onClick={onOpenSeating}>
              Inspect Visually
            </button>
          </div>
        )}
      </section>

      {/* 3. Plain-Language Results Summary (never implies a failed job succeeded) */}
      {arrangement && (
        <>
          {isFailed && (
            <div className="helper-text" style={{ marginBottom: '10px' }}>
              Showing the <strong>previous saved arrangement (v{arrangement.version ?? 1})</strong>{' '}
              below — the latest optimization attempt failed.
            </div>
          )}

          <section className="kpi-grid" aria-label="Optimization result metrics">
            <div className="kpi-tile">
              <div className="kpi-label">Guests Assigned</div>
              <div className="kpi-num success">{seatedCount}</div>
              <div className="kpi-foot">of {activeGuestsCount} active guests</div>
            </div>

            <div className="kpi-tile">
              <div className="kpi-label">Unseated Guests</div>
              <div className={`kpi-num ${unseatedIds.length > 0 ? 'warn' : 'success'}`}>
                {unseatedIds.length}
              </div>
              <div className="kpi-foot">
                {unseatedIds.length === 0 ? 'Everyone has a seat' : 'Need more table capacity'}
              </div>
            </div>

            <div className="kpi-tile">
              <div className="kpi-label">Table Utilization</div>
              <div className="kpi-num">{utilizationPct}%</div>
              <div className="kpi-foot">
                {seatedCount} / {totalCapacity} seats filled
              </div>
            </div>

            <div className="kpi-tile">
              <div className="kpi-label">Attention Needed</div>
              <div
                className={`kpi-num ${
                  hardViolations.length > 0
                    ? 'danger'
                    : softViolations.length > 0
                      ? 'warn'
                      : 'success'
                }`}
              >
                {hardViolations.length + softViolations.length}
              </div>
              <div className="kpi-foot">
                {hardViolations.length} hard &middot; {softViolations.length} soft warnings
              </div>
            </div>
          </section>

          {/* 4. Hard Violations, Soft Warnings & Unseated Guests */}
          <div className="dashboard-grid" style={{ marginBottom: '20px' }}>
            <section className="surface-card">
              <div className="card-head">
                <div>
                  <h2 className="card-title">What Needs Attention</h2>
                  <p className="card-desc">
                    Hard conflicts should be fixed before printing; soft warnings are comfort
                    preferences.
                  </p>
                </div>
              </div>

              {violations.length === 0 ? (
                <div className="pill pill-success">
                  No conflicts or preference warnings — ready to print!
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {hardViolations.map((v, i) => (
                    <div key={`hv-${i}`} className="banner banner-error" style={{ margin: 0 }}>
                      <span>
                        <strong>Hard Conflict:</strong>{' '}
                        {describeViolationSummary(v, guestMap, tableMap)}
                      </span>
                    </div>
                  ))}
                  {softViolations.map((v, i) => (
                    <div key={`sv-${i}`} className="banner banner-warning" style={{ margin: 0 }}>
                      <span>
                        <strong>Soft Warning:</strong>{' '}
                        {describeViolationSummary(v, guestMap, tableMap)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {unseatedIds.length > 0 && (
                <div style={{ marginTop: '18px', paddingTop: '14px', borderTop: '1px solid var(--border)' }}>
                  <div className="drawer-label">Unseated Guests ({unseatedIds.length})</div>
                  <div className="chip-list">
                    {unseatedIds.map((gid) => (
                      <span key={gid} className="pill pill-warning">
                        {guestMap.get(gid)?.name || gid}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* 5. Per-Table Utilization */}
            <section className="surface-card">
              <div className="card-head">
                <div>
                  <h2 className="card-title">Table Utilization</h2>
                  <p className="card-desc">How full each table is in the current plan.</p>
                </div>
              </div>

              {tableUtilization.length === 0 ? (
                <p className="muted" style={{ margin: 0 }}>No tables configured.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', maxHeight: '300px', overflowY: 'auto' }}>
                  {tableUtilization.map((t) => (
                    <div key={t.id}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                        <strong>{t.name}</strong>
                        <span className={t.over ? 'pill pill-danger' : 'helper-text'}>
                          {t.occ} / {t.cap} ({t.pct}%)
                        </span>
                      </div>
                      <div className="progress-track" style={{ margin: '5px 0 0', height: '6px' }}>
                        <div
                          className={`progress-fill ${t.over ? '' : t.pct === 100 ? 'success' : 'gold'}`}
                          style={{
                            width: `${Math.min(100, t.pct)}%`,
                            background: t.over ? 'var(--danger)' : undefined,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}

      {/* 6. Arrangement Version History */}
      <section className="surface-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '20px 24px 14px' }}>
          <h2 className="card-title">Arrangement Version History</h2>
          <p className="card-desc">Track every saved optimization run for this event.</p>
        </div>

        {history.length === 0 ? (
          <div className="empty-box" style={{ paddingTop: '16px' }}>
            <p style={{ margin: 0 }}>No saved arrangement versions yet.</p>
          </div>
        ) : (
          <div className="table-wrap" style={{ border: 'none', borderTop: '1px solid var(--border)' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Version</th>
                  <th>Saved</th>
                  <th>Mode</th>
                  <th>Seated</th>
                  <th>Unseated</th>
                  <th>Violations</th>
                  <th>Score</th>
                </tr>
              </thead>
              <tbody>
                {history.map((item, idx) => (
                  <tr key={item.arrangement_sk || item.version}>
                    <td>
                      <strong>v{item.version}</strong>
                      {idx === 0 && (
                        <span className="pill pill-gold" style={{ marginLeft: '8px' }}>
                          Latest
                        </span>
                      )}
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
