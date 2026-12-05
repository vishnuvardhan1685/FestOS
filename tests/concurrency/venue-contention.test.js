import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createVenueService } from '@festos/core';
import { getPrismaClient } from '@festos/database';

const enabled = Boolean(process.env.TEST_DATABASE_URL);
const prisma = enabled ? getPrismaClient() : null;
const dbService = enabled ? createVenueService({ db: prisma }) : null;
const created = { users: [], events: [], venues: [], types: [], festivals: [] };
const defaultInterval = { startAt: '2030-06-03T09:00:00.000Z', endAt: '2030-06-03T11:00:00.000Z' };

async function fixture(venueCount = 1) {
  const suffix = randomUUID();
  const user = await prisma.user.create({ data: { name: 'Concurrency Organizer', email: `concurrency-${suffix}@iiits.in`, passwordHash: 'test-hash', collegeName: 'IIIT Sri City', studentType: 'INTERNAL' } });
  created.users.push(user.id);
  const type = await prisma.venueType.create({ data: { name: `Concurrency room ${suffix}` } });
  created.types.push(type.id);
  const venues = [];
  for (let index = 1; index <= venueCount; index += 1) {
    const venue = await prisma.venue.create({ data: { venueTypeId: type.id, name: `Room ${suffix} ${index}`, building: 'Concurrency Test', capacity: 40 } });
    created.venues.push(venue.id); venues.push(venue);
  }
  const festival = await prisma.festival.create({ data: { name: `Concurrency ${suffix}`, slug: `concurrency-${suffix}` } });
  created.festivals.push(festival.id);
  const edition = await prisma.festivalEdition.create({ data: { festivalId: festival.id, name: 'Test Edition', year: 2030, startAt: new Date('2030-06-01T00:00:00Z'), endAt: new Date('2030-06-10T23:59:00Z') } });
  async function event(index, interval = defaultInterval, maxQuantity = 1) {
    const config = { name: `Concurrent event ${index}`, description: 'Concurrent reservation verification.', category: 'Workshop', ...interval, registrationOpenAt: '2030-05-01T09:00:00.000Z', registrationCloseAt: '2030-06-02T09:00:00.000Z', registrationType: 'INDIVIDUAL', bookingMode: 'CAPACITY', minTeamSize: 1, maxTeamSize: 1, eligibility: 'ALL', venueRequirements: [{ venueTypeId: type.id, maxQuantity }] };
    const row = await prisma.event.create({ data: { editionId: edition.id, createdById: user.id, name: `Concurrent event ${index}`, status: 'APPROVED' } });
    created.events.push(row.id);
    const proposal = await prisma.eventProposal.create({ data: { eventId: row.id, submittedById: user.id, version: 1, status: 'APPROVED', configuration: config, venueRequirements: { create: [{ venueTypeId: type.id, maxQuantity }] } } });
    await prisma.event.update({ where: { id: row.id }, data: { activeApprovedProposalId: proposal.id } });
    await prisma.eventOrganizer.create({ data: { eventId: row.id, userId: user.id } });
    return row.id;
  }
  return { user, type, venues, event };
}

