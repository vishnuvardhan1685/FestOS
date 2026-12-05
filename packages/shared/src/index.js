import { z } from 'zod';

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().url().optional(),
  JWT_ACCESS_SECRET: z.preprocess((value) => value === '' ? undefined : value, z.string().min(32).optional()),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(300).max(604800).default(86400),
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
