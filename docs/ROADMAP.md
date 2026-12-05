# Implementation roadmap
Each milestone: inspect docs, plan, implement narrowly, run tests, report results/limitations, review and commit only after user approval. No next milestone automatically.
1. Foundation: npm workspaces, React/Vite JS, Express API, shared/database/core skeleton, Prisma PostgreSQL configuration, env validation, health endpoints, lint/test scripts, README. No auth or booking yet. Exit: web/API run, health tests pass, DB connectivity verified if credentials supplied.
2. Identity: users/token migrations, verification/login/refresh/logout/reset, authorization, email adapter (dev capture only), tests.
3. Festivals/events/proposals: lifecycle, approval/revisions, organizers, admin/organizer pages, tests.
4. Venues: layouts, physical inventory, maintenance, exclusion constraint, atomic reservations, publish, tests.
5. Registration: event rooms/seats, capacity/exact holds, checkout, member validation, cancellation, expiry correctness, idempotency, concurrency tests. Initially DB reconciliation or explicit cleanup; no Redis correctness dependency.
6. Waitlist/workers: strict FIFO, immutable promoted members, outbox, Redis/BullMQ, expiry/reconciliation, notifications, worker reliability tests.
7. SSE and performance: live availability, private streams, optional cache, rate limiting, analytics, k6, indexes and profiling. Interest feature only if requested.
8. Deployment: CI/CD, production email, HTTPS, secrets, containerization/Nginx if useful, scaling tests, final README/demo and measured resume metrics.