describe.skipIf(!enabled)('venue allocation contention with independent event transactions', () => {
  beforeAll(async () => {
    const testUrl = new URL(process.env.DATABASE_URL ?? '');
    if (!/(?:^|[_-])test(?:$|[_-])/i.test(testUrl.pathname)) throw new Error('Concurrency tests require an isolated test database.');
    await prisma.$connect();
  });

  it('allows exactly one of 100 overlapping attempts and verifies the persisted allocation', async () => {
    const f = await fixture();
    const eventIds = [];
    for (let index = 0; index < 100; index += 1) eventIds.push(await f.event(index));
    const attempts = await Promise.allSettled(eventIds.map((eventId) => dbService.reserveVenues(eventId, f.user.id, { venueIds: [f.venues[0].id] })));
    const successes = attempts.filter((attempt) => attempt.status === 'fulfilled');
    const conflicts = attempts.filter((attempt) => attempt.status === 'rejected' && attempt.reason?.status === 409);
    expect(successes).toHaveLength(1);
    expect(conflicts).toHaveLength(99);
    const persisted = await prisma.venueReservation.findMany({ where: { venueId: f.venues[0].id, status: 'CONFIRMED' } });
    expect(persisted).toHaveLength(1);
    expect(persisted[0].eventId).toBe(successes[0].value.eventId);
  });

  it('serializes reversed overlapping multi-room sets without partial allocations', async () => {
    const f = await fixture(2);
    const first = await f.event(1, defaultInterval, 2); const second = await f.event(2, defaultInterval, 2);
    const attempts = await Promise.allSettled([
      dbService.reserveVenues(first, f.user.id, { venueIds: f.venues.map((venue) => venue.id) }),
      dbService.reserveVenues(second, f.user.id, { venueIds: [...f.venues].reverse().map((venue) => venue.id) }),
    ]);
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((attempt) => attempt.status === 'rejected' && attempt.reason?.status === 409)).toHaveLength(1);
    const persisted = await prisma.venueReservation.findMany({ where: { venueId: { in: f.venues.map((venue) => venue.id) }, status: 'CONFIRMED' } });
    expect(persisted).toHaveLength(2);
    expect(new Set(persisted.map((row) => row.eventId)).size).toBe(1);
  });

  it('allows overlapping events in different venues and simultaneous back-to-back bookings', async () => {
    const f = await fixture(2);
    const first = await f.event(1); const second = await f.event(2);
    const parallel = await Promise.all([
      dbService.reserveVenues(first, f.user.id, { venueIds: [f.venues[0].id] }),
      dbService.reserveVenues(second, f.user.id, { venueIds: [f.venues[1].id] }),
    ]);
    expect(parallel).toHaveLength(2);
    const third = await f.event(3, { startAt: '2030-06-03T11:00:00.000Z', endAt: '2030-06-03T12:00:00.000Z' });
    const fourth = await f.event(4, { startAt: '2030-06-03T12:00:00.000Z', endAt: '2030-06-03T13:00:00.000Z' });
    const adjacent = await Promise.all([
      dbService.reserveVenues(third, f.user.id, { venueIds: [f.venues[0].id] }),
      dbService.reserveVenues(fourth, f.user.id, { venueIds: [f.venues[0].id] }),
    ]);
    expect(adjacent).toHaveLength(2);
    expect(await prisma.venueReservation.count({ where: { venueId: f.venues[0].id, status: 'CONFIRMED' } })).toBe(3);
  });

  it('serializes a booking against a conflicting maintenance block', async () => {
    const f = await fixture(); const eventId = await f.event(1);
    const attempts = await Promise.allSettled([
      dbService.reserveVenues(eventId, f.user.id, { venueIds: [f.venues[0].id] }),
      dbService.createMaintenance(f.venues[0].id, { ...defaultInterval, description: 'Contended maintenance' }),
    ]);
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((attempt) => attempt.status === 'rejected' && attempt.reason?.status === 409)).toHaveLength(1);
    expect(await prisma.venueReservation.count({ where: { venueId: f.venues[0].id, status: 'CONFIRMED' } })).toBe(1);
  });

  it('serializes same-event allocations at the approved maximum', async () => {
    const f = await fixture(3); const eventId = await f.event(1, defaultInterval, 2);
    await dbService.reserveVenues(eventId, f.user.id, { venueIds: [f.venues[0].id] });
    const attempts = await Promise.allSettled([
      dbService.reserveVenues(eventId, f.user.id, { venueIds: [f.venues[1].id] }),
      dbService.reserveVenues(eventId, f.user.id, { venueIds: [f.venues[2].id] }),
    ]);
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((attempt) => attempt.status === 'rejected' && attempt.reason?.code === 'VENUE_QUANTITY_EXCEEDED')).toHaveLength(1);
    expect(await prisma.venueReservation.count({ where: { eventId, status: 'CONFIRMED' } })).toBe(2);
  });

  afterAll(async () => {
    if (!enabled) return;
    if (created.venues.length) await prisma.venueReservation.deleteMany({ where: { venueId: { in: created.venues } } });
    if (created.events.length) await prisma.event.deleteMany({ where: { id: { in: created.events } } });
    if (created.venues.length) await prisma.venue.deleteMany({ where: { id: { in: created.venues } } });
    if (created.types.length) await prisma.venueType.deleteMany({ where: { id: { in: created.types } } });
    if (created.users.length) await prisma.user.deleteMany({ where: { id: { in: created.users } } });
    if (created.festivals.length) await prisma.festival.deleteMany({ where: { id: { in: created.festivals } } });
    await prisma.$disconnect();
  });
});
