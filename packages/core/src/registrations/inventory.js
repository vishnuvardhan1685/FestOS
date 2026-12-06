import { AuthError } from '../auth/errors.js';

const fail = (status, code, message) => new AuthError(status, code, message);

export async function databaseNow(tx) {
  const [{ now }] = await tx.$queryRaw`SELECT clock_timestamp() AS now`;
  return now;
}

export async function lockEventRow(tx, eventId) {
  const rows = await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
  if (!rows.length) throw fail(404, 'EVENT_NOT_FOUND', 'Event not found');
}

async function lockSortedById(tx, table, ids, eventId) {
  const rows = [];
  for (const id of [...new Set(ids)].sort()) {
    if (table === 'event_rooms') rows.push(...await tx.$queryRaw`SELECT id FROM event_rooms WHERE id = ${id}::uuid AND event_id = ${eventId}::uuid FOR UPDATE`);
    if (table === 'registrations') rows.push(...await tx.$queryRaw`SELECT id FROM registrations WHERE id = ${id}::uuid AND event_id = ${eventId}::uuid FOR UPDATE`);
    if (table === 'event_seats') rows.push(...await tx.$queryRaw`SELECT id FROM event_seats WHERE id = ${id}::uuid AND event_id = ${eventId}::uuid FOR UPDATE`);
  }
  return rows;
}

export async function releaseRegistrationAllocation(tx, registration, room, seatIds, at, targetStatus) {
  if (room.status !== 'ACTIVE') throw fail(409, 'INVENTORY_INCONSISTENT', 'An active registration references a retired event room');
  if (registration.status === 'HELD' && room.heldCount < registration.teamSize) throw fail(409, 'INVENTORY_INCONSISTENT', 'The room hold counter is inconsistent');
  if (registration.status === 'CONFIRMED' && room.confirmedCount < registration.teamSize) throw fail(409, 'INVENTORY_INCONSISTENT', 'The room confirmation counter is inconsistent');
  const roomSeatCount = await tx.eventSeat.count({ where: { roomId: room.id } });
  if (roomSeatCount > 0) {
    const expectedStatus = registration.status === 'HELD' ? 'HELD' : 'BOOKED';
    const released = await tx.eventSeat.updateMany({ where: { id: { in: seatIds }, registrationId: registration.id, status: expectedStatus }, data: { status: 'AVAILABLE', registrationId: null } });
    if (released.count !== registration.teamSize) throw fail(409, 'INVENTORY_INCONSISTENT', 'The held seat allocation is inconsistent');
  }
  await tx.eventRoom.update({ where: { id: room.id }, data: registration.status === 'HELD' ? { heldCount: { decrement: registration.teamSize } } : { confirmedCount: { decrement: registration.teamSize } } });
  await tx.registrationMember.updateMany({ where: { registrationId: registration.id, isActive: true }, data: { isActive: false } });
  return tx.registration.update({ where: { id: registration.id }, data: targetStatus === 'EXPIRED' ? { status: 'EXPIRED' } : { status: 'CANCELLED', cancelledAt: at } });
}

// Call only after the event row is locked. Locks follow event -> rooms -> registrations -> seats.
export async function prepareEventInventory(tx, eventId, { registrationIds = [], seatIds = [] } = {}) {
  await tx.$queryRaw`SELECT id FROM event_rooms WHERE event_id = ${eventId}::uuid ORDER BY id FOR UPDATE`;
  const rooms = await tx.eventRoom.findMany({ where: { eventId }, orderBy: { id: 'asc' } });
  const candidateNow = await databaseNow(tx);
  const due = await tx.registration.findMany({ where: { eventId, status: 'HELD', expiresAt: { lte: candidateNow } }, select: { id: true } });
  const allRegistrationIds = [...new Set([...due.map((row) => row.id), ...registrationIds])];
  await lockSortedById(tx, 'registrations', allRegistrationIds, eventId);
  const records = allRegistrationIds.length ? await tx.registration.findMany({ where: { eventId, id: { in: allRegistrationIds } } }) : [];
  const expiredCandidates = records.filter((row) => due.some((candidate) => candidate.id === row.id) && row.status === 'HELD');
  const expiredCandidateIds = expiredCandidates.map((row) => row.id);
  const seatsForExpired = expiredCandidateIds.length ? await tx.eventSeat.findMany({ where: { registrationId: { in: expiredCandidateIds } }, select: { id: true } }) : [];
  const allocationSeatIds = records.filter((row) => registrationIds.includes(row.id)).length
    ? await tx.eventSeat.findMany({ where: { registrationId: { in: registrationIds } }, select: { id: true } })
    : [];
  const allSeatIds = [...new Set([...seatIds, ...seatsForExpired.map((row) => row.id), ...allocationSeatIds.map((row) => row.id)])];
  await lockSortedById(tx, 'event_seats', allSeatIds, eventId);
  const at = await databaseNow(tx);
  const expired = records.filter((row) => row.status === 'HELD' && row.expiresAt && row.expiresAt <= at);

  const roomsById = new Map(rooms.map((room) => [room.id, room]));
  for (const registration of expired) {
    const room = roomsById.get(registration.roomId);
    if (!room) throw fail(409, 'INVENTORY_INCONSISTENT', 'A hold references missing event inventory');
    const relatedSeatIds = seatsForExpired.map((seat) => seat.id);
    await releaseRegistrationAllocation(tx, registration, room, relatedSeatIds, at, 'EXPIRED');
    if (registration.status === 'HELD') room.heldCount -= registration.teamSize;
  }
  const refreshed = allRegistrationIds.length ? await tx.registration.findMany({ where: { eventId, id: { in: allRegistrationIds } } }) : [];
  return { rooms: await tx.eventRoom.findMany({ where: { eventId }, orderBy: { id: 'asc' } }), registrations: refreshed, databaseNow: at, expiredCount: expired.length };
}

