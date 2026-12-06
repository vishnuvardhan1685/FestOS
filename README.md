# FestOS

FestOS is a campus event scheduling platform for IIIT Sri City. It includes project foundation, simplified access/refresh authentication, event proposals, physical venue reservations and the Milestone 5 participant registration engine. Waitlists and asynchronous workers remain future milestones.

## Local development on macOS

Requirements: Node.js 22.12 or later, npm 10 or later, and PostgreSQL 17 (or a compatible PostgreSQL release).

Install/start PostgreSQL if needed:

```sh
brew install postgresql@17
brew services start postgresql@17
```

From the repository root:

```sh
cp -n .env.example .env
npm install
npm run db:generate
```

Edit `.env` locally. Set `DATABASE_URL` to your local `festos_dev` database, for example `postgresql://<your-role>:<your-password>@localhost:5432/festos_dev?schema=public`. Generate two different secrets with `openssl rand -hex 32` and set `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`. Keep them private; `.env` is ignored by Git. Vite uses `WEB_ORIGIN=http://localhost:5173` by default. Access and refresh lifetimes default to 900 seconds (15 minutes) and 604800 seconds (7 days).

Apply migrations to your local development database:

```sh
npm run db:migrate:deploy
```

Start the backend and frontend in separate terminals:

```sh
npm run dev:api
```

```sh
npm run dev:web
```

Visit `http://localhost:5173`. Vite proxies `/api/v1` to Express at `http://127.0.0.1:4000`. Health checks are `GET /api/v1/health/live` and `GET /api/v1/health/ready`.

The API checks for expired participant holds every `REGISTRATION_CLEANUP_INTERVAL_MS` (default 45 seconds); database time and on-demand cleanup remain authoritative. Set a value from 10,000 to 120,000 milliseconds to tune local cleanup frequency.

## Accounts and permissions

Register at `/register`. Accounts are active immediately. Email is normalized to lowercase; only the exact domain `iiits.in` classifies a user as INTERNAL. Other valid domains are EXTERNAL. This classification does not verify email ownership. Public registration always creates STUDENT accounts. A user can update their name and college, but not email, role or student classification.

Authentication uses Argon2id passwords, an access JWT (15-minute default) and a separate refresh JWT (7-day default) in HttpOnly cookies. Refresh issues a new access token after checking the user remains active. Refresh tokens are not rotated or stored server-side; logout clears both cookies but cannot revoke a copied token before its expiry. State-changing requests use CSRF protection.

### Provision an admin

Run the CLI against the configured local database. To promote an existing registered account, set its email; to create one, also set name, college and a strong password. Password is read from the process environment and is never printed:

```sh
FESTOS_ADMIN_EMAIL='admin@example.edu' npm run admin:bootstrap
```

For a new admin account, collect the password without echoing it or placing it in shell history:

```sh
export FESTOS_ADMIN_EMAIL='admin@example.edu'
export FESTOS_ADMIN_NAME='FestOS Administrator'
export FESTOS_ADMIN_COLLEGE='IIIT Sri City'
read -s 'FESTOS_ADMIN_PASSWORD?Admin password (12+ characters): '
export FESTOS_ADMIN_PASSWORD
npm run admin:bootstrap
unset FESTOS_ADMIN_PASSWORD FESTOS_ADMIN_EMAIL FESTOS_ADMIN_NAME FESTOS_ADMIN_COLLEGE
```

Public registration cannot grant ADMIN. For an existing account, only the email environment variable is required.

## Festival and event workflow

An admin creates a festival and edition in `/admin`. An active INTERNAL student uses `/organizer` to submit an event proposal with dates, registration settings, team size and requested venue types. Admins can approve, reject or request changes on pending proposals. The event creator can assign active INTERNAL co-organizers by registered email.

Initial approval creates an APPROVED event awaiting venue allocation. Admins manage layouts, physical venues and maintenance at `/venues-admin`; the optional local seed provides sample rooms. Organizers select available venues, reserve rooms atomically, explicitly apply approved revisions, publish after allocation and cancel events. Published event listings include venue details. Revision conflicts preserve the prior active proposal and schedule.

### Optional local venue sample data

After applying migrations to the configured local `festos_dev` database, an admin may add a small set of example layouts and physical venues with:

```sh
npm run db:seed:dev
```

The script refuses non-development environments, non-local hosts and database names other than `festos_dev`. It is never run automatically.

### Venue workflow

1. Register an `@iiits.in` account, then provision an admin using the bootstrap steps above.
2. Sign in as admin, create a festival/edition under `/admin`, then create or seed venue layouts and rooms under `/venues-admin`.
3. Sign in as an internal student, submit a proposal under `/organizer` and wait for admin approval.
4. From the organizer dashboard, choose one or more available physical rooms and confirm the allocation. Conflicts are returned as `409 VENUE_CONFLICT`; refresh availability and select again.
5. Publish the allocated event. To reschedule, submit a revision, get it approved, then explicitly apply it. Canceling the event releases its rooms while keeping reservation history.

### Participant registrations

1. Publish an event after allocating at least one compatible venue. Event-local participant rooms and exact-seat snapshots are created atomically.
2. Sign in as a student, open `/events`, select an event and choose individual/team size, room and seats when required.
3. A five-minute hold starts after a successful request. Team leaders enter the existing account email addresses for additional members and confirm before the hold expires. Invalid details can be corrected while the original hold remains active.
4. Review or cancel registrations at `/my-registrations`. Schedule conflicts are shown as warnings and do not block registration.
5. Organizers can review registration counts and confirmed teams in `/organizer`. A venue with an active hold or confirmed registration cannot be removed or incompatibly rescheduled. Event cancellation releases all participant allocations.

Hold creation and confirmation require a database-backed `Idempotency-Key`; the frontend supplies keys automatically. Do not share a key between different request payloads.

## Tests and checks

Use a separate PostgreSQL test database with `test` in its name and set `TEST_DATABASE_URL`; never point it at your development database. Apply test migrations and run integration tests with:

```sh
export TEST_DATABASE_URL='postgresql://<role>:<password>@localhost:5432/festos_test?schema=public'
npm run db:migrate:test
npm run test:integration
npm run test:concurrency
```

Other checks:

```sh
npm test
npm run lint
npm run build
npm run db:validate
npm run db:migrate:status
```

The migration/test scripts refuse a database named differently from a dedicated test DB and check it against the configured development DB. Integration and concurrency suites use isolated fixtures. Milestone 5 exercises 1,000 competing registration requests against capacity 100, 100 requests for one exact seat, idempotency replay and event/venue lifecycle races.

## Repository structure

- `apps/web` — React/Vite landing page, authentication, event registration, My Registrations, organizer and admin workflows
- `apps/api` — Express routes, CSRF, authentication/authorization, registration cleanup and admin bootstrap CLI
- `apps/worker` — placeholder for a later milestone
- `packages/database` — Prisma schema, migrations and PostgreSQL client
- `packages/core` — shared auth, event, venue and participant registration services
- `packages/shared` — environment validation and Zod schemas
- `tests/unit`, `tests/integration`, `tests/concurrency`, `tests/load` — focused tests and later suite locations
- `docs` — product, architecture, database, API, security, testing and roadmap references

The API rate limiter currently uses process-local memory. Email ownership is not verified. Access and refresh JWTs are not individually revocable. Waitlist promotion, notifications, worker processing, SSE and Redis remain future milestones.
