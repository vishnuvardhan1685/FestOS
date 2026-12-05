# Security

## Current authentication

Passwords use Argon2id. Registration accepts syntactically valid email addresses and normalizes them to lowercase. Exactly `iiits.in` after the `@` classifies an account as INTERNAL; all other domains classify it as EXTERNAL. This is a domain classification only, not proof of mailbox ownership or college affiliation. Accounts are usable immediately. Email/student type and role cannot be changed through profile updates. Public registration always creates STUDENT accounts. Provision administrators with the local bootstrap CLI.

Authentication uses an HS256 access JWT (15 minutes by default) and a separate HS256 refresh JWT (7 days by default) in HttpOnly, SameSite=Lax cookies with distinct signing secrets. Tokens carry distinct `token_use`, audience, issuer and expiry claims. API authentication accepts access tokens only. Refresh verifies the refresh token and current active user, then issues a new access token; it does not rotate or persist refresh tokens. Logout clears both cookies. A copied JWT cannot be individually revoked before expiry because there is no server-side token store. Require HTTPS in production and keep signing secrets outside source control. State-changing cookie-authenticated requests require the CSRF cookie/header pair and allowed Origin. Rate limit registration, login and refresh. Do not log passwords, cookies, JWTs or CSRF tokens.

## Authorization and event safety

Roles are STUDENT and ADMIN. Event organizer access is an event-specific assignment, not a global role. Only active INTERNAL students can propose events or be organizers. Only admins manage festivals, editions, venue layouts, physical venues and maintenance. Public event browsing returns published events with confirmed venue information only. Publishing requires an active approved proposal and at least one confirmed compatible venue reservation.

Keep proposal revisions immutable. Initial approval selects the active approved proposal and moves the event to APPROVED. An approved later revision must not overwrite the active configuration until the organizer explicitly applies it through the transactional venue-aware activation workflow. Validate organizer access and status transitions in services; use transactions for multi-record updates. Later inventory and membership mutations must serialize on the event row, use transaction-scoped Prisma clients, and retain the database constraints described in DATABASE_DESIGN.md. Never let an admin override bypass booking safety rules.

Use strict Zod schemas, safe JSON responses, Helmet, bounded request bodies and consistent errors. React renders untrusted content as text. Use parameterized SQL for any raw queries. Keep secrets out of `.env.example` and commits. Venue correctness is enforced by event-then-sorted-venue row locks and a PostgreSQL exclusion constraint covering confirmed event reservations and maintenance blocks.
