# FestOS

FestOS is a campus event scheduling platform for IIIT Sri City. It includes project foundation, simplified access/refresh authentication, festival/event proposals and the Milestone 4 venue reservation engine. Participant registration, seat holds and waitlists remain future milestones.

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

The migration/test scripts refuse a database named differently from a dedicated test DB and check it against the configured development DB. Integration and concurrency suites use isolated fixtures. The concurrency suite launches 100 overlapping event reservations and verifies exactly one confirmed row remains.

## Repository structure

- `apps/web` — React/Vite landing page, authentication, profile, published event browsing, organizer proposal and admin review workflows
- `apps/api` — Express routes, CSRF, authentication and authorization middleware, rate limits, and admin bootstrap CLI
- `apps/worker` — placeholder for a later milestone
- `packages/database` — Prisma schema, migrations and PostgreSQL client
- `packages/core` — shared auth, event and venue services
- `packages/shared` — environment validation and Zod schemas
- `tests/unit`, `tests/integration`, `tests/concurrency`, `tests/load` — focused tests and later suite locations
- `docs` — product, architecture, database, API, security, testing and roadmap references

The API rate limiter currently uses process-local memory. Email ownership is not verified. JWT revocation, participant registrations, seat holds and waitlists remain outside Milestone 4.
