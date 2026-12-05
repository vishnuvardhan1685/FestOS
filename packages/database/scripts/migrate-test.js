import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config({ path: '../../.env' });

function databaseIdentity(connectionString) {
  const url = new URL(connectionString);
  return url.pathname.replace(/^\//, '').split('/')[0].toLowerCase();
}

const testUrl = process.env.TEST_DATABASE_URL;
const developmentUrl = process.env.DATABASE_URL;
if (!testUrl) {
  console.error('TEST_DATABASE_URL is required; refusing to run migrations.');
  process.exit(1);
}

let testDatabaseName;
try {
  const parsed = new URL(testUrl);
  testDatabaseName = parsed.pathname.replace(/^\//, '').split('/')[0];
} catch {
  console.error('TEST_DATABASE_URL must be a valid PostgreSQL URL.');
  process.exit(1);
}

if (!/(?:^|[_-])test(?:$|[_-])/i.test(testDatabaseName)) {
  console.error('TEST_DATABASE_URL must target a database whose name clearly identifies it as a test database.');
  process.exit(1);
}
if (developmentUrl && databaseIdentity(testUrl) === databaseIdentity(developmentUrl)) {
  console.error('TEST_DATABASE_URL points to the same database as DATABASE_URL; refusing to run migrations.');
  process.exit(1);
}

const prismaBin = fileURLToPath(new URL('../../../node_modules/.bin/prisma', import.meta.url));
const result = spawnSync(prismaBin, ['migrate', 'deploy'], {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: testUrl },
});
if (result.error) {
  console.error('Could not start Prisma migrate deploy.');
  process.exit(1);
}
process.exit(result.status ?? 1);
