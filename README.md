# FestOS

FestOS is a campus event scheduling and reservation platform for IIIT Sri City. This repository implements Milestones 1 and 2: the project foundation and identity/authentication.

## Requirements

- macOS with Node.js 22.12 or later and npm 10 or later (the checked environment uses Node 26.0.0 and npm 11.12.1)
- PostgreSQL 14 or later
- OpenSSL, available by default on macOS, to create a local signing secret

## Local setup

Install PostgreSQL if needed, then start its local service:

```sh
brew install postgresql@17
brew services start postgresql@17
```

From the repository root, create the environment file and install dependencies:

```sh
cp -n .env.example .env
npm install
npm run db:generate
```

Edit `.env` and set:

- `DATABASE_URL` to your local PostgreSQL database, for example `postgresql://<user>:<password>@localhost:5432/festos_dev?schema=public`. Use your own role and password; credentials are not included.
- `JWT_ACCESS_SECRET` to a freshly generated value. Run `openssl rand -hex 32` and paste its output into `.env`. Keep `.env` private; it is ignored by Git.
- `WEB_ORIGIN` to the browser origin used by Vite. The default is `http://localhost:5173`.

Apply the current schema to your development database:

```sh
npm run db:migrate:deploy
```

`db:migrate:dev` is available when you need to author a new migration against a disposable development database. It is not needed for normal setup.

## Start the applications

In separate terminal windows, from the repository root:

```sh
npm run dev:api
```

```sh
npm run dev:web
```

Open `http://localhost:5173`. Vite proxies `/api/v1` to the Express API at `http://127.0.0.1:4000`, keeping browser requests same-origin for local HttpOnly cookies.

Health endpoints:

- `GET http://127.0.0.1:4000/api/v1/health/live` reports that the API process is responding.
- `GET http://127.0.0.1:4000/api/v1/health/ready` checks PostgreSQL and returns `503` when it cannot connect.

## Authentication flow

1. Open `/register` and submit your name, email, password, and college or institution.
2. In development, FestOS places the verification message in an in-memory local mailbox. Use the link on the registration confirmation page to open it. The mailbox is available only in development, from loopback, and removes messages when read.
3. Open the one-time verification link, then sign in at `/login`. Only a verified address whose exact domain is `iiits.in` is classified as `INTERNAL`; other verified addresses are `EXTERNAL`.
4. Open `/profile` to view or update your name and college. Password recovery is available from the sign-in page.

No production email provider is configured in this milestone. In production mode, email-dependent operations return an explicit delivery-unavailable response instead of pretending an email was sent.

### Provision the first admin

Register and verify the initial admin account through the normal student flow. Then run:

```sh
npm run admin:bootstrap
```

Enter the verified account’s email at the terminal prompt. This local CLI promotes only an active, verified user and refuses to run if an admin already exists. Public registration never accepts a role field or grants admin access.

## Database and tests

Prisma models and the initial migration cover users, email verification tokens, password reset tokens, and rotating refresh-token sessions. Generated Prisma JavaScript is kept under the ignored `packages/database/src/generated` directory.

Run unit tests and health tests:

```sh
npm test
```

Auth integration tests require a separate PostgreSQL database whose name contains `test` as a distinct segment. They refuse to run if that database name matches the configured development database. For example:

```sh
export TEST_DATABASE_URL='postgresql://<user>:<password>@localhost:5432/festos_auth_test?schema=public'
npm run db:migrate:test
npm run test:integration
```

The integration suite deletes only the unique user fixtures it creates. It does not reset or clean the test database broadly, and its migration script refuses to target the configured development database.

Other checks:

```sh
npm run db:validate
npm run db:generate
npm run lint
npm run build
```

## Repository layout

- `apps/web` — React/Vite landing, registration, sign-in, verification, password recovery, profile, and protected admin route
- `apps/api` — Express API, auth and profile routes, CSRF/origin middleware, rate limits, and first-admin CLI
- `apps/worker` — placeholder for background workers in a later milestone
- `packages/database` — Prisma PostgreSQL schema, migration, generated client, and database access
- `packages/core` — shared authentication services, password/token utilities, and development email adapter
- `packages/shared` — environment validation and shared input schemas/constants
- `tests/unit`, `tests/integration`, `tests/concurrency`, `tests/load` — authentication tests and later test-suite locations
- `docs` — product, architecture, security, testing, and roadmap source documents

## Current limitations

- Production email delivery requires a provider adapter; only the local development mailbox is implemented.
- Rate limiting uses the process-local memory store and is intended for the single API process in this milestone.
- Public account creation is student-only. The bootstrap CLI is the only supported first-admin provisioning path.
- Event, venue, booking, waitlist, and organizer workflows remain outside this milestone.
