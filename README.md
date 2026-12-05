# FestOS

FestOS is a campus event scheduling and reservation platform for IIIT Sri City. This repository currently contains the Milestone 1 project foundation.

## Requirements

- macOS with Node.js 20.19 or later (or 22.12 or later) and npm 10 or later (the checked environment uses Node 26.0.0 and npm 11.12.1)
- PostgreSQL 14 or later for database readiness checks

## Local setup

From the repository root:

```sh
cp .env.example .env
npm install
npm run db:generate
```

Edit `.env` and set `DATABASE_URL` to the PostgreSQL database you created locally. Use your own database role and password in a URL of this form:

```text
postgresql://<user>:<password>@localhost:5432/festos_dev?schema=public
```

No database credentials are included. If `DATABASE_URL` is unset, malformed, or PostgreSQL is unavailable, the API still starts and the readiness endpoint returns `503` without exposing connection details.

## Start the applications

In separate terminal windows, from the repository root:

```sh
npm run dev:api
```

```sh
npm run dev:web
```

The API listens on `http://127.0.0.1:4000`; Vite serves the landing page at `http://127.0.0.1:5173`.

Health endpoints:

- `GET http://127.0.0.1:4000/api/v1/health/live` reports that the API process is responding.
- `GET http://127.0.0.1:4000/api/v1/health/ready` checks PostgreSQL and returns `503` when it cannot connect.

## Database commands

The initial Prisma schema intentionally has no feature tables. With `DATABASE_URL` set in `.env`, validate the PostgreSQL schema configuration with:

```sh
npm run db:validate
```

Generate the Prisma client with:

```sh
npm run db:generate
```

Prisma 7 uses its PostgreSQL driver adapter (`pg`) and generates the JavaScript client into the ignored `packages/database/src/generated` directory.

## Quality commands

```sh
npm test
npm run lint
npm run build
```

## Repository layout

- `apps/web` — React and Vite landing page
- `apps/api` — Express application, health routes, and Supertest health tests
- `apps/worker` — placeholder for background workers in a later milestone
- `packages/database` — Prisma PostgreSQL schema and database health client
- `packages/core` — reserved for shared business services
- `packages/shared` — shared environment validation and API constants
- `tests/integration`, `tests/concurrency`, `tests/load` — planned test suite locations
- `docs` — product, architecture, security, testing, and roadmap source documents
