import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createAuthService, hashOpaqueToken, verifyAccessToken } from '@festos/core';
import { getPrismaClient } from '@festos/database';
import { getEnvironment } from '@festos/shared';
import { createApp } from '../../apps/api/src/app.js';

const enabled = Boolean(process.env.TEST_DATABASE_URL);
const secret = process.env.JWT_ACCESS_SECRET;
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? 'http://localhost:5173';
const prisma = getPrismaClient();
const createdEmails = new Set();

function makeContext({ clock } = {}) {
  const mailbox = [];
  const mailer = {
    isAvailable: true,
    isDevelopmentMailbox: true,
    async send(message) { mailbox.push({ ...message, link: new URL(message.link, WEB_ORIGIN).toString() }); },
    takeMessages(email) {
      const matching = mailbox.filter((message) => message.to === email.toLowerCase());
      for (let index = mailbox.length - 1; index >= 0; index -= 1) {
        if (mailbox[index].to === email.toLowerCase()) mailbox.splice(index, 1);
      }
      return matching;
    },
    messages: mailbox,
  };
  const environment = { ...getEnvironment(), JWT_ACCESS_SECRET: secret, NODE_ENV: 'test', WEB_ORIGIN };
  const authService = createAuthService({ db: prisma, mailer, environment, ...(clock ? { clock } : {}) });
  const app = createApp({ authService, mailer, environment, databaseCheck: async () => undefined });
  return { app, authService, mailer, agent: request.agent(app) };
}

async function getCsrf(agent) {
  const response = await agent.get('/api/v1/auth/csrf');
  expect(response.status).toBe(200);
  return response.body.data.csrfToken;
}

function postWithCsrf(agent, csrf, path, body = {}) {
  return agent.post(`/api/v1${path}`)
    .set('Origin', WEB_ORIGIN)
    .set('X-CSRF-Token', csrf)
    .send(body);
}

function tokenFrom(message) {
  return new URL(message.link).searchParams.get('token');
}

function cookieValue(response, name) {
  const cookie = response.headers['set-cookie']?.find((value) => value.startsWith(`${name}=`));
  return cookie?.split(';', 1)[0].slice(name.length + 1);
}

async function register(context, { email = `student-${randomUUID()}@iiits.in`, password = 'correct-horse-campus-2026', collegeName = 'IIIT Sri City' } = {}) {
  createdEmails.add(email.toLowerCase());
  const csrf = await getCsrf(context.agent);
  const response = await postWithCsrf(context.agent, csrf, '/auth/register', {
    name: 'FestOS Student', email, password, collegeName,
  });
  return { response, csrf, email, password };
}

async function registerAndVerify(context, options) {
  const created = await register(context, options);
  expect(created.response.status).toBe(201);
  const message = context.mailer.messages.find((entry) => entry.to === created.email.toLowerCase());
  const verifyResponse = await postWithCsrf(context.agent, created.csrf, '/auth/verify-email', { token: tokenFrom(message) });
  expect(verifyResponse.status).toBe(200);
  return { ...created, user: verifyResponse.body.data.user };
}