export async function ensureEventRoom(tx, eventId, reservation, bookingMode) {
  const venue = reservation.venue;
  const existing = await tx.eventRoom.findUnique({ where: { venueReservationId: reservation.id }, include: { seats: { orderBy: { seatLabel: 'asc' } } } });
  if (existing && existing.eventId !== eventId) throw fail(409, 'INVENTORY_INCONSISTENT', 'Venue inventory belongs to a different event');
  const layoutSeats = bookingMode === 'EXACT_SEAT' ? venue.layout?.seats ?? [] : [];
  if (bookingMode === 'EXACT_SEAT' && (!venue.layout || layoutSeats.length !== venue.capacity)) throw fail(409, 'SEAT_LAYOUT_REQUIRED', 'Exact-seat events require a complete venue seat layout');
  const room = existing ?? await tx.eventRoom.create({ data: { eventId, venueReservationId: reservation.id, capacity: venue.capacity } });
  const hasAllocations = room.heldCount > 0 || room.confirmedCount > 0;
  if (room.capacity !== venue.capacity && hasAllocations) throw fail(409, 'VENUE_HAS_ACTIVE_REGISTRATIONS', 'Room capacity cannot change while participant allocations exist');
  if (existing && existing.status === 'RETIRED' && hasAllocations) throw fail(409, 'INVENTORY_INCONSISTENT', 'A retired room still contains participant allocations');
  const expectedSeats = layoutSeats.map((seat) => ({ seat, existing: existing?.seats.find((item) => item.seatLabel === seat.label) }));
  const hasExpectedLayout = bookingMode !== 'EXACT_SEAT'
    ? !existing?.seats.length
    : existing?.seats.length === layoutSeats.length && expectedSeats.every(({ seat, existing: item }) => item?.layoutSeatId === seat.id && item.rowNumber === seat.rowNumber && item.columnNumber === seat.columnNumber);
  if (!hasExpectedLayout && hasAllocations) throw fail(409, 'VENUE_HAS_ACTIVE_REGISTRATIONS', 'Seat inventory cannot change while participant allocations exist');
  if (existing && !hasExpectedLayout) await tx.eventSeat.deleteMany({ where: { roomId: room.id } });
  if (!hasExpectedLayout && layoutSeats.length) {
    await tx.eventSeat.createMany({ data: layoutSeats.map((seat) => ({ eventId, roomId: room.id, layoutSeatId: seat.id, seatLabel: seat.label, rowNumber: seat.rowNumber, columnNumber: seat.columnNumber })) });
  }
  return tx.eventRoom.update({ where: { id: room.id }, data: { capacity: venue.capacity, status: 'ACTIVE' }, include: { seats: { orderBy: { seatLabel: 'asc' } } } });
}

export async function retireEventRooms(tx, eventId, reservationIds) {
  if (!reservationIds.length) return;
  const rooms = await tx.eventRoom.findMany({ where: { eventId, venueReservationId: { in: reservationIds }, status: 'ACTIVE' }, orderBy: { id: 'asc' } });
  const active = await tx.registration.findFirst({ where: { eventId, roomId: { in: rooms.map((room) => room.id) }, status: { in: ['HELD', 'CONFIRMED'] } }, select: { id: true } });
  if (active) throw fail(409, 'VENUE_HAS_ACTIVE_REGISTRATIONS', 'A venue with active participant registrations cannot be removed or replaced');
  await tx.eventRoom.updateMany({ where: { id: { in: rooms.map((room) => room.id) } }, data: { status: 'RETIRED' } });
}

export async function cancelEventRegistrations(tx, eventId) {
  const active = await tx.registration.findMany({ where: { eventId, status: { in: ['HELD', 'CONFIRMED'] } }, select: { id: true } });
  const prepared = await prepareEventInventory(tx, eventId, { registrationIds: active.map((row) => row.id) });
  const stillActive = prepared.registrations.filter((row) => row.status === 'HELD' || row.status === 'CONFIRMED');
  const rooms = new Map(prepared.rooms.map((room) => [room.id, room]));
  for (const registration of stillActive) {
    const room = rooms.get(registration.roomId);
    const seatIds = await tx.eventSeat.findMany({ where: { registrationId: registration.id }, select: { id: true } });
    await releaseRegistrationAllocation(tx, registration, room, seatIds.map((seat) => seat.id), prepared.databaseNow, 'CANCELLED');
    if (registration.status === 'HELD') room.heldCount -= registration.teamSize;
    else room.confirmedCount -= registration.teamSize;
  }
  return stillActive.length;
}

