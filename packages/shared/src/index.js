import { z } from 'zod';

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().url().optional(),
  JWT_ACCESS_SECRET: z.preprocess((value) => value === '' ? undefined : value, z.string().min(32).optional()),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  JWT_REFRESH_SECRET: z.preprocess((value) => value === '' ? undefined : value, z.string().min(32).optional()),
  JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().min(300).max(2592000).default(604800),
  REGISTRATION_CLEANUP_INTERVAL_MS: z.coerce.number().int().min(10000).max(120000).default(45000),
});

export function getEnvironment(source = process.env) {
  return environmentSchema.parse(source);
}

export const API_PREFIX = '/api/v1';
export const INTERNAL_STUDENT_EMAIL_DOMAIN = 'iiits.in';
export const uuidSchema = z.string().uuid();

const emailSchema = z.string().trim().email().max(320);
const passwordSchema = z.string().min(12).max(128);

export const authSchemas = {
  register: z.object({
    name: z.string().trim().min(2).max(120),
    email: emailSchema,
    password: passwordSchema,
    collegeName: z.string().trim().min(2).max(160),
  }).strict(),
  login: z.object({ email: emailSchema, password: z.string().min(1).max(128) }).strict(),
  updateProfile: z.object({
    name: z.string().trim().min(2).max(120).optional(),
    collegeName: z.string().trim().min(2).max(160).optional(),
  }).strict().refine((value) => Object.keys(value).length > 0, 'At least one profile field is required'),
};

const dateString = z.string().datetime({ offset: true });
export const eventSchemas = {
  festival: z.object({ name: z.string().trim().min(2).max(160), slug: z.string().trim().min(2).max(180).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), description: z.string().trim().max(5000).optional().nullable() }).strict(),
  edition: z.object({ festivalId: z.string().uuid(), name: z.string().trim().min(2).max(160), year: z.number().int().min(2000).max(2200), description: z.string().trim().max(5000).optional().nullable(), theme: z.string().trim().max(160).optional().nullable(), startAt: dateString, endAt: dateString }).strict(),
  proposal: z.object({ name: z.string().trim().min(2).max(160), description: z.string().trim().min(10).max(5000), category: z.string().trim().min(2).max(80), startAt: dateString, endAt: dateString, registrationOpenAt: dateString, registrationCloseAt: dateString, registrationType: z.enum(['INDIVIDUAL','TEAM','BOTH']), bookingMode: z.enum(['CAPACITY','EXACT_SEAT']), minTeamSize: z.number().int().min(1).max(5), maxTeamSize: z.number().int().min(1).max(5), eligibility: z.enum(['INTERNAL_ONLY','EXTERNAL_ONLY','ALL']), venueRequirements: z.array(z.object({ venueTypeId: z.string().uuid(), maxQuantity: z.number().int().min(1) }).strict()).min(1).max(12) }).strict().refine((v) => v.minTeamSize <= v.maxTeamSize, { path: ['maxTeamSize'], message: 'Maximum team size must be at least the minimum' }).refine((v) => new Date(v.startAt) < new Date(v.endAt), { path: ['endAt'], message: 'End time must follow start time' }).refine((v) => new Date(v.registrationOpenAt) < new Date(v.registrationCloseAt) && new Date(v.registrationCloseAt) <= new Date(v.startAt), { path: ['registrationCloseAt'], message: 'Registration must open before it closes and close by event start' }).refine((v) => new Set(v.venueRequirements.map((r) => r.venueTypeId)).size === v.venueRequirements.length, { path: ['venueRequirements'], message: 'Venue types cannot be duplicated' }),
  review: z.object({ action: z.enum(['APPROVED','REJECTED','CHANGES_REQUESTED']), comment: z.string().trim().max(3000).optional().nullable() }).strict().refine((v) => v.action === 'APPROVED' || Boolean(v.comment?.trim()), { path: ['comment'], message: 'A review comment is required for rejection or requested changes' }),
  organizer: z.object({ email: emailSchema }).strict(),
};

export const venueSchemas = {
  layout: z.object({ venueTypeId: z.string().uuid(), name: z.string().trim().min(2).max(120), capacity: z.number().int().min(1).max(10000), rows: z.number().int().min(1).max(200).nullable().optional(), columns: z.number().int().min(1).max(200).nullable().optional() }).strict().refine((v) => (v.rows == null) === (v.columns == null), { path: ['rows'], message: 'Rows and columns must both be provided for a seat layout' }).refine((v) => v.rows == null || v.rows * v.columns === v.capacity, { path: ['capacity'], message: 'Seat grid must match capacity' }),
  venue: z.object({ venueTypeId: z.string().uuid(), layoutId: z.string().uuid().nullable().optional(), name: z.string().trim().min(1).max(120), building: z.string().trim().min(1).max(160), capacity: z.number().int().min(1).max(10000), isActive: z.boolean().optional() }).strict(),
  reservation: z.object({ venueIds: z.array(z.string().uuid()).min(1).max(50) }).strict().refine((v) => new Set(v.venueIds).size === v.venueIds.length, { path: ['venueIds'], message: 'Venue IDs cannot be duplicated' }),
  applyRevision: z.object({ proposalId: z.string().uuid(), venueIds: z.array(z.string().uuid()).max(50).optional() }).strict().refine((v) => !v.venueIds || new Set(v.venueIds).size === v.venueIds.length, { path: ['venueIds'], message: 'Venue IDs cannot be duplicated' }),
  maintenance: z.object({ startAt: dateString, endAt: dateString, description: z.string().trim().max(500).optional().nullable() }).strict().refine((v) => new Date(v.startAt) < new Date(v.endAt), { path: ['endAt'], message: 'End time must follow start time' }),
  availability: z.object({ from: dateString.optional(), to: dateString.optional() }).strict().refine((v) => !v.from || !v.to || new Date(v.from) < new Date(v.to), { path: ['to'], message: 'End of range must follow its start' }),
};

export const registrationSchemas = {
  hold: z.object({ roomId: uuidSchema, teamSize: z.number().int().min(1).max(5), seatIds: z.array(uuidSchema).max(5).optional() }).strict().refine((value) => !value.seatIds || new Set(value.seatIds).size === value.seatIds.length, { path: ['seatIds'], message: 'Seat IDs cannot be duplicated' }),
  teamDetails: z.object({ teamName: z.string().trim().min(2).max(160).optional().nullable(), memberEmails: z.array(emailSchema).max(4).default([]) }).strict(),
  idempotencyKey: z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/),
};
