let csrfToken;
let refreshInFlight;
let accessGeneration = 0;

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

async function getCsrfToken() {
  if (csrfToken) return csrfToken;
  const response = await fetch('/api/v1/auth/csrf', { credentials: 'include' });
  const body = await response.json();
  if (!response.ok) throw new ApiError(response.status, body.error?.code, body.error?.message ?? 'Unable to prepare a secure request');
  csrfToken = body.data.csrfToken;
  return csrfToken;
}

export function clearCsrfToken() { csrfToken = undefined; }

async function send(path, { method = 'GET', body, headers: extraHeaders = {} } = {}) {
  const headers = { Accept: 'application/json', ...extraHeaders };
  const normalizedMethod = method.toUpperCase();
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (!['GET', 'HEAD', 'OPTIONS'].includes(normalizedMethod)) headers['X-CSRF-Token'] = await getCsrfToken();
  const response = await fetch(`/api/v1${path}`, { method: normalizedMethod, credentials: 'include', headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const result = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new ApiError(response.status, result?.error?.code, result?.error?.message ?? 'The request could not be completed');
  return result?.data;
}

function isAuthenticationEndpoint(path) { return path.startsWith('/auth/'); }

async function refreshAccessToken() {
  if (!refreshInFlight) {
    refreshInFlight = send('/auth/refresh', { method: 'POST', body: {} })
      .then((result) => { accessGeneration += 1; return result; })
      .catch((error) => {
        clearCsrfToken();
        globalThis.dispatchEvent?.(new globalThis.Event('festos:session-expired'));
        throw error;
      })
      .finally(() => { refreshInFlight = undefined; });
  }
  return refreshInFlight;
}

export async function apiRequest(path, options = {}) {
  const generationAtStart = accessGeneration;
  try { return await send(path, options); }
  catch (error) {
    if (error.status !== 401 || isAuthenticationEndpoint(path)) throw error;
    try {
      if (generationAtStart === accessGeneration) await refreshAccessToken();
      return await send(path, options);
    } catch (refreshError) {
      if (refreshError.status === 401 || refreshError.code === 'INVALID_REFRESH_TOKEN') {
        clearCsrfToken();
        globalThis.dispatchEvent?.(new globalThis.Event('festos:session-expired'));
      }
      throw error.status === 401 && refreshError.status !== 401 ? refreshError : error;
    }
  }
}

export { ApiError };
