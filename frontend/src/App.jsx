import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createApiClient, DEFAULT_API_URL } from './api.js';
import ConflictsPanel from './components/ConflictsPanel.jsx';
import FloorPlan from './components/FloorPlan.jsx';
import GuestsPanel from './components/GuestsPanel.jsx';
import VenuePanel from './components/VenuePanel.jsx';

const SNOWFLAKES = [
  { left: '6%', size: '11px', duration: '12s', delay: '0s' },
  { left: '19%', size: '8px', duration: '15s', delay: '3s' },
  { left: '34%', size: '12px', duration: '14s', delay: '1.5s' },
  { left: '51%', size: '9px', duration: '16s', delay: '4.5s' },
  { left: '67%', size: '10px', duration: '13s', delay: '2s' },
  { left: '82%', size: '8px', duration: '15s', delay: '5.5s' },
  { left: '93%', size: '11px', duration: '12.5s', delay: '0.8s' },
];

const TABS = [
  { id: 'floor', label: 'Floor Plan' },
  { id: 'guests', label: 'Guests' },
  { id: 'venue', label: 'Venue' },
  { id: 'conflicts', label: 'Conflicts' },
];

function computeMovedGuests(prevAssignments, nextAssignments) {
  if (!prevAssignments || !nextAssignments) return null;
  let moved = 0;
  for (const [gid, prevTable] of Object.entries(prevAssignments)) {
    if (gid in nextAssignments && nextAssignments[gid] !== prevTable) {
      moved += 1;
    }
  }
  return moved;
}

