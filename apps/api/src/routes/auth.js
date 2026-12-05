import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authSchemas } from '@festos/shared';
import { createCsrfToken } from '@festos/core';
import { validateBody } from '../middleware/validation.js';

const ACCESS_COOKIE = 'access_token';
const REFRESH_COOKIE = 'refresh_token';
const CSRF_COOKIE = 'csrf_token';
const cookieOptions = (environment, path = '/api/v1') => ({ httpOnly: true, secure: environment.NODE_ENV === 'production', sameSite: 'lax', path });
const limiter = (limit) => rateLimit({ windowMs: 15 * 60 * 1000, limit, standardHeaders: 'draft-8', legacyHeaders: false, handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many attempts. Try again later.' } }) });
function setAccessCookie(response, session, environment) { response.cookie(ACCESS_COOKIE, session.accessToken, { ...cookieOptions(environment), maxAge: (environment.JWT_ACCESS_TTL_SECONDS ?? 900) * 1000 }); }
function setRefreshCookie(response, session, environment) { response.cookie(REFRESH_COOKIE, session.refreshToken, { ...cookieOptions(environment), maxAge: (environment.JWT_REFRESH_TTL_SECONDS ?? 604800) * 1000 }); }
function setSessionCookies(response, session, environment) { setAccessCookie(response, session, environment); setRefreshCookie(response, session, environment); }
function clearCookies(response, environment) { response.clearCookie(ACCESS_COOKIE, cookieOptions(environment)); response.clearCookie(REFRESH_COOKIE, cookieOptions(environment)); response.clearCookie(CSRF_COOKIE, { ...cookieOptions(environment), httpOnly: false }); }

export function createAuthRouter({ authService, environment }) {
  const router = Router();
  router.get('/csrf', (_req, res, next) => {
    try {
      const token = createCsrfToken(environment.JWT_ACCESS_SECRET);
      res.cookie(CSRF_COOKIE, token, { ...cookieOptions(environment), httpOnly: false, maxAge: (environment.JWT_REFRESH_TTL_SECONDS ?? 604800) * 1000 });
      return res.json({ data: { csrfToken: token } });
    } catch (error) { return next(error); }
  });
  router.post('/register', limiter(5), validateBody(authSchemas.register), async (req, res, next) => {
    try { const session = await authService.register(req.validatedBody); setSessionCookies(res, session, environment); return res.status(201).json({ data: { user: session.user } }); }
    catch (error) { return next(error); }
  });
  router.post('/login', limiter(10), validateBody(authSchemas.login), async (req, res, next) => {
    try { const session = await authService.login(req.validatedBody); setSessionCookies(res, session, environment); return res.json({ data: { user: session.user } }); }
    catch (error) { return next(error); }
  });
  router.post('/refresh', limiter(20), async (req, res, next) => {
    try { const session = await authService.refresh(req.cookies?.[REFRESH_COOKIE]); setAccessCookie(res, session, environment); return res.json({ data: { user: session.user } }); }
    catch (error) { clearCookies(res, environment); return next(error); }
  });
  router.post('/logout', (_req, res) => { clearCookies(res, environment); return res.status(204).end(); });
  return router;
}
