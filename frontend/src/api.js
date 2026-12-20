export const DEFAULT_API_URL = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(message, status, code, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function createApiClient(baseUrl, apiKey) {
  const cleanUrl = (baseUrl || '').trim().replace(/\/+$/, '');

  async function request(path, options = {}) {
    if (!cleanUrl) {
      throw new ApiError('Set the API URL before making requests.', 0, 'CONFIG_MISSING');
    }
    if (!apiKey) {
      throw new ApiError('Enter your runtime API key to authenticate.', 401, 'KEY_MISSING');
    }
    const headers = { 'X-API-Key': apiKey, ...(options.headers || {}) };
    if (options.body && !(options.body instanceof FormData) && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${cleanUrl}${path}`, { ...options, headers });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = data?.error || {};
      throw new ApiError(
        err.message || `Request failed (${res.status})`,
        res.status,
        err.code || 'HTTP_ERROR',
        err.details
      );
    }
    return data;
  }

  const ev = (eventId) => `/events/${encodeURIComponent(eventId)}`;

  return {
    listGuests: (eventId) => request(`${ev(eventId)}/guests`),
    createGuest: (eventId, payload) =>
      request(`${ev(eventId)}/guests`, { method: 'POST', body: JSON.stringify(payload) }),
    updateGuest: (eventId, guestId, payload) =>
      request(`${ev(eventId)}/guests/${encodeURIComponent(guestId)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    deleteGuest: (eventId, guestId) =>
      request(`${ev(eventId)}/guests/${encodeURIComponent(guestId)}`, { method: 'DELETE' }),
    uploadGuestsCsv: (eventId, file) => {
      const form = new FormData();
      form.append('file', file);
      return request(`${ev(eventId)}/guests/upload`, { method: 'POST', body: form });
    },

    listTables: (eventId) => request(`${ev(eventId)}/tables`),
    createTable: (eventId, payload) =>
      request(`${ev(eventId)}/tables`, { method: 'POST', body: JSON.stringify(payload) }),
    updateTable: (eventId, tableId, payload) =>
      request(`${ev(eventId)}/tables/${encodeURIComponent(tableId)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    deleteTable: (eventId, tableId) =>
      request(`${ev(eventId)}/tables/${encodeURIComponent(tableId)}`, { method: 'DELETE' }),

    listConflicts: (eventId) => request(`${ev(eventId)}/conflicts`),
    createConflict: (eventId, payload) =>
      request(`${ev(eventId)}/conflicts`, { method: 'POST', body: JSON.stringify(payload) }),
    deleteConflict: (eventId, guestA, guestB) =>
      request(
        `${ev(eventId)}/conflicts/${encodeURIComponent(guestA)}/${encodeURIComponent(guestB)}`,
        { method: 'DELETE' }
      ),

    getArrangement: (eventId) => request(`${ev(eventId)}/arrangement`),
    listArrangements: (eventId) => request(`${ev(eventId)}/arrangements`),
    startOptimize: (eventId, mode) =>
      request(`${ev(eventId)}/optimize`, { method: 'POST', body: JSON.stringify({ mode }) }),
    getJob: (jobId) => request(`/jobs/${encodeURIComponent(jobId)}`),
  };
}

