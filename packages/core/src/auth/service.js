import argon2 from 'argon2';
import { authSchemas } from '@festos/shared';
import { AuthError, authConfigurationError } from './errors.js';
import { classifyStudentEmail, createAccessToken, createRefreshToken, normalizeEmail, verifyAccessToken, verifyRefreshToken } from './crypto.js';

const HASH_OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 };
const DUMMY_HASH = argon2.hash('festos-constant-time-dummy-password', HASH_OPTIONS);
const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, studentType: u.studentType, collegeName: u.collegeName, isActive: u.isActive, createdAt: u.createdAt });
const invalidCredentials = () => new AuthError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
const dbFor = (db) => typeof db === 'function' ? db() : db;

export function createAuthService({ db, environment, clock = () => new Date() }) {
  const now = () => clock();
  function ensureConfigured() {
    if (!environment.JWT_ACCESS_SECRET || environment.JWT_ACCESS_SECRET.length < 32 || !environment.JWT_REFRESH_SECRET || environment.JWT_REFRESH_SECRET.length < 32) throw authConfigurationError();
  }
  async function session(user) {
    ensureConfigured();
    const instant = now();
    return {
      user: publicUser(user),
      accessToken: await createAccessToken({ userId: user.id, secret: environment.JWT_ACCESS_SECRET, now: instant, ttlSeconds: environment.JWT_ACCESS_TTL_SECONDS ?? 900 }),
      refreshToken: await createRefreshToken({ userId: user.id, secret: environment.JWT_REFRESH_SECRET, now: instant, ttlSeconds: environment.JWT_REFRESH_TTL_SECONDS ?? 604800 }),
    };
  }
  return {
    async register(input) {
      ensureConfigured();
      const data = authSchemas.register.parse(input);
      const email = normalizeEmail(data.email);
      const passwordHash = await argon2.hash(data.password, HASH_OPTIONS);
      let user;
      try {
        user = await dbFor(db).user.create({ data: { name: data.name, email, passwordHash, studentType: classifyStudentEmail(email), collegeName: data.collegeName } });
      } catch (error) {
        if (error?.code === 'P2002') throw new AuthError(409, 'EMAIL_ALREADY_REGISTERED', 'An account with this email already exists');
        throw error;
      }
      return session(user);
    },
    async login(input) {
      ensureConfigured();
      const data = authSchemas.login.parse(input);
      const user = await dbFor(db).user.findUnique({ where: { email: normalizeEmail(data.email) } });
      const matches = await argon2.verify(user?.passwordHash ?? await DUMMY_HASH, data.password).catch(() => false);
      if (!user || !user.isActive || !matches) throw invalidCredentials();
      return session(user);
    },
    async refresh(rawToken) {
      ensureConfigured();
      if (!rawToken) throw new AuthError(401, 'INVALID_REFRESH_TOKEN', 'Sign in again to continue');
      let claims;
      try { claims = await verifyRefreshToken(rawToken, { secret: environment.JWT_REFRESH_SECRET, now: now() }); }
      catch { throw new AuthError(401, 'INVALID_REFRESH_TOKEN', 'Sign in again to continue'); }
      const user = await dbFor(db).user.findUnique({ where: { id: claims.userId } });
      if (!user || !user.isActive) throw new AuthError(401, 'INVALID_REFRESH_TOKEN', 'Sign in again to continue');
      return { user: publicUser(user), accessToken: await createAccessToken({ userId: user.id, secret: environment.JWT_ACCESS_SECRET, now: now(), ttlSeconds: environment.JWT_ACCESS_TTL_SECONDS ?? 900 }) };
    },
    async logout() { return undefined; },
    async authenticate(token) {
      ensureConfigured();
      let claims;
      try { claims = await verifyAccessToken(token, { secret: environment.JWT_ACCESS_SECRET, now: now() }); }
      catch { throw new AuthError(401, 'INVALID_ACCESS_TOKEN', 'Sign in to continue'); }
      const user = await dbFor(db).user.findUnique({ where: { id: claims.userId } });
      if (!user || !user.isActive) throw new AuthError(401, 'SESSION_REVOKED', 'Sign in to continue');
      return publicUser(user);
    },
    async updateProfile(userId, input) {
      const data = authSchemas.updateProfile.parse(input);
      const user = await dbFor(db).user.update({ where: { id: userId }, data });
      return publicUser(user);
    },
  };
}
