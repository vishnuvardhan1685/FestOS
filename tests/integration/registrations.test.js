import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createRegistrationService, createVenueService } from '@festos/core';
import { getPrismaClient } from '@festos/database';
import { createApp } from '../../apps/api/src/app.js';

const enabled = Boolean(process.env.TEST_DATABASE_URL);
const db = enabled ? getPrismaClient() : null;
const service = enabled ? createRegistrationService({ db }) : null;
const venueService = enabled ? createVenueService({ db }) : null;
const fixtureIds = { event: [], user: [], festival: [], venueType: [], venue: [], layout: [], reservation: [] };

async function makeUser(email = `participant-${randomUUID()}@example.edu`) {
  const user = await db.user.create({ data: { name: 'Test Participant', email, passwordHash: 'test-only-hash', collegeName: 'Test College', studentType: email.endsWith('@iiits.in') ? 'INTERNAL' : 'EXTERNAL' } });
  fixtureIds.user.push(user.id); return user;
}

async function makeEvent({ bookingMode = 'CAPACITY', capacity = 4, registrationType = 'TEAM', eligibility = 'ALL' } = {}) {
  const suffix = randomUUID(); const organizer = await makeUser(`organizer-${suffix}@iiits.in`);
  const festival = await db.festival.create({ data: { name: `Registration Test ${suffix}`, slug: `registration-${suffix}` } }); fixtureIds.festival.push(festival.id);
  const edition = await db.festivalEdition.create({ data: { festivalId: festival.id, name: 'Test Edition', year: 2031, startAt: new Date('2031-06-01'), endAt: new Date('2031-06-10') } });
  const type = await db.venueType.create({ data: { name: `Test Type ${suffix}` } }); fixtureIds.venueType.push(type.id);
  let layout;
  if (bookingMode === 'EXACT_SEAT') {
    layout = await db.venueLayout.create({ data: { venueTypeId: type.id, name: 'Four seats', capacity, rows: 1, columns: capacity, seats: { create: Array.from({ length: capacity }, (_, index) => ({ label: `A${index + 1}`, rowNumber: 1, columnNumber: index + 1 })) }, }, include: { seats: true } });
    fixtureIds.layout.push(layout.id);
  }
  const venue = await db.venue.create({ data: { venueTypeId: type.id, layoutId: layout?.id, name: `Venue ${suffix}`, building: 'Test', capacity } }); fixtureIds.venue.push(venue.id);
  const event = await db.event.create({ data: { editionId: edition.id, createdById: organizer.id, name: 'Test event', status: 'DRAFT' } }); fixtureIds.event.push(event.id);
  const configuration = { name: `Registration ${suffix}`, description: 'Test event for participant registration.', category: 'Workshop', startAt: '2031-06-03T09:00:00.000Z', endAt: '2031-06-03T11:00:00.000Z', registrationOpenAt: '2025-05-01T09:00:00.000Z', registrationCloseAt: '2031-06-02T09:00:00.000Z', registrationType, bookingMode, minTeamSize: 1, maxTeamSize: 5, eligibility, venueRequirements: [{ venueTypeId: type.id, maxQuantity: 1 }] };
  const proposal = await db.eventProposal.create({ data: { eventId: event.id, submittedById: organizer.id, version: 1, status: 'APPROVED', configuration, venueRequirements: { create: [{ venueTypeId: type.id, maxQuantity: 1 }] } } });
  const published = await db.event.update({ where: { id: event.id }, data: { activeApprovedProposalId: proposal.id, status: 'PUBLISHED' } });
  await db.eventOrganizer.create({ data: { eventId: event.id, userId: organizer.id } });
  const reservation = await db.venueReservation.create({ data: { eventId: event.id, venueId: venue.id, startAt: new Date(configuration.startAt), endAt: new Date(configuration.endAt), purpose: 'EVENT' } }); fixtureIds.reservation.push(reservation.id);
  const room = await db.eventRoom.create({ data: { eventId: event.id, venueReservationId: reservation.id, capacity } });
  if (layout) await db.eventSeat.createMany({ data: layout.seats.map((seat) => ({ eventId: event.id, roomId: room.id, layoutSeatId: seat.id, seatLabel: seat.label, rowNumber: seat.rowNumber, columnNumber: seat.columnNumber })) });
  return { event: published, organizer, room, reservation, layout };
}

