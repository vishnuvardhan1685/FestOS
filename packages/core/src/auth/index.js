export { createAuthService } from './service.js';
export { createDevelopmentMailer } from './development-mailbox.js';
export { AuthError, authConfigurationError } from './errors.js';
export {
  classifyStudentEmail,
  createAccessToken,
  createCsrfToken,
  createOpaqueToken,
  hashOpaqueToken,
  normalizeEmail,
  verifyAccessToken,
  verifyCsrfToken,
} from './crypto.js';
