import { AuthError } from '@festos/core';

export function requireAuth(authService) {
  return async (request, _response, next) => {
    try {
      const token = request.cookies?.access_token;
      if (!token) throw new AuthError(401, 'UNAUTHENTICATED', 'Sign in to continue');
      request.user = await authService.authenticate(token);
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

export function requireVerifiedEmail(request, _response, next) {
  if (!request.user?.emailVerifiedAt) return next(new AuthError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email to access this resource'));
  return next();
}

export function requireInternalStudent(request, _response, next) {
  if (!request.user?.emailVerifiedAt || request.user.studentType !== 'INTERNAL') {
    return next(new AuthError(403, 'INTERNAL_STUDENT_REQUIRED', 'This action is available to verified IIIT Sri City students'));
  }
  return next();
}

export function requireRole(...roles) {
  return (request, _response, next) => {
    if (!request.user || !roles.includes(request.user.role)) {
      return next(new AuthError(403, 'FORBIDDEN', 'You do not have permission to access this resource'));
    }
    return next();
  };
}
