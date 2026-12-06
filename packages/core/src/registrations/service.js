import { createHash } from 'node:crypto';
import { eventSchemas, registrationSchemas } from '@festos/shared';
import { AuthError } from '../auth/errors.js';
import { lockEventRow, prepareEventInventory, releaseRegistrationAllocation } from './inventory.js';

const fail = (status, code, message) => new AuthError(status, code, message);
const txOptions = { maxWait: 10000, timeout: 20000 };
const HOLD_MS = 5 * 60 * 1000;

function errorStrings(error) {
  const values = []; const visited = new Set();
  function walk(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 6 || visited.has(value)) return;
    visited.add(value);
    for (const key of ['code', 'originalCode', 'constraint', 'message', 'originalMessage']) if (typeof value[key] === 'string') values.push(value[key]);
    for (const key of ['cause', 'meta', 'driverAdapterError', 'originalError']) walk(value[key], depth + 1);
  }
  walk(error);
  return values;
}
function uniqueViolation(error) { return errorStrings(error).some((item) => item === 'P2002' || item === '23505'); }
function retryable(error) { return errorStrings(error).some((item) => ['40P01', '40001', 'P2034'].includes(item)); }
function fingerprint(data) { return createHash('sha256').update(JSON.stringify(data)).digest('hex'); }
function parseConfiguration(event) {
  if (!event.activeApprovedProposal) throw fail(409, 'APPROVED_PROPOSAL_REQUIRED', 'The event has no active approved proposal');
  return eventSchemas.proposal.parse(event.activeApprovedProposal.configuration);
}
function registrationInclude() {
  return {
    room: { include: { venueReservation: { include: { venue: { include: { venueType: true } } } } } },
    seats: { orderBy: { seatLabel: 'asc' } },
    leader: { select: { id: true, name: true, email: true } },
    members: { include: { user: { select: { id: true, name: true, email: true, studentType: true } } }, orderBy: { createdAt: 'asc' } },
    event: { select: { id: true, name: true, status: true, activeApprovedProposal: true } },
  };
}

