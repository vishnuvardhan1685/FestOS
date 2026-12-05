import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';

describe('health endpoints', () => {
  it('reports liveness without requiring dependencies', async () => {
    const app = createApp({ databaseCheck: vi.fn() });
    const response = await request(app).get('/api/v1/health/live');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  it('reports readiness when the database check succeeds', async () => {
    const app = createApp({ databaseCheck: vi.fn().mockResolvedValue(undefined) });
    const response = await request(app).get('/api/v1/health/ready');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ready', checks: { database: 'ok' } });
  });

  it('returns a generic 503 when the database check fails', async () => {
    const app = createApp({ databaseCheck: vi.fn().mockRejectedValue(new Error('private connection details')) });
    const response = await request(app).get('/api/v1/health/ready');

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ status: 'not_ready', checks: { database: 'unavailable' } });
    expect(JSON.stringify(response.body)).not.toContain('private connection details');
  });
});
