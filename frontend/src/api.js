const STORAGE_KEYS = {
  apiUrl: 'shaadi_api_url',
  apiKey: 'shaadi_api_key',
  eventId: 'shaadi_event_id',
};

export const DEFAULT_API_URL = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

export const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export function isValidId(value) {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

export class ApiError extends Error {
  constructor(code, message, details = null, status = 0) {
    super(message || code || 'Request failed');
    this.name = 'ApiError';
    this.code = code || 'UNKNOWN_ERROR';
    this.details = details;
    this.status = status;
  }
}

let unauthorizedHandler = null;

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

export function getSession() {
  try {
    const apiUrl = (sessionStorage.getItem(STORAGE_KEYS.apiUrl) || DEFAULT_API_URL).replace(/\/+$/, '');
    const apiKey = sessionStorage.getItem(STORAGE_KEYS.apiKey) || '';
    const eventId = sessionStorage.getItem(STORAGE_KEYS.eventId) || '';
    return { apiUrl, apiKey, eventId };
  } catch {
    return { apiUrl: DEFAULT_API_URL, apiKey: '', eventId: '' };
  }
}

export function saveSession({ apiUrl, apiKey, eventId }) {
  const cleanUrl = (apiUrl || '').trim().replace(/\/+$/, '');
  sessionStorage.setItem(STORAGE_KEYS.apiUrl, cleanUrl);
  sessionStorage.setItem(STORAGE_KEYS.apiKey, apiKey);
  sessionStorage.setItem(STORAGE_KEYS.eventId, eventId.trim());
}

export function clearSession() {
  try {
    sessionStorage.removeItem(STORAGE_KEYS.apiKey);
    sessionStorage.removeItem(STORAGE_KEYS.eventId);
  } catch {
    // Ignore storage errors
  }
}

export async function apiRequest(path, options = {}) {
  const {
    method = 'GET',
    body,
    apiUrlOverride,
    apiKeyOverride,
    skipUnauthorizedRedirect = false,
  } = options;

  const session = getSession();
  const baseUrl = (apiUrlOverride !== undefined ? apiUrlOverride : session.apiUrl).replace(/\/+$/, '');
  const apiKey = apiKeyOverride !== undefined ? apiKeyOverride : session.apiKey;

  if (!baseUrl) {
    throw new ApiError('MISSING_API_URL', 'API base URL is not configured.');
  }

  const headers = {
    'X-API-Key': apiKey,
  };

  let fetchBody;
  if (body instanceof FormData) {
    // Let the browser set multipart/form-data with boundary automatically
    fetchBody = body;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    fetchBody = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: fetchBody,
    });
  } catch {
    throw new ApiError(
      'NETWORK_ERROR',
      'Unable to reach the API server. Check the API URL and your network connection.'
    );
  }

  if (response.status === 204) {
    return null;
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const errObj = data && typeof data === 'object' && data.error ? data.error : null;
    const code = errObj?.code || `HTTP_${response.status}`;
    const message = errObj?.message || response.statusText || `Request failed (${response.status})`;
    const details = errObj?.details ?? null;

    if (response.status === 401) {
      try {
        sessionStorage.removeItem(STORAGE_KEYS.apiKey);
      } catch {
        // Ignore storage errors
      }
      if (!skipUnauthorizedRedirect && typeof unauthorizedHandler === 'function') {
        unauthorizedHandler(message);
      }
    }

    throw new ApiError(code, message, details, response.status);
  }

  return data;
}

// Guests
export function listGuests(eventId) {
  return apiRequest(`/events/${encodeURIComponent(eventId)}/guests`);
}

export function createGuest(eventId, payload) {
  return apiRequest(`/events/${encodeURIComponent(eventId)}/guests`, {
    method: 'POST',
    body: payload,
  });
}

export function patchGuest(eventId, guestId, payload) {
  return apiRequest(
    `/events/${encodeURIComponent(eventId)}/guests/${encodeURIComponent(guestId)}`,
    {
      method: 'PATCH',
      body: payload,
    }
  );
}

export function deleteGuest(eventId, guestId) {
  return apiRequest(
    `/events/${encodeURIComponent(eventId)}/guests/${encodeURIComponent(guestId)}`,
    { method: 'DELETE' }
  );
}

export function uploadGuestsCsv(eventId, file) {
  const formData = new FormData();
  formData.append('file', file);
  return apiRequest(`/events/${encodeURIComponent(eventId)}/guests/upload`, {
    method: 'POST',
    body: formData,
  });
}

// Tables
export function listTables(eventId, overrides = {}) {
  return apiRequest(`/events/${encodeURIComponent(eventId)}/tables`, overrides);
}

export function createTable(eventId, payload) {
  return apiRequest(`/events/${encodeURIComponent(eventId)}/tables`, {
    method: 'POST',
    body: payload,
  });
}

export function patchTable(eventId, tableId, payload) {
  return apiRequest(
    `/events/${encodeURIComponent(eventId)}/tables/${encodeURIComponent(tableId)}`,
    {
      method: 'PATCH',
      body: payload,
    }
  );
}

export function deleteTable(eventId, tableId) {
  return apiRequest(
    `/events/${encodeURIComponent(eventId)}/tables/${encodeURIComponent(tableId)}`,
    { method: 'DELETE' }
  );
}

// Conflicts
export function listConflicts(eventId) {
  return apiRequest(`/events/${encodeURIComponent(eventId)}/conflicts`);
}

export function createConflict(eventId, payload) {
  return apiRequest(`/events/${encodeURIComponent(eventId)}/conflicts`, {
    method: 'POST',
    body: payload,
  });
}

export function deleteConflict(eventId, guestA, guestB) {
  return apiRequest(
    `/events/${encodeURIComponent(eventId)}/conflicts/${encodeURIComponent(guestA)}/${encodeURIComponent(guestB)}`,
    { method: 'DELETE' }
  );
}

// Optimization & Arrangements
export function startOptimize(eventId, mode) {
  return apiRequest(`/events/${encodeURIComponent(eventId)}/optimize`, {
    method: 'POST',
    body: { mode },
  });
}

export function getJob(jobId) {
  return apiRequest(`/jobs/${encodeURIComponent(jobId)}`);
}

export function getArrangement(eventId) {
  return apiRequest(`/events/${encodeURIComponent(eventId)}/arrangement`);
}

export function listArrangements(eventId) {
  return apiRequest(`/events/${encodeURIComponent(eventId)}/arrangements`);
}
