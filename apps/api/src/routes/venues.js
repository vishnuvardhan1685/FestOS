import { Router } from 'express';
import { uuidSchema, venueSchemas } from '@festos/shared';
import { AuthError } from '@festos/core';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody, validateQuery } from '../middleware/validation.js';

const asyncRoute = (handler) => async (request, response, next) => {
  try { return response.json({ data: await handler(request) }); }
  catch (error) { return next(error); }
};

export function createVenuesRouter({ authService, venueService }) {
  const router = Router();
  for (const param of ['id', 'eventId', 'reservationId']) {
    router.param(param, (request, _response, next, value) => {
      const parsed = uuidSchema.safeParse(value);
      if (!parsed.success) return next(new AuthError(422, 'VALIDATION_ERROR', 'The requested identifier is invalid'));
      request.params[param] = parsed.data;
      return next();
    });
  }
  const auth = requireAuth(authService);
  const admin = [auth, requireRole('ADMIN')];
  const organizer = [auth];

  router.get('/venues/schedule', ...admin, validateQuery(venueSchemas.availability), asyncRoute((req) => venueService.schedule(req.validatedQuery)));
  router.get('/venue-layouts', ...admin, asyncRoute(() => venueService.listLayouts()));
  router.post('/venue-layouts', ...admin, validateBody(venueSchemas.layout), asyncRoute((req) => venueService.createLayout(req.validatedBody)));
  router.patch('/venue-layouts/:id', ...admin, validateBody(venueSchemas.layout), asyncRoute((req) => venueService.updateLayout(req.params.id, req.validatedBody)));
  router.get('/venues', ...admin, asyncRoute(() => venueService.listVenues()));
  router.post('/venues', ...admin, validateBody(venueSchemas.venue), asyncRoute((req) => venueService.createVenue(req.validatedBody)));
  router.patch('/venues/:id', ...admin, validateBody(venueSchemas.venue), asyncRoute((req) => venueService.updateVenue(req.params.id, req.validatedBody)));
  router.post('/venues/:id/maintenance-blocks', ...admin, validateBody(venueSchemas.maintenance), asyncRoute((req) => venueService.createMaintenance(req.params.id, req.validatedBody)));
  router.post('/maintenance-blocks/:reservationId/cancel', ...admin, asyncRoute((req) => venueService.cancelMaintenance(req.params.reservationId)));

  router.get('/events/:id/available-venues', ...organizer, asyncRoute((req) => venueService.availableVenues(req.params.id, req.user.id)));
  router.get('/events/:id/venue-reservations', ...organizer, asyncRoute((req) => venueService.eventReservations(req.params.id, req.user.id)));
  router.post('/events/:id/venue-reservations', ...organizer, validateBody(venueSchemas.reservation), asyncRoute((req) => venueService.reserveVenues(req.params.id, req.user.id, req.validatedBody)));
  router.delete('/events/:eventId/venue-reservations/:reservationId', ...organizer, asyncRoute((req) => venueService.releaseVenue(req.params.eventId, req.params.reservationId, req.user.id)));
  router.post('/events/:id/apply-revision', ...organizer, validateBody(venueSchemas.applyRevision), asyncRoute((req) => venueService.applyRevision(req.params.id, req.user.id, req.validatedBody)));
  router.post('/events/:id/publish', ...organizer, asyncRoute((req) => venueService.publishEvent(req.params.id, req.user.id)));
  router.post('/events/:id/cancel', ...organizer, asyncRoute((req) => venueService.cancelEvent(req.params.id, req.user.id)));
  return router;
}
