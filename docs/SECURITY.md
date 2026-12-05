# Security

## Current authentication

Passwords use Argon2id. Registration accepts syntactically valid email addresses and normalizes them to lowercase. Exactly `iiits.in` after the `@` classifies an account as INTERNAL; all other domains classify it as EXTERNAL. This is a domain classification only, not proof of mailbox ownership or college affiliation. Accounts are usable immediately. Email/student type and role cannot be changed through profile updates. Public registration always creates STUDENT accounts. Provision administrators with the local bootstrap CLI.

Authentication uses a short-lived, configurable JWT in an HttpOnly, SameSite=Lax cookie (24 hours by default). Logout clears the cookie; a copied JWT remains usable until expiry because there is no server-side revocation table. Require HTTPS in production and keep signing secrets outside source control. State-changing cookie-authenticated requests require the CSRF cookie/header pair and allowed Origin. Rate limit registration and login. Do not log passwords, cookies, JWTs or CSRF tokens.

## Authorization and event safety

Roles are STUDENT and ADMIN. Event organizer access is an event-specific assignment, not a global role. Only active INTERNAL students can propose events or be organizers. Only admins manage festivals/editions and review proposals. Public event browsing returns published events only. Event publication remains blocked until physical venue reservations are implemented and confirmed.

Keep proposal revisions immutable. Initial approval selects the active approved proposal and moves the event to APPROVED. An approved later revision must not overwrite the active configuration until a safe activation workflow exists. Validate organizer access and status transitions in services; use transactions for multi-record updates. Later inventory and membership mutations must serialize on the event row, use transaction-scoped Prisma clients, and retain the database constraints described in DATABASE_DESIGN.md. Never let an admin override bypass booking safety rules.

Use strict Zod schemas, safe JSON responses, Helmet, bounded request bodies and consistent errors. React renders untrusted content as text. Use parameterized SQL for any raw queries. Keep secrets out of `.env.example` and commits. Session logout does not revoke a copied JWT; a future revocation requirement needs a server-side session mechanism and is outside this milestone.
