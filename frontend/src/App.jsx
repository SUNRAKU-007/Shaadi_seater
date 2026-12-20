import React, { useEffect, useMemo, useState } from 'react';
import {
  clearSession,
  getSession,
  saveSession,
  setUnauthorizedHandler,
} from './api.js';
import ConflictsTab from './components/ConflictsTab.jsx';
import GuestsTab from './components/GuestsTab.jsx';
import Header from './components/Header.jsx';
import LiveRelationshipsTab from './components/LiveRelationshipsTab.jsx';
import RelationshipsPanel from './components/RelationshipsPanel.jsx';
import SeatingTab from './components/SeatingTab.jsx';
import SignIn from './components/SignIn.jsx';
import TablesTab from './components/TablesTab.jsx';
import VenueOverview from './components/VenueOverview.jsx';
import {
  INITIAL_GUESTS,
  INITIAL_RULES,
  INITIAL_TABLES,
} from './data/mockWeddingData.js';
import {
  autoArrangeSeats,
  evaluatePlan,
  moveOrSwapGuest,
} from './utils/seatingSolver.js';

export default function App() {
  const [mode, setMode] = useState('studio'); // 'studio' | 'api'
  const [studioTab, setStudioTab] = useState('overview');
  const [apiTab, setApiTab] = useState('guests');

  // Interactive Venue Studio state (synced across VenueOverview & RelationshipsPanel)
  const [tables] = useState(INITIAL_TABLES);
  const [guests, setGuests] = useState(INITIAL_GUESTS);
  const [rules, setRules] = useState(INITIAL_RULES);
  const [studioNotice, setStudioNotice] = useState('');

  // Live API session state
  const [session, setSession] = useState(() => getSession());
  const [authNotice, setAuthNotice] = useState('');
  const isSignedIn = Boolean(session.apiUrl && session.apiKey && session.eventId);

  useEffect(() => {
    setUnauthorizedHandler((msg) => {
      setSession((prev) => ({ ...prev, apiKey: '' }));
      setAuthNotice(
        msg || 'Your session expired or the API key was rejected. Please sign in again.'
      );
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const evaluation = useMemo(
    () => evaluatePlan(tables, guests, rules),
    [tables, guests, rules]
  );

  function handleMoveOrSwap(sourceGuestId, targetTableId, targetSeatIndex = null) {
    setGuests((prev) =>
      moveOrSwapGuest(prev, tables, sourceGuestId, targetTableId, targetSeatIndex)
    );
    setStudioNotice('');
  }

  function handleUpdateGuest(guestId, patch) {
    setGuests((prev) =>
      prev.map((g) => (g.id === guestId ? { ...g, ...patch } : g))
    );
  }

  function handleCreateGuestAtSeat(guestData, targetTableId, targetSeatIndex) {
    const newId = `g-${Date.now()}`;
    const newGuest = {
      id: newId,
      name: guestData.name,
      side: guestData.side || 'mutual',
      relation: guestData.relation || 'Close Friends',
      household: '',
      isVip: Boolean(guestData.isVip || guestData.mustSitWarmVip),
      mustSitWarmVip: Boolean(guestData.mustSitWarmVip),
      warmthPriority: guestData.warmthPriority || 3,
      dietary: 'Standard',
      accessibility: '',
      tableId: targetTableId,
      seatIndex: targetSeatIndex,
    };
    setGuests((prev) => [...prev, newGuest]);
    return newId;
  }

  function handleAddRule(newRule) {
    setRules((prev) => [newRule, ...prev]);
  }

  function handleUpdateRule(ruleId, patch) {
    setRules((prev) =>
      prev.map((r) => (r.id === ruleId ? { ...r, ...patch } : r))
    );
  }

  function handleDeleteRule(ruleId) {
    setRules((prev) => prev.filter((r) => r.id !== ruleId));
  }

  function handleAutoArrange() {
    const arranged = autoArrangeSeats(tables, guests, rules);
    const nextEval = evaluatePlan(tables, arranged, rules);
    setGuests(arranged);
    setStudioNotice(
      `Auto-arranged ${nextEval.kpis.seatedCount} guests — ${nextEval.kpis.vipsTogetherPct}% of VIP/Parents seated together near stage, ${nextEval.kpis.conflictCount} rule conflict${
        nextEval.kpis.conflictCount === 1 ? '' : 's'
      }.`
    );
  }

  function handleSignedIn(nextSession) {
    saveSession(nextSession);
    setSession(nextSession);
    setAuthNotice('');
  }

  function handleSignOut() {
    clearSession();
    setSession((prev) => ({ apiUrl: prev.apiUrl, apiKey: '', eventId: '' }));
    setApiTab('guests');
    setAuthNotice('');
  }

  if (mode === 'api' && !isSignedIn) {
    return (
      <div>
        <div className="mode-backbar">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setMode('studio')}
          >
            &larr; Back to Interactive Venue Studio
          </button>
        </div>
        <SignIn
          initialApiUrl={session.apiUrl}
          initialEventId={session.eventId}
          notice={authNotice}
          onSignedIn={handleSignedIn}
        />
      </div>
    );
  }

  return (
    <div className="app-shell">
      <Header
        mode={mode}
        eventId={session.eventId}
        activeTab={mode === 'api' ? apiTab : studioTab}
        conflictCount={evaluation.kpis.conflictCount}
        onSelectTab={mode === 'api' ? setApiTab : setStudioTab}
        onSwitchMode={setMode}
        onSignOut={handleSignOut}
      />

      <main className="main-content main-content-wide">
        {mode === 'studio' ? (
          <>
            {studioNotice && (
              <div className="banner banner-success" role="status">
                <span>{studioNotice}</span>
                <button
                  type="button"
                  className="banner-close"
                  onClick={() => setStudioNotice('')}
                  aria-label="Dismiss notice"
                >
                  &times;
                </button>
              </div>
            )}

            {studioTab === 'overview' && (
              <VenueOverview
                tables={tables}
                guests={guests}
                evaluation={evaluation}
                onMoveOrSwap={handleMoveOrSwap}
                onUpdateGuest={handleUpdateGuest}
                onCreateGuestAtSeat={handleCreateGuestAtSeat}
                onAutoArrange={handleAutoArrange}
                onOpenRelationships={() => setStudioTab('relationships')}
              />
            )}

            {studioTab === 'relationships' && (
              <RelationshipsPanel
                tables={tables}
                guests={guests}
                evaluation={evaluation}
                onUpdateGuest={handleUpdateGuest}
                onAddRule={handleAddRule}
                onUpdateRule={handleUpdateRule}
                onDeleteRule={handleDeleteRule}
                onAutoArrange={handleAutoArrange}
                onOpenOverview={() => setStudioTab('overview')}
              />
            )}
          </>
        ) : (
          <>
            {apiTab === 'guests' && <GuestsTab eventId={session.eventId} />}
            {apiTab === 'tables' && <TablesTab eventId={session.eventId} />}
            {apiTab === 'conflicts' && <ConflictsTab eventId={session.eventId} />}
            {apiTab === 'relationships' && (
              <LiveRelationshipsTab
                eventId={session.eventId}
                onOpenSeating={() => setApiTab('seating')}
              />
            )}
            {apiTab === 'seating' && (
              <SeatingTab
                eventId={session.eventId}
                onOpenRelationships={() => setApiTab('relationships')}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
