import argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { authSchemas } from '@festos/shared';
import { AuthError, authConfigurationError } from './errors.js';
import {
  classifyStudentEmail,
  createAccessToken,
  createOpaqueToken,
  hashOpaqueToken,
  normalizeEmail,
  verifyAccessToken,
} from './crypto.js';

const PASSWORD_HASH_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};
const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DUMMY_PASSWORD_HASH = argon2.hash('festos-fixed-input-for-constant-time-login-check', PASSWORD_HASH_OPTIONS);

const publicUser = (user) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  role: user.role,
  studentType: user.studentType,
  collegeName: user.collegeName,
  emailVerifiedAt: user.emailVerifiedAt,
  createdAt: user.createdAt,
});

const invalidCredentials = () => new AuthError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');

function getDb(db) {
  return typeof db === 'function' ? db() : db;
}

function isUniqueViolation(error) {
  return error?.code === 'P2002';
}

export function createAuthService({ db, mailer, environment, clock = () => new Date() }) {
  const now = () => clock();

  function ensureAuthConfigured() {
    if (!environment.JWT_ACCESS_SECRET || environment.JWT_ACCESS_SECRET.length < 32) {
      throw authConfigurationError();
    }
  }

  async function mintAccessToken(userId, familyId) {
    ensureAuthConfigured();
    return createAccessToken({
      userId,
      familyId,
      secret: environment.JWT_ACCESS_SECRET,
      now: now(),
      ttlSeconds: ACCESS_TOKEN_TTL_SECONDS,
    });
  }

  async function createRefreshRecord(tx, { userId, familyId, rawToken }) {
    return tx.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: hashOpaqueToken(rawToken),
        expiresAt: new Date(now().getTime() + REFRESH_TOKEN_TTL_MS),
      },
    });
  }

  async function issueSession(user) {
    ensureAuthConfigured();
    const dbClient = getDb(db);
    const familyId = randomUUID();
    const refreshToken = createOpaqueToken();
    await dbClient.$transaction((tx) => createRefreshRecord(tx, { userId: user.id, familyId, rawToken: refreshToken }));
    return {
      user: publicUser(user),
      accessToken: await mintAccessToken(user.id, familyId),
      refreshToken,
    };
  }

  return {
    async register(input) {
      if (!mailer.isAvailable) throw new AuthError(503, 'EMAIL_DELIVERY_UNAVAILABLE', 'Email delivery is not configured on this server');
      const data = authSchemas.register.parse(input);
      const email = normalizeEmail(data.email);
      const passwordHash = await argon2.hash(data.password, PASSWORD_HASH_OPTIONS);
      const verificationToken = createOpaqueToken();
      const currentTime = now();
      const dbClient = getDb(db);
      let user;
      try {
        user = await dbClient.$transaction(async (tx) => {
          const createdUser = await tx.user.create({
            data: {
              name: data.name,
              email,
              passwordHash,
              role: 'STUDENT',
              studentType: null,
              collegeName: data.collegeName,
            },
          });
          await tx.emailVerificationToken.create({
            data: {
              userId: createdUser.id,
              tokenHash: hashOpaqueToken(verificationToken),
              expiresAt: new Date(currentTime.getTime() + EMAIL_VERIFICATION_TTL_MS),
            },
          });
          return createdUser;
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw new AuthError(409, 'EMAIL_ALREADY_REGISTERED', 'An account with this email already exists');
        throw error;
      }

      try {
        await mailer.send({
          to: email,
          subject: 'Verify your FestOS account',
          link: `/verify-email?token=${encodeURIComponent(verificationToken)}`,
        });
      } catch {
        throw new AuthError(503, 'EMAIL_DELIVERY_UNAVAILABLE', 'Your account was created, but verification email delivery is unavailable. Try resending it later.');
      }

      return {
        message: 'Account created. Check your email to verify it before signing in.',
        delivery: mailer.isDevelopmentMailbox ? 'development_mailbox' : 'email',
        user: publicUser(user),
      };
    },

    async verifyEmail(input) {
      const { token } = authSchemas.verifyEmail.parse(input);
      const tokenHash = hashOpaqueToken(token);
      const dbClient = getDb(db);
      const result = await dbClient.$transaction(async (tx) => {
        const record = await tx.emailVerificationToken.findUnique({ where: { tokenHash } });
        if (!record || record.usedAt) return { error: 'INVALID' };
        if (record.expiresAt <= now()) return { error: 'EXPIRED' };
        const used = await tx.emailVerificationToken.updateMany({
          where: { id: record.id, usedAt: null, expiresAt: { gt: now() } },
          data: { usedAt: now() },
        });
        if (used.count !== 1) return { error: 'INVALID' };
        const user = await tx.user.update({
          where: { id: record.userId },
          data: { emailVerifiedAt: now(), studentType: classifyStudentEmail((await tx.user.findUnique({ where: { id: record.userId }, select: { email: true } })).email) },
        });
        return { user: publicUser(user) };
      });
      if (result.error === 'EXPIRED') throw new AuthError(410, 'VERIFICATION_TOKEN_EXPIRED', 'This verification link has expired. Request a new one.');
      if (result.error) throw new AuthError(400, 'INVALID_VERIFICATION_TOKEN', 'This verification link is invalid or has already been used');
      return result.user;
    },

    async resendVerification(input) {
      if (!mailer.isAvailable) throw new AuthError(503, 'EMAIL_DELIVERY_UNAVAILABLE', 'Email delivery is not configured on this server');
      const { email: inputEmail } = authSchemas.email.parse(input);
      const email = normalizeEmail(inputEmail);
      const dbClient = getDb(db);
      const user = await dbClient.user.findUnique({ where: { email } });
      if (!user || user.emailVerifiedAt || !user.isActive) return { message: 'If this address needs verification, an email will be sent.' };

      const rawToken = createOpaqueToken();
      const currentTime = now();
      await dbClient.$transaction(async (tx) => {
        await tx.emailVerificationToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: currentTime } });
        await tx.emailVerificationToken.create({
          data: { userId: user.id, tokenHash: hashOpaqueToken(rawToken), expiresAt: new Date(currentTime.getTime() + EMAIL_VERIFICATION_TTL_MS) },
        });
      });
      try {
        await mailer.send({ to: email, subject: 'Verify your FestOS account', link: `/verify-email?token=${encodeURIComponent(rawToken)}` });
      } catch {
        throw new AuthError(503, 'EMAIL_DELIVERY_UNAVAILABLE', 'Email delivery is unavailable. Try again later.');
      }
      return { message: 'If this address needs verification, an email will be sent.' };
    },

    async login(input) {
      ensureAuthConfigured();
      const data = authSchemas.login.parse(input);
      const email = normalizeEmail(data.email);
      const user = await getDb(db).user.findUnique({ where: { email } });
      const hash = user?.passwordHash ?? await DUMMY_PASSWORD_HASH;
      const matches = await argon2.verify(hash, data.password).catch(() => false);
      if (!user || !user.isActive) throw invalidCredentials();
      if (!matches) throw invalidCredentials();
      if (!user.emailVerifiedAt || !user.studentType) {
        throw new AuthError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email before signing in');
      }
      return issueSession(user);
    },

    async refresh(rawToken) {
      ensureAuthConfigured();
      if (!rawToken) throw new AuthError(401, 'INVALID_REFRESH_TOKEN', 'Your session has expired. Sign in again.');
      const dbClient = getDb(db);
      const tokenHash = hashOpaqueToken(rawToken);
      const existing = await dbClient.refreshToken.findUnique({ where: { tokenHash }, include: { user: true } });
      if (!existing) throw new AuthError(401, 'INVALID_REFRESH_TOKEN', 'Your session has expired. Sign in again.');
      if (existing.revokedAt) {
        await dbClient.refreshToken.updateMany({ where: { familyId: existing.familyId, revokedAt: null }, data: { revokedAt: now() } });
        throw new AuthError(401, 'REFRESH_TOKEN_REPLAYED', 'This session could not be renewed. Sign in again.');
      }
      if (existing.expiresAt <= now() || !existing.user.isActive || !existing.user.emailVerifiedAt) {
        await dbClient.refreshToken.updateMany({ where: { familyId: existing.familyId, revokedAt: null }, data: { revokedAt: now() } });
        throw new AuthError(401, 'INVALID_REFRESH_TOKEN', 'Your session has expired. Sign in again.');
      }

      const nextRawToken = createOpaqueToken();
      const nextId = randomUUID();
      const rotated = await dbClient.$transaction(async (tx) => {
        await tx.refreshToken.create({
          data: {
            id: nextId,
            userId: existing.userId,
            familyId: existing.familyId,
            tokenHash: hashOpaqueToken(nextRawToken),
            expiresAt: new Date(now().getTime() + REFRESH_TOKEN_TTL_MS),
          },
        });
        const consumed = await tx.refreshToken.updateMany({
          where: { id: existing.id, revokedAt: null, expiresAt: { gt: now() } },
          data: { revokedAt: now(), replacedById: nextId },
        });
        if (consumed.count !== 1) {
          await tx.refreshToken.updateMany({ where: { familyId: existing.familyId, revokedAt: null }, data: { revokedAt: now() } });
          return false;
        }
        return true;
      });
      if (!rotated) throw new AuthError(401, 'REFRESH_TOKEN_REPLAYED', 'This session could not be renewed. Sign in again.');
      return {
        user: publicUser(existing.user),
        accessToken: await mintAccessToken(existing.userId, existing.familyId),
        refreshToken: nextRawToken,
      };
    },

    async logout({ refreshToken, accessToken }) {
      const dbClient = getDb(db);
      let familyId;
      if (refreshToken) {
        const record = await dbClient.refreshToken.findUnique({ where: { tokenHash: hashOpaqueToken(refreshToken) }, select: { familyId: true } });
        familyId = record?.familyId;
      }
      if (!familyId && accessToken) {
        try {
          const claims = await verifyAccessToken(accessToken, { secret: environment.JWT_ACCESS_SECRET, now: now() });
          familyId = claims.familyId;
        } catch { familyId = undefined; }
      }
      if (familyId) await dbClient.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: now() } });
    },

    async authenticate(accessToken) {
      ensureAuthConfigured();
      let claims;
      try {
        claims = await verifyAccessToken(accessToken, { secret: environment.JWT_ACCESS_SECRET, now: now() });
      } catch {
        throw new AuthError(401, 'INVALID_ACCESS_TOKEN', 'Sign in to continue');
      }
      const dbClient = getDb(db);
      const [user, activeSession] = await Promise.all([
        dbClient.user.findUnique({ where: { id: claims.userId } }),
        dbClient.refreshToken.findFirst({ where: { familyId: claims.familyId, revokedAt: null, expiresAt: { gt: now() } }, select: { id: true } }),
      ]);
      if (!user || !user.isActive || !activeSession) throw new AuthError(401, 'SESSION_REVOKED', 'Sign in to continue');
      return publicUser(user);
    },

    async updateProfile(userId, input) {
      const data = authSchemas.updateProfile.parse(input);
      const user = await getDb(db).user.update({ where: { id: userId }, data });
      return publicUser(user);
    },

    async forgotPassword(input) {
      if (!mailer.isAvailable) throw new AuthError(503, 'EMAIL_DELIVERY_UNAVAILABLE', 'Email delivery is not configured on this server');
      const { email: inputEmail } = authSchemas.email.parse(input);
      const email = normalizeEmail(inputEmail);
      const dbClient = getDb(db);
      const user = await dbClient.user.findUnique({ where: { email } });
      if (!user || !user.isActive || !user.emailVerifiedAt) {
        return { message: 'If an active verified account matches that address, reset instructions will be sent.' };
      }
      const rawToken = createOpaqueToken();
      const currentTime = now();
      await dbClient.$transaction(async (tx) => {
        await tx.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: currentTime } });
        await tx.passwordResetToken.create({
          data: { userId: user.id, tokenHash: hashOpaqueToken(rawToken), expiresAt: new Date(currentTime.getTime() + PASSWORD_RESET_TTL_MS) },
        });
      });
      try {
        await mailer.send({ to: email, subject: 'Reset your FestOS password', link: `/reset-password?token=${encodeURIComponent(rawToken)}` });
      } catch {
        throw new AuthError(503, 'EMAIL_DELIVERY_UNAVAILABLE', 'Email delivery is unavailable. Try again later.');
      }
      return { message: 'If an active verified account matches that address, reset instructions will be sent.' };
    },

    async resetPassword(input) {
      const { token, password } = authSchemas.resetPassword.parse(input);
      const tokenHash = hashOpaqueToken(token);
      const passwordHash = await argon2.hash(password, PASSWORD_HASH_OPTIONS);
      const dbClient = getDb(db);
      const result = await dbClient.$transaction(async (tx) => {
        const record = await tx.passwordResetToken.findUnique({ where: { tokenHash } });
        if (!record || record.usedAt) return { error: 'INVALID' };
        if (record.expiresAt <= now()) return { error: 'EXPIRED' };
        const used = await tx.passwordResetToken.updateMany({
          where: { id: record.id, usedAt: null, expiresAt: { gt: now() } },
          data: { usedAt: now() },
        });
        if (used.count !== 1) return { error: 'INVALID' };
        await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
        await tx.refreshToken.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: now() } });
        return { ok: true };
      });
      if (result.error === 'EXPIRED') throw new AuthError(410, 'PASSWORD_RESET_TOKEN_EXPIRED', 'This password reset link has expired. Request a new one.');
      if (result.error) throw new AuthError(400, 'INVALID_PASSWORD_RESET_TOKEN', 'This password reset link is invalid or has already been used');
      return { message: 'Password updated. Sign in with your new password.' };
    },
  };
}
