CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "venue_layouts"
  ADD CONSTRAINT "venue_layouts_capacity_positive" CHECK ("capacity" > 0),
  ADD CONSTRAINT "venue_layouts_grid_matches_capacity" CHECK (
    ("rows" IS NULL AND "columns" IS NULL)
    OR ("rows" > 0 AND "columns" > 0 AND "rows" * "columns" = "capacity")
  );

ALTER TABLE "layout_seats"
  ADD CONSTRAINT "layout_seats_positions_positive" CHECK ("row_number" > 0 AND "column_number" > 0);

ALTER TABLE "venues"
  ADD CONSTRAINT "venues_capacity_positive" CHECK ("capacity" > 0);

ALTER TABLE "venue_reservations"
  ADD CONSTRAINT "venue_reservations_valid_interval" CHECK ("start_at" < "end_at"),
  ADD CONSTRAINT "venue_reservations_purpose_event_consistency" CHECK (
    ("purpose" = 'EVENT' AND "event_id" IS NOT NULL)
    OR ("purpose" = 'MAINTENANCE' AND "event_id" IS NULL)
  );

ALTER TABLE "venue_reservations"
  ADD CONSTRAINT "venue_reservations_no_overlap"
  EXCLUDE USING gist (
    "venue_id" WITH =,
    tstzrange("start_at", "end_at", '[)') WITH &&
  )
  WHERE ("status" = 'CONFIRMED');
