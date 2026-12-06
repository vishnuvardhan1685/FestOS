-- CreateEnum
CREATE TYPE "EventRoomStatus" AS ENUM ('ACTIVE', 'RETIRED');

-- CreateEnum
CREATE TYPE "EventSeatStatus" AS ENUM ('AVAILABLE', 'HELD', 'BOOKED');

-- CreateEnum
CREATE TYPE "RegistrationStatus" AS ENUM ('HELD', 'CONFIRMED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RegistrationSource" AS ENUM ('DIRECT', 'WAITLIST');

-- CreateTable
CREATE TABLE "event_rooms" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "venue_reservation_id" UUID NOT NULL,
    "capacity" INTEGER NOT NULL,
    "held_count" INTEGER NOT NULL DEFAULT 0,
    "confirmed_count" INTEGER NOT NULL DEFAULT 0,
    "status" "EventRoomStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "event_rooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_seats" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "layout_seat_id" UUID,
    "seat_label" VARCHAR(16) NOT NULL,
    "row_number" INTEGER,
    "column_number" INTEGER,
    "status" "EventSeatStatus" NOT NULL DEFAULT 'AVAILABLE',
    "registration_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_seats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "registrations" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "leader_id" UUID NOT NULL,
    "team_name" VARCHAR(160),
    "team_size" INTEGER NOT NULL,
    "status" "RegistrationStatus" NOT NULL DEFAULT 'HELD',
    "source" "RegistrationSource" NOT NULL DEFAULT 'DIRECT',
    "expires_at" TIMESTAMPTZ(6),
    "confirmed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "registrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "registration_members" (
    "id" UUID NOT NULL,
    "registration_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registration_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "registration_idempotency" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "operation" VARCHAR(32) NOT NULL,
    "key" VARCHAR(128) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "result" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registration_idempotency_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "event_rooms_venue_reservation_id_key" ON "event_rooms"("venue_reservation_id");

-- CreateIndex
CREATE UNIQUE INDEX "event_rooms_id_event_id_key" ON "event_rooms"("id", "event_id");

-- CreateIndex
CREATE INDEX "event_seats_room_id_status_seat_label_idx" ON "event_seats"("room_id", "status", "seat_label");

-- CreateIndex
CREATE UNIQUE INDEX "event_seats_room_id_seat_label_key" ON "event_seats"("room_id", "seat_label");

-- CreateIndex
CREATE UNIQUE INDEX "event_seats_id_room_id_event_id_key" ON "event_seats"("id", "room_id", "event_id");

-- CreateIndex
CREATE INDEX "registrations_event_id_status_expires_at_idx" ON "registrations"("event_id", "status", "expires_at");

-- CreateIndex
CREATE INDEX "registrations_leader_id_created_at_idx" ON "registrations"("leader_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "registrations_id_event_id_key" ON "registrations"("id", "event_id");

-- CreateIndex
CREATE UNIQUE INDEX "registrations_id_room_id_event_id_key" ON "registrations"("id", "room_id", "event_id");

-- CreateIndex
CREATE INDEX "registration_members_user_id_is_active_event_id_idx" ON "registration_members"("user_id", "is_active", "event_id");

-- CreateIndex
CREATE UNIQUE INDEX "registration_members_registration_id_user_id_key" ON "registration_members"("registration_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "registration_idempotency_user_id_operation_key_key" ON "registration_idempotency"("user_id", "operation", "key");

-- AddForeignKey
ALTER TABLE "event_rooms" ADD CONSTRAINT "event_rooms_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_rooms" ADD CONSTRAINT "event_rooms_venue_reservation_id_fkey" FOREIGN KEY ("venue_reservation_id") REFERENCES "venue_reservations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_seats" ADD CONSTRAINT "event_seats_room_id_event_id_fkey" FOREIGN KEY ("room_id", "event_id") REFERENCES "event_rooms"("id", "event_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_seats" ADD CONSTRAINT "event_seats_layout_seat_id_fkey" FOREIGN KEY ("layout_seat_id") REFERENCES "layout_seats"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_seats" ADD CONSTRAINT "event_seats_registration_id_room_id_event_id_fkey" FOREIGN KEY ("registration_id", "room_id", "event_id") REFERENCES "registrations"("id", "room_id", "event_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registrations" ADD CONSTRAINT "registrations_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registrations" ADD CONSTRAINT "registrations_room_id_event_id_fkey" FOREIGN KEY ("room_id", "event_id") REFERENCES "event_rooms"("id", "event_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registrations" ADD CONSTRAINT "registrations_leader_id_fkey" FOREIGN KEY ("leader_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registration_members" ADD CONSTRAINT "registration_members_registration_id_event_id_fkey" FOREIGN KEY ("registration_id", "event_id") REFERENCES "registrations"("id", "event_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registration_members" ADD CONSTRAINT "registration_members_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registration_members" ADD CONSTRAINT "registration_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registration_idempotency" ADD CONSTRAINT "registration_idempotency_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
