import { describe, expect, it } from 'vitest';
import { classifyStudentEmail, createAccessToken, createCsrfToken, verifyAccessToken, verifyCsrfToken } from '@festos/core';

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
  });
  it('authenticates signed CSRF values', () => {
    const token = createCsrfToken(secret);
    expect(verifyCsrfToken(token, secret)).toBe(true);
    expect(verifyCsrfToken(`${token}x`, secret)).toBe(false);
    expect(verifyCsrfToken(token, 'different-secret-that-is-long-enough-123')).toBe(false);
  });
});
