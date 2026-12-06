import { createApp } from './app.js';
import { getEnvironment } from '@festos/shared';
import { setInterval } from 'node:timers';

const environment = getEnvironment();
const app = createApp();
app.listen(environment.API_PORT, environment.API_HOST, () => {
  console.log(`FestOS API listening on http://${environment.API_HOST}:${environment.API_PORT}`);
});

const cleanupTimer = setInterval(() => {
  app.locals.registrationService.expireDueHolds().catch(() => console.error('Registration hold cleanup failed'));
}, environment.REGISTRATION_CLEANUP_INTERVAL_MS);
cleanupTimer.unref();
