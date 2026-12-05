import { describe, expect, it } from 'vitest';
import {
  classifyStudentEmail,
  createAccessToken,
  createCsrfToken,
  createDevelopmentMailer,
  hashOpaqueToken,
  verifyAccessToken,
  verifyCsrfToken,
} from '@festos/core';

const secret = 'unit-test-secret-with-at-least-thirty-two-characters';

describe('authentication primitives', () => {
  it('classifies only the exact IIIT Sri City email domain as internal', () => {
    expect(classifyStudentEmail('  Student@IIITS.IN ')).toBe('INTERNAL');
    expect(classifyStudentEmail('student@sub.iiits.in')).toBe('EXTERNAL');
    expect(classifyStudentEmail('student@not-iiits.in')).toBe('EXTERNAL');
    expect(classifyStudentEmail('student@iiits.in.attacker.example')).toBe('EXTERNAL');
  });

  it('signs and verifies short-lived access JWTs and rejects tampering', async () => {
    const token = await createAccessToken({ userId: 'user-1', familyId: 'family-1', secret });
    await expect(verifyAccessToken(token, { secret })).resolves.toEqual({ userId: 'user-1', familyId: 'family-1' });
    await expect(verifyAccessToken(`${token}x`, { secret })).rejects.toThrow();
  });

  it('hashes opaque tokens and authenticates signed CSRF values', () => {
    const csrfToken = createCsrfToken(secret);
    expect(hashOpaqueToken('opaque-token')).not.toBe('opaque-token');
    expect(verifyCsrfToken(csrfToken, secret)).toBe(true);
    expect(verifyCsrfToken(`${csrfToken}x`, secret)).toBe(false);
    expect(verifyCsrfToken(csrfToken, 'a-different-secret-that-is-long-enough')).toBe(false);
  });

  it('does not claim production email was delivered without a provider', async () => {
    const mailer = createDevelopmentMailer({ nodeEnv: 'production', appOrigin: 'https://festos.example' });
    expect(mailer.isAvailable).toBe(false);
    await expect(mailer.send({ to: 'student@example.net', subject: 'Verify', link: '/verify-email?token=secret' })).rejects.toMatchObject({ code: 'EMAIL_DELIVERY_NOT_CONFIGURED' });
  });

  it('delivers development email links once through the local mailbox', async () => {
    const mailer = createDevelopmentMailer({ nodeEnv: 'development', appOrigin: 'http://localhost:5173' });
    await mailer.send({ to: 'student@example.net', subject: 'Verify', link: '/verify-email?token=one-time-token' });
    const [message] = mailer.takeMessages('STUDENT@example.net');
    expect(message.link).toContain('/verify-email?token=one-time-token');
    expect(mailer.takeMessages('student@example.net')).toEqual([]);
  });
});
