import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { INTERNAL_STUDENT_EMAIL_DOMAIN } from '@festos/shared';
import { authConfigurationError } from './errors.js';

const encoder = new TextEncoder();

export function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

export function classifyStudentEmail(email) {
  const normalized = normalizeEmail(email);
  const at = normalized.lastIndexOf('@');
  return at > 0 && normalized.slice(at + 1) === INTERNAL_STUDENT_EMAIL_DOMAIN ? 'INTERNAL' : 'EXTERNAL';
}

function secretBytes(secret) {
  if (!secret || secret.length < 32) throw authConfigurationError();
  return encoder.encode(secret);
}

async function createToken({ userId, secret, now, ttlSeconds, tokenUse, audience }) {
  const issuedAt = Math.floor(now.getTime() / 1000);
  return new SignJWT({ token_use: tokenUse })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId)
    .setIssuer('festos')
    .setAudience(audience)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + ttlSeconds)
    .sign(secretBytes(secret));
}

export function createAccessToken({ userId, secret, now = new Date(), ttlSeconds = 900 }) {
  return createToken({ userId, secret, now, ttlSeconds, tokenUse: 'access', audience: 'festos-api-access' });
}

export function createRefreshToken({ userId, secret, now = new Date(), ttlSeconds = 604800 }) {
  return createToken({ userId, secret, now, ttlSeconds, tokenUse: 'refresh', audience: 'festos-api-refresh' });
}

async function verifyToken(token, { secret, now, tokenUse, audience }) {
  const { payload } = await jwtVerify(token, secretBytes(secret), {
    issuer: 'festos',
    audience,
    algorithms: ['HS256'],
    currentDate: now,
  });
  if (typeof payload.sub !== 'string' || payload.token_use !== tokenUse) {
    throw new Error('Invalid access token claims');
  }
  return { userId: payload.sub };
}

export function verifyAccessToken(token, { secret, now = new Date() }) {
  return verifyToken(token, { secret, now, tokenUse: 'access', audience: 'festos-api-access' });
}

export function verifyRefreshToken(token, { secret, now = new Date() }) {
  return verifyToken(token, { secret, now, tokenUse: 'refresh', audience: 'festos-api-refresh' });
}

export function createCsrfToken(secret) {
  const nonce = randomBytes(32).toString('base64url');
  const signature = createHmac('sha256', secretBytes(secret)).update(nonce).digest('base64url');
  return `${nonce}.${signature}`;
}

export function verifyCsrfToken(token, secret) {
  if (typeof token !== 'string') return false;
  const [nonce, signature, extra] = token.split('.');
  if (!nonce || !signature || extra) return false;
  const expected = createHmac('sha256', secretBytes(secret)).update(nonce).digest();
  let received;
  try {
    received = Buffer.from(signature, 'base64url');
  } catch {
    return false;
  }
  return received.length === expected.length && timingSafeEqual(received, expected);
}
