INSERT INTO "venue_types" ("id", "name", "description") VALUES
  (gen_random_uuid(), 'Classroom', 'Standard classroom space'),
  (gen_random_uuid(), 'Computer lab', 'Computer laboratory space'),
  (gen_random_uuid(), 'Auditorium', 'Auditorium or lecture hall'),
  (gen_random_uuid(), 'Ground', 'Outdoor ground or open area')
ON CONFLICT ("name") DO NOTHING;

ALTER TABLE "proposal_venue_requirements"
  ADD CONSTRAINT "proposal_venue_requirements_max_quantity_positive" CHECK ("max_quantity" > 0);

ALTER TABLE "event_proposals"
  ADD CONSTRAINT "event_proposals_version_positive" CHECK ("version" > 0);
