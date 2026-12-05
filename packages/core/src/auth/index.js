export { createAuthService } from './service.js';
export { AuthError, authConfigurationError } from './errors.js';
export {
  classifyStudentEmail,
  createAccessToken,
  createCsrfToken,
  normalizeEmail,
  verifyAccessToken,
  verifyCsrfToken,
} from './crypto.js';
