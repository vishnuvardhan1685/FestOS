import argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createAuthService } from '@festos/core';
import { getPrismaClient } from '@festos/database';
import { getEnvironment } from '@festos/shared';
import { createApp } from '../../apps/api/src/app.js';

const enabled = Boolean(process.env.TEST_DATABASE_URL);
const secret = process.env.JWT_ACCESS_SECRET;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:5173';
const prisma = enabled ? getPrismaClient() : null;
const createdEmails = new Set();
const festivalIds = new Set();
function context() {
  const environment = { ...getEnvironment(), JWT_ACCESS_SECRET: secret, NODE_ENV: 'test', WEB_ORIGIN: origin };
  const authService = createAuthService({ db: prisma, environment });
  const app = createApp({ authService, environment, databaseCheck: async () => undefined });
  return { app, agent: request.agent(app) };
}
async function csrf(agent) { const r = await agent.get('/api/v1/auth/csrf'); expect(r.status).toBe(200); return r.body.data.csrfToken; }
function post(agent, token, path, body = {}) { return agent.post(`/api/v1${path}`).set('Origin', origin).set('X-CSRF-Token', token).send(body); }
async function register(ctx, email = `user-${randomUUID()}@iiits.in`) {
  const token = await csrf(ctx.agent); const password = 'correct-horse-campus-2026'; createdEmails.add(email.toLowerCase());
  const response = await post(ctx.agent, token, '/auth/register', { name: 'Test Student', email, password, collegeName: 'IIIT Sri City' });
  return { token, email: email.toLowerCase(), password, response };
}
async function adminUser(email = `admin-${randomUUID()}@iiits.in`) {
  const passwordHash = await argon2.hash('admin-password-campus-2026', { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  createdEmails.add(email);
  return prisma.user.create({ data: { email, name: 'Test Admin', passwordHash, collegeName: 'IIIT Sri City', role: 'ADMIN', studentType: 'INTERNAL' } });
}
async function festival(ctx) {
  const admin = await adminUser(); const adminAgent = request.agent(ctx.app); const token = await csrf(adminAgent); const login = await post(adminAgent, token, '/auth/login', { email: admin.email, password: 'admin-password-campus-2026' }); expect(login.status).toBe(200);
  const created = await post(adminAgent, token, '/festivals', { name: 'Test Festival', slug: `test-${randomUUID()}` }); expect(created.status).toBe(200); festivalIds.add(created.body.data.id);
  const edition = await post(adminAgent, token, '/editions', { festivalId: created.body.data.id, name: 'Test Edition', year: 2030, startAt: '2030-06-01T00:00:00.000Z', endAt: '2030-06-10T23:59:00.000Z' }); expect(edition.status).toBe(200);
  return { admin, token, adminAgent, editionId: edition.body.data.id };
}
const proposalBody = (venueTypeId) => ({ name: 'Campus Workshop', description: 'A hands-on workshop for students.', category: 'Workshop', startAt: '2030-06-03T09:00:00.000Z', endAt: '2030-06-03T11:00:00.000Z', registrationOpenAt: '2030-05-01T09:00:00.000Z', registrationCloseAt: '2030-06-02T09:00:00.000Z', registrationType: 'TEAM', bookingMode: 'CAPACITY', minTeamSize: 1, maxTeamSize: 5, eligibility: 'ALL', venueRequirements: [{ venueTypeId, maxQuantity: 1 }] });

describe.skipIf(!enabled)('FestOS auth and event integration against isolated PostgreSQL', () => {
  it('registers immediately with normalized email, Argon2id and immutable student classification', async () => {
    const ctx = context(); const created = await register(ctx, `Internal-${randomUUID()}@IIITS.IN`);
    expect(created.response.status).toBe(201); expect(created.response.body.data.user.studentType).toBe('INTERNAL'); expect(created.response.body.data.user.role).toBe('STUDENT');
    const stored = await prisma.user.findUnique({ where: { email: created.email } }); expect(stored.passwordHash.startsWith('$argon2id$')).toBe(true);
    const duplicate = await post(ctx.agent, created.token, '/auth/register', { name: 'Duplicate Person', email: created.email, password: created.password, collegeName: 'Different College' }); expect(duplicate.status).toBe(409);
    const tamper = await ctx.agent.patch('/api/v1/users/me').set('Origin', origin).set('X-CSRF-Token', created.token).send({ email: 'new@example.com', studentType: 'EXTERNAL' }); expect(tamper.status).toBe(422);
  });
  it('classifies exact internal and arbitrary external domains and permits immediate login', async () => {
    const ctx = context(); const a = await register(ctx, `x-${randomUUID()}@iiits.in.example.com`); expect(a.response.body.data.user.studentType).toBe('EXTERNAL');
    const login = await post(ctx.agent, a.token, '/auth/login', { email: a.email, password: a.password }); expect(login.status).toBe(200);
    const b = await register(ctx, `x-${randomUUID()}@fakeiiits.in`); expect(b.response.body.data.user.studentType).toBe('EXTERNAL');
  });
  it('rejects incorrect credentials, enforces CSRF and clears logout cookie', async () => {
    const ctx = context(); const a = await register(ctx);
    expect(a.response.headers['set-cookie'].some((cookie) => cookie.startsWith('access_token='))).toBe(true);
    expect(a.response.headers['set-cookie'].some((cookie) => cookie.startsWith('refresh_token='))).toBe(true);
    expect((await post(ctx.agent, a.token, '/auth/login', { email: a.email, password: 'wrong-password' })).status).toBe(401);
    expect((await ctx.agent.post('/api/v1/auth/logout').set('Origin', origin).send({})).status).toBe(403);
    const logout = await post(ctx.agent, a.token, '/auth/logout'); expect(logout.status).toBe(204);
    expect((await ctx.agent.get('/api/v1/users/me')).status).toBe(401);
  });
  it('refreshes access tokens for active accounts, rejects invalid tokens and clears both cookies on logout', async () => {
    const ctx = context(); const a = await register(ctx);
    const refreshed = await post(ctx.agent, a.token, '/auth/refresh');
    expect(refreshed.status).toBe(200);
    expect(refreshed.headers['set-cookie'].some((cookie) => cookie.startsWith('access_token='))).toBe(true);
    expect(refreshed.headers['set-cookie'].some((cookie) => cookie.startsWith('refresh_token='))).toBe(false);
    const invalid = await request(ctx.app).post('/api/v1/auth/refresh').set('Origin', origin).set('X-CSRF-Token', a.token).set('Cookie', `refresh_token=invalid; csrf_token=${a.token}`).send({});
    expect(invalid.status).toBe(401);
    const loggedOut = await post(ctx.agent, a.token, '/auth/logout');
    expect(loggedOut.headers['set-cookie'].some((cookie) => cookie.startsWith('access_token=;'))).toBe(true);
    expect(loggedOut.headers['set-cookie'].some((cookie) => cookie.startsWith('refresh_token=;'))).toBe(true);
  });
  it('does not refresh for inactive accounts', async () => {
    const ctx = context(); const a = await register(ctx);
    await prisma.user.update({ where: { email: a.email }, data: { isActive: false } });
    const refreshed = await post(ctx.agent, a.token, '/auth/refresh');
    expect(refreshed.status).toBe(401);
  });
  it('blocks external student proposals and unprivileged festival writes', async () => {
    const ctx = context(); const external = await register(ctx, `x-${randomUUID()}@example.net`); const f = await festival(ctx); const venue = await prisma.venueType.findFirst();
    const attempt = await post(ctx.agent, external.token, `/events?editionId=${f.editionId}`, proposalBody(venue.id)); expect(attempt.status).toBe(403);
    const student = await register(ctx); const denied = await post(ctx.agent, student.token, '/festivals', { name: 'Nope', slug: `nope-${randomUUID()}` }); expect(denied.status).toBe(403);
  });
  it('submits proposals, assigns internal organizers and keeps publication blocked', async () => {
    const ctx = context(); const { response: studentResponse, email } = await register(ctx); const f = await festival(ctx); const venue = await prisma.venueType.findFirst();
    const coworker = await register(ctx); const external = await register(ctx, `x-${randomUUID()}@example.net`);
    const studentCsrf = await csrf(ctx.agent);
    await post(ctx.agent, studentCsrf, '/auth/login', { email, password: 'correct-horse-campus-2026' });
    const submitted = await post(ctx.agent, studentCsrf, `/events?editionId=${f.editionId}`, proposalBody(venue.id)); expect(submitted.status).toBe(200);
    const eventId = submitted.body.data.id; const assigned = await post(ctx.agent, studentCsrf, `/events/${eventId}/organizers`, { email: coworker.email }); expect(assigned.status).toBe(200);
    expect((await post(ctx.agent, studentCsrf, `/events/${eventId}/organizers`, { email: coworker.email })).status).toBe(409);
    expect((await post(ctx.agent, studentCsrf, `/events/${eventId}/organizers`, { email: external.email })).status).toBe(422);
    const p = submitted.body.data.proposals[0]; const approval = await post(f.adminAgent, f.token, `/proposals/${p.id}/review`, { action: 'APPROVED' }); expect(approval.status).toBe(200);
    const current = await ctx.agent.get('/api/v1/events/mine'); expect(current.body.data[0].status).toBe('APPROVED'); expect(current.body.data[0].activeApprovedProposalId).toBe(p.id);
    const publish = await post(ctx.agent, studentCsrf, `/events/${eventId}/publish`); expect(publish.status).toBe(409); expect(publish.body.error.code).toBe('VENUE_CONFIRMATION_REQUIRED');
    expect(studentResponse.body.data.user.role).toBe('STUDENT'); expect(email.endsWith('@iiits.in')).toBe(true);
  });
  it('preserves active configuration when a later approved revision is reviewed', async () => {
    const ctx = context(); const student = await register(ctx); const f = await festival(ctx); const venue = await prisma.venueType.findFirst();
    const submitted = await post(ctx.agent, student.token, `/events?editionId=${f.editionId}`, proposalBody(venue.id)); const eventId = submitted.body.data.id; const p1 = submitted.body.data.proposals[0];
    await post(f.adminAgent, f.token, `/proposals/${p1.id}/review`, { action: 'APPROVED' });
    const revised = { ...proposalBody(venue.id), name: 'Revised Workshop' }; const r2 = await post(ctx.agent, student.token, `/events/${eventId}/proposals`, revised); expect(r2.status).toBe(200);
    const p2 = r2.body.data; const approved = await post(f.adminAgent, f.token, `/proposals/${p2.id}/review`, { action: 'APPROVED' }); expect(approved.status).toBe(200);
    const event = await prisma.event.findUnique({ where: { id: eventId } }); expect(event.activeApprovedProposalId).toBe(p1.id);
  });
  it('supports request changes and versioned resubmission, and validates team and date limits', async () => {
    const ctx = context(); const student = await register(ctx); const f = await festival(ctx); const venue = await prisma.venueType.findFirst();
    const invalid = { ...proposalBody(venue.id), maxTeamSize: 6 };
    expect((await post(ctx.agent, student.token, `/events?editionId=${f.editionId}`, invalid)).status).toBe(422);
    const initial = await post(ctx.agent, student.token, `/events?editionId=${f.editionId}`, proposalBody(venue.id)); expect(initial.status).toBe(200);
    const p1 = initial.body.data.proposals[0];
    const changes = await post(f.adminAgent, f.token, `/proposals/${p1.id}/review`, { action: 'CHANGES_REQUESTED', comment: 'Adjust the session title.' }); expect(changes.status).toBe(200);
    const p2 = await post(ctx.agent, student.token, `/events/${initial.body.data.id}/proposals`, { ...proposalBody(venue.id), name: 'Updated Workshop' }); expect(p2.status).toBe(200); expect(p2.body.data.version).toBe(2);
    const editionUpdate = await f.adminAgent.patch(`/api/v1/editions/${f.editionId}`).set('Origin', origin).set('X-CSRF-Token', f.token).send({ festivalId: (await prisma.festival.findFirst({ where: { id: { in: [...festivalIds] } } })).id, name: 'Too Short', year: 2030, startAt: '2030-06-05T00:00:00.000Z', endAt: '2030-06-06T00:00:00.000Z' });
    expect(editionUpdate.status).toBe(409);
  });
});

beforeAll(async () => {
  if (!enabled) return;
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (url.pathname !== '/festos_auth_test') throw new Error('Integration tests must use the isolated festos_auth_test database.');
  await prisma.$connect();
});
afterEach(async () => {
  if (!enabled) return;
  if (festivalIds.size) { const editions = await prisma.festivalEdition.findMany({ where: { festivalId: { in: [...festivalIds] } }, select: { id: true } }); await prisma.event.deleteMany({ where: { editionId: { in: editions.map((row) => row.id) } } }); await prisma.festival.deleteMany({ where: { id: { in: [...festivalIds] } } }); festivalIds.clear(); }
  if (createdEmails.size) { await prisma.user.deleteMany({ where: { email: { in: [...createdEmails] } } }); createdEmails.clear(); }
});
afterAll(async () => { if (enabled) await prisma.$disconnect(); });
