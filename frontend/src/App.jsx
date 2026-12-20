import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  clearSession,
  createConflict,
  createGuest,
  createTable,
  deleteConflict,
  deleteGuest,
  deleteTable,
  getArrangement,
  getJob,
  getSession,
  listArrangements,
  listConflicts,
  listGuests,
  listTables,
  patchGuest,
  patchTable,
  saveSession,
  setUnauthorizedHandler,
  startOptimize,
  uploadGuestsCsv,
} from './api.js';
import DashboardView from './components/DashboardView.jsx';
import ErrorBanner from './components/ErrorBanner.jsx';
import FinalArrangementView from './components/FinalArrangementView.jsx';
import GuestsWorkspace from './components/GuestsWorkspace.jsx';
import LoadingSpinner from './components/LoadingSpinner.jsx';
import OptimizeView from './components/OptimizeView.jsx';
import SeatingWorkspace from './components/SeatingWorkspace.jsx';
import Sidebar from './components/Sidebar.jsx';
import SignIn from './components/SignIn.jsx';
import VenueDesigner from './components/VenueDesigner.jsx';
import {
  INITIAL_GUESTS,
  INITIAL_RULES,
  INITIAL_TABLES,
} from './data/mockWeddingData.js';
import { formatNothingToOptimize } from './seatingUtils.js';
import { autoArrangeSeats } from './utils/seatingSolver.js';
import { loadVenueLayout, saveVenueLayout } from './utils/venueLayoutStore.js';

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 5 * 60 * 1000;
const HARD_TYPES = new Set(['keep_apart', 'capacity', 'wheelchair']);

function normalizeDemoData() {
  const tables = INITIAL_TABLES.map((t) => ({
    ...t,
    table_id: t.id,
    is_warm: Boolean(t.isWarm),
    wheelchair_slots: t.isVip ? 2 : 0,
    near_draught: false,
  }));

  const guests = INITIAL_GUESTS.map((g) => ({
    ...g,
    guest_id: g.id,
    household_id: g.household || '',
    age_group:
      g.relation === 'Grandparents' || g.relation === 'VIP Elders' ? 'senior' : 'adult',
    rsvp_status: 'confirmed',
    needs_warm: Boolean(g.mustSitWarmVip || /warm/i.test(g.accessibility || '')),
    needs_wheelchair_space: /wheelchair/i.test(g.accessibility || ''),
    away_from_draught: /draught/i.test(g.accessibility || ''),
  }));

  const conflicts = INITIAL_RULES.filter((r) => (r.guestIds || []).length >= 2).map((r) => ({
    type: r.type === 'separate' ? 'keep_apart' : 'keep_together',
    guest_a: r.guestIds[0],
    guest_b: r.guestIds[1],
  }));

  const assignments = {};
  const unseated = [];
  for (const g of guests) {
    if (g.tableId) assignments[g.guest_id] = g.tableId;
    else unseated.push(g.guest_id);
  }

  const arrangement = {
    version: 1,
    arrangement_sk: 'demo-v1',
    created_at: new Date().toISOString(),
    mode: 'full',
    assignments,
    unseated,
    violations: [],
    score: 0.92,
  };

  const history = [
    {
      version: 1,
      arrangement_sk: 'demo-v1',
      created_at: arrangement.created_at,
      mode: 'full',
      score: arrangement.score,
      seated_count: Object.keys(assignments).length,
      unseated_count: unseated.length,
      violation_count: 0,
    },
  ];

  return { tables, guests, conflicts, arrangement, history };
}

function parseSimpleCsv(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];
  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    const rec = {};
    headers.forEach((h, idx) => {
      rec[h] = cols[idx] ?? '';
    });
    if (!rec.name) continue;
    rows.push({
      name: rec.name,
      household_id: rec.household_id || rec.household || '',
      age_group: ['child', 'adult', 'senior'].includes(rec.age_group) ? rec.age_group : 'adult',
      rsvp_status: ['pending', 'confirmed', 'declined'].includes(rec.rsvp_status)
        ? rec.rsvp_status
        : 'confirmed',
      needs_warm: rec.needs_warm === 'true' || rec.needs_warm === '1',
      needs_wheelchair_space:
        rec.needs_wheelchair_space === 'true' || rec.needs_wheelchair_space === '1',
      away_from_draught: rec.away_from_draught === 'true' || rec.away_from_draught === '1',
    });
  }
  return rows;
}

