import { PrismaClient } from './generated/prisma/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { getEnvironment } from '@festos/shared';

let prisma;

export function getPrismaClient() {
  const { DATABASE_URL } = getEnvironment();
  if (!DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  prisma ??= new PrismaClient({ adapter: new PrismaPg({ connectionString: DATABASE_URL }) });
  return prisma;
}

export async function checkDatabase() {
  await getPrismaClient().$queryRaw`SELECT 1`;
}
