# Implementation roadmap
Each milestone: inspect docs, plan, implement narrowly, run tests, report results/limitations, review and commit only after user approval. No next milestone automatically.
1. Foundation: npm workspaces, React/Vite JS, Express API, shared/database/core skeleton, Prisma PostgreSQL configuration, env validation, health endpoints, lint/test scripts, README. No auth or booking yet. Exit: web/API run, health tests pass, DB connectivity verified if credentials supplied.
2. Identity (revised): users, Argon2id registration/login, one expiring JWT cookie, CSRF, profile, logout, STUDENT/ADMIN and INTERNAL/EXTERNAL classification by exact email domain, basic authorization and rate limits. No email verification, refresh tokens, password reset or mail adapters. Domain matching does not prove ownership. A bootstrap CLI provisions admins.
3. Festivals/events/proposals: festival editions, event drafts, versioned proposals, admin approval/revisions, event organizers, frontend workflows and tests. Approved events await venue allocation; publish remains blocked until venue confirmation exists in Milestone 4.
4. Venues: layouts, physical inventory, maintenance, exclusion constraint, atomic reservations, publish, tests.
5. Registration: event rooms/seats, capacity/exact holds, checkout, member validation, cancellation, expiry correctness, idempotency, concurrency tests. Initially DB reconciliation or explicit cleanup; no Redis correctness dependency.
6. Waitlist/workers: strict FIFO, immutable promoted members, outbox, Redis/BullMQ, expiry/reconciliation, notifications, worker reliability tests.
7. SSE and performance: live availability, private streams, optional cache, rate limiting, analytics, k6, indexes and profiling. Interest feature only if requested.
8. Deployment: CI/CD, HTTPS, secrets, containerization/Nginx if useful, scaling tests, final README/demo and measured resume metrics. Add production email only if required by a later approved scope.