function computeViolationCounts(tables, guests, conflicts, arrangement) {
  const assignments = arrangement?.assignments || {};
  const activeGuests = guests.filter((g) => g.rsvp_status !== 'declined');
  const tableMap = new Map(tables.map((t) => [t.table_id || t.id, t]));
  const seatedByTable = new Map(tables.map((t) => [t.table_id || t.id, []]));

  for (const g of activeGuests) {
    const gid = g.guest_id || g.id;
    const tid = assignments[gid];
    if (tid && seatedByTable.has(tid)) seatedByTable.get(tid).push(g);
  }

  let hard = 0;
  let soft = 0;

  if (Array.isArray(arrangement?.violations) && arrangement.violations.length > 0) {
    for (const v of arrangement.violations) {
      if (HARD_TYPES.has(v.type)) hard += 1;
      else soft += 1;
    }
    return { hard, soft };
  }

  for (const c of conflicts) {
    const ta = assignments[c.guest_a];
    const tb = assignments[c.guest_b];
    if (!ta || !tb) continue;
    if (c.type === 'keep_apart' && ta === tb) hard += 1;
    if (c.type === 'keep_together' && ta !== tb) soft += 1;
  }

  for (const [tid, seated] of seatedByTable.entries()) {
    const t = tableMap.get(tid);
    if (!t) continue;
    if (seated.length > Number(t.capacity || 0)) hard += 1;
    const wc = seated.filter((g) => g.needs_wheelchair_space).length;
    if (wc > Number(t.wheelchair_slots || 0)) hard += 1;
    for (const g of seated) {
      if (g.needs_warm && !(t.is_warm || t.isWarm)) soft += 1;
      if (g.away_from_draught && t.near_draught) soft += 1;
    }
  }

  return { hard, soft };
}

