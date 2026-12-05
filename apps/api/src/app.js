import express from 'express';
import { checkDatabase } from '@festos/database';
import { getEnvironment } from '@festos/shared';

export function createApp({ databaseCheck = checkDatabase } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/v1/health/live', (_request, response) => {
    response.status(200).json({ status: 'ok' });
  });

  app.get('/api/v1/health/ready', async (_request, response) => {
    try {
      await databaseCheck();
      return response.status(200).json({ status: 'ready', checks: { database: 'ok' } });
    } catch {
      return response.status(503).json({ status: 'not_ready', checks: { database: 'unavailable' } });
    }
  });

  app.use((_request, response) => {
    response.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });

  app.use((error, _request, response, _next) => {
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500
      ? error.status
      : 500;
    if (status === 500) console.error('Unhandled request error');
    response.status(status).json({
      error: {
        code: status === 500 ? 'INTERNAL_SERVER_ERROR' : 'INVALID_REQUEST',
        message: status === 500 ? 'An unexpected error occurred' : error.message,
      },
    });
  });

  getEnvironment();
  return app;
}
