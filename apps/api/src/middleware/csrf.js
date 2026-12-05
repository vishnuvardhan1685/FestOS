import { timingSafeEqual } from 'node:crypto';
import { AuthError, verifyCsrfToken } from '@festos/core';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function constantTimeStringEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

export function createCsrfMiddleware(environment) {
  return (request, _response, next) => {
    if (SAFE_METHODS.has(request.method)) return next();
    const origin = request.get('origin');
    const originMatches = (() => {
      try { return Boolean(origin) && new URL(origin).origin === new URL(environment.WEB_ORIGIN).origin; }
      catch { return false; }
    })();
    const cookieToken = request.cookies?.csrf_token;
    const headerToken = request.get('x-csrf-token');
    const tokenValid = (() => {
      try {
        return constantTimeStringEqual(cookieToken, headerToken)
          && verifyCsrfToken(headerToken, environment.JWT_ACCESS_SECRET);
      } catch { return false; }
    })();
    if (!originMatches || !tokenValid) return next(new AuthError(403, 'CSRF_VALIDATION_FAILED', 'Request origin could not be verified'));
    return next();
  };
}
