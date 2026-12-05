# FestOS

FestOS is a campus festival and event scheduling platform for IIIT Sri City. It currently includes project foundation, simplified authentication and Milestone 3 festival/event proposals. Venue allocation, registration and waitlists are future work.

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

Edit `.env` locally. Set `DATABASE_URL` to your local `festos_dev` database, for example `postgresql://<your-role>:<your-password>@localhost:5432/festos_dev?schema=public`. Set `JWT_ACCESS_SECRET` to a fresh random value (`openssl rand -hex 32`). Keep the values private; `.env` is ignored by Git. Vite uses `WEB_ORIGIN=http://localhost:5173` by default. `JWT_ACCESS_TTL_SECONDS` defaults to 86400 (24 hours).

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

Authentication uses Argon2id passwords and one HttpOnly JWT cookie, expiring after 24 hours by default. Sign in again after expiry. Logout clears the cookie but does not revoke a copied JWT before it expires. State-changing requests use CSRF protection.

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

Initial approval creates an APPROVED event that organizers see as awaiting venue allocation. There is no physical venue inventory in this milestone, so publishing returns `VENUE_CONFIRMATION_REQUIRED`. Approved revisions remain versioned without replacing the active approved configuration.

## Tests and checks

Use a separate PostgreSQL test database with `test` in its name and set `TEST_DATABASE_URL`; never point it at your development database. Apply test migrations and run integration tests with:

```sh
export TEST_DATABASE_URL='postgresql://<role>:<password>@localhost:5432/festos_test?schema=public'
npm run db:migrate:test
npm run test:integration
```

Other checks:

```sh
npm test
npm run lint
npm run build
npm run db:validate
npm run db:migrate:status
```

The migration/test scripts refuse to use the configured development DB for integration tests. The integration suite uses only its dedicated database and scoped fixtures.

## Repository structure

- `apps/web` — React/Vite landing page, authentication, profile, published event browsing, organizer proposal and admin review workflows
- `apps/api` — Express routes, CSRF, authentication and authorization middleware, rate limits, and admin bootstrap CLI
- `apps/worker` — placeholder for a later milestone
- `packages/database` — Prisma schema, migrations and PostgreSQL client
- `packages/core` — shared auth and event services
- `packages/shared` — environment validation and Zod schemas
- `tests/unit`, `tests/integration`, `tests/concurrency`, `tests/load` — focused tests and later suite locations
- `docs` — product, architecture, database, API, security, testing and roadmap references

The API rate limiter currently uses process-local memory. Production-scale shared limits, email ownership checks, JWT revocation, physical venues, booking and waitlist behavior are outside the current scope.
