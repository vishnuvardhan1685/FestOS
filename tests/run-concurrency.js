import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
  console.error('TEST_DATABASE_URL is required; concurrency tests will not use DATABASE_URL.');
  process.exit(1);
}
function databaseIdentity(value) {
  const url = new URL(value);
  return { host: url.hostname.toLowerCase(), port: url.port || '5432', database: url.pathname.replace(/^\//, '').split('/')[0].toLowerCase() };
}
let testIdentity;
try { testIdentity = databaseIdentity(testUrl); } catch {
  console.error('TEST_DATABASE_URL must be a valid PostgreSQL URL.');
  process.exit(1);
}
if (!/(?:^|[_-])test(?:$|[_-])/.test(testIdentity.database)) {
  console.error('TEST_DATABASE_URL must target a database whose name includes "test".');
  process.exit(1);
}
const environmentFile = new URL('../.env', import.meta.url);
if (fs.existsSync(environmentFile)) {
  const devUrl = dotenv.parse(fs.readFileSync(environmentFile)).DATABASE_URL;
  if (devUrl) {
    try {
      const dev = databaseIdentity(devUrl);
      if (JSON.stringify(dev) === JSON.stringify(testIdentity)) {
        console.error('TEST_DATABASE_URL matches the configured development database; refusing to run tests.');
        process.exit(1);
      }
    } catch {
      console.error('The configured DATABASE_URL could not be checked safely.');
      process.exit(1);
    }
  }
}
const vitestCli = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
const result = spawnSync(process.execPath, [vitestCli, 'run', 'tests/concurrency'], {
  stdio: 'inherit',
  env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: testUrl, JWT_ACCESS_SECRET: 'festos-test-only-secret-key-never-use-outside-tests', JWT_REFRESH_SECRET: 'festos-refresh-test-secret-key-never-use-outside-tests' },
});
if (result.error) {
  console.error('Could not start the venue concurrency tests.');
  process.exit(1);
}
process.exit(result.status ?? 1);
