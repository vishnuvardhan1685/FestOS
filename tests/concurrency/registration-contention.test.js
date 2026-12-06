import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRegistrationService, createVenueService } from '@festos/core';
import { getPrismaClient } from '@festos/database';

const enabled = Boolean(process.env.TEST_DATABASE_URL);
const db = enabled ? getPrismaClient() : null;
const registrations = enabled ? createRegistrationService({ db }) : null;
const venues = enabled ? createVenueService({ db }) : null;
const cleanup = { events: [], users: [], festivals: [], types: [], venueIds: [], reservationIds: [], layoutIds: [] };

async function fixture({ capacity, bookingMode = 'CAPACITY', registrationType = 'INDIVIDUAL' }) {
  const suffix = randomUUID();
  const organizer = await db.user.create({ data: { name: 'Race Organizer', email: `organizer-${suffix}@iiits.in`, passwordHash: 'test-hash', collegeName: 'IIIT Sri City', studentType: 'INTERNAL' } }); cleanup.users.push(organizer.id);
  const festival = await db.festival.create({ data: { name: `Race Festival ${suffix}`, slug: `race-${suffix}` } }); cleanup.festivals.push(festival.id);
  const edition = await db.festivalEdition.create({ data: { festivalId: festival.id, name: 'Race Edition', year: 2032, startAt: new Date('2032-06-01'), endAt: new Date('2032-06-10') } });
  const type = await db.venueType.create({ data: { name: `Race Type ${suffix}` } }); cleanup.types.push(type.id);
  let layout;
  if (bookingMode === 'EXACT_SEAT') {
    layout = await db.venueLayout.create({ data: { venueTypeId: type.id, name: 'Race Seats', capacity, rows: 1, columns: capacity, seats: { create: Array.from({ length: capacity }, (_, i) => ({ label: `S${i + 1}`, rowNumber: 1, columnNumber: i + 1 })) } }, include: { seats: true } }); cleanup.layoutIds.push(layout.id);
  }
  const venue = await db.venue.create({ data: { venueTypeId: type.id, layoutId: layout?.id, name: `Race Hall ${suffix}`, building: 'Concurrency Test', capacity } }); cleanup.venueIds.push(venue.id);
  const event = await db.event.create({ data: { editionId: edition.id, createdById: organizer.id, name: `Race Event ${suffix}`, status: 'DRAFT' } }); cleanup.events.push(event.id);
  const configuration = { name: 'Race Event', description: 'Concurrency tests for participant inventory.', category: 'Workshop', startAt: '2032-06-03T09:00:00.000Z', endAt: '2032-06-03T11:00:00.000Z', registrationOpenAt: '2025-05-01T09:00:00.000Z', registrationCloseAt: '2032-06-02T09:00:00.000Z', registrationType, bookingMode, minTeamSize: 1, maxTeamSize: 5, eligibility: 'ALL', venueRequirements: [{ venueTypeId: type.id, maxQuantity: 1 }] };
  const proposal = await db.eventProposal.create({ data: { eventId: event.id, submittedById: organizer.id, version: 1, status: 'APPROVED', configuration, venueRequirements: { create: [{ venueTypeId: type.id, maxQuantity: 1 }] } } });
  await db.event.update({ where: { id: event.id }, data: { activeApprovedProposalId: proposal.id, status: 'PUBLISHED' } });
  await db.eventOrganizer.create({ data: { eventId: event.id, userId: organizer.id } });
  const reservation = await db.venueReservation.create({ data: { eventId: event.id, venueId: venue.id, startAt: new Date(configuration.startAt), endAt: new Date(configuration.endAt), purpose: 'EVENT' } }); cleanup.reservationIds.push(reservation.id);
  const room = await db.eventRoom.create({ data: { eventId: event.id, venueReservationId: reservation.id, capacity } });
  if (layout) await db.eventSeat.createMany({ data: layout.seats.map((seat) => ({ eventId: event.id, roomId: room.id, layoutSeatId: seat.id, seatLabel: seat.label, rowNumber: seat.rowNumber, columnNumber: seat.columnNumber })) });
  return { event, organizer, room, reservation, layout };
}

