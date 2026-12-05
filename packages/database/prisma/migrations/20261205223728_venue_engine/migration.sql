-- CreateEnum
CREATE TYPE "VenueReservationStatus" AS ENUM ('CONFIRMED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReservationPurpose" AS ENUM ('EVENT', 'MAINTENANCE');

-- CreateTable
CREATE TABLE "venue_layouts" (
    "id" UUID NOT NULL,
    "venue_type_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "capacity" INTEGER NOT NULL,
    "rows" INTEGER,
    "columns" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "venue_layouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "layout_seats" (
    "id" UUID NOT NULL,
    "layout_id" UUID NOT NULL,
    "label" VARCHAR(16) NOT NULL,
    "row_number" INTEGER NOT NULL,
    "column_number" INTEGER NOT NULL,

    CONSTRAINT "layout_seats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "venues" (
    "id" UUID NOT NULL,
    "venue_type_id" UUID NOT NULL,
    "layout_id" UUID,
    "name" VARCHAR(120) NOT NULL,
    "building" VARCHAR(160) NOT NULL,
    "capacity" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "venues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "venue_reservations" (
    "id" UUID NOT NULL,
    "event_id" UUID,
    "venue_id" UUID NOT NULL,
    "start_at" TIMESTAMPTZ(6) NOT NULL,
    "end_at" TIMESTAMPTZ(6) NOT NULL,
    "status" "VenueReservationStatus" NOT NULL DEFAULT 'CONFIRMED',
    "purpose" "ReservationPurpose" NOT NULL,
    "description" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "venue_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "venue_layouts_venue_type_id_name_key" ON "venue_layouts"("venue_type_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "venue_layouts_id_venue_type_id_key" ON "venue_layouts"("id", "venue_type_id");

-- CreateIndex
CREATE UNIQUE INDEX "layout_seats_layout_id_label_key" ON "layout_seats"("layout_id", "label");

-- CreateIndex
CREATE UNIQUE INDEX "layout_seats_layout_id_row_number_column_number_key" ON "layout_seats"("layout_id", "row_number", "column_number");

-- CreateIndex
CREATE INDEX "venues_venue_type_id_is_active_idx" ON "venues"("venue_type_id", "is_active");

-- CreateIndex
CREATE INDEX "venues_layout_id_idx" ON "venues"("layout_id");

-- CreateIndex
CREATE UNIQUE INDEX "venues_building_name_key" ON "venues"("building", "name");

-- CreateIndex
CREATE INDEX "venue_reservations_event_id_status_idx" ON "venue_reservations"("event_id", "status");

-- CreateIndex
CREATE INDEX "venue_reservations_venue_id_status_start_at_end_at_idx" ON "venue_reservations"("venue_id", "status", "start_at", "end_at");

-- CreateIndex
CREATE INDEX "venue_reservations_purpose_status_start_at_end_at_idx" ON "venue_reservations"("purpose", "status", "start_at", "end_at");

-- AddForeignKey
ALTER TABLE "venue_layouts" ADD CONSTRAINT "venue_layouts_venue_type_id_fkey" FOREIGN KEY ("venue_type_id") REFERENCES "venue_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layout_seats" ADD CONSTRAINT "layout_seats_layout_id_fkey" FOREIGN KEY ("layout_id") REFERENCES "venue_layouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "venues" ADD CONSTRAINT "venues_venue_type_id_fkey" FOREIGN KEY ("venue_type_id") REFERENCES "venue_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "venues" ADD CONSTRAINT "venues_layout_id_venue_type_id_fkey" FOREIGN KEY ("layout_id", "venue_type_id") REFERENCES "venue_layouts"("id", "venue_type_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "venue_reservations" ADD CONSTRAINT "venue_reservations_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "venue_reservations" ADD CONSTRAINT "venue_reservations_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
