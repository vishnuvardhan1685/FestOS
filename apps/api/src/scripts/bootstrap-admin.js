import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { getPrismaClient } from '@festos/database';

const prisma = getPrismaClient();
const terminal = readline.createInterface({ input: stdin, output: stdout });

try {
  const email = (await terminal.question('Email of the verified account to make the first FestOS admin: ')).trim().toLowerCase();
  if (!email) throw new Error('An email address is required.');

  const promoted = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(744210061)`;
    const existingAdmin = await tx.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } });
    if (existingAdmin) throw new Error('An admin account already exists; first-admin bootstrap is closed.');

    const user = await tx.user.findUnique({ where: { email }, select: { id: true, email: true, emailVerifiedAt: true, isActive: true } });
    if (!user || !user.emailVerifiedAt || !user.isActive) {
      throw new Error('The account must exist, be active, and have a verified email before promotion.');
    }

    await tx.user.update({ where: { id: user.id }, data: { role: 'ADMIN' } });
    return user.email;
  });
  console.log(`First admin account provisioned for ${promoted}.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  terminal.close();
  await prisma.$disconnect();
}
