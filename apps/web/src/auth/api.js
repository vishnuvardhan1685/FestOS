let csrfToken;

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function getCsrfToken() {
  if (csrfToken) return csrfToken;
  const response = await fetch('/api/v1/auth/csrf', { credentials: 'include' });
  const body = await response.json();
  if (!response.ok) throw new ApiError(response.status, body.error?.code, body.error?.message ?? 'Unable to prepare a secure request');
  csrfToken = body.data.csrfToken;
  return csrfToken;
}

export function clearCsrfToken() {
  csrfToken = undefined;
}

export async function apiRequest(path, { method = 'GET', body } = {}, allowRefresh = true) {
  const headers = { Accept: 'application/json' };
  const normalizedMethod = method.toUpperCase();
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (!['GET', 'HEAD', 'OPTIONS'].includes(normalizedMethod)) headers['X-CSRF-Token'] = await getCsrfToken();

  const response = await fetch(`/api/v1${path}`, {
    method: normalizedMethod,
    credentials: 'include',
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const result = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    const error = new ApiError(response.status, result?.error?.code, result?.error?.message ?? 'The request could not be completed');
    if (response.status === 401 && allowRefresh && !path.startsWith('/auth/')) {
      try {
        await apiRequest('/auth/refresh', { method: 'POST', body: {} }, false);
        return apiRequest(path, { method, body }, false);
      } catch {
        clearCsrfToken();
      }
    }
    throw error;
  }
  return result?.data;
}

export { ApiError };