describe.skipIf(!enabled)('participant registration engine', () => {
  beforeAll(async () => { if (!new URL(process.env.DATABASE_URL ?? '').pathname.includes('test')) throw new Error('Registration tests require the isolated test database.'); await db.$connect(); });

  it('creates an idempotent capacity hold, confirms a team atomically, and releases the whole team on repeat cancellation', async () => {
    const f = await makeEvent(); const leader = await makeUser(); const teammate = await makeUser();
    const body = { roomId: f.room.id, teamSize: 2 };
    const first = await service.createHold(f.event.id, leader.id, body, 'hold-test-key-0001');
    const replay = await service.createHold(f.event.id, leader.id, body, 'hold-test-key-0001');
    expect(replay.registrationId).toBe(first.registrationId);
    expect(await db.eventRoom.findUnique({ where: { id: f.room.id } })).toMatchObject({ heldCount: 2, confirmedCount: 0 });
    const invalid = await service.confirm(first.registrationId, leader.id, { memberEmails: ['missing@example.edu'] }, 'confirm-test-key-0001').catch((error) => error);
    expect(invalid.code).toBe('INVALID_TEAM_MEMBER');
    const confirmed = await service.confirm(first.registrationId, leader.id, { teamName: 'Good Team', memberEmails: [teammate.email] }, 'confirm-test-key-0002');
    expect(confirmed.status).toBe('CONFIRMED');
    expect(await db.eventRoom.findUnique({ where: { id: f.room.id } })).toMatchObject({ heldCount: 0, confirmedCount: 2 });
    await service.cancel(first.registrationId, leader.id); await service.cancel(first.registrationId, leader.id);
    expect(await db.eventRoom.findUnique({ where: { id: f.room.id } })).toMatchObject({ heldCount: 0, confirmedCount: 0 });
    expect(await db.registrationMember.count({ where: { eventId: f.event.id, isActive: true } })).toBe(0);
  });

  it('allocates exact seats without partial teams and rejects duplicate team email addresses', async () => {
    const f = await makeEvent({ bookingMode: 'EXACT_SEAT', capacity: 4 }); const leader = await makeUser();
    const seats = await db.eventSeat.findMany({ where: { roomId: f.room.id }, orderBy: { seatLabel: 'asc' } });
    const held = await service.createHold(f.event.id, leader.id, { roomId: f.room.id, teamSize: 2, seatIds: [seats[0].id, seats[2].id] }, 'seat-hold-test-001');
    expect(held.seats.map((seat) => seat.label).sort()).toEqual(['A1', 'A3']);
    await expect(service.confirm(held.registrationId, leader.id, { memberEmails: [leader.email] }, 'seat-confirm-test-001')).rejects.toMatchObject({ code: 'DUPLICATE_PARTICIPANT' });
    await expect(service.createHold(f.event.id, (await makeUser()).id, { roomId: f.room.id, teamSize: 2, seatIds: [seats[0].id, seats[1].id] }, 'seat-hold-test-002')).rejects.toMatchObject({ code: 'SEAT_UNAVAILABLE' });
    expect(await db.eventSeat.count({ where: { roomId: f.room.id, registrationId: held.registrationId, status: 'HELD' } })).toBe(2);
  });

  it('expires a due hold on demand, deactivates its claim, and prevents confirmation after expiry', async () => {
    const f = await makeEvent(); const leader = await makeUser();
    const held = await service.createHold(f.event.id, leader.id, { roomId: f.room.id, teamSize: 1 }, 'expiry-hold-test-01');
    await db.registration.update({ where: { id: held.registrationId }, data: { expiresAt: new Date('2000-01-01T00:00:00.000Z') } });
    const current = await service.registration(held.registrationId, leader.id);
    expect(current.status).toBe('EXPIRED');
    await expect(service.confirm(held.registrationId, leader.id, { memberEmails: [] }, 'expiry-confirm-test-01')).rejects.toMatchObject({ code: 'HOLD_EXPIRED' });
    expect(await db.eventRoom.findUnique({ where: { id: f.room.id } })).toMatchObject({ heldCount: 0 });
  });

  it('rejects wrong eligibility, organizer participation, invalid team sizes, and idempotency payload changes', async () => {
    const f = await makeEvent({ eligibility: 'INTERNAL_ONLY', registrationType: 'INDIVIDUAL' }); const external = await makeUser();
    await expect(service.createHold(f.event.id, external.id, { roomId: f.room.id, teamSize: 1 }, 'eligibility-test-01')).rejects.toMatchObject({ code: 'PARTICIPANT_NOT_ELIGIBLE' });
    await expect(service.createHold(f.event.id, f.organizer.id, { roomId: f.room.id, teamSize: 1 }, 'organizer-test-001')).rejects.toMatchObject({ code: 'ORGANIZER_CANNOT_REGISTER' });
    const student = await makeUser(`internal-${randomUUID()}@iiits.in`);
    await expect(service.createHold(f.event.id, student.id, { roomId: f.room.id, teamSize: 2 }, 'size-test-0001')).rejects.toMatchObject({ code: 'INVALID_TEAM_SIZE' });
    await service.createHold(f.event.id, student.id, { roomId: f.room.id, teamSize: 1 }, 'same-key-test-0001');
    await expect(service.createHold(f.event.id, student.id, { roomId: f.room.id, teamSize: 2 }, 'same-key-test-0001')).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('mounts student registration APIs and enforces CSRF and leader ownership', async () => {
    const f = await makeEvent(); const leader = await makeUser(); const other = await makeUser();
    const environment = { NODE_ENV: 'test', WEB_ORIGIN: 'http://localhost:5173', JWT_ACCESS_SECRET: 'registration-api-test-secret-never-use-outside-tests', JWT_ACCESS_TTL_SECONDS: 900, JWT_REFRESH_TTL_SECONDS: 604800 };
    const app = createApp({ registrationService: service, environment, authService: { async authenticate(token) { const user = token === 'leader-token' ? leader : token === 'other-token' ? other : null; if (!user) throw Object.assign(new Error('Unauthorized'), { status: 401, code: 'UNAUTHENTICATED' }); return user; }, }, databaseCheck: async () => undefined });
    const csrfAgent = request.agent(app); const csrfResponse = await csrfAgent.get('/api/v1/auth/csrf'); const csrf = csrfResponse.body.data.csrfToken;
    const cookie = (token) => `access_token=${token}; csrf_token=${csrf}`;
    expect((await request(app).post(`/api/v1/events/${f.event.id}/registrations/hold`).send({ roomId: f.room.id, teamSize: 1 })).status).toBe(403);
    const held = await request(app).post(`/api/v1/events/${f.event.id}/registrations/hold`).set('Cookie', cookie('leader-token')).set('Origin', environment.WEB_ORIGIN).set('X-CSRF-Token', csrf).set('Idempotency-Key', 'api-hold-test-key-001').send({ roomId: f.room.id, teamSize: 1 });
    expect(held.status).toBe(201);
    const unauthorized = await request(app).post(`/api/v1/registrations/${held.body.data.registrationId}/cancel`).set('Cookie', cookie('other-token')).set('Origin', environment.WEB_ORIGIN).set('X-CSRF-Token', csrf).send({});
    expect(unauthorized.status).toBe(403);
    const detail = await request(app).get(`/api/v1/registrations/${held.body.data.registrationId}`).set('Cookie', cookie('leader-token'));
    expect(detail.status).toBe(200); expect(detail.body.data.status).toBe('HELD');
    const cancelled = await request(app).post(`/api/v1/registrations/${held.body.data.registrationId}/cancel`).set('Cookie', cookie('leader-token')).set('Origin', environment.WEB_ORIGIN).set('X-CSRF-Token', csrf).send({});
    expect(cancelled.status).toBe(200); expect(cancelled.body.data.status).toBe('CANCELLED');
  });

  it('warns about confirmed schedule overlaps and blocks occupied venue release or rescheduling', async () => {
    const f = await makeEvent(); const otherEvent = await makeEvent(); const leader = await makeUser();
    const hold = await service.createHold(f.event.id, leader.id, { roomId: f.room.id, teamSize: 1 }, 'conflict-hold-test-01');
    await service.confirm(hold.registrationId, leader.id, { memberEmails: [] }, 'conflict-confirm-test-1');
    const warning = await service.checkScheduleConflicts(otherEvent.event.id, leader.id);
    expect(warning.conflicts).toHaveLength(1);
    await expect(venueService.releaseVenue(f.event.id, f.reservation.id, f.organizer.id)).rejects.toMatchObject({ code: 'VENUE_HAS_ACTIVE_REGISTRATIONS' });
    const active = await db.event.findUnique({ where: { id: f.event.id }, include: { activeApprovedProposal: { include: { venueRequirements: true } } } });
    const changed = { ...active.activeApprovedProposal.configuration, startAt: '2031-06-04T09:00:00.000Z', endAt: '2031-06-04T11:00:00.000Z' };
    const revision = await db.eventProposal.create({ data: { eventId: f.event.id, submittedById: f.organizer.id, version: 2, status: 'APPROVED', configuration: changed, venueRequirements: { create: active.activeApprovedProposal.venueRequirements.map((item) => ({ venueTypeId: item.venueTypeId, maxQuantity: item.maxQuantity })) } } });
    await expect(venueService.applyRevision(f.event.id, f.organizer.id, { proposalId: revision.id })).rejects.toMatchObject({ code: 'VENUE_HAS_ACTIVE_REGISTRATIONS' });
    await venueService.publishEvent(f.event.id, f.organizer.id);
    expect(await db.eventRoom.count({ where: { eventId: f.event.id } })).toBe(1);
  });

  afterEach(async () => {
    if (!enabled) return;
    const events = fixtureIds.event.splice(0); const reservations = fixtureIds.reservation.splice(0);
    if (events.length) {
      await db.registrationIdempotency.deleteMany({ where: { userId: { in: fixtureIds.user } } });
      await db.registrationMember.deleteMany({ where: { eventId: { in: events } } }); await db.eventSeat.deleteMany({ where: { eventId: { in: events } } });
      await db.registration.deleteMany({ where: { eventId: { in: events } } }); await db.eventRoom.deleteMany({ where: { eventId: { in: events } } });
      await db.venueReservation.deleteMany({ where: { id: { in: reservations } } }); await db.eventOrganizer.deleteMany({ where: { eventId: { in: events } } });
      await db.event.deleteMany({ where: { id: { in: events } } }); await db.festival.deleteMany({ where: { id: { in: fixtureIds.festival } } }); fixtureIds.festival = [];
    }
    if (fixtureIds.user.length) { await db.user.deleteMany({ where: { id: { in: fixtureIds.user } } }); fixtureIds.user = []; }
    if (fixtureIds.venue.length) { await db.venue.deleteMany({ where: { id: { in: fixtureIds.venue } } }); fixtureIds.venue = []; }
    if (fixtureIds.layout.length) { await db.venueLayout.deleteMany({ where: { id: { in: fixtureIds.layout } } }); fixtureIds.layout = []; }
    if (fixtureIds.venueType.length) { await db.venueType.deleteMany({ where: { id: { in: fixtureIds.venueType } } }); fixtureIds.venueType = []; }
  });
  afterAll(async () => { if (enabled) await db.$disconnect(); });
});
