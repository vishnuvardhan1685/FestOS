export class AuthError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
    this.code = code;
  }
}

export function authConfigurationError() {
  return new AuthError(503, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured on this server');
}