export default function App() {
  const [mode, setMode] = useState('demo'); // 'demo' | 'api'
  const [activeView, setActiveView] = useState('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Live API session
  const [session, setSession] = useState(() => getSession());
  const [authNotice, setAuthNotice] = useState('');
  const [showSignIn, setShowSignIn] = useState(false);
  const isSignedIn = Boolean(session.apiUrl && session.apiKey && session.eventId);

  // Local Workspace state
  const demoSeed = useMemo(() => normalizeDemoData(), []);
  const [demoTables, setDemoTables] = useState(demoSeed.tables);
  const [demoGuests, setDemoGuests] = useState(demoSeed.guests);
  const [demoConflicts, setDemoConflicts] = useState(demoSeed.conflicts);
  const [demoArrangement, setDemoArrangement] = useState(demoSeed.arrangement);
  const [demoHistory, setDemoHistory] = useState(demoSeed.history);

  // Live API state
  const [apiTables, setApiTables] = useState([]);
  const [apiGuests, setApiGuests] = useState([]);
  const [apiConflicts, setApiConflicts] = useState([]);
  const [apiArrangement, setApiArrangement] = useState(null);
  const [apiHistory, setApiHistory] = useState([]);
  const [apiLoading, setApiLoading] = useState(false);
  const [apiError, setApiError] = useState('');
  const [jobState, setJobState] = useState(null);
  const pollTimerRef = useRef(null);
  const mountedRef = useRef(true);

  const tables = mode === 'api' ? apiTables : demoTables;
  const guests = mode === 'api' ? apiGuests : demoGuests;
  const conflicts = mode === 'api' ? apiConflicts : demoConflicts;
  const arrangement = mode === 'api' ? apiArrangement : demoArrangement;
  const history = mode === 'api' ? apiHistory : demoHistory;

  const eventKey = mode === 'api' ? session.eventId : 'demo';
  const [layout, setLayout] = useState(() => loadVenueLayout('demo', demoSeed.tables));

  useEffect(() => {
    setLayout(loadVenueLayout(eventKey, tables));
    // Only reload when eventKey switches or table count goes from 0 -> N in live mode
  }, [eventKey, tables.length === 0]);

  function handleChangeLayout(nextLayout) {
    setLayout(nextLayout);
    saveVenueLayout(eventKey, nextLayout);
  }

  useEffect(() => {
    mountedRef.current = true;
    setUnauthorizedHandler((msg) => {
      setSession((prev) => ({ ...prev, apiKey: '' }));
      setAuthNotice(msg || 'Session expired. Please sign in again.');
      setShowSignIn(true);
    });
    return () => {
      mountedRef.current = false;
      setUnauthorizedHandler(null);
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, []);

  async function loadLiveEvent(evtId = session.eventId) {
    if (!evtId) return;
    setApiLoading(true);
    setApiError('');
    try {
      const [gRes, tRes, cRes, hRes, aRes] = await Promise.all([
        listGuests(evtId),
        listTables(evtId),
        listConflicts(evtId),
        listArrangements(evtId),
        getArrangement(evtId).catch((err) => {
          if (err.status === 404 && err.code === 'ARRANGEMENT_NOT_FOUND') return null;
          throw err;
        }),
      ]);
      if (!mountedRef.current) return;
      const loadedTables = Array.isArray(tRes?.items) ? tRes.items : [];
      setApiGuests(Array.isArray(gRes?.items) ? gRes.items : []);
      setApiTables(loadedTables);
      setApiConflicts(Array.isArray(cRes?.items) ? cRes.items : []);
      setApiHistory(Array.isArray(hRes?.items) ? hRes.items : []);
      setApiArrangement(aRes);
      setLayout(loadVenueLayout(evtId, loadedTables));
    } catch (err) {
      if (!mountedRef.current) return;
      setApiError(err.message || 'Failed to load event data.');
    } finally {
      if (mountedRef.current) setApiLoading(false);
    }
  }

  useEffect(() => {
    if (mode === 'api' && isSignedIn) {
      loadLiveEvent(session.eventId);
    }
  }, [mode, session.eventId, isSignedIn]);

  // Unified CRUD handlers (Live API vs Local Workspace)
  async function handleAddGuest(payload) {
    if (mode === 'api') {
      const created = await createGuest(session.eventId, payload);
      setApiGuests((prev) => [...prev, created]);
      return created;
    }
    const gid = `g-${Date.now()}`;
    const created = { ...payload, id: gid, guest_id: gid };
    setDemoGuests((prev) => [...prev, created]);
    setDemoArrangement((prev) =>
      prev ? { ...prev, unseated: [...(prev.unseated || []), gid] } : prev
    );
    return created;
  }

  async function handleUpdateGuest(guestId, payload) {
    if (mode === 'api') {
      const updated = await patchGuest(session.eventId, guestId, payload);
      setApiGuests((prev) => prev.map((g) => (g.guest_id === guestId ? updated : g)));
      return updated;
    }
    setDemoGuests((prev) =>
      prev.map((g) => (g.guest_id === guestId ? { ...g, ...payload } : g))
    );
  }

  async function handleDeleteGuest(guestId) {
    if (mode === 'api') {
      await deleteGuest(session.eventId, guestId);
      setApiGuests((prev) => prev.filter((g) => g.guest_id !== guestId));
      setApiConflicts((prev) =>
        prev.filter((c) => c.guest_a !== guestId && c.guest_b !== guestId)
      );
      return;
    }
    setDemoGuests((prev) => prev.filter((g) => g.guest_id !== guestId));
    setDemoConflicts((prev) =>
      prev.filter((c) => c.guest_a !== guestId && c.guest_b !== guestId)
    );
    setDemoArrangement((prev) => {
      if (!prev) return prev;
      const nextAssignments = { ...(prev.assignments || {}) };
      delete nextAssignments[guestId];
      return {
        ...prev,
        assignments: nextAssignments,
        unseated: (prev.unseated || []).filter((id) => id !== guestId),
      };
    });
  }

  async function handleUploadCsv(file) {
    if (mode === 'api') {
      const res = await uploadGuestsCsv(session.eventId, file);
      await loadLiveEvent(session.eventId);
      return {
        uploaded_count: res?.uploaded_count ?? 0,
        warnings: Array.isArray(res?.warnings) ? res.warnings : [],
      };
    }
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    const headers = lines[0]
      ? lines[0].replace(/^\uFEFF/, '').split(',').map((h) => h.trim().toLowerCase())
      : [];
    const known = new Set([
      'guest_id',
      'name',
      'household_id',
      'needs_warm',
      'needs_wheelchair_space',
      'away_from_draught',
      'age_group',
      'rsvp_status',
    ]);
    const warnings = headers
      .filter((h) => h && !known.has(h))
      .map((h) => `Unknown column ignored: '${h}'`);
    const parsed = parseSimpleCsv(text);
    const created = parsed.map((row, idx) => {
      const gid = `g-csv-${Date.now()}-${idx}`;
      return { ...row, id: gid, guest_id: gid };
    });
    setDemoGuests((prev) => [...prev, ...created]);
    setDemoArrangement((prev) =>
      prev
        ? { ...prev, unseated: [...(prev.unseated || []), ...created.map((g) => g.guest_id)] }
        : prev
    );
    return { uploaded_count: created.length, warnings };
  }

  async function handleAddConflict(payload) {
    if (mode === 'api') {
      const created = await createConflict(session.eventId, payload);
      setApiConflicts((prev) => [...prev, created]);
      return created;
    }
    setDemoConflicts((prev) => [...prev, payload]);
  }

  async function handleDeleteConflict(guestA, guestB) {
    if (mode === 'api') {
      await deleteConflict(session.eventId, guestA, guestB);
      setApiConflicts((prev) =>
        prev.filter(
          (c) =>
            !(
              (c.guest_a === guestA && c.guest_b === guestB) ||
              (c.guest_a === guestB && c.guest_b === guestA)
            )
        )
      );
      return;
    }
    setDemoConflicts((prev) =>
      prev.filter(
        (c) =>
          !(
            (c.guest_a === guestA && c.guest_b === guestB) ||
            (c.guest_a === guestB && c.guest_b === guestA)
          )
      )
    );
  }

  async function handleAddTable(payload) {
    if (mode === 'api') {
      const created = await createTable(session.eventId, payload);
      setApiTables((prev) => [...prev, created]);
      return created;
    }
    const tid = `t-${Date.now()}`;
    const created = { ...payload, id: tid, table_id: tid };
    setDemoTables((prev) => [...prev, created]);
    return created;
  }

  async function handleUpdateTable(tableId, payload) {
    if (mode === 'api') {
      const cleanPatch = {};
      ['name', 'capacity', 'is_warm', 'near_draught', 'wheelchair_slots'].forEach((k) => {
        if (payload[k] !== undefined) cleanPatch[k] = payload[k];
      });
      setApiTables((prev) =>
        prev.map((t) => (t.table_id === tableId ? { ...t, ...cleanPatch } : t))
      );
      try {
        await patchTable(session.eventId, tableId, cleanPatch);
      } catch (err) {
        setApiError(err.message || 'Could not update table.');
      }
      return;
    }
    setDemoTables((prev) =>
      prev.map((t) => (t.table_id === tableId ? { ...t, ...payload } : t))
    );
  }

  async function handleDeleteTable(tableId) {
    if (mode === 'api') {
      await deleteTable(session.eventId, tableId);
      setApiTables((prev) => prev.filter((t) => t.table_id !== tableId));
      return;
    }
    setDemoTables((prev) => prev.filter((t) => t.table_id !== tableId));
    setDemoArrangement((prev) => {
      if (!prev) return prev;
      const nextAssignments = {};
      const nextUnseated = [...(prev.unseated || [])];
      for (const [gid, tid] of Object.entries(prev.assignments || {})) {
        if (tid === tableId) nextUnseated.push(gid);
        else nextAssignments[gid] = tid;
      }
      return { ...prev, assignments: nextAssignments, unseated: nextUnseated };
    });
  }

  // Seating reassignment helpers
  function updateArrangementState(updater) {
    if (mode === 'api') {
      setApiArrangement((prev) => updater(prev));
    } else {
      setDemoArrangement((prev) => updater(prev));
    }
  }

  function handleAssignGuest(guestId, tableId) {
    updateArrangementState((prev) => {
      const base = prev || { version: 1, assignments: {}, unseated: [], violations: [], score: 1 };
      return {
        ...base,
        assignments: { ...(base.assignments || {}), [guestId]: tableId },
        unseated: (base.unseated || []).filter((id) => id !== guestId),
      };
    });
  }

  function handleUnassignGuest(guestId) {
    updateArrangementState((prev) => {
      if (!prev) return prev;
      const nextAssignments = { ...(prev.assignments || {}) };
      delete nextAssignments[guestId];
      const nextUnseated = new Set(prev.unseated || []);
      nextUnseated.add(guestId);
      return {
        ...prev,
        assignments: nextAssignments,
        unseated: Array.from(nextUnseated),
      };
    });
  }

  function handleSwapGuests(guestA, guestB) {
    updateArrangementState((prev) => {
      if (!prev) return prev;
      const nextAssignments = { ...(prev.assignments || {}) };
      const ta = nextAssignments[guestA];
      const tb = nextAssignments[guestB];
      if (tb) nextAssignments[guestA] = tb;
      else delete nextAssignments[guestA];
      if (ta) nextAssignments[guestB] = ta;
      else delete nextAssignments[guestB];
      const unseated = new Set(prev.unseated || []);
      if (nextAssignments[guestA]) unseated.delete(guestA);
      else unseated.add(guestA);
      if (nextAssignments[guestB]) unseated.delete(guestB);
      else unseated.add(guestB);
      return { ...prev, assignments: nextAssignments, unseated: Array.from(unseated) };
    });
  }

  // Optimization (Async polling for Live API, instant solver for Local Workspace)
  function schedulePoll(jobId, optMode, startedAt) {
    if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    pollTimerRef.current = setTimeout(async () => {
      if (!mountedRef.current) return;
      if (Date.now() - startedAt >= POLL_TIMEOUT_MS) {
        const msg = 'Optimization timed out after 5 minutes.';
        setJobState({ jobId, status: 'FAILED', mode: optMode, startedAt, error: msg });
        setApiError(msg);
        return;
      }
      try {
        const job = await getJob(jobId);
        if (!mountedRef.current) return;
        const status = job?.status || 'RUNNING';
        if (status === 'QUEUED' || status === 'RUNNING') {
          setJobState({ jobId, status, mode: optMode, startedAt });
          schedulePoll(jobId, optMode, startedAt);
        } else if (status === 'SUCCEEDED') {
          setJobState({ jobId, status: 'SUCCEEDED', mode: optMode, startedAt });
          await loadLiveEvent(session.eventId);
        } else {
          const msg = job?.error || `Optimization ended with status: ${status}`;
          setJobState({ jobId, status: 'FAILED', mode: optMode, startedAt, error: msg });
          setApiError(msg);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err.message || 'Failed while polling optimization status.';
        setJobState({ jobId, status: 'FAILED', mode: optMode, startedAt, error: msg });
        setApiError(msg);
      }
    }, POLL_INTERVAL_MS);
  }

  async function handleRunOptimize(optMode = 'full') {
    setApiError('');
    if (mode === 'api') {
      const startedAt = Date.now();
      try {
        const res = await startOptimize(session.eventId, optMode);
        if (!res?.job_id) {
          const msg = 'Optimizer did not return a job ID.';
          setJobState({ status: 'FAILED', mode: optMode, startedAt, error: msg });
          setApiError(msg);
          return;
        }
        setJobState({
          jobId: res.job_id,
          status: res.status || 'QUEUED',
          mode: optMode,
          startedAt,
        });
        schedulePoll(res.job_id, optMode, startedAt);
      } catch (err) {
        const msg =
          err.status === 422 && err.code === 'NOTHING_TO_OPTIMIZE'
            ? formatNothingToOptimize(err)
            : err.message || 'Failed to start optimization.';
        setJobState({ status: 'FAILED', mode: optMode, startedAt, error: msg });
        setApiError(msg);
      }
      return;
    }

    // Local Workspace optimization using existing greedy solver
    const solverTables = demoTables.map((t) => ({
      ...t,
      id: t.table_id,
      isWarm: Boolean(t.is_warm),
      isVip: Boolean(t.isVip || t.is_warm),
    }));
    const solverGuests = demoGuests
      .filter((g) => g.rsvp_status !== 'declined')
      .map((g) => ({
        ...g,
        id: g.guest_id,
        tableId: demoArrangement?.assignments?.[g.guest_id] || null,
        mustSitWarmVip: Boolean(g.needs_warm || g.mustSitWarmVip),
      }));
    const solverRules = demoConflicts.map((c, idx) => ({
      id: `r-${idx}`,
      type: c.type === 'keep_apart' ? 'separate' : 'same_table',
      guestIds: [c.guest_a, c.guest_b],
    }));

    const arranged = autoArrangeSeats(solverTables, solverGuests, solverRules);
    const nextAssignments = {};
    const nextUnseated = [];
    for (const g of arranged) {
      if (g.tableId) nextAssignments[g.id] = g.tableId;
      else nextUnseated.push(g.id);
    }

    const nextVersion = (demoArrangement?.version || 0) + 1;
    const now = new Date().toISOString();
    const counts = computeViolationCounts(demoTables, demoGuests, demoConflicts, {
      assignments: nextAssignments,
    });
    const score =
      nextGuestsScore(Object.keys(nextAssignments).length, solverGuests.length, counts);

    const nextArr = {
      version: nextVersion,
      arrangement_sk: `demo-v${nextVersion}`,
      created_at: now,
      mode: optMode,
      assignments: nextAssignments,
      unseated: nextUnseated,
      violations: [],
      score,
    };
    setDemoArrangement(nextArr);
    setDemoHistory((prev) => [
      {
        version: nextVersion,
        arrangement_sk: nextArr.arrangement_sk,
        created_at: now,
        mode: optMode,
        score,
        seated_count: Object.keys(nextAssignments).length,
        unseated_count: nextUnseated.length,
        violation_count: counts.hard + counts.soft,
      },
      ...prev,
    ]);
  }

  function nextGuestsScore(seated, total, counts) {
    if (total === 0) return 1;
    const base = seated / total;
    const penalty = counts.hard * 0.12 + counts.soft * 0.03;
    return Math.max(0, Math.min(1, Number((base - penalty).toFixed(2))));
  }

  const { hard: hardViolationsCount, soft: softWarningsCount } = useMemo(
    () => computeViolationCounts(tables, guests, conflicts, arrangement),
    [tables, guests, conflicts, arrangement]
  );

  if (showSignIn) {
    return (
      <div>
        <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowSignIn(false)}
          >
            &larr; Back to Local Workspace
          </button>
        </div>
        <SignIn
          initialApiUrl={session.apiUrl}
          initialEventId={session.eventId}
          notice={authNotice}
          onSignedIn={(nextSession) => {
            saveSession(nextSession);
            setSession(nextSession);
            setAuthNotice('');
            setShowSignIn(false);
            setMode('api');
            setActiveView('dashboard');
          }}
        />
      </div>
    );
  }

  const isCanvasView = activeView === 'venue' || activeView === 'seating';
  const eventLabel = mode === 'api' ? session.eventId : 'Sharma & Gill Reception';

  return (
    <div className="shell">
      <div className="mobile-topbar">
        <button
          type="button"
          className="btn btn-sm"
          aria-label="Open menu"
          onClick={() => setMobileNavOpen(true)}
        >
          Menu
        </button>
        <div className="brand-mark" style={{ fontSize: '22px' }}>
          ShaadiSeater
        </div>
        <div style={{ width: '54px' }} />
      </div>

      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        mode={mode}
        eventId={session.eventId}
        guestCount={guests.length}
        violationCount={hardViolationsCount + softWarningsCount}
        isOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        onOpenConnect={() => setShowSignIn(true)}
        onSwitchToDemo={() => {
          setMode('demo');
          setActiveView('dashboard');
        }}
        onSignOut={() => {
          clearSession();
          setSession((prev) => ({ apiUrl: prev.apiUrl, apiKey: '', eventId: '' }));
          setMode('demo');
          setActiveView('dashboard');
        }}
      />

      <main className={`workspace-main${isCanvasView ? ' full-bleed' : ''}`}>
        {mode === 'api' && apiError && activeView !== 'optimize' && (
          <ErrorBanner message={apiError} onDismiss={() => setApiError('')} />
        )}

        {mode === 'api' && apiLoading ? (
          <LoadingSpinner label="Loading event workspace…" />
        ) : (
          <>
            {activeView === 'dashboard' && (
              <DashboardView
                mode={mode}
                guests={guests}
                tables={tables}
                conflicts={conflicts}
                arrangement={arrangement}
                history={history}
                hardViolationsCount={hardViolationsCount}
                softWarningsCount={softWarningsCount}
                jobState={jobState}
                onNavigate={setActiveView}
                onQuickOptimize={() => {
                  setActiveView('optimize');
                  handleRunOptimize('full');
                }}
              />
            )}

            {activeView === 'guests' && (
              <GuestsWorkspace
                mode={mode}
                guests={guests}
                tables={tables}
                conflicts={conflicts}
                arrangement={arrangement}
                onAddGuest={handleAddGuest}
                onUpdateGuest={handleUpdateGuest}
                onDeleteGuest={handleDeleteGuest}
                onUploadCsv={handleUploadCsv}
                onAddConflict={handleAddConflict}
                onDeleteConflict={handleDeleteConflict}
              />
            )}

            {activeView === 'venue' && (
              <VenueDesigner
                mode={mode}
                tables={tables}
                arrangement={arrangement}
                layout={layout}
                onChangeLayout={handleChangeLayout}
                onAddTable={handleAddTable}
                onUpdateTable={handleUpdateTable}
                onDeleteTable={handleDeleteTable}
              />
            )}

            {activeView === 'seating' && (
              <SeatingWorkspace
                mode={mode}
                tables={tables}
                guests={guests}
                conflicts={conflicts}
                layout={layout}
                arrangement={arrangement}
                onAssignGuest={handleAssignGuest}
                onUnassignGuest={handleUnassignGuest}
                onSwapGuests={handleSwapGuests}
                onOptimize={() => handleRunOptimize('full')}
                isOptimizing={jobState?.status === 'QUEUED' || jobState?.status === 'RUNNING'}
              />
            )}

            {activeView === 'optimize' && (
              <OptimizeView
                mode={mode}
                guests={guests}
                tables={tables}
                arrangement={arrangement}
                history={history}
                jobState={jobState}
                error={apiError}
                onClearError={() => setApiError('')}
                onRunOptimize={handleRunOptimize}
                onOpenSeating={() => setActiveView('seating')}
                onOpenFinal={() => setActiveView('arrangement')}
              />
            )}

            {activeView === 'arrangement' && (
              <FinalArrangementView
                eventLabel={eventLabel}
                guests={guests}
                tables={tables}
                arrangement={arrangement}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
