import { eventSchemas, venueSchemas } from '@festos/shared';
import { AuthError } from '../auth/errors.js';
import { cancelEventRegistrations, ensureEventRoom, prepareEventInventory, retireEventRooms } from '../registrations/inventory.js';

const fail = (status, code, message) => new AuthError(status, code, message);
const txOptions = { maxWait: 5000, timeout: 12000 };

function errorChain(error) {
  const seen = new Set(); const found = [];
  function visit(value, depth = 0) {
    if (!value || depth > 5 || seen.has(value)) return;
    if (typeof value === 'object') {
      seen.add(value);
      for (const key of ['code', 'originalCode', 'constraint', 'message']) if (typeof value[key] === 'string') found.push(value[key]);
      for (const key of ['cause', 'meta', 'driverAdapterError', 'originalError', 'cause']) visit(value[key], depth + 1);
    }
  }
  visit(error);
  return found;
}

function isVenueConflict(error) {
  const details = errorChain(error).join(' ');
  return details.includes('23P01') || details.includes('venue_reservations_no_overlap') || /exclusion constraint/i.test(details);
}

function isRetryable(error) {
  const details = errorChain(error).join(' ');
  return details.includes('40P01') || details.includes('40001') || details.includes('P2034');
}

async function withRetries(work) {
  for (let attempt = 0; ; attempt += 1) {
    try { return await work(); }
    catch (error) {
      if (isVenueConflict(error)) throw fail(409, 'VENUE_CONFLICT', 'One or more selected venues were reserved by a conflicting request');
      if (!isRetryable(error) || attempt >= 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 15 * (attempt + 1)));
    }
  }
}

async function lockEvent(tx, id) {
  const rows = await tx.$queryRaw`SELECT id FROM events WHERE id = ${id}::uuid FOR UPDATE`;
  if (!rows.length) throw fail(404, 'EVENT_NOT_FOUND', 'Event not found');
}

async function lockVenue(tx, id) {
  const rows = await tx.$queryRaw`SELECT id FROM venues WHERE id = ${id}::uuid FOR UPDATE`;
  if (!rows.length) throw fail(404, 'VENUE_NOT_FOUND', 'Venue not found');
}

async function lockVenueIds(tx, ids) {
  for (const id of [...new Set(ids)].sort()) await lockVenue(tx, id);
}

async function assertOrganizer(tx, userId, eventId) {
  const assignment = await tx.eventOrganizer.findUnique({ where: { eventId_userId: { eventId, userId } } });
  if (!assignment) throw fail(403, 'EVENT_ACCESS_DENIED', 'You are not an organizer of this event');
}

async function loadEventConfig(tx, eventId) {
  const event = await tx.event.findUnique({ where: { id: eventId }, include: { activeApprovedProposal: { include: { venueRequirements: true } } } });
  if (!event) throw fail(404, 'EVENT_NOT_FOUND', 'Event not found');
  if (!event.activeApprovedProposal) throw fail(409, 'APPROVED_PROPOSAL_REQUIRED', 'The event does not have an approved active proposal');
  const config = eventSchemas.proposal.parse(event.activeApprovedProposal.configuration);
  return { event, proposal: event.activeApprovedProposal, config, requirements: event.activeApprovedProposal.venueRequirements };
}

function groupCounts(venues) {
  const result = new Map();
  for (const venue of venues) result.set(venue.venueTypeId, (result.get(venue.venueTypeId) ?? 0) + 1);
  return result;
}

function assertQuantities(venues, requirements) {
  const counts = groupCounts(venues);
  const limits = new Map(requirements.map((item) => [item.venueTypeId, item.maxQuantity]));
  for (const venue of venues) if (!limits.has(venue.venueTypeId)) throw fail(422, 'VENUE_TYPE_NOT_APPROVED', 'A selected venue type is not in the active approved proposal');
  for (const [venueTypeId, count] of counts) if (count > limits.get(venueTypeId)) throw fail(409, 'VENUE_QUANTITY_EXCEEDED', 'The approved maximum quantity for a venue type would be exceeded');
}