async function students(count) {
  const records = Array.from({ length: count }, (_, i) => ({ id: randomUUID(), name: `Race Student ${i}`, email: `race-${randomUUID()}@example.edu`, passwordHash: 'test-hash', collegeName: 'Race College', studentType: 'EXTERNAL' }));
  await db.user.createMany({ data: records }); cleanup.users.push(...records.map((item) => item.id)); return records;
}

describe.skipIf(!enabled)('participant inventory concurrency against isolated PostgreSQL', () => {
  beforeAll(async () => { if (!new URL(process.env.DATABASE_URL ?? '').pathname.includes('test')) throw new Error('Concurrency tests require the isolated test database.'); await db.$connect(); });

  it('serializes 1,000 individual requests against capacity 100 with exactly 100 successful holds', async () => {
    const f = await fixture({ capacity: 100 }); const people = await students(1000);
    const outcomes = await Promise.all(people.map((person, index) => registrations.createHold(f.event.id, person.id, { roomId: f.room.id, teamSize: 1 }, `capacity-race-${index.toString().padStart(4, '0')}`).then(() => true, (error) => { if (error.code === 'CAPACITY_EXCEEDED') return false; throw error; })));
    expect(outcomes.filter(Boolean)).toHaveLength(100);
    expect(await db.eventRoom.findUnique({ where: { id: f.room.id } })).toMatchObject({ heldCount: 100, confirmedCount: 0 });
    expect(await db.registration.count({ where: { eventId: f.event.id, status: 'HELD' } })).toBe(100);
  }, 180000);

  it('allows exactly one winner for 100 requests targeting the same exact seat', async () => {
    const f = await fixture({ capacity: 2, bookingMode: 'EXACT_SEAT' }); const people = await students(100);
    const seat = await db.eventSeat.findFirst({ where: { roomId: f.room.id } });
    const outcomes = await Promise.all(people.map((person, index) => registrations.createHold(f.event.id, person.id, { roomId: f.room.id, teamSize: 1, seatIds: [seat.id] }, `seat-race-${index.toString().padStart(4, '0')}`).then(() => true, (error) => { if (error.code === 'SEAT_UNAVAILABLE') return false; throw error; })));
    expect(outcomes.filter(Boolean)).toHaveLength(1);
    expect(await db.eventSeat.findUnique({ where: { id: seat.id } })).toMatchObject({ status: 'HELD' });
    expect(await db.eventRoom.findUnique({ where: { id: f.room.id } })).toMatchObject({ heldCount: 1 });
  }, 60000);

  it('deduplicates concurrent retries with one idempotency key', async () => {
    const f = await fixture({ capacity: 4 }); const [person] = await students(1);
    const body = { roomId: f.room.id, teamSize: 1 };
    const results = await Promise.all(Array.from({ length: 20 }, () => registrations.createHold(f.event.id, person.id, body, 'same-concurrent-key-0001')));
    expect(new Set(results.map((result) => result.registrationId)).size).toBe(1);
    expect(await db.registration.count({ where: { eventId: f.event.id } })).toBe(1);
    expect(await db.eventRoom.findUnique({ where: { id: f.room.id } })).toMatchObject({ heldCount: 1 });
  });

  it('allows only one overlapping team to claim the same member at concurrent confirmation', async () => {
    const f = await fixture({ capacity: 4, registrationType: 'TEAM' }); const leaders = await students(2); const [member] = await students(1);
    const holds = await Promise.all(leaders.map((leader, index) => registrations.createHold(f.event.id, leader.id, { roomId: f.room.id, teamSize: 2 }, `team-race-hold-${index.toString().padStart(2, '0')}-001`)));
    const results = await Promise.all(holds.map((hold, index) => registrations.confirm(hold.registrationId, leaders[index].id, { memberEmails: [member.email] }, `team-race-confirm-${index.toString().padStart(2, '0')}-01`).then(() => 'CONFIRMED', (error) => error.code)));
    expect(results.filter((status) => status === 'CONFIRMED')).toHaveLength(1);
    expect(results.filter((status) => status === 'DUPLICATE_PARTICIPANT')).toHaveLength(1);
    expect(await db.registrationMember.count({ where: { eventId: f.event.id, userId: member.id, isActive: true } })).toBe(1);
  });

  it('serializes confirmation at expiry with cleanup and repeated cancellation without double release', async () => {
    const f = await fixture({ capacity: 3 }); const [person] = await students(1);
    const hold = await registrations.createHold(f.event.id, person.id, { roomId: f.room.id, teamSize: 1 }, 'expiry-race-hold-0001');
    await db.registration.update({ where: { id: hold.registrationId }, data: { expiresAt: new Date(Date.now() + 80) } });
    const delay = () => new Promise((resolve) => globalThis.setTimeout(resolve, 80));
    const [confirmResult] = await Promise.all([
      delay().then(() => registrations.confirm(hold.registrationId, person.id, { memberEmails: [] }, 'expiry-race-confirm-001').then(() => 'CONFIRMED', (error) => error.code)),
      delay().then(() => registrations.expireDueHolds()),
    ]);
    const afterRace = await db.registration.findUnique({ where: { id: hold.registrationId } });
    expect(['CONFIRMED', 'EXPIRED']).toContain(afterRace.status);
    expect(confirmResult === 'CONFIRMED').toBe(afterRace.status === 'CONFIRMED');
    if (afterRace.status === 'HELD') {
      await db.registration.update({ where: { id: hold.registrationId }, data: { expiresAt: new Date('2000-01-01T00:00:00.000Z') } });
      await Promise.all([registrations.cancel(hold.registrationId, person.id), registrations.expireDueHolds()]);
    } else await Promise.all([registrations.cancel(hold.registrationId, person.id), registrations.cancel(hold.registrationId, person.id), registrations.expireDueHolds()]);
    const room = await db.eventRoom.findUnique({ where: { id: f.room.id } });
    expect(room.heldCount).toBe(0); expect(room.confirmedCount).toBe(0);
  }, 30000);

  it('keeps venue release and event cancellation consistent with racing registration mutations', async () => {
    const f = await fixture({ capacity: 3 }); const [person] = await students(1);
    const result = await Promise.allSettled([
      registrations.createHold(f.event.id, person.id, { roomId: f.room.id, teamSize: 1 }, 'venue-race-hold-0001'),
      venues.releaseVenue(f.event.id, f.reservation.id, f.organizer.id),
    ]);
    const active = await db.registration.findMany({ where: { eventId: f.event.id, status: { in: ['HELD', 'CONFIRMED'] } } });
    const reservation = await db.venueReservation.findUnique({ where: { id: f.reservation.id } });
    expect(!(active.length && reservation.status === 'CANCELLED')).toBe(true);
    const activeHold = active[0];
    if (activeHold) {
      await Promise.allSettled([registrations.confirm(activeHold.id, person.id, { memberEmails: [] }, 'cancel-race-confirm-0001'), venues.cancelEvent(f.event.id, f.organizer.id)]);
      expect(await db.registration.count({ where: { eventId: f.event.id, status: { in: ['HELD', 'CONFIRMED'] } } })).toBe(0);
      expect((await db.event.findUnique({ where: { id: f.event.id } })).status).toBe('CANCELLED');
    }
    expect(result).toHaveLength(2);
  }, 30000);

  afterAll(async () => {
    if (!enabled) return;
    if (cleanup.events.length) {
      await db.registrationIdempotency.deleteMany({ where: { userId: { in: cleanup.users } } });
      await db.registrationMember.deleteMany({ where: { eventId: { in: cleanup.events } } }); await db.eventSeat.deleteMany({ where: { eventId: { in: cleanup.events } } });
      await db.registration.deleteMany({ where: { eventId: { in: cleanup.events } } }); await db.eventRoom.deleteMany({ where: { eventId: { in: cleanup.events } } });
      await db.venueReservation.deleteMany({ where: { id: { in: cleanup.reservationIds } } }); await db.eventOrganizer.deleteMany({ where: { eventId: { in: cleanup.events } } }); await db.event.deleteMany({ where: { id: { in: cleanup.events } } });
    }
    if (cleanup.festivals.length) await db.festival.deleteMany({ where: { id: { in: cleanup.festivals } } });
    if (cleanup.users.length) await db.user.deleteMany({ where: { id: { in: cleanup.users } } });
    if (cleanup.venueIds.length) await db.venue.deleteMany({ where: { id: { in: cleanup.venueIds } } });
    if (cleanup.layoutIds.length) await db.venueLayout.deleteMany({ where: { id: { in: cleanup.layoutIds } } });
    if (cleanup.types.length) await db.venueType.deleteMany({ where: { id: { in: cleanup.types } } });
    await db.$disconnect();
  });
});
