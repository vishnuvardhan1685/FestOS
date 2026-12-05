import { describe, expect, it } from 'vitest';
import { classifyStudentEmail, createAccessToken, createRefreshToken, createCsrfToken, verifyAccessToken, verifyRefreshToken, verifyCsrfToken } from '@festos/core';

const secret = 'unit-test-secret-with-at-least-thirty-two-characters';
describe('authentication primitives', () => {
  it('classifies the exact normalized IIIT domain as internal', () => {
    expect(classifyStudentEmail('Student@IIITS.IN')).toBe('INTERNAL');
    expect(classifyStudentEmail('student@iiits.in.example.com')).toBe('EXTERNAL');
    expect(classifyStudentEmail('student@fakeiiits.in')).toBe('EXTERNAL');
    expect(classifyStudentEmail('student@gmail.com')).toBe('EXTERNAL');
  });
  it('signs and verifies expiring JWTs and rejects tampering', async () => {
    const token = await createAccessToken({ userId: 'user-1', secret });
    await expect(verifyAccessToken(token, { secret })).resolves.toEqual({ userId: 'user-1' });
    await expect(verifyAccessToken(`${token}x`, { secret })).rejects.toThrow();
    const shortLived = await createAccessToken({ userId: 'user-1', secret, now: new Date('2026-01-01T00:00:00Z'), ttlSeconds: 60 });
    await expect(verifyAccessToken(shortLived, { secret, now: new Date('2026-01-01T00:02:00Z') })).rejects.toThrow();
  });
  it('keeps access and refresh JWT types and signing secrets separate', async () => {
    const access = await createAccessToken({ userId: 'user-1', secret });
    const refreshSecret = 'a-separate-unit-test-refresh-secret-value';
    const refresh = await createRefreshToken({ userId: 'user-1', secret: refreshSecret });
    await expect(verifyRefreshToken(refresh, { secret: refreshSecret })).resolves.toEqual({ userId: 'user-1' });
    await expect(verifyAccessToken(refresh, { secret: refreshSecret })).rejects.toThrow();
    await expect(verifyRefreshToken(access, { secret: refreshSecret })).rejects.toThrow();
    await expect(verifyRefreshToken(refresh, { secret })).rejects.toThrow();
  });
  it('authenticates signed CSRF values', () => {
    const token = createCsrfToken(secret);
    expect(verifyCsrfToken(token, secret)).toBe(true);
    expect(verifyCsrfToken(`${token}x`, secret)).toBe(false);
    expect(verifyCsrfToken(token, 'different-secret-that-is-long-enough-123')).toBe(false);
  });
});
