import { z } from 'zod';

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().url().optional(),
  JWT_ACCESS_SECRET: z.preprocess((value) => value === '' ? undefined : value, z.string().min(32).optional()),
});

export function getEnvironment(source = process.env) {
  return environmentSchema.parse(source);
}

export const API_PREFIX = '/api/v1';
export const INTERNAL_STUDENT_EMAIL_DOMAIN = 'iiits.in';

const emailSchema = z.string().trim().email().max(320);
const passwordSchema = z.string().min(12).max(128);

export const authSchemas = {
  register: z.object({
    name: z.string().trim().min(2).max(120),
    email: emailSchema,
    password: passwordSchema,
    collegeName: z.string().trim().min(2).max(160),
  }).strict(),
  email: z.object({ email: emailSchema }).strict(),
  verifyEmail: z.object({ token: z.string().min(32).max(256) }).strict(),
  login: z.object({ email: emailSchema, password: z.string().min(1).max(128) }).strict(),
  resetPassword: z.object({ token: z.string().min(32).max(256), password: passwordSchema }).strict(),
  updateProfile: z.object({
    name: z.string().trim().min(2).max(120).optional(),
    collegeName: z.string().trim().min(2).max(160).optional(),
  }).strict().refine((value) => Object.keys(value).length > 0, 'At least one profile field is required'),
};
