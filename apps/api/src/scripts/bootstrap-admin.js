import argon2 from 'argon2';
import { getPrismaClient } from '@festos/database';
import { normalizeEmail, classifyStudentEmail } from '@festos/core';
import { authSchemas } from '@festos/shared';

const db = getPrismaClient();
const email = normalizeEmail(authSchemas.email.parse({ email: process.env.FESTOS_ADMIN_EMAIL ?? '' }).email);
const name = (process.env.FESTOS_ADMIN_NAME ?? '').trim();
const collegeName = (process.env.FESTOS_ADMIN_COLLEGE ?? '').trim();
const password = process.env.FESTOS_ADMIN_PASSWORD ?? '';
try {
  const existing = await db.user.findUnique({ where: { email } });
  const registration = existing ? null : authSchemas.register.parse({ name, email, collegeName, password });
  const passwordHash = existing ? undefined : await argon2.hash(registration.password, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  const user = existing
    ? await db.user.update({ where: { email }, data: { role: 'ADMIN', isActive: true } })
    : await db.user.create({ data: { email: registration.email.toLowerCase(), name: registration.name, collegeName: registration.collegeName, passwordHash, studentType: classifyStudentEmail(email), role: 'ADMIN' } });
  console.log(`Admin provisioned for ${user.email}.`);
} catch (error) { console.error(error?.name === 'ZodError' ? 'Admin settings are invalid; verify the email and required account fields.' : error.message); process.exitCode = 1; }
finally { await db.$disconnect(); }
