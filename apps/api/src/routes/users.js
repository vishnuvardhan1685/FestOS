import { Router } from 'express';
import { authSchemas } from '@festos/shared';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validation.js';

export function createUsersRouter({ authService }) {
  const router = Router();
  router.get('/me', requireAuth(authService), (request, response) => response.json({ data: { user: request.user } }));
  router.patch('/me', requireAuth(authService), validateBody(authSchemas.updateProfile), async (request, response, next) => {
    try {
      const user = await authService.updateProfile(request.user.id, request.validatedBody);
      return response.json({ data: { user } });
    } catch (error) { return next(error); }
  });
  return router;
}
