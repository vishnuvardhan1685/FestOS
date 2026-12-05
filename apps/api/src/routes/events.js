import { Router } from 'express';
import { eventSchemas, uuidSchema } from '@festos/shared';
import { AuthError } from '@festos/core';
import { requireAuth, requireInternalStudent, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validation.js';

const asyncRoute = (handler) => async (req, res, next) => { try { const data = await handler(req); return res.json({ data }); } catch (error) { return next(error); } };
export function createEventsRouter({ authService, eventService }) {
  const router = Router();
  router.param('id', (req, _res, next, value) => {
    const parsed = uuidSchema.safeParse(value);
    if (!parsed.success) return next(new AuthError(422, 'VALIDATION_ERROR', 'The requested identifier is invalid'));
    req.params.id = parsed.data;
    return next();
  });
  const auth = requireAuth(authService);
  const admin = [auth, requireRole('ADMIN')];
  const internal = [auth, requireInternalStudent];
  router.get('/festivals', asyncRoute(() => eventService.listFestivals()));
  router.post('/festivals', ...admin, validateBody(eventSchemas.festival), asyncRoute((req) => eventService.createFestival(req.validatedBody)));
  router.patch('/festivals/:id', ...admin, validateBody(eventSchemas.festival), asyncRoute((req) => eventService.updateFestival(req.params.id, req.validatedBody)));
  router.get('/editions', asyncRoute(() => eventService.listEditions()));
  router.post('/editions', ...admin, validateBody(eventSchemas.edition), asyncRoute((req) => eventService.createEdition(req.validatedBody)));
  router.patch('/editions/:id', ...admin, validateBody(eventSchemas.edition), asyncRoute((req) => eventService.updateEdition(req.params.id, req.validatedBody)));
  router.get('/venue-types', ...internal, asyncRoute(() => eventService.venueTypes()));
  router.get('/events/published', asyncRoute(() => eventService.publishedEvents()));
  router.get('/events/mine', auth, asyncRoute((req) => eventService.myEvents(req.user)));
  router.post('/events', ...internal, validateBody(eventSchemas.proposal), asyncRoute(async (req) => {
    const editionId = uuidSchema.safeParse(req.query.editionId);
    if (!editionId.success) throw new AuthError(422, 'VALIDATION_ERROR', 'A valid editionId query parameter is required');
    return eventService.createEvent(req.user, editionId.data, req.validatedBody);
  }));
  router.post('/events/:id/proposals', ...internal, validateBody(eventSchemas.proposal), asyncRoute((req) => eventService.submitRevision(req.user, req.params.id, req.validatedBody)));
  router.post('/events/:id/organizers', ...internal, validateBody(eventSchemas.organizer), asyncRoute((req) => eventService.assignOrganizer(req.user, req.params.id, req.validatedBody.email)));
  router.get('/proposals/pending', ...admin, asyncRoute(() => eventService.pendingProposals()));
  router.get('/proposals', ...admin, asyncRoute(() => eventService.proposalHistory()));
  router.post('/proposals/:id/review', ...admin, validateBody(eventSchemas.review), asyncRoute((req) => eventService.reviewProposal(req.user.id, req.params.id, req.validatedBody)));
  router.post('/events/:id/publish', ...admin, asyncRoute(() => eventService.publishEvent()));
  return router;
}
