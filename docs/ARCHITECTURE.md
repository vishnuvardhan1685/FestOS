# Architecture
React JavaScript/Vite frontend -> HTTPS REST Express modular monolith -> PostgreSQL (Prisma + parameterized SQL). Target: Redis/BullMQ, separate Node worker, transactional outbox, SSE via Redis Pub/Sub. PostgreSQL authoritative; Redis never determines booking validity. Initially single API, no containers. Same-site deployment recommended.

```mermaid
flowchart TD
 U[Participants / Organizers / Admin] --> W[React web]
 W --> A[Express API]
 A --> C[Shared business services]
 C --> P[(PostgreSQL)]
 B[Worker] --> C
 B <--> R[(Redis / BullMQ)]
 A <--> R
 B --> E[Email provider]
```

Monorepo npm workspaces: apps/web, apps/api, apps/worker; packages/database (Prisma schema/migrations/client), packages/core (services), packages/shared (validation/constants); tests/integration, tests/concurrency, tests/load; docs. Controllers thin; services own transactions; repositories accept transaction client. API and worker reuse services. Modules: auth/users, festivals/events, proposals, venues/layouts, reservations, registration/seats, waitlist, notifications/outbox, audit.

Frontend: React Router with the existing CSS design system and shared Zod validation; add UI libraries only when justified. Participant pages browse, event, room/seat selection, checkout, registrations, waitlists, notifications. Organizer dashboard, proposals, venue selection, settings, participants, analytics. Admin festival/edition management, proposal review and venue/layout inventory (Milestones 3–4).

State machines: proposal PENDING -> APPROVED/REJECTED/CHANGES_REQUESTED; event DRAFT -> APPROVED -> PUBLISHED -> CANCELLED (cancel also earlier); schedule UPCOMING/ONGOING/COMPLETED derived from time. Registration HELD -> CONFIRMED/EXPIRED/CANCELLED; CONFIRMED -> CANCELLED. Waitlist WAITING -> PROMOTED/CANCELLED; PROMOTED -> CONFIRMED/EXPIRED/CANCELLED. Terminal states not reused.

Transactions: acquire event row first for event-scoped configuration/reservation/membership mutations, then (when applicable) physical venue rows in sorted UUID order, event rooms sorted by ID, registration rows sorted by ID, and event seats sorted by ID. Use READ COMMITTED, short transactions, re-read after locks, bounded retries for transient deadlocks. Venue reservation and maintenance operations lock physical venue rows in sorted order; PostgreSQL half-open range exclusion constraint is the final overlap authority. Never hold a DB transaction during the five-minute hold. Use DB wall-clock after lock acquisition (`clock_timestamp()`).

Hold: validate published event/window/leader/eligibility, expire due holds transactionally, lock room/seats, allocate, update counters and persist deadline, then commit. Confirm: lock event/rooms/registration/seats, recheck ownership/deadline/eligibility/membership, insert members, move counters and mark seats booked atomically. Cancel/expire release inventory and membership claims atomically. A configurable API-process timer is temporary cleanup; on-demand expiration preserves correctness when it is delayed. Registration keys are persisted with successful mutations in the same transaction. Waitlist promotion is deferred to Milestone 6.

Outbox, notifications, waitlists, SSE, Redis and BullMQ are future milestones. The current API uses direct PostgreSQL transactions and the shared core services; no background worker is required for hold correctness.
