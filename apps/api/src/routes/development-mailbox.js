import { Router } from 'express';
import { z } from 'zod';
import { AuthError } from '@festos/core';

const emailQuery = z.string().trim().email().max(320);

function isLoopback(address = '') {
  return address === '127.0.0.1'
    || address === '::1'
    || address === '::ffff:127.0.0.1';
}

export function createDevelopmentMailboxRouter({ mailer, nodeEnv }) {
  const router = Router();
  if (nodeEnv === 'production') return router;

  router.get('/', (request, response, next) => {
    if (!isLoopback(request.ip)) return next(new AuthError(404, 'NOT_FOUND', 'Route not found'));
    const parsed = emailQuery.safeParse(request.query.email);
    if (!parsed.success) return next(new AuthError(422, 'VALIDATION_ERROR', 'Provide the email address used during registration'));
    return response.json({ data: { messages: mailer.takeMessages(parsed.data) } });
  });
  return router;
}
