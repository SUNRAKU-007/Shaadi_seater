import React, { useState } from 'react';
import { DEFAULT_API_URL, isValidId, listTables } from '../api.js';
import ErrorBanner from './ErrorBanner.jsx';

export default function SignIn({ initialApiUrl, initialEventId, notice, onSignedIn }) {
  const [apiUrl, setApiUrl] = useState(initialApiUrl || DEFAULT_API_URL);
  const [apiKey, setApiKey] = useState('');
  const [eventId, setEventId] = useState(initialEventId || '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(notice || '');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    const cleanUrl = apiUrl.trim().replace(/\/+$/, '');
    const cleanEventId = eventId.trim();

    if (!cleanUrl) {
      setError('Please enter the API URL.');
      return;
    }
    if (!apiKey.trim()) {
      setError('Please enter your API key.');
      return;
    }
    if (!isValidId(cleanEventId)) {
      setError('Event ID may only contain letters, digits, underscores (_), and hyphens (-).');
      return;
    }

    setSubmitting(true);
    try {
      await listTables(cleanEventId, {
        apiUrlOverride: cleanUrl,
        apiKeyOverride: apiKey,
        skipUnauthorizedRedirect: true,
      });
      onSignedIn({ apiUrl: cleanUrl, apiKey, eventId: cleanEventId });
    } catch (err) {
      if (err.status === 401) {
        setError('Invalid API key. Please check your key and try again.');
      } else {
        setError(err.message || 'Could not connect to the API.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="signin-page">
      <main className="signin-card">
        <h1>ShaadiSeater</h1>
        <p className="signin-subtitle">
          Wedding seating planner. Sign in with your API key and event ID.
        </p>

        <ErrorBanner message={error} onDismiss={() => setError('')} />

        <form onSubmit={handleSubmit} noValidate>
          <div className="form-group">
            <label htmlFor="signin-api-url">API Base URL</label>
            <input
              id="signin-api-url"
              type="url"
              className="input"
              value={apiUrl}
              onChange={(e) => setApiUrl(e.target.value)}
              placeholder="https://example.execute-api.ap-south-1.amazonaws.com"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="signin-api-key">API Key</label>
            <input
              id="signin-api-key"
              type="password"
              className="input"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              autoComplete="current-password"
              required
            />
            <span className="helper-text">
              Kept in this browser tab&apos;s sessionStorage only.
            </span>
          </div>

          <div className="form-group">
            <label htmlFor="signin-event-id">Event ID</label>
            <input
              id="signin-event-id"
              type="text"
              className="input"
              value={eventId}
              onChange={(e) => setEventId(e.target.value)}
              placeholder="e.g. reception-2026"
              required
            />
            <span className="helper-text">
              Letters, digits, underscores (_), and hyphens (-) only.
            </span>
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: '100%', marginTop: '6px' }}
            disabled={submitting}
          >
            {submitting ? 'Validating...' : 'Sign in'}
          </button>
        </form>
      </main>
    </div>
  );
}
