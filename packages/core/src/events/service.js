import { eventSchemas } from '@festos/shared';
import { AuthError } from '../auth/errors.js';
import { prepareEventInventory } from '../registrations/inventory.js';

const fail = (status, code, message) => new AuthError(status, code, message);
const includeProposal = { venueRequirements: { include: { venueType: true } }, submitter: { select: { id: true, name: true, email: true } }, reviewer: { select: { id: true, name: true, email: true } } };

export function createEventService({ db }) {
  const client = typeof db === 'function' ? db : () => db;
  async function submit(tx, event, input, submitterId) {
    const data = eventSchemas.proposal.parse(input);
    const edition = await tx.festivalEdition.findUnique({ where: { id: event.editionId } });
    const venueTypes = await tx.venueType.findMany({ where: { id: { in: data.venueRequirements.map((item) => item.venueTypeId) } }, select: { id: true } });
    if (venueTypes.length !== data.venueRequirements.length) throw fail(422, 'UNKNOWN_VENUE_TYPE', 'Choose valid venue types for this proposal');
    const start = new Date(data.startAt); const end = new Date(data.endAt);
    if (start < edition.startAt || end > edition.endAt) throw fail(422, 'EVENT_OUTSIDE_EDITION', 'Event dates must fall within the festival edition dates');
    const prior = await tx.eventProposal.findFirst({ where: { eventId: event.id }, orderBy: { version: 'desc' } });
    if (prior?.status === 'PENDING') throw fail(409, 'PROPOSAL_PENDING', 'Wait for the current proposal review before resubmitting');
    const version = (prior?.version ?? 0) + 1;
    const created = await tx.eventProposal.create({ data: { eventId: event.id, submittedById: submitterId, version, configuration: data, venueRequirements: { create: data.venueRequirements } }, include: includeProposal });
    return created;
  }
  async function canManage(user, eventId) {
    const assignment = await client().eventOrganizer.findUnique({ where: { eventId_userId: { eventId, userId: user.id } } });
    if (!assignment) throw fail(403, 'EVENT_ACCESS_DENIED', 'You are not an organizer of this event');
    const event = await client().event.findUnique({ where: { id: eventId } });
    if (!event) throw fail(404, 'EVENT_NOT_FOUND', 'Event not found');
    if (event.status === 'CANCELLED') throw fail(409, 'EVENT_CANCELLED', 'Cancelled events cannot be changed');
    return event;
  }
  return {
    async listFestivals() { return client().festival.findMany({ include: { editions: true }, orderBy: { name: 'asc' } }); },
    async createFestival(input) { return client().festival.create({ data: eventSchemas.festival.parse(input) }); },
    async updateFestival(id, input) { return client().festival.update({ where: { id }, data: eventSchemas.festival.parse(input) }); },
    async createEdition(input) {
      const data = eventSchemas.edition.parse(input);
      if (new Date(data.startAt) >= new Date(data.endAt)) throw fail(422, 'INVALID_EDITION_DATES', 'Edition end time must follow its start time');
      return client().festivalEdition.create({ data });
    },
    async updateEdition(id, input) {
      const data = eventSchemas.edition.parse(input);
      if (new Date(data.startAt) >= new Date(data.endAt)) throw fail(422, 'INVALID_EDITION_DATES', 'Edition end time must follow its start time');
      const existingEvents = await client().event.findMany({ where: { editionId: id }, include: { proposals: { select: { configuration: true } } } });
      const conflicts = existingEvents.some((event) => event.proposals.some(({ configuration }) => new Date(configuration.startAt) < new Date(data.startAt) || new Date(configuration.endAt) > new Date(data.endAt)));
      if (conflicts) throw fail(409, 'EDITION_CONTAINS_EVENTS', 'Edition dates cannot exclude an existing event proposal');
      return client().festivalEdition.update({ where: { id }, data });
    },
    async listEditions() { return client().festivalEdition.findMany({ include: { festival: true }, orderBy: { startAt: 'asc' } }); },
    async venueTypes() { return client().venueType.findMany({ orderBy: { name: 'asc' } }); },
    async createEvent(user, editionId, input) {
      if (!user.isActive || user.role !== 'STUDENT' || user.studentType !== 'INTERNAL') throw fail(403, 'INTERNAL_STUDENT_REQUIRED', 'Only active internal students can propose events');
      const event = await client().$transaction(async (tx) => {
        const edition = await tx.festivalEdition.findUnique({ where: { id: editionId } });
        if (!edition) throw fail(404, 'EDITION_NOT_FOUND', 'Festival edition not found');
        const proposed = eventSchemas.proposal.parse(input);
        const created = await tx.event.create({ data: { editionId, createdById: user.id, name: proposed.name } });
        await tx.eventOrganizer.create({ data: { eventId: created.id, userId: user.id } });
        await submit(tx, created, proposed, user.id);
        return created;
      });
      return this.getManagedEvent(user, event.id);
    },
    async submitRevision(user, eventId, input) {
      return client().$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
        await prepareEventInventory(tx, eventId);
        const event = await tx.event.findUnique({ where: { id: eventId } });
        if (!event) throw fail(404, 'EVENT_NOT_FOUND', 'Event not found');
        if (!await tx.eventOrganizer.findUnique({ where: { eventId_userId: { eventId, userId: user.id } } })) throw fail(403, 'EVENT_ACCESS_DENIED', 'You are not an organizer of this event');
        if (event.status === 'CANCELLED') throw fail(409, 'EVENT_CANCELLED', 'Cancelled events cannot be changed');
        return submit(tx, event, input, user.id);
      });
    },
    async myEvents(user) {
      return client().event.findMany({ where: { organizers: { some: { userId: user.id } } }, include: { edition: { include: { festival: true } }, proposals: { include: includeProposal, orderBy: { version: 'desc' } }, activeApprovedProposal: { include: includeProposal }, organizers: { include: { user: { select: { id: true, name: true, email: true } } } } }, orderBy: { updatedAt: 'desc' } });
    },
    async getManagedEvent(user, eventId) {
      await canManage(user, eventId);
      return client().event.findUnique({ where: { id: eventId }, include: { edition: { include: { festival: true } }, proposals: { include: includeProposal, orderBy: { version: 'desc' } }, activeApprovedProposal: { include: includeProposal }, organizers: { include: { user: { select: { id: true, name: true, email: true } } } } } });
    },
    async assignOrganizer(user, eventId, email) {
      try { return await client().$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
        await prepareEventInventory(tx, eventId);
        const event = await tx.event.findUnique({ where: { id: eventId } });
        if (!event || event.createdById !== user.id) throw fail(403, 'CREATOR_REQUIRED', 'Only the event creator can assign organizers');
        const normalized = email.trim().toLowerCase();
        const candidate = await tx.user.findUnique({ where: { email: normalized } });
        if (!candidate || !candidate.isActive || candidate.role !== 'STUDENT' || candidate.studentType !== 'INTERNAL') throw fail(422, 'INTERNAL_ORGANIZER_REQUIRED', 'Organizer email must belong to an active internal student');
        if (await tx.registrationMember.findFirst({ where: { eventId, userId: candidate.id, isActive: true }, select: { id: true } })) throw fail(409, 'PARTICIPANT_CANNOT_BE_ORGANIZER', 'A participant with an active event registration cannot be assigned as an organizer');
        return tx.eventOrganizer.create({ data: { eventId, userId: candidate.id }, include: { user: { select: { id: true, name: true, email: true } } } });
      }); }
      catch (error) { if (error?.code === 'P2002') throw fail(409, 'ORGANIZER_ALREADY_ASSIGNED', 'This student is already an organizer'); throw error; }
    },
    async pendingProposals() { return client().eventProposal.findMany({ where: { status: 'PENDING' }, include: { ...includeProposal, event: { include: { edition: { include: { festival: true } }, activeApprovedProposal: true } } }, orderBy: { submittedAt: 'asc' } }); },
    async proposalHistory() { return client().eventProposal.findMany({ include: { ...includeProposal, event: { include: { edition: { include: { festival: true } }, activeApprovedProposal: true } } }, orderBy: [{ submittedAt: 'desc' }, { version: 'desc' }] }); },
    async reviewProposal(adminId, proposalId, input) {
      const data = eventSchemas.review.parse(input);
      return client().$transaction(async (tx) => {
        const initial = await tx.eventProposal.findUnique({ where: { id: proposalId } });
        if (!initial) throw fail(404, 'PROPOSAL_NOT_FOUND', 'Proposal not found');
        await tx.$queryRaw`SELECT id FROM events WHERE id = ${initial.eventId}::uuid FOR UPDATE`;
        const proposal = await tx.eventProposal.findUnique({ where: { id: proposalId }, include: { event: true } });
        if (!proposal) throw fail(404, 'PROPOSAL_NOT_FOUND', 'Proposal not found');
        if (proposal.event.status === 'CANCELLED') throw fail(409, 'EVENT_CANCELLED', 'Cancelled events cannot be reviewed');
        if (proposal.status !== 'PENDING') throw fail(409, 'PROPOSAL_ALREADY_REVIEWED', 'This proposal has already been reviewed');
        const reviewed = await tx.eventProposal.update({ where: { id: proposalId }, data: { status: data.action, reviewComment: data.comment ?? null, reviewedById: adminId, reviewedAt: new Date() }, include: includeProposal });
        if (data.action === 'APPROVED' && !proposal.event.activeApprovedProposalId) await tx.event.update({ where: { id: proposal.eventId }, data: { status: 'APPROVED', activeApprovedProposalId: proposal.id } });
        return reviewed;
      });
    },
    async publishedEvents() { return client().event.findMany({ where: { status: 'PUBLISHED', activeApprovedProposalId: { not: null } }, include: { edition: { include: { festival: true } }, activeApprovedProposal: { include: includeProposal }, venueReservations: { where: { purpose: 'EVENT', status: 'CONFIRMED' }, include: { venue: { include: { venueType: true } } }, orderBy: { venueId: 'asc' } } }, orderBy: { name: 'asc' } }); },
  };
}