export default function App() {
  const [apiUrl, setApiUrl] = useState(
    () => sessionStorage.getItem('ss_api_url') || DEFAULT_API_URL
  );
  const [eventId, setEventId] = useState(
    () => sessionStorage.getItem('ss_event_id') || 'winter-wedding-1'
  );
  const [apiKey, setApiKey] = useState('');
  const [activeTab, setActiveTab] = useState('floor');

  const [guests, setGuests] = useState([]);
  const [tables, setTables] = useState([]);
  const [conflicts, setConflicts] = useState([]);
  const [arrangement, setArrangement] = useState(null);
  const [history, setHistory] = useState([]);
  const [movedCount, setMovedCount] = useState(null);

  const [loading, setLoading] = useState(false);
  const [job, setJob] = useState(null);
  const [notice, setNotice] = useState(null);

  const pollTimerRef = useRef(null);
  const prevAssignmentsRef = useRef(null);

  const api = useMemo(() => createApiClient(apiUrl, apiKey), [apiUrl, apiKey]);

  const notify = useCallback((message, isError = false) => {
    setNotice({ message, isError });
  }, []);

  useEffect(() => {
    sessionStorage.setItem('ss_api_url', apiUrl);
  }, [apiUrl]);

  useEffect(() => {
    sessionStorage.setItem('ss_event_id', eventId);
  }, [eventId]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, []);

  const loadArrangementAndHistory = useCallback(
    async (client = api, evId = eventId) => {
      try {
        const [arr, hist] = await Promise.all([
          client.getArrangement(evId),
          client.listArrangements(evId).catch(() => ({ items: [] })),
        ]);
        setArrangement(arr);
        setHistory(hist.items || []);
        return arr;
      } catch (err) {
        if (err.status === 404) {
          setArrangement(null);
          setHistory([]);
          return null;
        }
        throw err;
      }
    },
    [api, eventId]
  );

  const loadAll = useCallback(async () => {
    const trimmed = eventId.trim();
    if (!trimmed) {
      notify('Enter an Event ID.', true);
      return;
    }
    setLoading(true);
    setNotice(null);
    try {
      const [gRes, tRes, cRes] = await Promise.all([
        api.listGuests(trimmed),
        api.listTables(trimmed),
        api.listConflicts(trimmed),
      ]);
      setGuests(gRes.items || []);
      setTables(tRes.items || []);
      setConflicts(cRes.items || []);
      await loadArrangementAndHistory(api, trimmed);
      setMovedCount(null);
      notify(`Loaded event '${trimmed}'.`);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setLoading(false);
    }
  }, [api, eventId, loadArrangementAndHistory, notify]);

  const handleOptimize = useCallback(
    async (mode) => {
      const trimmed = eventId.trim();
      if (!trimmed) {
        notify('Enter an Event ID.', true);
        return;
      }
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      prevAssignmentsRef.current = arrangement?.assignments || null;
      setNotice(null);
      try {
        const accepted = await api.startOptimize(trimmed, mode);
        const jobId = accepted.job_id;
        setJob({ job_id: jobId, status: 'QUEUED', mode, error: null });

        pollTimerRef.current = setInterval(async () => {
          try {
            const statusRes = await api.getJob(jobId);
            setJob({
              job_id: jobId,
              status: statusRes.status,
              mode: statusRes.effective_mode || mode,
              error: statusRes.error || null,
            });
            if (statusRes.status === 'SUCCEEDED') {
              clearInterval(pollTimerRef.current);
              pollTimerRef.current = null;
              const nextArr = await loadArrangementAndHistory(api, trimmed);
              if (mode === 'minimal_change' && prevAssignmentsRef.current && nextArr) {
                setMovedCount(computeMovedGuests(prevAssignmentsRef.current, nextArr.assignments));
              } else {
                setMovedCount(null);
              }
              setActiveTab('floor');
              notify(
                `Arrangement v${nextArr?.version ?? ''} ready (${mode}).`
              );
            } else if (statusRes.status === 'FAILED') {
              clearInterval(pollTimerRef.current);
              pollTimerRef.current = null;
              notify(statusRes.error || 'Optimization job failed.', true);
            }
          } catch (pollErr) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
            setJob((prev) => (prev ? { ...prev, status: 'FAILED', error: pollErr.message } : null));
            notify(pollErr.message, true);
          }
        }, 700);
      } catch (err) {
        notify(err.message, true);
      }
    },
    [api, arrangement, eventId, loadArrangementAndHistory, notify]
  );

  const activeGuestCount = guests.filter((g) => g.rsvp_status !== 'declined').length;
  const seatedCount = arrangement ? Object.keys(arrangement.assignments || {}).length : 0;
  const unseatedCount = arrangement ? (arrangement.unseated || []).length : 0;
  const violationCount = arrangement ? (arrangement.violations || []).length : 0;
  const isJobRunning = job && (job.status === 'QUEUED' || job.status === 'RUNNING');

  return (
    <div className="min-h-screen bg-ivory text-ink">
      {/* Winter Wedding Header */}
      <header className="relative overflow-hidden border-b-2 border-gold bg-evergreen text-ivory">
        {SNOWFLAKES.map((f, i) => (
          <span
            key={i}
            className="snowflake"
            aria-hidden="true"
            style={{
              left: f.left,
              fontSize: f.size,
              animationDuration: f.duration,
              animationDelay: f.delay,
            }}
          >
            ❄
          </span>
        ))}
        <div className="relative z-10 mx-auto max-w-6xl px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-[10px] font-medium uppercase tracking-[0.22em] text-gold">
                Winter Wedding Reception
              </div>
              <h1 className="font-display text-3xl font-semibold tracking-wide text-ivory">
                Shaadi Seating Solver
              </h1>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                loadAll();
              }}
              className="flex flex-wrap items-end gap-2"
            >
              <label className="flex flex-col gap-0.5 text-[10px] uppercase tracking-wider text-ivory/75">
                API URL
                <input
                  type="url"
                  className="w-48 rounded border border-gold/40 bg-evergreen-soft/90 px-2.5 py-1 text-xs text-ivory placeholder:text-ivory/40 focus:border-gold focus:outline-none"
                  value={apiUrl}
                  onChange={(e) => setApiUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8000"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] uppercase tracking-wider text-ivory/75">
                Event ID
                <input
                  type="text"
                  className="w-36 rounded border border-gold/40 bg-evergreen-soft/90 px-2.5 py-1 text-xs text-ivory placeholder:text-ivory/40 focus:border-gold focus:outline-none"
                  value={eventId}
                  onChange={(e) => setEventId(e.target.value)}
                  placeholder="winter-wedding-1"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] uppercase tracking-wider text-ivory/75">
                API Key (runtime)
                <input
                  type="password"
                  autoComplete="off"
                  className="w-36 rounded border border-gold/40 bg-evergreen-soft/90 px-2.5 py-1 text-xs text-ivory placeholder:text-ivory/40 focus:border-gold focus:outline-none"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Paste key"
                />
              </label>
              <button type="submit" className="btn-gold text-xs" disabled={loading}>
                {loading ? 'Loading…' : 'Load Event'}
              </button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-4 px-4 py-5">
        {/* Metrics + Optimize Controls */}
        <section className="panel-card flex flex-wrap items-center justify-between gap-4 p-4">
          <div className="grid flex-1 grid-cols-2 gap-4 sm:grid-cols-5">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-muted">Satisfaction</div>
              <div className="font-display text-2xl font-bold text-evergreen">
                {arrangement ? `${(arrangement.score * 100).toFixed(1)}%` : '—'}
              </div>
              {arrangement && (
                <div className="text-[10px] text-muted">score {arrangement.score.toFixed(4)}</div>
              )}
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-muted">Seated</div>
              <div className="font-display text-2xl font-bold text-evergreen">
                {arrangement ? seatedCount : '—'}{' '}
                <span className="font-sans text-xs font-normal text-muted">/ {activeGuestCount}</span>
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-muted">Unseated</div>
              <div
                className={`font-display text-2xl font-bold ${
                  unseatedCount > 0 ? 'text-burgundy' : 'text-pine'
                }`}
              >
                {arrangement ? unseatedCount : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-muted">Violations</div>
              <div
                className={`font-display text-2xl font-bold ${
                  violationCount > 0 ? 'text-gold' : 'text-pine'
                }`}
              >
                {arrangement ? violationCount : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-muted">Guests Moved</div>
              <div className="font-display text-2xl font-bold text-evergreen">
                {movedCount !== null ? movedCount : '—'}
              </div>
              <div className="text-[10px] text-muted">
                {movedCount !== null ? 'vs previous plan' : 'on minimal change'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn-primary"
              disabled={isJobRunning}
              onClick={() => handleOptimize('full')}
            >
              Generate Seating
            </button>
            <button
              type="button"
              className="btn-gold"
              disabled={isJobRunning}
              onClick={() => handleOptimize('minimal_change')}
            >
              Re-optimize (Minimal Change)
            </button>
          </div>
        </section>

        {/* Job / Notice Bar */}
        {(job || notice) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            {job && (
              <div
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 font-medium ${
                  job.status === 'FAILED'
                    ? 'border-burgundy/40 bg-burgundy/10 text-burgundy'
                    : job.status === 'SUCCEEDED'
                    ? 'border-pine/30 bg-pine/10 text-evergreen'
                    : 'border-gold/50 bg-gold-soft/70 text-evergreen'
                }`}
              >
                <span>
                  Job {job.job_id.slice(0, 8)} · {job.mode} · {job.status}
                </span>
                {job.error && <span className="font-normal">({job.error})</span>}
              </div>
            )}
            {notice && (
              <div
                role="status"
                className={`rounded-md px-3 py-1 ${
                  notice.isError
                    ? 'border border-burgundy/30 bg-burgundy/10 text-burgundy'
                    : 'border border-linen bg-cream text-evergreen'
                }`}
              >
                {notice.message}
              </div>
            )}
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-linen">
          <nav className="flex gap-1">
            {TABS.map((t) => {
              const count =
                t.id === 'guests'
                  ? guests.length
                  : t.id === 'venue'
                  ? tables.length
                  : t.id === 'conflicts'
                  ? conflicts.length
                  : null;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`border-b-2 px-4 py-2 text-sm font-medium transition ${
                    active
                      ? 'border-gold text-evergreen'
                      : 'border-transparent text-muted hover:text-evergreen'
                  }`}
                >
                  {t.label}
                  {count !== null && (
                    <span className="ml-1.5 rounded-full bg-gold-soft px-1.5 py-0.5 text-[10px] text-evergreen">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {history.length > 0 && (
            <div className="pb-1.5 text-[11px] text-muted">
              Latest: v{history[0].version} ({history[0].mode}) · {history.length} saved version
              {history.length === 1 ? '' : 's'}
            </div>
          )}
        </div>

        {/* Active Panel */}
        {activeTab === 'floor' && (
          <FloorPlan
            tables={tables}
            guests={guests}
            arrangement={arrangement}
            conflicts={conflicts}
          />
        )}
        {activeTab === 'guests' && (
          <GuestsPanel
            guests={guests}
            api={api}
            eventId={eventId}
            onRefresh={loadAll}
            onNotify={notify}
          />
        )}
        {activeTab === 'venue' && (
          <VenuePanel
            tables={tables}
            guests={guests}
            api={api}
            eventId={eventId}
            onRefresh={loadAll}
            onNotify={notify}
          />
        )}
        {activeTab === 'conflicts' && (
          <ConflictsPanel
            guests={guests}
            conflicts={conflicts}
            api={api}
            eventId={eventId}
            onRefresh={loadAll}
            onNotify={notify}
          />
        )}
      </main>
    </div>
  );
}

