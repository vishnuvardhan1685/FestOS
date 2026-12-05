# PostgreSQL schema blueprint
UUID PKs unless noted; timestamps TIMESTAMPTZ UTC; snake_case DB, camelCase JS. FKs indexed where queried; restrictive deletion for transactional history. Prisma migrations plus custom SQL. Milestone 3 models above are implemented and migrated. Tables below are the later-milestone blueprint unless already listed above.

## Later-milestone table blueprint
- users: id, name, normalized unique email, password_hash (Argon2id), role STUDENT/ADMIN, required student_type INTERNAL/EXTERNAL, college_name, is_active, created_at, updated_at. No email ownership verification or auth-token tables; authentication uses separate access and refresh JWT cookies and stores no tokens server-side.
- festivals: id, name, slug unique, description, created_at.
- festival_editions: id, festival_id FK, year, theme, start_at, end_at, status; unique festival/year.
- events: id, festival_edition_id FK, created_by FK, name, description, category, start_at, end_at, registration_open_at, registration_close_at, registration_type INDIVIDUAL/TEAM/BOTH, booking_mode CAPACITY/EXACT_SEAT, min_team_size, max_team_size, eligibility INTERNAL_ONLY/EXTERNAL_ONLY/ALL, lifecycle_status, active_approved_proposal_id nullable FK, next_waitlist_sequence bigint, availability_version bigint, status_override nullable, created_at, updated_at.
- event_proposals: id, event_id FK, submitted_by FK, version, proposed_start_at, proposed_end_at, configuration JSONB snapshot, status, reviewed_by nullable FK, review_comments, submitted_at, reviewed_at; unique event/version.
- proposal_venue_requirements: id, proposal_id FK, venue_type_id FK, max_quantity positive; unique proposal/type.
- event_organizers: event_id, user_id FKs composite PK, assigned_at.
- venue_types: id, name unique, description.
- venue_layouts: id, venue_type_id FK, name, capacity, layout_config JSONB; immutable once used or version via new row.
- layout_seats: id, layout_id FK, seat_label, row_number, column_number; unique layout/label.
- venues: id, venue_type_id FK, layout_id FK, name unique, building, capacity, is_active.
- venue_reservations: id, event_id nullable FK (maintenance), venue_id FK, start_at, end_at, status CONFIRMED/CANCELLED, kind EVENT/MAINTENANCE; event required for EVENT only.
- event_rooms: id, event_id FK, venue_reservation_id unique FK, capacity, held_count, confirmed_count, created_at; counters default zero.
- event_seats: id, event_room_id FK, layout_seat_id FK, seat_label snapshot, status AVAILABLE/HELD/BOOKED, registration_id nullable FK; unique room/label.
- registrations: id, event_id FK, event_room_id FK, leader_id FK, team_name nullable, team_size, status, source DIRECT/WAITLIST, expires_at, confirmed_at, cancelled_at, created_at.
- registration_members: id, registration_id FK, event_id FK, user_id FK, is_active, created_at; unique registration/user.
- waitlist_entries: id, event_id FK, preferred_room_id nullable FK, leader_id FK, team_name nullable, team_size, queue_sequence bigint, status, promoted_registration_id unique nullable FK, joined_at, promoted_at.
- waitlist_members: id, waitlist_entry_id FK, event_id FK, user_id FK, is_active; unique entry/user.
- notifications: id, user_id FK, type, payload JSONB, dedupe_key unique, read_at, created_at.
- outbox_events: id, event_type, aggregate_id, payload JSONB, status, attempts, next_attempt_at, lease_until, lease_token, last_error, created_at, published_at.
- idempotency_keys: id, user_id FK, operation, key, request_hash, response JSONB, response_status, expires_at; unique user/operation/key.
- audit_logs: id, actor_id nullable FK, action, entity_type, entity_id, metadata JSONB, created_at.

## Milestone 3 and 4 implemented tables

`festivals` has unique slug; `festival_editions` belongs to a festival and has unique festival/year plus date range; `events` belongs to an edition and creator and tracks DRAFT/APPROVED/PUBLISHED/CANCELLED with a nullable active-approved proposal reference. `event_proposals` stores immutable versioned JSONB configuration snapshots, workflow status, and reviewer history. `proposal_venue_requirements` normalizes requested venue types and maximum quantities. `event_organizers` uses the event/user pair as its key. `venue_types` is the request taxonomy. Milestone 4 adds reusable `venue_layouts` with nullable row/column grids, generated `layout_seats`, physical `venues` with building/name uniqueness and optional type-matched layout, and `venue_reservations` for event allocations or maintenance. Reservation rows retain cancelled history; maintenance rows have null event IDs. The active proposal reference changes on initial approval only; later approved revisions stay separate until explicitly applied.

The event schedule, registration window, team limits, eligibility and booking mode are validated by Zod in the shared event service. Max team size is five. Participant registrations and waitlists remain future milestone tables. Layouts support capacity-only inventory and exact-seat layouts; layouts already assigned to a venue cannot be edited.

## Constraints
```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE venue_reservations ADD CONSTRAINT venue_reservations_no_overlap EXCLUDE USING gist (venue_id WITH =, tstzrange(start_at,end_at,'[)') WITH &&) WHERE (status='CONFIRMED');
CREATE UNIQUE INDEX active_participant ON registration_members(event_id,user_id) WHERE is_active;
CREATE UNIQUE INDEX active_waitlist_member ON waitlist_members(event_id,user_id) WHERE is_active;
CREATE UNIQUE INDEX active_hold ON registrations(event_id,leader_id) WHERE status='HELD';
CREATE UNIQUE INDEX queue_order ON waitlist_entries(event_id,queue_sequence);
```
Check positive intervals, team size 1..5, nonnegative counters and held+confirmed<=capacity, seat status/registration null consistency. Composite FKs ensure event-room, event-member, room-seat-registration, proposal-event and preferred room-event consistency; add matching unique parent keys. Layout/venue type consistency. Event row lock serializes event configuration and reservation changes; venue mutations then lock physical venue rows in sorted UUID order. Admin edits/maintenance lock venue rows compatibly. Event exclusion remains the final overlap authority. Later event-room mutations lock event then venues then room/seats. Direct hold leader cannot already be confirmed/waiting; final member checks exclude active waitlist except own promoted entry. Promotion keeps waitlist membership active until confirmation/expiry/cancel, then deactivates atomically. Confirmed members inserted only on confirmation. No additional claim table initially; all writers must obey event lock. Exact seat counters maintained with seat rows in same transaction; capacity mode no seat rows. Index event/status/expiry, room/status, waitlist event/status/sequence, outbox status/next_attempt_at, notifications user/created_at. Verify with real PostgreSQL.
