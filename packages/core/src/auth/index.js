export { createAuthService } from './service.js';
export { AuthError, authConfigurationError } from './errors.js';
export {
  classifyStudentEmail,
  createAccessToken,
  createCsrfToken,
  createRefreshToken,
  normalizeEmail,
  verifyAccessToken,
  verifyCsrfToken,
  verifyRefreshToken,
} from './crypto.js';
