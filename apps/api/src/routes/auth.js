import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authSchemas } from '@festos/shared';
import { createCsrfToken } from '@festos/core';
import { validateBody } from '../middleware/validation.js';

const ACCESS_COOKIE = 'access_token';
const REFRESH_COOKIE = 'refresh_token';
const CSRF_COOKIE = 'csrf_token';

function baseCookieOptions(environment, path) {
  return {
    httpOnly: true,
    secure: environment.NODE_ENV === 'production',
    sameSite: 'lax',
    path,
  };
}

function setSessionCookies(response, session, environment) {
  response.cookie(ACCESS_COOKIE, session.accessToken, {
    ...baseCookieOptions(environment, '/api/v1'),
    maxAge: 15 * 60 * 1000,
  });
  response.cookie(REFRESH_COOKIE, session.refreshToken, {
    ...baseCookieOptions(environment, '/api/v1/auth'),
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

function clearSessionCookies(response, environment) {
  response.clearCookie(ACCESS_COOKIE, baseCookieOptions(environment, '/api/v1'));
  response.clearCookie(REFRESH_COOKIE, baseCookieOptions(environment, '/api/v1/auth'));
  response.clearCookie(CSRF_COOKIE, { ...baseCookieOptions(environment, '/api/v1'), httpOnly: false });
}

function limiter(limit) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_request, response) => response.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many attempts. Try again later.' } }),
  });
}

export function createAuthRouter({ authService, environment }) {
  const router = Router();
  const registrationLimiter = limiter(5);
  const credentialLimiter = limiter(10);
  const recoveryLimiter = limiter(5);

  router.get('/csrf', (_request, response, next) => {
    try {
      const token = createCsrfToken(environment.JWT_ACCESS_SECRET);
      response.cookie(CSRF_COOKIE, token, {
        ...baseCookieOptions(environment, '/api/v1'),
        httpOnly: false,
        maxAge: 24 * 60 * 60 * 1000,
      });
      return response.json({ data: { csrfToken: token } });
    } catch (error) { return next(error); }
  });

  router.post('/register', registrationLimiter, validateBody(authSchemas.register), async (request, response, next) => {
    try {
      const data = await authService.register(request.validatedBody);
      return response.status(201).json({ data });
    } catch (error) { return next(error); }
  });

  router.post('/verify-email', recoveryLimiter, validateBody(authSchemas.verifyEmail), async (request, response, next) => {
    try {
      const user = await authService.verifyEmail(request.validatedBody);
      return response.json({ data: { user, message: 'Email verified. You can now sign in.' } });
    } catch (error) { return next(error); }
  });

  router.post('/resend-verification', recoveryLimiter, validateBody(authSchemas.email), async (request, response, next) => {
    try { return response.json({ data: await authService.resendVerification(request.validatedBody) }); }
    catch (error) { return next(error); }
  });

  router.post('/login', credentialLimiter, validateBody(authSchemas.login), async (request, response, next) => {
    try {
      const session = await authService.login(request.validatedBody);
      setSessionCookies(response, session, environment);
      return response.json({ data: { user: session.user } });
    } catch (error) { return next(error); }
  });

  router.post('/refresh', credentialLimiter, async (request, response, next) => {
    try {
      const session = await authService.refresh(request.cookies?.[REFRESH_COOKIE]);
      setSessionCookies(response, session, environment);
      return response.json({ data: { user: session.user } });
    } catch (error) {
      clearSessionCookies(response, environment);
      return next(error);
    }
  });

  router.post('/logout', async (request, response, next) => {
    try {
      await authService.logout({
        refreshToken: request.cookies?.[REFRESH_COOKIE],
        accessToken: request.cookies?.[ACCESS_COOKIE],
      });
      clearSessionCookies(response, environment);
      return response.status(204).end();
    } catch (error) { return next(error); }
  });

  router.post('/forgot-password', recoveryLimiter, validateBody(authSchemas.email), async (request, response, next) => {
    try { return response.json({ data: await authService.forgotPassword(request.validatedBody) }); }
    catch (error) { return next(error); }
  });

  router.post('/reset-password', recoveryLimiter, validateBody(authSchemas.resetPassword), async (request, response, next) => {
    try { return response.json({ data: await authService.resetPassword(request.validatedBody) }); }
    catch (error) { return next(error); }
  });

  return router;
}
