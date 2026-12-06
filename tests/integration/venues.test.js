import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createVenueService } from '@festos/core';
import { getPrismaClient } from '@festos/database';

const enabled = Boolean(process.env.TEST_DATABASE_URL);
const prisma = enabled ? getPrismaClient() : null;
const madeEvents = [];
const madeVenues = [];
const madeTypes = [];
const madeLayouts = [];
const madeFestivals = [];
const madeUsers = [];
const service = enabled ? createVenueService({ db: prisma }) : null;
const interval = { startAt: '2030-06-03T09:00:00.000Z', endAt: '2030-06-03T11:00:00.000Z' };

async function fixtures(maxQuantity = 1) {
  const suffix = randomUUID();
  const user = await prisma.user.create({ data: { name: 'Venue Test Organizer', email: `venue-${suffix}@iiits.in`, passwordHash: 'test-hash', collegeName: 'IIIT Sri City', studentType: 'INTERNAL' } });
  madeUsers.push(user.id);
  const type = await prisma.venueType.create({ data: { name: `Test room ${suffix}` } });
  madeTypes.push(type.id);
  const venue = await prisma.venue.create({ data: { venueTypeId: type.id, name: `Room ${suffix}`, building: 'Test Building', capacity: 40 } });
  madeVenues.push(venue.id);
  async function addVenue(index) { const value = await prisma.venue.create({ data: { venueTypeId: type.id, name: `Room ${suffix} ${index}`, building: 'Test Building', capacity: 40 } }); madeVenues.push(value.id); return value; }
  const festival = await prisma.festival.create({ data: { name: `Test ${suffix}`, slug: `venue-${suffix}` } });
  madeFestivals.push(festival.id);
  const edition = await prisma.festivalEdition.create({ data: { festivalId: festival.id, name: 'Test Edition', year: 2030, startAt: new Date('2030-06-01T00:00:00.000Z'), endAt: new Date('2030-06-10T23:59:00.000Z') } });
  async function makeOtherEdition() { const other = await prisma.festival.create({ data: { name: `Other ${suffix}`, slug: `venue-other-${suffix}` } }); madeFestivals.push(other.id); return prisma.festivalEdition.create({ data: { festivalId: other.id, name: 'Other Edition', year: 2030, startAt: new Date('2030-06-01T00:00:00.000Z'), endAt: new Date('2030-06-10T23:59:00.000Z') } }); }
  const baseConfig = { name: 'Reservation test', description: 'Testing reservations without participant inventory.', category: 'Workshop', ...interval, registrationOpenAt: '2030-05-01T09:00:00.000Z', registrationCloseAt: '2030-06-02T09:00:00.000Z', registrationType: 'INDIVIDUAL', bookingMode: 'CAPACITY', minTeamSize: 1, maxTeamSize: 1, eligibility: 'ALL', venueRequirements: [{ venueTypeId: type.id, maxQuantity }] };
  async function makeEvent(index, times = interval, quantity = maxQuantity) {
    const event = await prisma.event.create({ data: { editionId: edition.id, createdById: user.id, name: `Event ${index}`, status: 'APPROVED' } });
    const config = { ...baseConfig, ...times };
    madeEvents.push(event.id);
    const proposal = await prisma.eventProposal.create({ data: { eventId: event.id, submittedById: user.id, version: 1, status: 'APPROVED', configuration: config, venueRequirements: { create: [{ venueTypeId: type.id, maxQuantity: quantity }] } } });
    await prisma.event.update({ where: { id: event.id }, data: { activeApprovedProposalId: proposal.id } });
    await prisma.eventOrganizer.create({ data: { eventId: event.id, userId: user.id } });
    return event.id;
  }
  return { user, venue, type, makeEvent, addVenue, makeOtherEdition };
}