export function createRegistrationService({ db }) {
  const client = typeof db === 'function' ? db : () => db;

  async function requireStudent(tx, userId) {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive || user.role !== 'STUDENT') throw fail(403, 'STUDENT_REQUIRED', 'An active student account is required');
    return user;
  }

  async function requirePublishedEvent(tx, eventId) {
    const event = await tx.event.findUnique({ where: { id: eventId }, include: { activeApprovedProposal: true } });
    if (!event) throw fail(404, 'EVENT_NOT_FOUND', 'Event not found');
    if (event.status === 'CANCELLED') throw fail(409, 'EVENT_CANCELLED', 'Cancelled events do not accept registrations');
    if (event.status !== 'PUBLISHED') throw fail(409, 'EVENT_NOT_PUBLISHED', 'Registrations are available only for published events');
    return { event, config: parseConfiguration(event) };
  }

  function assertEligible(user, config) {
    if (config.eligibility === 'INTERNAL_ONLY' && user.studentType !== 'INTERNAL') throw fail(403, 'PARTICIPANT_NOT_ELIGIBLE', 'This event is limited to internal students');
    if (config.eligibility === 'EXTERNAL_ONLY' && user.studentType !== 'EXTERNAL') throw fail(403, 'PARTICIPANT_NOT_ELIGIBLE', 'This event is limited to external students');
  }

  function assertTeamSize(teamSize, config) {
    if (teamSize < 1 || teamSize > 5) throw fail(422, 'INVALID_TEAM_SIZE', 'Team size must be between one and five');
    if (config.registrationType === 'INDIVIDUAL' && teamSize !== 1) throw fail(422, 'INVALID_TEAM_SIZE', 'This event accepts individual registrations only');
    if (config.registrationType === 'TEAM' && (teamSize < config.minTeamSize || teamSize > config.maxTeamSize)) throw fail(422, 'INVALID_TEAM_SIZE', 'Team size is outside the approved range');
    if (config.registrationType === 'BOTH' && teamSize !== 1 && (teamSize < config.minTeamSize || teamSize > config.maxTeamSize)) throw fail(422, 'INVALID_TEAM_SIZE', 'Team size is outside the approved range');
    if (teamSize > config.maxTeamSize) throw fail(422, 'INVALID_TEAM_SIZE', 'Team size exceeds the approved maximum');
  }

  async function assertNotOrganizer(tx, eventId, userId) {
    if (await tx.eventOrganizer.findUnique({ where: { eventId_userId: { eventId, userId } } })) throw fail(403, 'ORGANIZER_CANNOT_REGISTER', 'Event organizers cannot register for their own event');
  }

  async function ensureRegistrationKey(tx, userId, operation, key, bodyFingerprint) {
    const unique = { userId_operation_key: { userId, operation, key } };
    const existing = await tx.registrationIdempotency.findUnique({ where: unique });
    if (existing) {
      if (existing.fingerprint !== bodyFingerprint) throw fail(409, 'IDEMPOTENCY_CONFLICT', 'This Idempotency-Key was already used with a different request');
      return { replay: true, result: existing.result };
    }
    await tx.registrationIdempotency.create({ data: { userId, operation, key, fingerprint: bodyFingerprint, result: {} } });
    return { replay: false };
  }

  async function finishRegistrationKey(tx, userId, operation, key, result) {
    await tx.registrationIdempotency.update({ where: { userId_operation_key: { userId, operation, key } }, data: { result } });
    return result;
  }

  async function runIdempotent({ userId, operation, key, bodyFingerprint, work }) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await client().$transaction(async (tx) => work(tx), txOptions);
      } catch (error) {
        if (uniqueViolation(error)) {
          const existing = await client().registrationIdempotency.findUnique({ where: { userId_operation_key: { userId, operation, key } } });
          if (existing) {
            if (existing.fingerprint !== bodyFingerprint) throw fail(409, 'IDEMPOTENCY_CONFLICT', 'This Idempotency-Key was already used with a different request');
            return existing.result;
          }
          const details = errorStrings(error).join(' ');
          if (details.includes('registrations_one_active_hold_per_leader')) throw fail(409, 'ACTIVE_HOLD_EXISTS', 'You already have an active hold for this event');
          if (details.includes('registration_members_one_active_event_participation')) throw fail(409, 'DUPLICATE_PARTICIPANT', 'A team member already has an active registration for this event');
          throw error;
        }
        if (!retryable(error) || attempt >= 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 20));
      }
    }
  }

  async function timeWindow(event, config, at, { hold = false } = {}) {
    if (hold && (at < new Date(config.registrationOpenAt) || at >= new Date(config.registrationCloseAt))) throw fail(409, 'REGISTRATION_CLOSED', 'The registration window is not open');
    if (event.status !== 'PUBLISHED') throw fail(409, event.status === 'CANCELLED' ? 'EVENT_CANCELLED' : 'EVENT_NOT_PUBLISHED', 'The event is not accepting registrations');
  }

  async function validateMemberList(tx, { eventId, registration, config, leader, input }) {
    const details = registrationSchemas.teamDetails.parse(input);
    const emails = details.memberEmails.map((email) => email.trim().toLowerCase());
    if (new Set(emails).size !== emails.length || emails.includes(leader.email.toLowerCase())) throw fail(409, 'DUPLICATE_PARTICIPANT', 'Team members must use distinct email addresses');
    if (emails.length !== registration.teamSize - 1) throw fail(422, 'INVALID_TEAM_SIZE', `Enter ${registration.teamSize - 1} additional team member email address(es)`);
    if (!emails.length) return { details, members: [] };
    const users = await tx.user.findMany({ where: { email: { in: emails } } });
    if (users.length !== emails.length) throw fail(422, 'INVALID_TEAM_MEMBER', 'One or more team members do not meet the event requirements');
    const byEmail = new Map(users.map((user) => [user.email.toLowerCase(), user]));
    const members = emails.map((email) => byEmail.get(email));
    if (members.some((user) => !user.isActive || user.role !== 'STUDENT')) throw fail(422, 'INVALID_TEAM_MEMBER', 'One or more team members do not meet the event requirements');
    if (members.some((user) => (config.eligibility === 'INTERNAL_ONLY' && user.studentType !== 'INTERNAL') || (config.eligibility === 'EXTERNAL_ONLY' && user.studentType !== 'EXTERNAL'))) throw fail(422, 'PARTICIPANT_NOT_ELIGIBLE', 'One or more team members do not meet this event eligibility');
    const ids = members.map((user) => user.id);
    const organizers = await tx.eventOrganizer.findMany({ where: { eventId, userId: { in: ids } }, select: { userId: true } });
    const existingMembers = await tx.registrationMember.findMany({ where: { eventId, userId: { in: ids }, isActive: true }, select: { userId: true } });
    if (organizers.length) throw fail(422, 'INVALID_TEAM_MEMBER', 'One or more team members do not meet the event requirements');
    if (existingMembers.length) throw fail(409, 'DUPLICATE_PARTICIPANT', 'A team member already has an active registration for this event');
    return { details, members };
  }

  async function assertOwnedHold(tx, registrationId, userId) {
    const registration = await tx.registration.findUnique({ where: { id: registrationId }, include: { event: { include: { activeApprovedProposal: true } }, room: true, leader: true } });
    if (!registration) throw fail(404, 'REGISTRATION_NOT_FOUND', 'Registration not found');
    if (registration.leaderId !== userId) throw fail(403, 'REGISTRATION_ACCESS_DENIED', 'Only the registration leader can manage this registration');
    return registration;
  }

  function parseIdempotencyKey(value) {
    const parsed = registrationSchemas.idempotencyKey.safeParse(value);
    if (!parsed.success) throw fail(422, 'IDEMPOTENCY_KEY_REQUIRED', 'Provide a valid Idempotency-Key header');
    return parsed.data;
  }

  return {
    async createHold(eventId, userId, input, rawKey) {
      const data = registrationSchemas.hold.parse(input);
      const key = parseIdempotencyKey(rawKey);
      const normalized = { eventId, roomId: data.roomId, teamSize: data.teamSize, seatIds: data.seatIds ? [...data.seatIds].sort() : null };
      const bodyFingerprint = fingerprint(normalized);
      return runIdempotent({ userId, operation: 'HOLD', key, bodyFingerprint, work: async (tx) => {
        await lockEventRow(tx, eventId);
        const prepared = await prepareEventInventory(tx, eventId, { seatIds: data.seatIds ?? [] });
        const duplicate = await ensureRegistrationKey(tx, userId, 'HOLD', key, bodyFingerprint);
        if (duplicate.replay) return duplicate.result;
        const { event, config } = await requirePublishedEvent(tx, eventId);
        const user = await requireStudent(tx, userId);
        assertEligible(user, config); assertTeamSize(data.teamSize, config); await assertNotOrganizer(tx, eventId, userId);
        await timeWindow(event, config, prepared.databaseNow, { hold: true });
        const room = prepared.rooms.find((row) => row.id === data.roomId);
        if (!room || room.status !== 'ACTIVE') throw fail(404, 'ROOM_NOT_FOUND', 'The selected event room is unavailable');
        const roomReservation = await tx.venueReservation.findUnique({ where: { id: room.venueReservationId }, include: { venue: true } });
        if (!roomReservation || roomReservation.eventId !== eventId || roomReservation.status !== 'CONFIRMED') throw fail(409, 'ROOM_NOT_AVAILABLE', 'The selected event room is unavailable');
        if (config.bookingMode === 'EXACT_SEAT') {
          if (!data.seatIds || data.seatIds.length !== data.teamSize) throw fail(422, 'INVALID_TEAM_SIZE', 'Select exactly one seat for each team member');
        } else if (data.seatIds?.length) throw fail(422, 'INVALID_SEAT_SELECTION', 'Capacity-based bookings do not accept seat IDs');
        if (await tx.registration.findFirst({ where: { eventId, leaderId: userId, status: 'HELD' }, select: { id: true } })) throw fail(409, 'ACTIVE_HOLD_EXISTS', 'You already have an active hold for this event');
        if (await tx.registrationMember.findFirst({ where: { eventId, userId, isActive: true }, select: { id: true } })) throw fail(409, 'DUPLICATE_PARTICIPANT', 'You already have an active registration for this event');
        let seats = [];
        if (config.bookingMode === 'EXACT_SEAT') {
          seats = await tx.eventSeat.findMany({ where: { id: { in: data.seatIds }, roomId: room.id, eventId, status: 'AVAILABLE' }, orderBy: { id: 'asc' } });
          if (seats.length !== data.teamSize) throw fail(409, 'SEAT_UNAVAILABLE', 'One or more selected seats are no longer available');
        } else {
          const allocated = await tx.$queryRaw`UPDATE event_rooms SET held_count = held_count + ${data.teamSize}, updated_at = clock_timestamp() WHERE id = ${room.id}::uuid AND event_id = ${eventId}::uuid AND status = 'ACTIVE' AND held_count + confirmed_count + ${data.teamSize} <= capacity RETURNING id`;
          if (!allocated.length) throw fail(409, 'CAPACITY_EXCEEDED', 'There is not enough remaining capacity in this room');
        }
        const expiresAt = new Date(prepared.databaseNow.getTime() + HOLD_MS);
        const registration = await tx.registration.create({ data: { eventId, roomId: room.id, leaderId: userId, teamSize: data.teamSize, status: 'HELD', source: 'DIRECT', expiresAt } });
        await tx.registrationMember.create({ data: { registrationId: registration.id, eventId, userId } });
        if (config.bookingMode === 'EXACT_SEAT') {
          const updated = await tx.eventSeat.updateMany({ where: { id: { in: data.seatIds }, roomId: room.id, eventId, status: 'AVAILABLE' }, data: { status: 'HELD', registrationId: registration.id } });
          if (updated.count !== data.teamSize) throw fail(409, 'SEAT_UNAVAILABLE', 'One or more selected seats are no longer available');
          await tx.eventRoom.update({ where: { id: room.id }, data: { heldCount: { increment: data.teamSize } } });
        }
        const result = { registrationId: registration.id, status: 'HELD', expiresAt: expiresAt.toISOString(), serverTime: prepared.databaseNow.toISOString(), teamSize: data.teamSize, seats: seats.map((seat) => ({ id: seat.id, label: seat.seatLabel, row: seat.rowNumber, column: seat.columnNumber })) };
        return finishRegistrationKey(tx, userId, 'HOLD', key, result);
      }});
    },

    async validateMembers(registrationId, userId, input) {
      const initial = await client().registration.findUnique({ where: { id: registrationId }, select: { eventId: true } });
      if (!initial) throw fail(404, 'REGISTRATION_NOT_FOUND', 'Registration not found');
      return client().$transaction(async (tx) => {
        await lockEventRow(tx, initial.eventId);
        const prepared = await prepareEventInventory(tx, initial.eventId, { registrationIds: [registrationId] });
        const registration = await assertOwnedHold(tx, registrationId, userId);
        if (registration.status !== 'HELD') throw fail(registration.status === 'EXPIRED' ? 410 : 409, registration.status === 'EXPIRED' ? 'HOLD_EXPIRED' : 'REGISTRATION_NOT_HELD', 'This registration is no longer an active hold');
        const { event, config } = await requirePublishedEvent(tx, registration.eventId);
        const leader = await requireStudent(tx, userId); assertEligible(leader, config); await assertNotOrganizer(tx, event.id, userId);
        if (registration.expiresAt <= prepared.databaseNow) throw fail(410, 'HOLD_EXPIRED', 'This hold has expired');
        const { details, members } = await validateMemberList(tx, { eventId: event.id, registration, config, leader, input });
        return { valid: true, teamSize: registration.teamSize, additionalMemberCount: members.length, teamName: details.teamName ?? null, serverTime: prepared.databaseNow.toISOString() };
      }, txOptions);
    },

    async confirm(registrationId, userId, input, rawKey) {
      const data = registrationSchemas.teamDetails.parse(input);
      const key = parseIdempotencyKey(rawKey);
      const initial = await client().registration.findUnique({ where: { id: registrationId }, select: { eventId: true } });
      if (!initial) throw fail(404, 'REGISTRATION_NOT_FOUND', 'Registration not found');
      const normalizedEmails = data.memberEmails.map((email) => email.trim().toLowerCase());
      const normalized = { registrationId, teamName: data.teamName?.trim() || null, memberEmails: normalizedEmails };
      const bodyFingerprint = fingerprint(normalized);
      return runIdempotent({ userId, operation: 'CONFIRM', key, bodyFingerprint, work: async (tx) => {
        await lockEventRow(tx, initial.eventId);
        const prepared = await prepareEventInventory(tx, initial.eventId, { registrationIds: [registrationId] });
        const duplicate = await ensureRegistrationKey(tx, userId, 'CONFIRM', key, bodyFingerprint);
        if (duplicate.replay) return duplicate.result;
        const registration = await assertOwnedHold(tx, registrationId, userId);
        if (registration.status !== 'HELD') throw fail(registration.status === 'EXPIRED' ? 410 : 409, registration.status === 'EXPIRED' ? 'HOLD_EXPIRED' : 'REGISTRATION_NOT_HELD', 'This registration is no longer an active hold');
        const { event, config } = await requirePublishedEvent(tx, registration.eventId);
        const leader = await requireStudent(tx, userId); assertEligible(leader, config); await assertNotOrganizer(tx, event.id, userId);
        if (registration.expiresAt <= prepared.databaseNow) throw fail(410, 'HOLD_EXPIRED', 'This hold has expired');
        if (new Date(config.startAt) <= prepared.databaseNow) throw fail(409, 'EVENT_ALREADY_STARTED', 'This event has already started');
        const { details, members } = await validateMemberList(tx, { eventId: event.id, registration, config, leader, input: data });
        const room = prepared.rooms.find((row) => row.id === registration.roomId);
        if (!room || room.status !== 'ACTIVE' || room.heldCount < registration.teamSize) throw fail(409, 'INVENTORY_INCONSISTENT', 'The room hold is no longer available');
        const roomSeats = await tx.eventSeat.findMany({ where: { registrationId, status: 'HELD' }, orderBy: { id: 'asc' } });
        if (roomSeats.length && roomSeats.length !== registration.teamSize) throw fail(409, 'INVENTORY_INCONSISTENT', 'The held seat allocation is inconsistent');
        if (roomSeats.length) {
          const updated = await tx.eventSeat.updateMany({ where: { registrationId, status: 'HELD' }, data: { status: 'BOOKED' } });
          if (updated.count !== registration.teamSize) throw fail(409, 'INVENTORY_INCONSISTENT', 'The held seat allocation is inconsistent');
        }
        const counters = await tx.$queryRaw`UPDATE event_rooms SET held_count = held_count - ${registration.teamSize}, confirmed_count = confirmed_count + ${registration.teamSize}, updated_at = clock_timestamp() WHERE id = ${room.id}::uuid AND event_id = ${event.id}::uuid AND held_count >= ${registration.teamSize} AND confirmed_count + ${registration.teamSize} <= capacity RETURNING id`;
        if (!counters.length) throw fail(409, 'INVENTORY_INCONSISTENT', 'The room capacity counters are inconsistent');
        if (members.length) await tx.registrationMember.createMany({ data: members.map((user) => ({ registrationId, eventId: event.id, userId: user.id })) });
        await tx.registration.update({ where: { id: registrationId }, data: { status: 'CONFIRMED', teamName: details.teamName?.trim() || null, confirmedAt: prepared.databaseNow } });
        const confirmed = await tx.registration.findUnique({ where: { id: registrationId }, include: registrationInclude() });
        const result = { registrationId, status: 'CONFIRMED', teamSize: registration.teamSize, confirmedAt: prepared.databaseNow.toISOString(), registration: confirmed };
        return finishRegistrationKey(tx, userId, 'CONFIRM', key, JSON.parse(JSON.stringify(result)));
      }});
    },

    async cancel(registrationId, userId) {
      const initial = await client().registration.findUnique({ where: { id: registrationId }, select: { eventId: true } });
      if (!initial) throw fail(404, 'REGISTRATION_NOT_FOUND', 'Registration not found');
      return client().$transaction(async (tx) => {
        await lockEventRow(tx, initial.eventId);
        const prepared = await prepareEventInventory(tx, initial.eventId, { registrationIds: [registrationId] });
        const registration = await tx.registration.findUnique({ where: { id: registrationId }, include: { event: true, room: true } });
        if (!registration) throw fail(404, 'REGISTRATION_NOT_FOUND', 'Registration not found');
        if (registration.leaderId !== userId) throw fail(403, 'REGISTRATION_ACCESS_DENIED', 'Only the registration leader can cancel this registration');
        if (registration.status === 'CANCELLED' || registration.status === 'EXPIRED') return tx.registration.findUnique({ where: { id: registrationId }, include: registrationInclude() });
        const room = prepared.rooms.find((item) => item.id === registration.roomId);
        const seats = await tx.eventSeat.findMany({ where: { registrationId }, select: { id: true } });
        await releaseRegistrationAllocation(tx, registration, room, seats.map((seat) => seat.id), prepared.databaseNow, 'CANCELLED');
        return tx.registration.findUnique({ where: { id: registrationId }, include: registrationInclude() });
      }, txOptions);
    },

    async registration(registrationId, userId) {
      const initial = await client().registration.findUnique({ where: { id: registrationId }, select: { eventId: true } });
      if (!initial) throw fail(404, 'REGISTRATION_NOT_FOUND', 'Registration not found');
      return client().$transaction(async (tx) => {
        await lockEventRow(tx, initial.eventId);
        const prepared = await prepareEventInventory(tx, initial.eventId, { registrationIds: [registrationId] });
        const registration = await tx.registration.findUnique({ where: { id: registrationId }, include: registrationInclude() });
        if (!registration) throw fail(404, 'REGISTRATION_NOT_FOUND', 'Registration not found');
        const isMember = registration.leaderId === userId || registration.members.some((member) => member.userId === userId);
        if (!isMember) throw fail(403, 'REGISTRATION_ACCESS_DENIED', 'You cannot view this registration');
        return { ...registration, serverTime: prepared.databaseNow };
      }, txOptions);
    },

    async eventRooms(eventId) {
      return client().$transaction(async (tx) => {
        await lockEventRow(tx, eventId);
        const prepared = await prepareEventInventory(tx, eventId);
        const { config } = await requirePublishedEvent(tx, eventId);
        const rooms = await tx.eventRoom.findMany({ where: { eventId, status: 'ACTIVE', venueReservation: { status: 'CONFIRMED', purpose: 'EVENT' } }, include: { venueReservation: { include: { venue: { include: { venueType: true } } } }, _count: { select: { seats: true } } }, orderBy: { id: 'asc' } });
        return { eventId, bookingMode: config.bookingMode, registrationType: config.registrationType, minTeamSize: config.minTeamSize, maxTeamSize: config.maxTeamSize, rooms: rooms.map((room) => ({ id: room.id, capacity: room.capacity, heldCount: room.heldCount, confirmedCount: room.confirmedCount, availableCapacity: room.capacity - room.heldCount - room.confirmedCount, seatCount: room._count.seats, venue: room.venueReservation.venue })), serverTime: prepared.databaseNow };
      }, txOptions);
    },

    async eventSeats(eventId, roomId) {
      return client().$transaction(async (tx) => {
        await lockEventRow(tx, eventId);
        const prepared = await prepareEventInventory(tx, eventId);
        const { config } = await requirePublishedEvent(tx, eventId);
        if (config.bookingMode !== 'EXACT_SEAT') throw fail(409, 'SEAT_SELECTION_UNAVAILABLE', 'This event uses capacity-based registration');
        const room = await tx.eventRoom.findFirst({ where: { id: roomId, eventId, status: 'ACTIVE' }, select: { id: true } });
        if (!room) throw fail(404, 'ROOM_NOT_FOUND', 'Event room not found');
        const seats = await tx.eventSeat.findMany({ where: { roomId, eventId }, orderBy: [{ rowNumber: 'asc' }, { columnNumber: 'asc' }] });
        return { eventId, roomId, seats: seats.map((seat) => ({ id: seat.id, label: seat.seatLabel, row: seat.rowNumber, column: seat.columnNumber, status: seat.status })), serverTime: prepared.databaseNow };
      }, txOptions);
    },

    async myRegistrations(userId) {
      return client().registration.findMany({ where: { OR: [{ leaderId: userId }, { members: { some: { userId } } }] }, include: registrationInclude(), orderBy: { createdAt: 'desc' } });
    },

    async eventRegistrations(eventId, user) {
      if (user.role !== 'ADMIN' && !await client().eventOrganizer.findUnique({ where: { eventId_userId: { eventId, userId: user.id } } })) throw fail(403, 'EVENT_ACCESS_DENIED', 'Only event organizers can view participant registrations');
      const [rooms, counts, registrations] = await Promise.all([
        client().eventRoom.findMany({ where: { eventId, status: 'ACTIVE' }, include: { venueReservation: { include: { venue: { select: { id: true, name: true, building: true } } } }, _count: { select: { seats: true } } }, orderBy: { id: 'asc' } }),
        client().registration.groupBy({ by: ['status'], where: { eventId }, _count: { _all: true } }),
        client().registration.findMany({ where: { eventId }, include: registrationInclude(), orderBy: { createdAt: 'desc' } }),
      ]);
      return { rooms: rooms.map((room) => ({ id: room.id, venue: room.venueReservation.venue, capacity: room.capacity, heldCount: room.heldCount, confirmedCount: room.confirmedCount, seatCount: room._count.seats })), counts: Object.fromEntries(counts.map((item) => [item.status.toLowerCase(), item._count._all])), registrations };
    },

    async checkScheduleConflicts(eventId, userId) {
      const current = await client().event.findUnique({ where: { id: eventId }, include: { activeApprovedProposal: true } });
      if (!current || current.status !== 'PUBLISHED') throw fail(409, 'EVENT_NOT_PUBLISHED', 'Schedule warnings are available for published events');
      const config = parseConfiguration(current);
      const memberships = await client().registrationMember.findMany({ where: { userId, isActive: true, registration: { status: 'CONFIRMED' }, eventId: { not: eventId } }, select: { eventId: true } });
      const ids = [...new Set(memberships.map((member) => member.eventId))];
      if (!ids.length) return { conflicts: [] };
      const events = await client().event.findMany({ where: { id: { in: ids }, status: 'PUBLISHED' }, include: { activeApprovedProposal: true } });
      const conflicts = events.filter((event) => {
        if (!event.activeApprovedProposal) return false;
        const other = eventSchemas.proposal.parse(event.activeApprovedProposal.configuration);
        return new Date(other.startAt) < new Date(config.endAt) && new Date(config.startAt) < new Date(other.endAt);
      }).map((event) => { const other = eventSchemas.proposal.parse(event.activeApprovedProposal.configuration); return { eventId: event.id, name: other.name, startAt: other.startAt, endAt: other.endAt }; });
      return { conflicts };
    },

    async expireDueHolds({ eventLimit = 100 } = {}) {
      const dueEvents = await client().$queryRaw`SELECT DISTINCT event_id AS id FROM registrations WHERE status = 'HELD' AND expires_at <= clock_timestamp() ORDER BY event_id LIMIT ${eventLimit}`;
      let expiredCount = 0;
      for (const { id: eventId } of dueEvents) {
        const result = await client().$transaction(async (tx) => {
          await lockEventRow(tx, eventId);
          const prepared = await prepareEventInventory(tx, eventId);
          return prepared.expiredCount;
        }, txOptions);
        expiredCount += result;
      }
      return { expiredCount };
    },
  };
}
