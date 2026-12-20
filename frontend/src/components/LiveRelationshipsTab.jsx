import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createConflict,
  deleteConflict,
  getArrangement,
  getJob,
  listConflicts,
  listGuests,
  listTables,
  startOptimize,
} from '../api.js';
import { formatNothingToOptimize } from '../seatingUtils.js';
import {
  buildSeatIndexMap,
  getGuestMetaMap,
  getLiveExtraRules,
  mapLiveTablesToVisual,
  mergeConflictsAndRules,
  mergeLiveGuest,
  saveGuestMeta,
  saveLiveExtraRules,
} from '../utils/liveOverlayStore.js';
import { evaluatePlan } from '../utils/seatingSolver.js';
import ErrorBanner from './ErrorBanner.jsx';
import LoadingSpinner from './LoadingSpinner.jsx';
import RelationshipsPanel from './RelationshipsPanel.jsx';

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 5 * 60 * 1000;

export default function LiveRelationshipsTab({ eventId, onOpenSeating }) {
  const [apiGuests, setApiGuests] = useState([]);
  const [apiTables, setApiTables] = useState([]);
  const [apiConflicts, setApiConflicts] = useState([]);
  const [arrangement, setArrangement] = useState(null);
  const [metaMap, setMetaMap] = useState(() => getGuestMetaMap(eventId));
  const [extraRules, setExtraRules] = useState(() => getLiveExtraRules(eventId));

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [jobState, setJobState] = useState(null);
  const [notice, setNotice] = useState('');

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
      const [guestsRes, tablesRes, conflictsRes, arrRes] = await Promise.all([
        listGuests(eventId),
        listTables(eventId),
        listConflicts(eventId),
        getArrangement(eventId).catch((err) => {
          if (err.status === 404 && err.code === 'ARRANGEMENT_NOT_FOUND') return null;
          throw err;
        }),
      ]);
      if (!mountedRef.current) return;
      setApiGuests(Array.isArray(guestsRes?.items) ? guestsRes.items : []);
      setApiTables(Array.isArray(tablesRes?.items) ? tablesRes.items : []);
      setApiConflicts(Array.isArray(conflictsRes?.items) ? conflictsRes.items : []);
      setArrangement(arrRes);
      setMetaMap(getGuestMetaMap(eventId));
      setExtraRules(getLiveExtraRules(eventId));
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err.message || 'Failed to load live relationships.');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    stopPolling();
    setJobState(null);
    loadAll();
  }, [eventId]);

  const visualTables = useMemo(
    () => mapLiveTablesToVisual(apiTables, arrangement?.assignments),
    [apiTables, arrangement]
  );

  const mergedGuests = useMemo(() => {
    const assignments = arrangement?.assignments || {};
    const seatIndexMap = buildSeatIndexMap(assignments);
    return apiGuests
      .filter((g) => g.rsvp_status !== 'declined')
      .map((g) => mergeLiveGuest(g, metaMap, assignments, seatIndexMap));
  }, [apiGuests, metaMap, arrangement]);

  const combinedRules = useMemo(
    () => mergeConflictsAndRules(apiConflicts, extraRules),
    [apiConflicts, extraRules]
  );

  const evaluation = useMemo(
    () => evaluatePlan(visualTables, mergedGuests, combinedRules),
    [visualTables, mergedGuests, combinedRules]
  );

  function handleUpdateGuest(guestId, patch) {
    const nextMap = saveGuestMeta(eventId, guestId, patch);
    setMetaMap({ ...nextMap });
  }

  async function handleAddRule(newRule) {
    setError('');
    // Sync pairwise same_table / separate rules directly with the live backend conflicts API
    if (
      (newRule.type === 'same_table' || newRule.type === 'separate') &&
      Array.isArray(newRule.guestIds) &&
      newRule.guestIds.length === 2
    ) {
      const apiType = newRule.type === 'separate' ? 'keep_apart' : 'keep_together';
      try {
        await createConflict(eventId, {
          type: apiType,
          guest_a: newRule.guestIds[0],
          guest_b: newRule.guestIds[1],
        });
        const res = await listConflicts(eventId);
        setApiConflicts(Array.isArray(res?.items) ? res.items : []);
        return;
      } catch (err) {
        setError(err.message || 'Failed to save rule to live API.');
        return;
      }
    }

    const next = [newRule, ...extraRules];
    setExtraRules(next);
    saveLiveExtraRules(eventId, next);
  }

  async function handleUpdateRule(ruleId, patch) {
    setError('');
    const target = combinedRules.find((r) => r.id === ruleId);
    if (!target) return;

    if (target.source === 'api') {
      if (patch.type === 'same_table' || patch.type === 'separate') {
        try {
          await deleteConflict(eventId, target.guest_a, target.guest_b);
          await createConflict(eventId, {
            type: patch.type === 'separate' ? 'keep_apart' : 'keep_together',
            guest_a: target.guest_a,
            guest_b: target.guest_b,
          });
          const res = await listConflicts(eventId);
          setApiConflicts(Array.isArray(res?.items) ? res.items : []);
        } catch (err) {
          setError(err.message || 'Failed to update live rule.');
        }
      } else {
        // Switching an API pairwise rule to "adjacent" -> move to local overlay rules
        try {
          await deleteConflict(eventId, target.guest_a, target.guest_b);
          const res = await listConflicts(eventId);
          setApiConflicts(Array.isArray(res?.items) ? res.items : []);
          const localCopy = {
            id: `r-${Date.now()}`,
            type: patch.type,
            guestIds: [target.guest_a, target.guest_b],
            note: target.note || '',
          };
          const next = [localCopy, ...extraRules];
          setExtraRules(next);
          saveLiveExtraRules(eventId, next);
        } catch (err) {
          setError(err.message || 'Failed to update live rule.');
        }
      }
      return;
    }

    const next = extraRules.map((r) => (r.id === ruleId ? { ...r, ...patch } : r));
    setExtraRules(next);
    saveLiveExtraRules(eventId, next);
  }

  async function handleDeleteRule(ruleId) {
    setError('');
    const target = combinedRules.find((r) => r.id === ruleId);
    if (!target) return;

    if (target.source === 'api') {
      try {
        await deleteConflict(eventId, target.guest_a, target.guest_b);
        setApiConflicts((prev) =>
          prev.filter(
            (c) => !(c.guest_a === target.guest_a && c.guest_b === target.guest_b)
          )
        );
      } catch (err) {
        setError(err.message || 'Failed to delete live rule.');
      }
      return;
    }

    const next = extraRules.filter((r) => r.id !== ruleId);
    setExtraRules(next);
    saveLiveExtraRules(eventId, next);
  }

  function schedulePoll(jobId, startedAt) {
    stopPolling();
    pollTimerRef.current = setTimeout(async () => {
      if (!mountedRef.current) return;
      if (Date.now() - startedAt >= POLL_TIMEOUT_MS) {
        setJobState(null);
        setError('Optimization timed out after 5 minutes.');
        return;
      }
      try {
        const job = await getJob(jobId);
        if (!mountedRef.current) return;
        const status = job?.status || 'RUNNING';
        if (status === 'QUEUED' || status === 'RUNNING') {
          setJobState({ jobId, status });
          schedulePoll(jobId, startedAt);
        } else if (status === 'SUCCEEDED') {
          setJobState(null);
          setNotice('Live optimization complete! Arrangement and rule statuses updated.');
          await loadAll();
        } else {
          setJobState(null);
          setError(job?.error || `Optimization ended with status: ${status}`);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setJobState(null);
        setError(err.message || 'Error polling optimization job.');
      }
    }, POLL_INTERVAL_MS);
  }

  async function handleAutoArrange() {
    setError('');
    setNotice('');
    try {
      const res = await startOptimize(eventId, 'full');
      if (!res?.job_id) {
        setError('Optimizer did not return a job ID.');
        return;
      }
      setJobState({ jobId: res.job_id, status: res.status || 'QUEUED' });
      schedulePoll(res.job_id, Date.now());
    } catch (err) {
      if (err.status === 422 && err.code === 'NOTHING_TO_OPTIMIZE') {
        setError(formatNothingToOptimize(err));
      } else {
        setError(err.message || 'Failed to start optimization.');
      }
    }
  }

  const isJobActive = jobState?.status === 'QUEUED' || jobState?.status === 'RUNNING';

  return (
    <div>
      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {isJobActive && (
        <div className="banner banner-info" role="status">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span className="spinner" aria-hidden="true" />
            <span>
              Live solver is <strong>{jobState.status}</strong>. Checking every 2 seconds...
            </span>
          </div>
        </div>
      )}

      {notice && (
        <div className="banner banner-success" role="status">
          <span>{notice}</span>
          <button
            type="button"
            className="banner-close"
            onClick={() => setNotice('')}
            aria-label="Dismiss notice"
          >
            &times;
          </button>
        </div>
      )}

      {loading ? (
        <LoadingSpinner label="Loading live relationships & rules..." />
      ) : (
        <RelationshipsPanel
          tables={visualTables}
          guests={mergedGuests}
          evaluation={evaluation}
          onUpdateGuest={handleUpdateGuest}
          onAddRule={handleAddRule}
          onUpdateRule={handleUpdateRule}
          onDeleteRule={handleDeleteRule}
          onAutoArrange={handleAutoArrange}
          onOpenOverview={onOpenSeating}
        />
      )}
    </div>
  );
}
