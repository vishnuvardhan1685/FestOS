ALTER TABLE "event_rooms"
  ADD CONSTRAINT "event_rooms_capacity_positive" CHECK ("capacity" > 0),
  ADD CONSTRAINT "event_rooms_counts_nonnegative" CHECK ("held_count" >= 0 AND "confirmed_count" >= 0),
  ADD CONSTRAINT "event_rooms_capacity_not_exceeded" CHECK ("held_count" + "confirmed_count" <= "capacity");

ALTER TABLE "event_seats"
  ADD CONSTRAINT "event_seats_position_positive" CHECK (
    ("row_number" IS NULL AND "column_number" IS NULL)
    OR ("row_number" > 0 AND "column_number" > 0)
  ),
  ADD CONSTRAINT "event_seats_status_registration_consistency" CHECK (
    ("status" = 'AVAILABLE' AND "registration_id" IS NULL)
    OR ("status" IN ('HELD', 'BOOKED') AND "registration_id" IS NOT NULL)
  );

ALTER TABLE "registrations"
  ADD CONSTRAINT "registrations_team_size_valid" CHECK ("team_size" BETWEEN 1 AND 5),
  ADD CONSTRAINT "registrations_hold_expiry_required" CHECK ("status" <> 'HELD' OR "expires_at" IS NOT NULL),
  ADD CONSTRAINT "registrations_confirmed_at_required" CHECK ("status" <> 'CONFIRMED' OR "confirmed_at" IS NOT NULL);

CREATE UNIQUE INDEX "registrations_one_active_hold_per_leader"
  ON "registrations" ("event_id", "leader_id") WHERE ("status" = 'HELD');
CREATE UNIQUE INDEX "registration_members_one_active_event_participation"
  ON "registration_members" ("event_id", "user_id") WHERE ("is_active" = true);

-- Backfill inventory for events published before Milestone 5. Re-running is safe.
INSERT INTO "event_rooms" ("id", "event_id", "venue_reservation_id", "capacity", "held_count", "confirmed_count", "status", "updated_at")
SELECT gen_random_uuid(), e."id", vr."id", v."capacity", 0, 0, 'ACTIVE', clock_timestamp()
FROM "events" e
JOIN "venue_reservations" vr ON vr."event_id" = e."id" AND vr."purpose" = 'EVENT' AND vr."status" = 'CONFIRMED'
JOIN "venues" v ON v."id" = vr."venue_id"
WHERE e."status" = 'PUBLISHED'
ON CONFLICT ("venue_reservation_id") DO NOTHING;

INSERT INTO "event_seats" ("id", "event_id", "room_id", "layout_seat_id", "seat_label", "row_number", "column_number", "status", "created_at")
SELECT gen_random_uuid(), er."event_id", er."id", ls."id", ls."label", ls."row_number", ls."column_number", 'AVAILABLE', clock_timestamp()
FROM "event_rooms" er
JOIN "events" e ON e."id" = er."event_id" AND e."status" = 'PUBLISHED'
JOIN "event_proposals" p ON p."id" = e."active_approved_proposal_id" AND p."configuration" ->> 'bookingMode' = 'EXACT_SEAT'
JOIN "venue_reservations" vr ON vr."id" = er."venue_reservation_id" AND vr."status" = 'CONFIRMED'
JOIN "venues" v ON v."id" = vr."venue_id"
JOIN "venue_layouts" vl ON vl."id" = v."layout_id"
JOIN "layout_seats" ls ON ls."layout_id" = vl."id"
ON CONFLICT ("room_id", "seat_label") DO NOTHING;
