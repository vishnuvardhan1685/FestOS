import fs from 'node:fs';
import dotenv from 'dotenv';

const testUrl = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
process.env.WEB_ORIGIN ??= 'http://localhost:5173';
process.env.JWT_ACCESS_SECRET = 'festos-test-only-secret-key-never-use-outside-tests';
process.env.JWT_REFRESH_SECRET = 'festos-refresh-test-secret-key-never-use-outside-tests';
if (testUrl) {
  let parsedTestUrl;
  try { parsedTestUrl = new URL(testUrl); } catch {
    throw new Error('TEST_DATABASE_URL must be a valid PostgreSQL URL.');
  }
  const testDatabaseName = parsedTestUrl.pathname.replace(/^\//, '').split('/')[0];
  if (!/(?:^|[_-])test(?:$|[_-])/i.test(testDatabaseName)) {
    throw new Error('Integration tests require a dedicated database with "test" in its name.');
  }

  const localEnvironmentPath = new URL('../.env', import.meta.url);
  if (fs.existsSync(localEnvironmentPath)) {
    const localEnvironment = dotenv.parse(fs.readFileSync(localEnvironmentPath));
    if (localEnvironment.DATABASE_URL) {
      try {
        const developmentUrl = new URL(localEnvironment.DATABASE_URL);
        const developmentDatabaseName = developmentUrl.pathname.replace(/^\//, '').split('/')[0];
        const sameDatabase = testDatabaseName.toLowerCase() === developmentDatabaseName.toLowerCase();
        if (sameDatabase) throw new Error('TEST_DATABASE_URL matches DATABASE_URL; refusing to run tests.');
      } catch (error) {
        if (error.message === 'TEST_DATABASE_URL matches DATABASE_URL; refusing to run tests.') throw error;
      }
    }
  }
  process.env.DATABASE_URL = testUrl;
}
