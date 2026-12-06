import { Router } from 'express';
import { registrationSchemas, uuidSchema } from '@festos/shared';
import { AuthError } from '@festos/core';
import { requireAuth, requireStudent } from '../middleware/auth.js';
import { validateBody } from '../middleware/validation.js';

const asyncRoute = (handler, status = 200) => async (req, res, next) => {
  try { return res.status(status).json({ data: await handler(req) }); }
  catch (error) { return next(error); }
};

export function createRegistrationsRouter({ authService, registrationService }) {
  const router = Router();
  router.param('id', (req, _res, next, value) => {
    const parsed = uuidSchema.safeParse(value);
    if (!parsed.success) return next(new AuthError(422, 'VALIDATION_ERROR', 'The requested identifier is invalid'));
    req.params.id = parsed.data;
    return next();
  });
  router.param('eventId', (req, _res, next, value) => {
    const parsed = uuidSchema.safeParse(value);
    if (!parsed.success) return next(new AuthError(422, 'VALIDATION_ERROR', 'The requested identifier is invalid'));
    req.params.eventId = parsed.data;
    return next();
  });
  router.param('roomId', (req, _res, next, value) => {
    const parsed = uuidSchema.safeParse(value);
    if (!parsed.success) return next(new AuthError(422, 'VALIDATION_ERROR', 'The requested identifier is invalid'));
    req.params.roomId = parsed.data;
    return next();
  });
  const auth = requireAuth(authService);
  const student = [auth, requireStudent];

  router.get('/events/:eventId/rooms', asyncRoute((req) => registrationService.eventRooms(req.params.eventId)));
  router.get('/events/:eventId/rooms/:roomId/seats', asyncRoute((req) => registrationService.eventSeats(req.params.eventId, req.params.roomId)));
  router.post('/events/:eventId/registrations/hold', ...student, validateBody(registrationSchemas.hold), asyncRoute((req) => registrationService.createHold(req.params.eventId, req.user.id, req.validatedBody, req.get('Idempotency-Key')), 201));
  router.get('/registrations/:id', ...student, asyncRoute((req) => registrationService.registration(req.params.id, req.user.id)));
  router.post('/registrations/:id/validate-members', ...student, validateBody(registrationSchemas.teamDetails), asyncRoute((req) => registrationService.validateMembers(req.params.id, req.user.id, req.validatedBody)));
  router.post('/registrations/:id/confirm', ...student, validateBody(registrationSchemas.teamDetails), asyncRoute((req) => registrationService.confirm(req.params.id, req.user.id, req.validatedBody, req.get('Idempotency-Key'))));
  router.post('/registrations/:id/cancel', ...student, asyncRoute((req) => registrationService.cancel(req.params.id, req.user.id)));
  router.get('/users/me/registrations', ...student, asyncRoute((req) => registrationService.myRegistrations(req.user.id)));
  router.get('/events/:eventId/registrations', auth, asyncRoute((req) => registrationService.eventRegistrations(req.params.eventId, req.user)));
  router.post('/events/:eventId/check-conflicts', ...student, asyncRoute((req) => registrationService.checkScheduleConflicts(req.params.eventId, req.user.id)));
  return router;
}
