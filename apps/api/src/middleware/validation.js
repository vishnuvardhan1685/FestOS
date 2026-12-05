import { AuthError } from '@festos/core';

export function validateBody(schema) {
  return (request, _response, next) => {
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      const error = new AuthError(422, 'VALIDATION_ERROR', 'Check the submitted fields and try again');
      error.details = parsed.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message }));
      return next(error);
    }
    request.validatedBody = parsed.data;
    return next();
  };
}