describe.skipIf(!enabled)('authentication API with isolated PostgreSQL', () => {
  it('registers students, hashes passwords, rejects duplicate emails, and classifies only after verification', async () => {
    const context = makeContext();
    const email = `Internal-${randomUUID()}@IIITS.IN`;
    const created = await register(context, { email });
    expect(created.response.status).toBe(201);
    expect(created.response.body.data.user.role).toBe('STUDENT');
    expect(created.response.body.data.user.studentType).toBeNull();
    const stored = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    expect(stored.passwordHash).not.toBe(created.password);
    expect(stored.passwordHash.startsWith('$argon2id$')).toBe(true);
    const initialMail = context.mailer.messages.find((entry) => entry.to === email.toLowerCase());
    const rawVerificationToken = tokenFrom(initialMail);
    const storedVerificationToken = await prisma.emailVerificationToken.findUnique({ where: { tokenHash: hashOpaqueToken(rawVerificationToken) } });
    expect(storedVerificationToken).not.toBeNull();
    expect(storedVerificationToken.tokenHash).not.toBe(rawVerificationToken);

    const duplicate = await postWithCsrf(context.agent, created.csrf, '/auth/register', {
      name: 'Second Student', email, password: created.password, collegeName: 'Other College',
    });
    expect(duplicate.status).toBe(409);

    const message = context.mailer.messages.find((entry) => entry.to === email.toLowerCase());
    const verified = await postWithCsrf(context.agent, created.csrf, '/auth/verify-email', { token: tokenFrom(message) });
    expect(verified.status).toBe(200);
    expect(verified.body.data.user.studentType).toBe('INTERNAL');
    expect(verified.body.data.user.role).toBe('STUDENT');
    const reused = await postWithCsrf(context.agent, created.csrf, '/auth/verify-email', { token: tokenFrom(message) });
    expect(reused.status).toBe(400);
  });

  it('classifies verified non-IIITS addresses as external', async () => {
    const context = makeContext();
    const created = await registerAndVerify(context, { email: `student-${randomUUID()}@sub.iiits.in` });
    expect(created.user.studentType).toBe('EXTERNAL');
  });

  it('rejects invalid, expired, and reused email verification tokens', async () => {
    let currentTime = new Date('2026-12-06T06:00:00.000Z');
    const context = makeContext({ clock: () => currentTime });
    const created = await register(context);
    const invalid = await postWithCsrf(context.agent, created.csrf, '/auth/verify-email', { token: 'x'.repeat(40) });
    expect(invalid.status).toBe(400);

    const message = context.mailer.messages.find((entry) => entry.to === created.email.toLowerCase());
    const token = tokenFrom(message);
    currentTime = new Date(currentTime.getTime() + 25 * 60 * 60 * 1000);
    const expired = await postWithCsrf(context.agent, created.csrf, '/auth/verify-email', { token });
    expect(expired.status).toBe(410);
    expect(expired.body.error.code).toBe('VERIFICATION_TOKEN_EXPIRED');
  });

  it('resends verification with a new token and invalidates the previous link', async () => {
    const context = makeContext();
    const created = await register(context);
    const firstMail = context.mailer.messages[0];
    const resent = await postWithCsrf(context.agent, created.csrf, '/auth/resend-verification', { email: created.email });
    expect(resent.status).toBe(200);
    const secondMail = context.mailer.messages[1];
    expect(tokenFrom(secondMail)).not.toBe(tokenFrom(firstMail));
    const stale = await postWithCsrf(context.agent, created.csrf, '/auth/verify-email', { token: tokenFrom(firstMail) });
    expect(stale.status).toBe(400);
    const current = await postWithCsrf(context.agent, created.csrf, '/auth/verify-email', { token: tokenFrom(secondMail) });
    expect(current.status).toBe(200);
  });

  it('requires verification for login, rejects incorrect credentials, and verifies JWTs', async () => {
    const context = makeContext();
    const created = await register(context);
    const wrong = await postWithCsrf(context.agent, created.csrf, '/auth/login', { email: created.email, password: 'incorrect-password-2026' });
    expect(wrong.status).toBe(401);
    const unverified = await postWithCsrf(context.agent, created.csrf, '/auth/login', { email: created.email, password: created.password });
    expect(unverified.status).toBe(403);

    const message = context.mailer.messages.find((entry) => entry.to === created.email.toLowerCase());
    await postWithCsrf(context.agent, created.csrf, '/auth/verify-email', { token: tokenFrom(message) });
    const loggedIn = await postWithCsrf(context.agent, created.csrf, '/auth/login', { email: created.email, password: created.password });
    expect(loggedIn.status).toBe(200);
    expect(loggedIn.body.data.user.role).toBe('STUDENT');
    const accessToken = cookieValue(loggedIn, 'access_token');
    await expect(verifyAccessToken(accessToken, { secret })).resolves.toHaveProperty('userId', loggedIn.body.data.user.id);
    expect(loggedIn.headers['set-cookie'].some((cookie) => cookie.startsWith('refresh_token=') && /HttpOnly/i.test(cookie))).toBe(true);
  });

  it('requires a valid CSRF token and updates the authenticated profile', async () => {
    const context = makeContext();
    const created = await registerAndVerify(context);
    const denied = await context.agent.patch('/api/v1/users/me').set('Origin', WEB_ORIGIN).send({ name: 'Updated Student' });
    expect(denied.status).toBe(403);
    const wrongOrigin = await context.agent.patch('/api/v1/users/me').set('Origin', 'https://attacker.example').set('X-CSRF-Token', created.csrf).send({ name: 'Updated Student' });
    expect(wrongOrigin.status).toBe(403);

    const login = await postWithCsrf(context.agent, created.csrf, '/auth/login', { email: created.email, password: created.password });
    expect(login.status).toBe(200);
    const patch = await context.agent.patch('/api/v1/users/me').set('Origin', WEB_ORIGIN).set('X-CSRF-Token', created.csrf).send({ name: 'New Campus Name' });
    expect(patch.status).toBe(200);
    expect(patch.body.data.user.name).toBe('New Campus Name');
    const forbiddenField = await context.agent.patch('/api/v1/users/me').set('Origin', WEB_ORIGIN).set('X-CSRF-Token', created.csrf).send({ role: 'ADMIN' });
    expect(forbiddenField.status).toBe(422);
  });

  it('rotates refresh tokens, detects replay, and revokes the session family', async () => {
    const context = makeContext();
    const created = await registerAndVerify(context);
    const login = await postWithCsrf(context.agent, created.csrf, '/auth/login', { email: created.email, password: created.password });
    const oldRefresh = cookieValue(login, 'refresh_token');
    const storedOld = await prisma.refreshToken.findUnique({ where: { tokenHash: (await import('@festos/core')).hashOpaqueToken(oldRefresh) } });
    expect(storedOld).not.toBeNull();
    expect(storedOld.tokenHash).not.toBe(oldRefresh);

    const rotated = await postWithCsrf(context.agent, created.csrf, '/auth/refresh');
    expect(rotated.status).toBe(200);
    const nextRefresh = cookieValue(rotated, 'refresh_token');
    expect(nextRefresh).toBeTruthy();
    expect(nextRefresh).not.toBe(oldRefresh);

    const replay = await request(context.app).post('/api/v1/auth/refresh')
      .set('Origin', WEB_ORIGIN)
      .set('X-CSRF-Token', created.csrf)
      .set('Cookie', `refresh_token=${oldRefresh}; csrf_token=${created.csrf}`)
      .send({});
    expect(replay.status).toBe(401);
    const current = await context.agent.get('/api/v1/users/me');
    expect(current.status).toBe(401);
  });

  it('logs out and rejects the revoked session', async () => {
    const context = makeContext();
    const created = await registerAndVerify(context);
    await postWithCsrf(context.agent, created.csrf, '/auth/login', { email: created.email, password: created.password });
    const logout = await postWithCsrf(context.agent, created.csrf, '/auth/logout');
    expect(logout.status).toBe(204);
    expect((await context.agent.get('/api/v1/users/me')).status).toBe(401);
  });

  it('keeps password-reset responses generic and revokes existing sessions', async () => {
    const context = makeContext();
    const created = await registerAndVerify(context);
    await postWithCsrf(context.agent, created.csrf, '/auth/login', { email: created.email, password: created.password });
    const known = await postWithCsrf(context.agent, created.csrf, '/auth/forgot-password', { email: created.email });
    const unknown = await postWithCsrf(context.agent, created.csrf, '/auth/forgot-password', { email: `missing-${randomUUID()}@example.net` });
    expect(known.body).toEqual(unknown.body);

    const resetMail = context.mailer.messages.find((entry) => entry.subject.includes('Reset your'));
    const reset = await postWithCsrf(context.agent, created.csrf, '/auth/reset-password', {
      token: tokenFrom(resetMail), password: 'brand-new-password-2026',
    });
    expect(reset.status).toBe(200);
    const reusedToken = await postWithCsrf(context.agent, created.csrf, '/auth/reset-password', {
      token: tokenFrom(resetMail), password: 'another-new-password-2026',
    });
    expect(reusedToken.status).toBe(400);
    expect((await context.agent.get('/api/v1/users/me')).status).toBe(401);
    const oldPassword = await postWithCsrf(context.agent, created.csrf, '/auth/login', { email: created.email, password: created.password });
    expect(oldPassword.status).toBe(401);
    const newPassword = await postWithCsrf(context.agent, created.csrf, '/auth/login', { email: created.email, password: 'brand-new-password-2026' });
    expect(newPassword.status).toBe(200);
  });
});

beforeAll(async () => {
  if (!enabled) return;
  if (!process.env.DATABASE_URL || !process.env.DATABASE_URL.includes('festos_auth_test')) {
    throw new Error('Authentication integration tests must use the dedicated festos_auth_test database.');
  }
  await prisma.$connect();
});

afterEach(async () => {
  if (enabled && createdEmails.size) {
    await prisma.user.deleteMany({ where: { email: { in: [...createdEmails] } } });
    createdEmails.clear();
  }
});

afterAll(async () => {
  if (enabled) await prisma.$disconnect();
});