describe.skipIf(!enabled)('venue reservation engine against isolated PostgreSQL', () => {
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (!url.pathname.includes('test')) throw new Error('Venue integration tests require an isolated test database.');
    await prisma.$connect();
  });

  it('atomically reserves a room, permits adjacent intervals and cancels reservation history', async () => {
    const f = await fixtures();
    const first = await f.makeEvent(1);
    const booked = await service.reserveVenues(first, f.user.id, { venueIds: [f.venue.id] });
    expect(booked.allocations).toHaveLength(1);
    const reservation = booked.allocations[0];
    const adjacentEvent = await f.makeEvent(2, { startAt: '2030-06-03T11:00:00.000Z', endAt: '2030-06-03T12:00:00.000Z' });
    const adjacent = await service.reserveVenues(adjacentEvent, f.user.id, { venueIds: [f.venue.id] });
    expect(adjacent.allocations).toHaveLength(1);
    await service.releaseVenue(first, reservation.id, f.user.id);
    expect(await prisma.venueReservation.findUnique({ where: { id: reservation.id } })).toMatchObject({ status: 'CANCELLED' });
  });

  it('enforces cross-event overlap, approved quantity and organizer access', async () => {
    const f = await fixtures();
    const first = await f.makeEvent(1); const second = await f.makeEvent(2);
    const otherEdition = await f.makeOtherEdition();
    await prisma.event.update({ where: { id: second }, data: { editionId: otherEdition.id } });
    await service.reserveVenues(first, f.user.id, { venueIds: [f.venue.id] });
    await expect(service.reserveVenues(second, f.user.id, { venueIds: [f.venue.id] })).rejects.toMatchObject({ status: 409, code: 'VENUE_CONFLICT' });
    await expect(service.reserveVenues(first, f.user.id, { venueIds: [f.venue.id] })).rejects.toMatchObject({ status: 409, code: 'VENUE_ALREADY_ASSIGNED' });
    await expect(service.reserveVenues(second, randomUUID(), { venueIds: [f.venue.id] })).rejects.toMatchObject({ status: 403, code: 'EVENT_ACCESS_DENIED' });
  });

  it('requires a complete seat layout for exact-seat venue allocation', async () => {
    const f = await fixtures();
    const layout = await service.createLayout({ venueTypeId: f.type.id, name: 'Four-seat test grid', capacity: 4, rows: 2, columns: 2 });
    madeLayouts.push(layout.id);
    const exactVenue = await service.createVenue({ venueTypeId: f.type.id, layoutId: layout.id, name: `Four seat room ${randomUUID()}`, building: 'Seat Test', capacity: 4, isActive: true });
    madeVenues.push(exactVenue.id);
    const eventId = await f.makeEvent(1);
    const proposal = await prisma.event.findUnique({ where: { id: eventId }, select: { activeApprovedProposalId: true } });
    const stored = await prisma.eventProposal.findUnique({ where: { id: proposal.activeApprovedProposalId } });
    await prisma.eventProposal.update({ where: { id: stored.id }, data: { configuration: { ...stored.configuration, bookingMode: 'EXACT_SEAT' } } });
    const reserved = await service.reserveVenues(eventId, f.user.id, { venueIds: [exactVenue.id] });
    expect(reserved.allocations).toHaveLength(1);
    const other = await f.makeEvent(2);
    const otherProposal = await prisma.event.findUnique({ where: { id: other }, select: { activeApprovedProposalId: true } });
    const otherStored = await prisma.eventProposal.findUnique({ where: { id: otherProposal.activeApprovedProposalId } });
    await prisma.eventProposal.update({ where: { id: otherStored.id }, data: { configuration: { ...otherStored.configuration, bookingMode: 'EXACT_SEAT' } } });
    await expect(service.reserveVenues(other, f.user.id, { venueIds: [f.venue.id] })).rejects.toMatchObject({ status: 422, code: 'SEAT_LAYOUT_REQUIRED' });
  });

  it('blocks maintenance conflicts, publishes allocated events, and releases venues on cancellation', async () => {
    const f = await fixtures(); const eventId = await f.makeEvent(1);
    const allocation = await service.reserveVenues(eventId, f.user.id, { venueIds: [f.venue.id] });
    await expect(service.createMaintenance(f.venue.id, interval)).rejects.toMatchObject({ status: 409, code: 'VENUE_CONFLICT' });
    const maintenance = await service.createMaintenance(f.venue.id, { startAt: '2030-06-03T11:00:00.000Z', endAt: '2030-06-03T12:00:00.000Z', description: 'Test maintenance' });
    await service.cancelMaintenance(maintenance.id);
    const published = await service.publishEvent(eventId, f.user.id);
    expect(published.status).toBe('PUBLISHED');
    const cancelled = await service.cancelEvent(eventId, f.user.id);
    expect(cancelled.status).toBe('CANCELLED');
    expect(await prisma.venueReservation.count({ where: { eventId, status: 'CONFIRMED' } })).toBe(0);
    expect(await prisma.venueReservation.findUnique({ where: { id: allocation.allocations[0].id } })).toMatchObject({ status: 'CANCELLED' });
  });

  it('rolls back every room when a multi-room request conflicts and enforces approved quantity', async () => {
    const f = await fixtures(2); const secondVenue = await f.addVenue(2);
    const competitor = await f.makeEvent(1); const target = await f.makeEvent(2);
    await service.reserveVenues(competitor, f.user.id, { venueIds: [secondVenue.id] });
    await expect(service.reserveVenues(target, f.user.id, { venueIds: [f.venue.id, secondVenue.id] })).rejects.toMatchObject({ status: 409, code: 'VENUE_CONFLICT' });
    expect(await prisma.venueReservation.count({ where: { eventId: target, status: 'CONFIRMED' } })).toBe(0);
    const limited = await f.makeEvent(3, interval, 1);
    await expect(service.reserveVenues(limited, f.user.id, { venueIds: [f.venue.id, secondVenue.id] })).rejects.toMatchObject({ status: 409, code: 'VENUE_QUANTITY_EXCEEDED' });
    expect(await prisma.venueReservation.count({ where: { eventId: limited, status: 'CONFIRMED' } })).toBe(0);
  });

  it('keeps the old schedule when applying an approved revision conflicts, then applies it atomically', async () => {
    const f = await fixtures(); const eventId = await f.makeEvent(1);
    await service.reserveVenues(eventId, f.user.id, { venueIds: [f.venue.id] });
    const blocker = await f.makeEvent(2);
    await prisma.eventProposal.update({ where: { id: (await prisma.event.findUnique({ where: { id: blocker } })).activeApprovedProposalId }, data: { configuration: { ...(await prisma.eventProposal.findFirst({ where: { eventId: blocker } })).configuration, startAt: '2030-06-04T09:00:00.000Z', endAt: '2030-06-04T11:00:00.000Z' } } });
    await service.reserveVenues(blocker, f.user.id, { venueIds: [f.venue.id] });
    const event = await prisma.event.findUnique({ where: { id: eventId }, include: { activeApprovedProposal: true } });
    const configuration = { ...event.activeApprovedProposal.configuration, name: 'Rescheduled workshop', startAt: '2030-06-04T09:00:00.000Z', endAt: '2030-06-04T11:00:00.000Z' };
    const revision = await prisma.eventProposal.create({ data: { eventId, submittedById: f.user.id, version: 2, status: 'APPROVED', configuration, venueRequirements: { create: [{ venueTypeId: f.type.id, maxQuantity: 1 }] } } });
    await expect(service.applyRevision(eventId, f.user.id, { proposalId: revision.id })).rejects.toMatchObject({ status: 409, code: 'VENUE_CONFLICT' });
    const preserved = await prisma.event.findUnique({ where: { id: eventId, }, include: { activeApprovedProposal: true, venueReservations: { where: { status: 'CONFIRMED' } } } });
    expect(preserved.activeApprovedProposalId).not.toBe(revision.id);
    expect(preserved.venueReservations[0].startAt.toISOString()).toBe(interval.startAt);
    const successful = { ...configuration, startAt: '2030-06-05T09:00:00.000Z', endAt: '2030-06-05T11:00:00.000Z' };
    await prisma.eventProposal.update({ where: { id: revision.id }, data: { configuration: successful } });
    const applied = await service.applyRevision(eventId, f.user.id, { proposalId: revision.id });
    expect(applied.activeApprovedProposalId).toBe(revision.id);
    expect(applied.venueReservations[0].startAt.toISOString()).toBe(successful.startAt);
  });

  it('uses PostgreSQL exclusion constraint as final protection for conflicting writes', async () => {
    const f = await fixtures(); const eventId = await f.makeEvent(1);
    await service.reserveVenues(eventId, f.user.id, { venueIds: [f.venue.id] });
    const secondEvent = await f.makeEvent(2);
    await expect(prisma.venueReservation.create({ data: { eventId: secondEvent, venueId: f.venue.id, startAt: new Date(interval.startAt), endAt: new Date(interval.endAt), purpose: 'EVENT' } })).rejects.toMatchObject({ code: 'P2039', meta: { driverAdapterError: { cause: { originalCode: '23P01', originalMessage: expect.stringContaining('venue_reservations_no_overlap') } } } });
    expect(await prisma.venueReservation.count({ where: { venueId: f.venue.id, status: 'CONFIRMED' } })).toBe(1);
  });

  afterAll(async () => {
    if (!enabled) return;
    if (madeEvents.length) {
      await prisma.registrationMember.deleteMany({ where: { eventId: { in: madeEvents } } });
      await prisma.registration.deleteMany({ where: { eventId: { in: madeEvents } } });
      await prisma.eventSeat.deleteMany({ where: { eventId: { in: madeEvents } } });
      await prisma.eventRoom.deleteMany({ where: { eventId: { in: madeEvents } } });
    }
    if (madeVenues.length) await prisma.venueReservation.deleteMany({ where: { venueId: { in: madeVenues } } });
    if (madeEvents.length) await prisma.event.deleteMany({ where: { id: { in: madeEvents } } });
    if (madeVenues.length) await prisma.venue.deleteMany({ where: { id: { in: madeVenues } } });
    if (madeLayouts.length) await prisma.venueLayout.deleteMany({ where: { id: { in: madeLayouts } } });
    if (madeTypes.length) await prisma.venueType.deleteMany({ where: { id: { in: madeTypes } } });
    if (madeUsers.length) await prisma.user.deleteMany({ where: { id: { in: madeUsers } } });
    if (madeFestivals.length) await prisma.festival.deleteMany({ where: { id: { in: madeFestivals } } });
    await prisma.$disconnect();
  });
});
