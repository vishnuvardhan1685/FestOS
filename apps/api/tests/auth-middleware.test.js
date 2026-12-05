import { describe, expect, it } from 'vitest';
import { requireInternalStudent, requireRole } from '../src/middleware/auth.js';

function run(middleware, user) { let error; middleware({ user }, {}, (value) => { error = value; }); return error; }
describe('authorization middleware', () => {
  it('allows only active internal accounts for internal actions', () => {
    expect(run(requireInternalStudent, { isActive: true, studentType: 'EXTERNAL' }).status).toBe(403);
    expect(run(requireInternalStudent, { isActive: false, studentType: 'INTERNAL' }).status).toBe(403);
    expect(run(requireInternalStudent, { isActive: true, role: 'ADMIN', studentType: 'INTERNAL' }).status).toBe(403);
    expect(run(requireInternalStudent, { isActive: true, role: 'STUDENT', studentType: 'INTERNAL' })).toBeUndefined();
  });
  it('checks the requested role', () => {
    expect(run(requireRole('ADMIN'), { role: 'STUDENT' }).code).toBe('FORBIDDEN');
    expect(run(requireRole('ADMIN'), { role: 'ADMIN' })).toBeUndefined();
  });
});
