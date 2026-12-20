import React, { useEffect, useState } from 'react';
import {
  clearSession,
  getSession,
  saveSession,
  setUnauthorizedHandler,
} from './api.js';
import ConflictsTab from './components/ConflictsTab.jsx';
import GuestsTab from './components/GuestsTab.jsx';
import Header from './components/Header.jsx';
import SeatingTab from './components/SeatingTab.jsx';
import SignIn from './components/SignIn.jsx';
import TablesTab from './components/TablesTab.jsx';

export default function App() {
  const [session, setSession] = useState(() => getSession());
  const [activeTab, setActiveTab] = useState('guests');
  const [authNotice, setAuthNotice] = useState('');

  const isSignedIn = Boolean(session.apiUrl && session.apiKey && session.eventId);

  useEffect(() => {
    setUnauthorizedHandler((msg) => {
      setSession((prev) => ({ ...prev, apiKey: '' }));
      setAuthNotice(msg || 'Your session expired or the API key was rejected. Please sign in again.');
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  function handleSignedIn(nextSession) {
    saveSession(nextSession);
    setSession(nextSession);
    setAuthNotice('');
  }

  function handleSignOut() {
    clearSession();
    setSession((prev) => ({ apiUrl: prev.apiUrl, apiKey: '', eventId: '' }));
    setActiveTab('guests');
    setAuthNotice('');
  }

  if (!isSignedIn) {
    return (
      <SignIn
        initialApiUrl={session.apiUrl}
        initialEventId={session.eventId}
        notice={authNotice}
        onSignedIn={handleSignedIn}
      />
    );
  }

  return (
    <div className="app-shell">
      <Header
        eventId={session.eventId}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onSignOut={handleSignOut}
      />

      <main className="main-content">
        {activeTab === 'guests' && <GuestsTab eventId={session.eventId} />}
        {activeTab === 'tables' && <TablesTab eventId={session.eventId} />}
        {activeTab === 'conflicts' && <ConflictsTab eventId={session.eventId} />}
        {activeTab === 'seating' && <SeatingTab eventId={session.eventId} />}
      </main>
    </div>
  );
}
