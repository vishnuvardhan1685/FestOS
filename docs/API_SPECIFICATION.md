# REST API /api/v1
JSON, UUID, ISO UTC timestamps, cursor pagination for large lists. Success {data:...}; errors {error:{code,message,requestId,details?}}. 400 malformed, 401 unauthenticated, 403 forbidden, 404 missing, 409 conflict, 410 expired, 422 validation, 429 throttled, 503 unavailable. Zod strict input. Idempotency-Key for booking mutations; hash canonical request, reject same key/different payload; store successful response atomically with mutation. Replays return original response; client refetches current state.

## Endpoint inventory (method path — access)
Auth public: POST /auth/register, /auth/verify-email, /auth/resend-verification, /auth/login, /auth/forgot-password, /auth/reset-password. Session: POST /auth/refresh, /auth/logout. GET/PATCH /users/me.
Festivals: GET/POST /festivals; GET/POST /festivals/:id/editions (writes admin); GET/POST /editions/:id/events (POST verified internal); GET/PATCH /events/:id (published public read, organizer edit); POST /events/:id/publish, /cancel; PATCH /events/:id/status-override; GET/POST /events/:id/organizers; DELETE /events/:id/organizers/:userId (creator manages).
Proposals: GET/POST /events/:id/proposals (organizer); GET /admin/proposals, /admin/proposals/:id; POST /admin/proposals/:id/approve, /reject, /request-changes (admin).
Venues: GET/POST /venues, /venue-types, /venue-layouts; PATCH /venues/:id; POST /venues/:id/maintenance-blocks (writes admin); GET /events/:id/available-venues; GET/POST /events/:id/venue-reservations; DELETE /events/:id/venue-reservations/:reservationId; POST /events/:id/reschedule (organizer).
Registration: GET /events/:id/rooms, /events/:id/rooms/:roomId/seats; POST /events/:id/registrations/hold; GET /registrations/:id (leader/member); POST /registrations/:id/validate-members, /confirm, /cancel (leader); GET /users/me/registrations; GET /events/:id/registrations (organizer/admin); POST /events/:id/check-conflicts.
Waitlist: POST /events/:id/waitlist; GET /events/:id/waitlist/me; DELETE /waitlist/:id (leader); GET /events/:id/waitlist (organizer/admin).
Notifications: GET /notifications; PATCH /notifications/:id/read (owner); GET /events/:id/stream, /notifications/stream (authenticated SSE).
Admin: GET /admin/users, /admin/audit-logs; PATCH /admin/users/:id/status; GET /events/:id/analytics (organizer/admin). GET /health/live, /health/ready public minimal responses.

## Critical contracts
POST venue-reservations {venueIds:[UUID,...]} -> 201 {data:{eventId,reservedVenues,status:'CONFIRMED'}}; approved timings server-side, all-or-nothing; 409 VENUE_CONFLICT.
POST hold {roomId,teamSize,seatIds?} -> 201 {data:{registrationId,status:'HELD',teamSize,expiresAt,serverTime}}. Exact mode requires distinct seat IDs count=teamSize; capacity mode forbids seatIds. Errors SEAT_UNAVAILABLE, CAPACITY_EXCEEDED, ACTIVE_HOLD_EXISTS, WAITLIST_PRECEDENCE, REGISTRATION_CLOSED.
POST confirm {teamName?,memberEmails:[...]} -> 200 {data:{registrationId,status:'CONFIRMED',teamSize}}. Leader implicit. Promoted team must match stored members. Invalid details leave original hold intact; expired -> 410 HOLD_EXPIRED. Validate-members same input, minimal response, no directory exposure. Cancellation entire team.
POST waitlist {preferredRoomId:null|UUID,teamName?,memberEmails:[...]} -> 201 {data:{waitlistId,status:'WAITING',teamSize,queueSequence}}. Serialize bigint as decimal string in JSON. Sequence not current position. Promotion reuses confirm endpoint.
SSE event seat_availability_changed or capacity_changed data {roomId,version}; event_updated/event_cancelled; private waitlist_promoted/registration_expired only personal stream. Reconnect refetch; no sensitive participant data broadcast.

OpenAPI schemas to be authored alongside each implemented milestone; this inventory is not yet a complete machine-readable OpenAPI specification.
