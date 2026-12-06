import express from 'express';
import helmet from 'helmet';
import { parseCookie } from 'cookie';
import { AuthError, createAuthService, createEventService, createRegistrationService, createVenueService } from '@festos/core';
import { checkDatabase, getPrismaClient } from '@festos/database';
import { getEnvironment } from '@festos/shared';
import { createCsrfMiddleware } from './middleware/csrf.js';
import { createAuthRouter } from './routes/auth.js';
import { createUsersRouter } from './routes/users.js';
import { createEventsRouter } from './routes/events.js';
import { createVenuesRouter } from './routes/venues.js';
import { createRegistrationsRouter } from './routes/registrations.js';

function addCors(request, response, next, environment) {
  const origin = request.get('origin');
  const configuredOrigin = new URL(environment.WEB_ORIGIN).origin;
  if (origin && origin === configuredOrigin) {
    response.setHeader('Access-Control-Allow-Origin', configuredOrigin);
    response.setHeader('Access-Control-Allow-Credentials', 'true');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token, Idempotency-Key');
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    response.vary('Origin');
  }
  if (request.method === 'OPTIONS') {
    if (origin !== configuredOrigin) return next(new AuthError(403, 'ORIGIN_NOT_ALLOWED', 'Request origin is not allowed'));
    return response.status(204).end();
  }
  return next();
}

export function createApp({ databaseCheck = checkDatabase, authService, eventService, venueService, registrationService, environment = getEnvironment() } = {}) {
  const app = express();
  const service = authService ?? createAuthService({ db: () => getPrismaClient(), environment });
  const festivals = eventService ?? createEventService({ db: () => getPrismaClient() });
  const venues = venueService ?? createVenueService({ db: () => getPrismaClient() });
  const registrations = registrationService ?? createRegistrationService({ db: () => getPrismaClient() });
  app.locals.registrationService = registrations;

  app.disable('x-powered-by');
  app.use(helmet({ strictTransportSecurity: environment.NODE_ENV === 'production' ? undefined : false }));
  app.use(express.json({ limit: '32kb' }));
  app.use((request, _response, next) => {
    try {
      request.cookies = parseCookie(request.headers.cookie ?? '');
      return next();
    } catch {
      return next(new AuthError(400, 'INVALID_COOKIE', 'Request cookies are invalid'));
    }
  });
  app.use((request, response, next) => addCors(request, response, next, environment));
  app.use('/api/v1', createCsrfMiddleware(environment));

  app.get('/api/v1/health/live', (_request, response) => response.status(200).json({ status: 'ok' }));
  app.get('/api/v1/health/ready', async (_request, response) => {
    try {
      await databaseCheck();
      return response.status(200).json({ status: 'ready', checks: { database: 'ok' } });
    } catch {
      return response.status(503).json({ status: 'not_ready', checks: { database: 'unavailable' } });
    }
  });

  app.use('/api/v1/auth', createAuthRouter({ authService: service, environment }));
  app.use('/api/v1/users', createUsersRouter({ authService: service }));
  app.use('/api/v1', createEventsRouter({ authService: service, eventService: festivals }));
  app.use('/api/v1', createVenuesRouter({ authService: service, venueService: venues }));
  app.use('/api/v1', createRegistrationsRouter({ authService: service, registrationService: registrations }));

  app.use((_request, response) => response.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } }));
  app.use((error, _request, response, _next) => {
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500;
    if (status === 500) console.error('Unhandled request error');
    const body = {
      error: {
        code: status === 500 ? 'INTERNAL_SERVER_ERROR' : error.code ?? 'INVALID_REQUEST',
        message: status === 500 ? 'An unexpected error occurred' : error.message,
      },
    };
    if (status !== 500 && Array.isArray(error.details)) body.error.details = error.details;
    return response.status(status).json(body);
  });

  return app;
}
