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

Transactions: acquire event row first for event-scoped configuration/reservation/membership mutations, then physical venue rows in sorted UUID order, then (Milestone 5+) rooms, registration/waitlist records and seats sorted by ID. Use READ COMMITTED, short transactions, re-read after locks, bounded retries for transient deadlocks. Venue reservation and maintenance operations lock physical venue rows in sorted order; PostgreSQL half-open range exclusion constraint is the final overlap authority. Never hold a DB transaction during checkout. Use DB clock after lock acquisition (clock_timestamp()).

Hold: validate event/window/leader/waitlist, clean expired holds transactionally, lock room/seats, allocate, update counters, persist expiry/outbox, commit. Confirm: lock event/room/registration/seats, check ownership/deadline/eligibility and membership, insert members, move counters, mark booked, write outbox. Cancel/expire: release inventory and membership claims, update states and outbox atomically. Promotion: lock event, inspect FIFO head, revalidate members, find single eligible room, reserve seats/capacity, transition entry and create hold atomically; repeat bounded batches; invalid entries cancelled with notification. Reconciliation handles missed jobs.

Outbox inserted in same transaction as state changes; dispatcher leases pending rows, publishes stable job IDs, retries with backoff; recover stale leases. At-least-once delivery, idempotent consumers, no claim of exactly-once email. Periodic DB reconciliation for expired holds and pending waitlists. SSE sends invalidation/version, client refetches on reconnect; private notifications separate from public availability. Redis outage must not corrupt DB; pause promotions/direct competing bookings if necessary, recover via reconciliation. Scale later with stateless API replicas and shared DB/Redis; measure event-row contention first.
