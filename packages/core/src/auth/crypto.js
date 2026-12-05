import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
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

export function createOpaqueToken() {
  return randomBytes(32).toString('base64url');
}

export function hashOpaqueToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function secretBytes(secret) {
  if (!secret || secret.length < 32) throw authConfigurationError();
  return encoder.encode(secret);
}

export async function createAccessToken({ userId, familyId, secret, now = new Date(), ttlSeconds = 900 }) {
  const issuedAt = Math.floor(now.getTime() / 1000);
  return new SignJWT({ sid: familyId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId)
    .setIssuer('festos')
    .setAudience('festos-api')
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + ttlSeconds)
    .sign(secretBytes(secret));
}

export async function verifyAccessToken(token, { secret, now = new Date() }) {
  const { payload } = await jwtVerify(token, secretBytes(secret), {
    issuer: 'festos',
    audience: 'festos-api',
    algorithms: ['HS256'],
    currentDate: now,
  });
  if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') {
    throw new Error('Invalid access token claims');
  }
  return { userId: payload.sub, familyId: payload.sid };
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
