import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createGuest,
  getArrangement,
  getJob,
  listArrangements,
  listConflicts,
  listGuests,
  listTables,
  startOptimize,
} from '../api.js';
import {
  buildGuestViolationMap,
  buildSeatingCsv,
  formatNothingToOptimize,
} from '../seatingUtils.js';
import {
  buildSeatIndexMap,
  getGuestMetaMap,
  getLiveExtraRules,
  mapLiveTablesToVisual,
  mergeConflictsAndRules,
  mergeLiveGuest,
  saveGuestMeta,
} from '../utils/liveOverlayStore.js';
import { evaluatePlan, moveOrSwapGuest } from '../utils/seatingSolver.js';
import ArrangementHistory from './ArrangementHistory.jsx';
import ErrorBanner from './ErrorBanner.jsx';
import LoadingSpinner from './LoadingSpinner.jsx';
import SeatingSummary from './SeatingSummary.jsx';
import UnseatedList from './UnseatedList.jsx';
import VenueOverview from './VenueOverview.jsx';
import ViolationsPanel from './ViolationsPanel.jsx';

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 5 * 60 * 1000;

export default function SeatingTab({ eventId, onOpenRelationships }) {
  const [arrangement, setArrangement] = useState(null);
  const [history, setHistory] = useState([]);
  const [guests, setGuests] = useState([]);
  const [tables, setTables] = useState([]);
  const [conflicts, setConflicts] = useState([]);
  const [metaMap, setMetaMap] = useState(() => getGuestMetaMap(eventId));
  const [extraRules, setExtraRules] = useState(() => getLiveExtraRules(eventId));

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [jobState, setJobState] = useState(null);
  const [jobMessage, setJobMessage] = useState('');

  const pollTimerRef = useRef(null);
  const mountedRef = useRef(true);

  function stopPolling() {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, []);

  async function loadAll() {
    setLoading(true);
    setError('');
    try {
      const [guestsRes, tablesRes, conflictsRes, historyRes, arrRes] = await Promise.all([
        listGuests(eventId),
        listTables(eventId),
        listConflicts(eventId),
        listArrangements(eventId),
        getArrangement(eventId).catch((err) => {
          if (err.status === 404 && err.code === 'ARRANGEMENT_NOT_FOUND') {
            return null;
          }
          throw err;
        }),
      ]);
      if (!mountedRef.current) return;
      setGuests(Array.isArray(guestsRes?.items) ? guestsRes.items : []);
      setTables(Array.isArray(tablesRes?.items) ? tablesRes.items : []);
      setConflicts(Array.isArray(conflictsRes?.items) ? conflictsRes.items : []);
      setHistory(Array.isArray(historyRes?.items) ? historyRes.items : []);
      setArrangement(arrRes);
      setMetaMap(getGuestMetaMap(eventId));
      setExtraRules(getLiveExtraRules(eventId));
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err.message || 'Failed to load seating arrangement.');
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    stopPolling();
    setJobState(null);
    setJobMessage('');
    loadAll();
  }, [eventId]);

  const guestMap = useMemo(() => new Map(guests.map((g) => [g.guest_id, g])), [guests]);
  const tableMap = useMemo(() => new Map(tables.map((t) => [t.table_id, t])), [tables]);

  const guestViolationMap = useMemo(
    () => buildGuestViolationMap(arrangement?.violations, guestMap),
    [arrangement, guestMap]
  );

  const visualTables = useMemo(
    () => mapLiveTablesToVisual(tables, arrangement?.assignments),
    [tables, arrangement]
  );

  const visualGuests = useMemo(() => {
    const assignments = arrangement?.assignments || {};
    const seatIndexMap = buildSeatIndexMap(assignments);
    return guests
      .filter((g) => g.rsvp_status !== 'declined')
      .map((g) => mergeLiveGuest(g, metaMap, assignments, seatIndexMap));
  }, [guests, metaMap, arrangement]);

  const combinedRules = useMemo(
    () => mergeConflictsAndRules(conflicts, extraRules),
    [conflicts, extraRules]
  );

  const liveEvaluation = useMemo(() => {
    const evalResult = evaluatePlan(visualTables, visualGuests, combinedRules);
    // Merge backend arrangement violations into guestStatuses so red badges show on seats
    for (const [gid, reasons] of guestViolationMap.entries()) {
      const st = evalResult.guestStatuses.get(gid);
      if (st) {
        for (const r of reasons) {
          if (!st.conflicts.includes(r)) st.conflicts.push(r);
        }
      }
    }
    return evalResult;
  }, [visualTables, visualGuests, combinedRules, guestViolationMap]);

  const isJobActive = jobState?.status === 'QUEUED' || jobState?.status === 'RUNNING';

  function handleUpdateGuestMeta(guestId, patch) {
    const nextMap = saveGuestMeta(eventId, guestId, patch);
    setMetaMap({ ...nextMap });
  }

  async function handleCreateGuestAtSeat(guestData, targetTableId) {
    const created = await createGuest(eventId, {
      name: guestData.name,
      household_id: '',
      needs_warm: Boolean(guestData.mustSitWarmVip),
      needs_wheelchair_space: false,
      away_from_draught: false,
      age_group: 'adult',
      rsvp_status: 'confirmed',
    });
    const newId = created?.guest_id;
    if (!newId) return null;

    const nextMap = saveGuestMeta(eventId, newId, {
      side: guestData.side || 'mutual',
      relation: guestData.relation || '',
      isVip: Boolean(guestData.isVip || guestData.mustSitWarmVip),
      mustSitWarmVip: Boolean(guestData.mustSitWarmVip),
      warmthPriority: guestData.warmthPriority || 3,
    });
    setMetaMap({ ...nextMap });
    setGuests((prev) => [...prev, created]);
    setArrangement((prev) =>
      prev
        ? {
            ...prev,
            assignments: { ...(prev.assignments || {}), [newId]: targetTableId },
            unseated: (prev.unseated || []).filter((id) => id !== newId),
          }
        : prev
    );
    return newId;
  }

  function handleMoveOrSwapPreview(sourceGuestId, targetTableId, targetSeatIndex = null) {
    if (!arrangement) return;
    const moved = moveOrSwapGuest(
      visualGuests,
      visualTables,
      sourceGuestId,
      targetTableId,
      targetSeatIndex
    );
    const nextAssignments = {};
    const nextUnseated = [];
    for (const g of moved) {
      if (g.tableId) nextAssignments[g.id] = g.tableId;
      else nextUnseated.push(g.id);
    }
    setArrangement((prev) =>
      prev
        ? {
            ...prev,
            assignments: nextAssignments,
            unseated: nextUnseated,
          }
        : prev
    );
  }

  function schedulePoll(jobId, mode, startedAt) {
    stopPolling();
    pollTimerRef.current = setTimeout(async () => {
      if (!mountedRef.current) return;

      if (Date.now() - startedAt >= POLL_TIMEOUT_MS) {
        setJobState(null);
        setJobMessage('');
        setError(
          'Optimization timed out after 5 minutes. You can refresh or try running it again.'
        );
        return;
      }

      try {
        const job = await getJob(jobId);
        if (!mountedRef.current) return;

        const status = job?.status || 'RUNNING';
        if (status === 'QUEUED' || status === 'RUNNING') {
          setJobState({ jobId, status, mode });
          schedulePoll(jobId, mode, startedAt);
        } else if (status === 'SUCCEEDED') {
          setJobState(null);
          setJobMessage('Optimization finished! Reloading seating plan...');
          await loadAll();
          if (mountedRef.current) {
            setJobMessage('');
          }
        } else if (status === 'FAILED') {
          setJobState(null);
          setJobMessage('');
          setError(job?.error || 'Optimization job failed.');
        } else {
          setJobState(null);
          setJobMessage('');
          setError(`Unexpected optimization status: ${status}`);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setJobState(null);
        setJobMessage('');
        setError(err.message || 'Failed while checking optimization job status.');
      }
    }, POLL_INTERVAL_MS);
  }

  async function handleOptimize(mode) {
    setError('');
    setJobMessage('');
    try {
      const res = await startOptimize(eventId, mode);
      const jobId = res?.job_id;
      const status = res?.status || 'QUEUED';
      if (!jobId) {
        setError('Optimizer did not return a job ID.');
        return;
      }
      setJobState({ jobId, status, mode });
      schedulePoll(jobId, mode, Date.now());
    } catch (err) {
      if (err.status === 422 && err.code === 'NOTHING_TO_OPTIMIZE') {
        setError(formatNothingToOptimize(err));
      } else if (err.status === 502 && err.code === 'OPTIMIZER_START_FAILED') {
        setError(
          err.message || 'Could not start the optimizer service. Please try again in a moment.'
        );
      } else {
        setError(err.message || 'Failed to start optimization.');
      }
    }
  }

  function handleDownloadCsv() {
    if (!arrangement) return;
    const csv = buildSeatingCsv({
      arrangement,
      tables,
      guestMap,
      guestViolationMap,
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `seating-plan-${eventId}-v${arrangement.version ?? 'latest'}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <div className="section-header">
        <h2 className="section-title">Seating Plan &amp; Visual Floor Overview</h2>

        <div className="form-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={isJobActive}
            onClick={() => handleOptimize('full')}
          >
            Optimize (full)
          </button>
          <button
            type="button"
            className="btn"
            disabled={isJobActive}
            title="Keeps current seats, moves guests only when needed"
            onClick={() => handleOptimize('minimal_change')}
          >
            Re-optimize (minimal change)
          </button>
          {arrangement && (
            <button type="button" className="btn" onClick={handleDownloadCsv}>
              Download seating plan (CSV)
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={loadAll}
            disabled={loading || isJobActive}
          >
            Refresh
          </button>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {isJobActive && (
        <div className="banner banner-info" role="status" aria-live="polite">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span className="spinner" aria-hidden="true" />
            <span>
              Optimization is <strong>{jobState.status}</strong> (
              {jobState.mode === 'minimal_change' ? 'minimal change' : 'full'}). Checking every 2
              seconds...
            </span>
          </div>
        </div>
      )}

      {jobMessage && (
        <div className="banner banner-success" role="status">
          <span>{jobMessage}</span>
        </div>
      )}

      {loading ? (
        <LoadingSpinner label="Loading seating plan..." />
      ) : !arrangement ? (
        <section className="card">
          <div className="empty-state">
            <h3>No seating plan yet</h3>
            <p>
              Once you have added guests and tables, click <strong>Optimize (full)</strong> to
              generate your first seating arrangement.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              disabled={isJobActive}
              onClick={() => handleOptimize('full')}
            >
              Optimize (full)
            </button>
          </div>
        </section>
      ) : (
        <>
          <SeatingSummary arrangement={arrangement} />

          <VenueOverview
            tables={visualTables}
            guests={visualGuests}
            evaluation={liveEvaluation}
            onMoveOrSwap={handleMoveOrSwapPreview}
            onUpdateGuest={handleUpdateGuestMeta}
            onCreateGuestAtSeat={handleCreateGuestAtSeat}
            onAutoArrange={() => handleOptimize('full')}
            onOpenRelationships={onOpenRelationships}
            autoArrangeLabel={isJobActive ? 'Optimizing...' : '✦ Re-Run Live Solver'}
            autoArrangeDisabled={isJobActive}
            hideKpiStrip
          />

          <div className="two-col" style={{ marginTop: '16px' }}>
            <ViolationsPanel
              violations={arrangement.violations}
              guestMap={guestMap}
              tableMap={tableMap}
            />
            <UnseatedList unseatedIds={arrangement.unseated} guestMap={guestMap} />
          </div>
        </>
      )}

      {!loading && history.length > 0 && <ArrangementHistory history={history} />}
    </div>
  );
}
