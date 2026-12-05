import { describe, expect, it } from 'vitest';
import { requireInternalStudent, requireRole, requireVerifiedEmail } from '../src/middleware/auth.js';

function runMiddleware(middleware, user) {
  const request = { user };
  let error;
  middleware(request, {}, (nextError) => { error = nextError; });
  return error;
}

describe('authorization middleware', () => {
  it('requires verified internal student status', () => {
    expect(runMiddleware(requireInternalStudent, { studentType: 'EXTERNAL', emailVerifiedAt: new Date() }).status).toBe(403);
    expect(runMiddleware(requireInternalStudent, { studentType: 'INTERNAL', emailVerifiedAt: null }).status).toBe(403);
    expect(runMiddleware(requireInternalStudent, { studentType: 'INTERNAL', emailVerifiedAt: new Date() })).toBeUndefined();
  });

  it('requires verified email and the specified role', () => {
    expect(runMiddleware(requireVerifiedEmail, { emailVerifiedAt: null }).code).toBe('EMAIL_NOT_VERIFIED');
    expect(runMiddleware(requireRole('ADMIN'), { role: 'STUDENT' }).code).toBe('FORBIDDEN');
    expect(runMiddleware(requireRole('ADMIN'), { role: 'ADMIN' })).toBeUndefined();
  });
});
