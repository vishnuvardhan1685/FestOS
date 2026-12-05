import { createApp } from './app.js';
import { getEnvironment } from '@festos/shared';

const environment = getEnvironment();
const app = createApp();
app.listen(environment.API_PORT, environment.API_HOST, () => {
  console.log(`FestOS API listening on http://${environment.API_HOST}:${environment.API_PORT}`);
});