function assertVenueCompatibility(venues, config) {
  if (config.bookingMode === 'EXACT_SEAT' && venues.some((venue) => !venue.layout || venue.layout.rows == null || venue.layout.columns == null || venue.layout.seats.length !== venue.capacity)) {
    throw fail(422, 'SEAT_LAYOUT_REQUIRED', 'Exact-seat events require venues with a complete seat layout');
  }
}

function proposalTimes(config) {
  return { startAt: new Date(config.startAt), endAt: new Date(config.endAt) };
}

async function findOverlapping(tx, venueIds, { startAt, endAt }, excludedIds = []) {
  if (!venueIds.length) return [];
  return tx.venueReservation.findMany({
    where: {
      venueId: { in: venueIds }, status: 'CONFIRMED',
      startAt: { lt: endAt }, endAt: { gt: startAt },
      ...(excludedIds.length ? { id: { notIn: excludedIds } } : {}),
    }, select: { id: true, venueId: true, eventId: true, purpose: true },
  });
}

function reservationInclude() { return { venue: { include: { venueType: true, layout: { include: { seats: true } } } } }; }

export function createVenueService({ db, clock = () => new Date() }) {
  const client = typeof db === 'function' ? db : () => db;
  const now = () => clock();

  async function validateTargetVenues(tx, ids, config, requirements, { requireActive = true } = {}) {
    if (!ids.length) return [];
    const venues = await tx.venue.findMany({ where: { id: { in: ids } }, include: { layout: { include: { seats: true } } } });
    if (venues.length !== ids.length) throw fail(404, 'VENUE_NOT_FOUND', 'One or more selected venues do not exist');
    if (requireActive && venues.some((venue) => !venue.isActive)) throw fail(409, 'VENUE_INACTIVE', 'Inactive venues cannot be allocated');
    assertQuantities(venues, requirements);
    assertVenueCompatibility(venues, config);
    return venues;
  }

  async function validatePublishedAllocation(tx, event, proposal, config, requirements, reservations) {
    if (!reservations.length) throw fail(409, 'VENUE_CONFIRMATION_REQUIRED', 'Reserve at least one physical venue before publishing');
    const venues = reservations.map((reservation) => reservation.venue);
    if (venues.some((venue) => !venue.isActive)) throw fail(409, 'VENUE_INACTIVE', 'All allocated venues must be active');
    assertQuantities(venues, requirements);
    assertVenueCompatibility(venues, config);
    const { startAt, endAt } = proposalTimes(config);
    if (reservations.some((reservation) => reservation.startAt.getTime() !== startAt.getTime() || reservation.endAt.getTime() !== endAt.getTime())) {
      throw fail(409, 'VENUE_SCHEDULE_MISMATCH', 'All venue reservations must match the active approved event interval');
    }
    if (event.activeApprovedProposalId !== proposal.id) throw fail(409, 'STALE_APPROVED_PROPOSAL', 'The active proposal changed during publication');
  }

  async function updateLayoutSeats(tx, layoutId, rows, columns) {
    await tx.layoutSeat.deleteMany({ where: { layoutId } });
    if (rows == null || columns == null) return;
    const seats = [];
    for (let row = 1; row <= rows; row += 1) {
      const rowLabel = String.fromCharCode(64 + row);
      for (let column = 1; column <= columns; column += 1) seats.push({ layoutId, label: `${rowLabel}${column}`, rowNumber: row, columnNumber: column });
    }
    await tx.layoutSeat.createMany({ data: seats });
  }

  return {
    async listLayouts() { return client().venueLayout.findMany({ include: { venueType: true, seats: { orderBy: [{ rowNumber: 'asc' }, { columnNumber: 'asc' }] }, _count: { select: { venues: true } } }, orderBy: [{ venueType: { name: 'asc' } }, { name: 'asc' }] }); },
    async createLayout(input) {
      const data = venueSchemas.layout.parse(input);
      return client().$transaction(async (tx) => {
        if (!await tx.venueType.findUnique({ where: { id: data.venueTypeId } })) throw fail(404, 'VENUE_TYPE_NOT_FOUND', 'Venue type not found');
        const layout = await tx.venueLayout.create({ data: { ...data, rows: data.rows ?? null, columns: data.columns ?? null } });
        await updateLayoutSeats(tx, layout.id, data.rows ?? null, data.columns ?? null);
        return tx.venueLayout.findUnique({ where: { id: layout.id }, include: { venueType: true, seats: true } });
      }, txOptions);
    },
    async updateLayout(id, input) {
      const data = venueSchemas.layout.parse(input);
      return client().$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM venue_layouts WHERE id = ${id}::uuid FOR UPDATE`;
        const current = await tx.venueLayout.findUnique({ where: { id } });
        if (!current) throw fail(404, 'LAYOUT_NOT_FOUND', 'Venue layout not found');
        if (await tx.venue.count({ where: { layoutId: id } })) throw fail(409, 'LAYOUT_IN_USE', 'Create a new layout version before changing a layout assigned to a venue');
        if (!await tx.venueType.findUnique({ where: { id: data.venueTypeId } })) throw fail(404, 'VENUE_TYPE_NOT_FOUND', 'Venue type not found');
        await tx.venueLayout.update({ where: { id }, data: { ...data, rows: data.rows ?? null, columns: data.columns ?? null } });
        await updateLayoutSeats(tx, id, data.rows ?? null, data.columns ?? null);
        return tx.venueLayout.findUnique({ where: { id }, include: { venueType: true, seats: true } });
      }, txOptions);
    },
    async listVenues() { return client().venue.findMany({ include: { venueType: true, layout: { include: { seats: true } } }, orderBy: [{ building: 'asc' }, { name: 'asc' }] }); },
    async createVenue(input) {
      const data = venueSchemas.venue.parse(input);
      return client().$transaction(async (tx) => {
        if (data.layoutId) {
          await tx.$queryRaw`SELECT id FROM venue_layouts WHERE id = ${data.layoutId}::uuid FOR UPDATE`;
          const layout = await tx.venueLayout.findUnique({ where: { id: data.layoutId } });
          if (!layout || layout.venueTypeId !== data.venueTypeId) throw fail(422, 'INVALID_VENUE_LAYOUT', 'The layout must belong to the selected venue type');
          if (layout.capacity !== data.capacity) throw fail(422, 'LAYOUT_CAPACITY_MISMATCH', 'Venue capacity must match its assigned layout');
        }
        if (!await tx.venueType.findUnique({ where: { id: data.venueTypeId } })) throw fail(404, 'VENUE_TYPE_NOT_FOUND', 'Venue type not found');
        return tx.venue.create({ data: { ...data, isActive: data.isActive ?? true }, include: { venueType: true, layout: { include: { seats: true } } } });
      }, txOptions);
    },
    async updateVenue(id, input) {
      const data = venueSchemas.venue.parse(input);
      return client().$transaction(async (tx) => {
        await lockVenue(tx, id);
        const current = await tx.venue.findUnique({ where: { id } });
        if (!current) throw fail(404, 'VENUE_NOT_FOUND', 'Venue not found');
        const [{ databaseNow }] = await tx.$queryRaw`SELECT clock_timestamp() AS "databaseNow"`;
        const changesPhysicalSpec = current.venueTypeId !== data.venueTypeId || current.layoutId !== (data.layoutId ?? null) || current.capacity !== data.capacity;
        const hasFutureReservations = await tx.venueReservation.findFirst({ where: { venueId: id, status: 'CONFIRMED', endAt: { gt: databaseNow } }, select: { id: true } });
        if (data.isActive === false && hasFutureReservations) throw fail(409, 'VENUE_HAS_FUTURE_RESERVATIONS', 'A venue with future confirmed reservations cannot be deactivated');
        if (changesPhysicalSpec && hasFutureReservations) throw fail(409, 'VENUE_HAS_FUTURE_RESERVATIONS', 'A venue with future confirmed reservations cannot have its type, layout or capacity changed');
        if (data.layoutId) {
          await tx.$queryRaw`SELECT id FROM venue_layouts WHERE id = ${data.layoutId}::uuid FOR UPDATE`;
          const layout = await tx.venueLayout.findUnique({ where: { id: data.layoutId } });
          if (!layout || layout.venueTypeId !== data.venueTypeId || layout.capacity !== data.capacity) throw fail(422, 'INVALID_VENUE_LAYOUT', 'Venue type and capacity must match the assigned layout');
        }
        if (!await tx.venueType.findUnique({ where: { id: data.venueTypeId } })) throw fail(404, 'VENUE_TYPE_NOT_FOUND', 'Venue type not found');
        return tx.venue.update({ where: { id }, data, include: { venueType: true, layout: { include: { seats: true } } } });
      }, txOptions);
    },
    async schedule(input = {}) {
      const data = venueSchemas.availability.parse(input);
      const from = data.from ? new Date(data.from) : now();
      const to = data.to ? new Date(data.to) : new Date(from.getTime() + 90 * 86400000);
      return client().venueReservation.findMany({ where: { startAt: { lt: to }, endAt: { gt: from } }, include: { venue: { include: { venueType: true } }, event: { select: { id: true, name: true, status: true } } }, orderBy: [{ startAt: 'asc' }, { venueId: 'asc' }] });
    },
    async createMaintenance(venueId, input) {
      const data = venueSchemas.maintenance.parse(input);
      try {
        return await withRetries(() => client().$transaction(async (tx) => {
          await lockVenue(tx, venueId);
          const venue = await tx.venue.findUnique({ where: { id: venueId } });
          if (!venue || !venue.isActive) throw fail(409, 'VENUE_INACTIVE', 'Maintenance blocks require an active venue');
          const interval = { startAt: new Date(data.startAt), endAt: new Date(data.endAt) };
          if ((await findOverlapping(tx, [venueId], interval)).length) throw fail(409, 'VENUE_CONFLICT', 'This maintenance interval overlaps a confirmed reservation');
          return tx.venueReservation.create({ data: { venueId, ...interval, purpose: 'MAINTENANCE', description: data.description ?? null }, include: reservationInclude() });
        }, txOptions));
      } catch (error) { if (isVenueConflict(error)) throw fail(409, 'VENUE_CONFLICT', 'This maintenance interval overlaps a confirmed reservation'); throw error; }
    },
    async cancelMaintenance(reservationId) {
      const reservation = await client().venueReservation.findUnique({ where: { id: reservationId } });
      if (!reservation || reservation.purpose !== 'MAINTENANCE') throw fail(404, 'MAINTENANCE_NOT_FOUND', 'Maintenance block not found');
      return client().$transaction(async (tx) => {
        await lockVenue(tx, reservation.venueId);
        const current = await tx.venueReservation.findUnique({ where: { id: reservationId } });
        if (!current || current.purpose !== 'MAINTENANCE') throw fail(404, 'MAINTENANCE_NOT_FOUND', 'Maintenance block not found');
        if (current.status === 'CANCELLED') return current;
        return tx.venueReservation.update({ where: { id: reservationId }, data: { status: 'CANCELLED' }, include: reservationInclude() });
      }, txOptions);
    },
    async availableVenues(eventId, userId) {
      const assignment = await client().eventOrganizer.findUnique({ where: { eventId_userId: { eventId, userId } } });
      if (!assignment) throw fail(403, 'EVENT_ACCESS_DENIED', 'You are not an organizer of this event');
      const event = await client().event.findUnique({ where: { id: eventId }, include: { activeApprovedProposal: { include: { venueRequirements: { include: { venueType: true } } } } } });
      if (!event || !event.activeApprovedProposal) throw fail(404, 'APPROVED_PROPOSAL_REQUIRED', 'An active approved proposal is required');
      const config = eventSchemas.proposal.parse(event.activeApprovedProposal.configuration);
      const interval = proposalTimes(config);
      const existing = await client().venueReservation.findMany({ where: { eventId, purpose: 'EVENT', status: 'CONFIRMED' }, include: reservationInclude(), orderBy: { venueId: 'asc' } });
      const existingIds = new Set(existing.map((item) => item.venueId));
      const availability = [];
      for (const requirement of event.activeApprovedProposal.venueRequirements) {
        const candidates = await client().venue.findMany({ where: { isActive: true, venueTypeId: requirement.venueTypeId, ...(config.bookingMode === 'EXACT_SEAT' ? { layout: { is: { rows: { not: null }, columns: { not: null } } } } : {}) }, include: { layout: { include: { seats: true } }, venueType: true }, orderBy: [{ building: 'asc' }, { name: 'asc' }] });
        const remaining = Math.max(0, requirement.maxQuantity - existing.filter((item) => item.venue.venueTypeId === requirement.venueTypeId).length);
        const eligible = candidates.filter((venue) => !existingIds.has(venue.id) && (config.bookingMode !== 'EXACT_SEAT' || venue.layout?.seats.length === venue.capacity));
        const conflicts = eligible.length ? await client().venueReservation.findMany({ where: { venueId: { in: eligible.map((venue) => venue.id) }, status: 'CONFIRMED', startAt: { lt: interval.endAt }, endAt: { gt: interval.startAt } }, select: { venueId: true } }) : [];
        const conflictIds = new Set(conflicts.map((row) => row.venueId));
        availability.push({ venueType: requirement.venueType, maxQuantity: requirement.maxQuantity, alreadyAllocated: existing.filter((item) => item.venue.venueTypeId === requirement.venueTypeId), remainingQuantity: remaining, available: eligible.filter((venue) => !conflictIds.has(venue.id)) });
      }
      return { eventId, startAt: interval.startAt, endAt: interval.endAt, requirements: availability };
    },
    async eventReservations(eventId, userId) {
      const assignment = await client().eventOrganizer.findUnique({ where: { eventId_userId: { eventId, userId } } });
      if (!assignment) throw fail(403, 'EVENT_ACCESS_DENIED', 'You are not an organizer of this event');
      const event = await client().event.findUnique({ where: { id: eventId }, include: { activeApprovedProposal: true, venueReservations: { where: { purpose: 'EVENT' }, include: reservationInclude(), orderBy: [{ createdAt: 'asc' }, { venueId: 'asc' }] } } });
      if (!event) throw fail(404, 'EVENT_NOT_FOUND', 'Event not found');
      return event;
    },
    async reserveVenues(eventId, userId, input) {
      const { venueIds } = venueSchemas.reservation.parse(input);
      try {
        return await withRetries(() => client().$transaction(async (tx) => {
          await lockEvent(tx, eventId);
          await assertOrganizer(tx, userId, eventId);
          let event = await tx.event.findUnique({ where: { id: eventId } });
          if (!event) throw fail(404, 'EVENT_NOT_FOUND', 'Event not found');
          if (!['APPROVED', 'PUBLISHED'].includes(event.status)) throw fail(409, 'EVENT_NOT_APPROVED', 'Only approved events can reserve venues');
          if (event.status === 'CANCELLED') throw fail(409, 'EVENT_CANCELLED', 'Cancelled events cannot reserve venues');
          let existing = await tx.venueReservation.findMany({ where: { eventId, purpose: 'EVENT', status: 'CONFIRMED' }, include: { venue: true } });
          const existingIds = new Set(existing.map((item) => item.venueId));
          if (venueIds.some((id) => existingIds.has(id))) throw fail(409, 'VENUE_ALREADY_ASSIGNED', 'An event cannot reserve the same venue twice');
          await lockVenueIds(tx, venueIds);
          const { event: refreshedEvent, proposal, config, requirements } = await loadEventConfig(tx, eventId);
          event = refreshedEvent;
          if (!['APPROVED', 'PUBLISHED'].includes(event.status)) throw fail(409, 'EVENT_NOT_APPROVED', 'Only approved events can reserve venues');
          existing = await tx.venueReservation.findMany({ where: { eventId, purpose: 'EVENT', status: 'CONFIRMED' }, include: { venue: true } });
          const selected = await validateTargetVenues(tx, venueIds, config, requirements);
          assertQuantities([...existing.map((item) => item.venue), ...selected], requirements);
          const interval = proposalTimes(config);
          if ((await findOverlapping(tx, venueIds, interval)).length) throw fail(409, 'VENUE_CONFLICT', 'One or more selected venues are unavailable for the approved event interval');
          await tx.venueReservation.createMany({ data: venueIds.map((venueId) => ({ eventId, venueId, ...interval, purpose: 'EVENT' })) });
          const allocations = await tx.venueReservation.findMany({ where: { eventId, purpose: 'EVENT', status: 'CONFIRMED' }, include: reservationInclude(), orderBy: { venueId: 'asc' } });
          if (event.status === 'PUBLISHED') {
            await prepareEventInventory(tx, eventId);
            for (const allocation of allocations.filter((item) => venueIds.includes(item.venueId))) await ensureEventRoom(tx, eventId, allocation, config.bookingMode);
          }
          return { eventId, activeProposalId: proposal.id, allocations };
        }, txOptions));
      } catch (error) { if (isVenueConflict(error)) throw fail(409, 'VENUE_CONFLICT', 'One or more selected venues conflict with another confirmed reservation'); throw error; }
    },
    async releaseVenue(eventId, reservationId, userId) {
      return client().$transaction(async (tx) => {
        await lockEvent(tx, eventId);
        await assertOrganizer(tx, userId, eventId);
        const reservation = await tx.venueReservation.findFirst({ where: { id: reservationId, eventId, purpose: 'EVENT' } });
        if (!reservation) throw fail(404, 'VENUE_RESERVATION_NOT_FOUND', 'Venue reservation not found');
        await lockVenue(tx, reservation.venueId);
        const event = await tx.event.findUnique({ where: { id: eventId } });
        if (reservation.status === 'CANCELLED') return reservation;
        if (event.status === 'PUBLISHED') {
          const active = await tx.registration.findMany({ where: { eventId, status: { in: ['HELD', 'CONFIRMED'] } }, select: { id: true } });
          await prepareEventInventory(tx, eventId, { registrationIds: active.map((item) => item.id) });
          await retireEventRooms(tx, eventId, [reservationId]);
        }
        if (event.status === 'PUBLISHED' && await tx.venueReservation.count({ where: { eventId, purpose: 'EVENT', status: 'CONFIRMED' } }) <= 1) throw fail(409, 'PUBLISHED_EVENT_REQUIRES_VENUE', 'A published event must keep at least one confirmed venue');
        return tx.venueReservation.update({ where: { id: reservationId }, data: { status: 'CANCELLED' }, include: reservationInclude() });
      }, txOptions);
    },
    async applyRevision(eventId, userId, input) {
      const data = venueSchemas.applyRevision.parse(input);
      try {
        return await withRetries(() => client().$transaction(async (tx) => {
          await lockEvent(tx, eventId);
          await assertOrganizer(tx, userId, eventId);
          let current = await tx.event.findUnique({ where: { id: eventId }, include: { activeApprovedProposal: true } });
          if (!current) throw fail(404, 'EVENT_NOT_FOUND', 'Event not found');
          if (current.status === 'CANCELLED') throw fail(409, 'EVENT_CANCELLED', 'Cancelled events cannot apply revisions');
          let proposal = await tx.eventProposal.findUnique({ where: { id: data.proposalId }, include: { venueRequirements: true } });
          if (!proposal || proposal.eventId !== eventId || proposal.status !== 'APPROVED') throw fail(409, 'APPROVED_REVISION_REQUIRED', 'Choose an approved revision belonging to this event');
          if (current.activeApprovedProposal && proposal.version <= current.activeApprovedProposal.version) throw fail(409, 'STALE_APPROVED_PROPOSAL', 'A newer or equal revision is already active');
          const config = eventSchemas.proposal.parse(proposal.configuration);
          const old = await tx.venueReservation.findMany({ where: { eventId, purpose: 'EVENT', status: 'CONFIRMED' }, include: { venue: true } });
          const targetIds = data.venueIds ?? old.map((reservation) => reservation.venueId);
          if (current.status === 'PUBLISHED' && targetIds.length === 0) throw fail(409, 'PUBLISHED_EVENT_REQUIRES_VENUE', 'A published event must keep at least one confirmed venue');
          await lockVenueIds(tx, [...old.map((item) => item.venueId), ...targetIds]);
          if (current.status === 'PUBLISHED') {
            const active = await tx.registration.findMany({ where: { eventId, status: { in: ['HELD', 'CONFIRMED'] } }, select: { id: true, status: true } });
            const prepared = await prepareEventInventory(tx, eventId, { registrationIds: active.map((item) => item.id) });
            const hasActive = prepared.registrations.some((item) => ['HELD', 'CONFIRMED'].includes(item.status));
            const oldConfiguration = current.activeApprovedProposal?.configuration;
            const configChanged = oldConfiguration && ['startAt', 'endAt', 'bookingMode', 'registrationType', 'minTeamSize', 'maxTeamSize', 'eligibility'].some((key) => oldConfiguration[key] !== config[key]);
            const requirementsChanged = oldConfiguration && JSON.stringify(oldConfiguration.venueRequirements) !== JSON.stringify(config.venueRequirements);
            const oldVenueIds = new Set(old.map((item) => item.venueId));
            const targetVenueIds = new Set(targetIds);
            const venueSetChanged = oldVenueIds.size !== targetVenueIds.size || [...oldVenueIds].some((id) => !targetVenueIds.has(id));
            if (hasActive && (configChanged || requirementsChanged || venueSetChanged)) throw fail(409, 'VENUE_HAS_ACTIVE_REGISTRATIONS', 'Occupied event registrations prevent venue or registration changes');
          }
          current = await tx.event.findUnique({ where: { id: eventId }, include: { activeApprovedProposal: true } });
          proposal = await tx.eventProposal.findUnique({ where: { id: data.proposalId }, include: { venueRequirements: true } });
          if (current.activeApprovedProposal && proposal.version <= current.activeApprovedProposal.version) throw fail(409, 'STALE_APPROVED_PROPOSAL', 'A newer or equal revision is already active');
          const selected = await validateTargetVenues(tx, targetIds, config, proposal.venueRequirements);
          const interval = proposalTimes(config);
          const oldIds = old.map((reservation) => reservation.id);
          if ((await findOverlapping(tx, targetIds, interval, oldIds)).length) throw fail(409, 'VENUE_CONFLICT', 'The approved revision conflicts with another venue reservation');
          const targetSet = new Set(targetIds);
          const removedReservations = old.filter((item) => !targetSet.has(item.venueId));
          await retireEventRooms(tx, eventId, removedReservations.map((item) => item.id));
          await tx.venueReservation.updateMany({ where: { id: { in: removedReservations.map((item) => item.id) } }, data: { status: 'CANCELLED' } });
          const oldByVenue = new Map(old.map((item) => [item.venueId, item]));
          for (const venue of selected) {
            const existing = oldByVenue.get(venue.id);
            if (existing) await tx.venueReservation.update({ where: { id: existing.id }, data: interval });
            else await tx.venueReservation.create({ data: { eventId, venueId: venue.id, ...interval, purpose: 'EVENT' } });
          }
          await tx.event.update({ where: { id: eventId }, data: { activeApprovedProposalId: proposal.id, name: config.name, status: current.status === 'PUBLISHED' ? 'PUBLISHED' : 'APPROVED' } });
          if (current.status === 'PUBLISHED') {
            const activeReservations = await tx.venueReservation.findMany({ where: { eventId, purpose: 'EVENT', status: 'CONFIRMED' }, include: reservationInclude(), orderBy: { venueId: 'asc' } });
            for (const allocation of activeReservations) await ensureEventRoom(tx, eventId, allocation, config.bookingMode);
          }
          return tx.event.findUnique({ where: { id: eventId }, include: { activeApprovedProposal: true, venueReservations: { where: { purpose: 'EVENT', status: 'CONFIRMED' }, include: reservationInclude() } } });
        }, txOptions));
      } catch (error) { if (isVenueConflict(error)) throw fail(409, 'VENUE_CONFLICT', 'The approved revision conflicts with another venue reservation'); throw error; }
    },
    async publishEvent(eventId, userId) {
      return client().$transaction(async (tx) => {
        await lockEvent(tx, eventId);
        await assertOrganizer(tx, userId, eventId);
        const { event, proposal, config, requirements } = await loadEventConfig(tx, eventId);
        if (event.status === 'CANCELLED') throw fail(409, 'EVENT_CANCELLED', 'Cancelled events cannot be published');
        if (!['APPROVED', 'PUBLISHED'].includes(event.status)) throw fail(409, 'EVENT_NOT_APPROVED', 'Only approved events can be published');
        const reservations = await tx.venueReservation.findMany({ where: { eventId, purpose: 'EVENT', status: 'CONFIRMED' }, include: reservationInclude() });
        await lockVenueIds(tx, reservations.map((item) => item.venueId));
        const current = await loadEventConfig(tx, eventId);
        const currentReservations = await tx.venueReservation.findMany({ where: { eventId, purpose: 'EVENT', status: 'CONFIRMED' }, include: reservationInclude() });
        await validatePublishedAllocation(tx, event, proposal, config, requirements, currentReservations);
        if (current.proposal.id !== proposal.id) throw fail(409, 'STALE_APPROVED_PROPOSAL', 'The active proposal changed during publication');
        const published = await tx.event.update({ where: { id: eventId }, data: { status: 'PUBLISHED' }, include: { activeApprovedProposal: true, venueReservations: { where: { purpose: 'EVENT', status: 'CONFIRMED' }, include: reservationInclude() } } });
        await prepareEventInventory(tx, eventId);
        for (const allocation of published.venueReservations) await ensureEventRoom(tx, eventId, allocation, config.bookingMode);
        return published;
      }, txOptions);
    },
    async cancelEvent(eventId, userId) {
      return client().$transaction(async (tx) => {
        await lockEvent(tx, eventId);
        await assertOrganizer(tx, userId, eventId);
        const event = await tx.event.findUnique({ where: { id: eventId } });
        if (event.status === 'CANCELLED') return event;
        const reservations = await tx.venueReservation.findMany({ where: { eventId, purpose: 'EVENT', status: 'CONFIRMED' }, select: { id: true, venueId: true } });
        await lockVenueIds(tx, reservations.map((item) => item.venueId));
        await cancelEventRegistrations(tx, eventId);
        await tx.venueReservation.updateMany({ where: { id: { in: reservations.map((item) => item.id) } }, data: { status: 'CANCELLED' } });
        return tx.event.update({ where: { id: eventId }, data: { status: 'CANCELLED' }, include: { venueReservations: { orderBy: { createdAt: 'asc' } } } });
      }, txOptions);
    },
  };
}
