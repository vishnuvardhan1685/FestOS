/*
  Warnings:

  - You are about to drop the column `email_verified_at` on the `users` table. All the data in the column will be lost.
  - You are about to drop the `email_verification_tokens` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `password_reset_tokens` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `refresh_tokens` table. If the table is not empty, all the data it contains will be lost.
  - Made the column `student_type` on table `users` required. This step will fail if there are existing NULL values in that column.

*/
-- CreateEnum
CREATE TYPE "ProposalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CHANGES_REQUESTED');

-- CreateEnum
CREATE TYPE "EventStatus" AS ENUM ('DRAFT', 'APPROVED', 'PUBLISHED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RegistrationType" AS ENUM ('INDIVIDUAL', 'TEAM', 'BOTH');

-- CreateEnum
CREATE TYPE "BookingMode" AS ENUM ('CAPACITY', 'EXACT_SEAT');

-- CreateEnum
CREATE TYPE "Eligibility" AS ENUM ('INTERNAL_ONLY', 'EXTERNAL_ONLY', 'ALL');

-- DropForeignKey
ALTER TABLE "email_verification_tokens" DROP CONSTRAINT "email_verification_tokens_user_id_fkey";

-- DropForeignKey
ALTER TABLE "password_reset_tokens" DROP CONSTRAINT "password_reset_tokens_user_id_fkey";

-- DropForeignKey
ALTER TABLE "refresh_tokens" DROP CONSTRAINT "refresh_tokens_replaced_by_id_fkey";

-- DropForeignKey
ALTER TABLE "refresh_tokens" DROP CONSTRAINT "refresh_tokens_user_id_fkey";

-- AlterTable
ALTER TABLE "users" DROP COLUMN "email_verified_at",
ALTER COLUMN "student_type" SET NOT NULL;

-- DropTable
DROP TABLE "email_verification_tokens";

-- DropTable
DROP TABLE "password_reset_tokens";

-- DropTable
DROP TABLE "refresh_tokens";

-- CreateTable
CREATE TABLE "festivals" (
    "id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "slug" VARCHAR(180) NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "festivals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "festival_editions" (
    "id" UUID NOT NULL,
    "festival_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "year" INTEGER NOT NULL,
    "description" TEXT,
    "theme" VARCHAR(160),
    "start_at" TIMESTAMPTZ(6) NOT NULL,
    "end_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "festival_editions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "events" (
    "id" UUID NOT NULL,
    "edition_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "active_approved_proposal_id" UUID,
    "name" VARCHAR(160) NOT NULL,
    "status" "EventStatus" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_proposals" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "submitted_by_id" UUID NOT NULL,
    "reviewed_by_id" UUID,
    "version" INTEGER NOT NULL,
    "status" "ProposalStatus" NOT NULL DEFAULT 'PENDING',
    "configuration" JSONB NOT NULL,
    "review_comment" TEXT,
    "submitted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_at" TIMESTAMPTZ(6),

    CONSTRAINT "event_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "venue_types" (
    "id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "description" TEXT,

    CONSTRAINT "venue_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "proposal_venue_requirements" (
    "proposal_id" UUID NOT NULL,
    "venue_type_id" UUID NOT NULL,
    "max_quantity" INTEGER NOT NULL,

    CONSTRAINT "proposal_venue_requirements_pkey" PRIMARY KEY ("proposal_id","venue_type_id")
);

-- CreateTable
CREATE TABLE "event_organizers" (
    "event_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_organizers_pkey" PRIMARY KEY ("event_id","user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "festivals_slug_key" ON "festivals"("slug");

-- CreateIndex
CREATE INDEX "festival_editions_start_at_end_at_idx" ON "festival_editions"("start_at", "end_at");

-- CreateIndex
CREATE UNIQUE INDEX "festival_editions_festival_id_year_key" ON "festival_editions"("festival_id", "year");

-- CreateIndex
CREATE UNIQUE INDEX "events_active_approved_proposal_id_key" ON "events"("active_approved_proposal_id");

-- CreateIndex
CREATE INDEX "events_edition_id_status_idx" ON "events"("edition_id", "status");

-- CreateIndex
CREATE INDEX "events_created_by_id_idx" ON "events"("created_by_id");

-- CreateIndex
CREATE INDEX "event_proposals_status_submitted_at_idx" ON "event_proposals"("status", "submitted_at");

-- CreateIndex
CREATE UNIQUE INDEX "event_proposals_event_id_version_key" ON "event_proposals"("event_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "venue_types_name_key" ON "venue_types"("name");

-- CreateIndex
CREATE INDEX "event_organizers_user_id_idx" ON "event_organizers"("user_id");

-- AddForeignKey
ALTER TABLE "festival_editions" ADD CONSTRAINT "festival_editions_festival_id_fkey" FOREIGN KEY ("festival_id") REFERENCES "festivals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "festival_editions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_active_approved_proposal_id_fkey" FOREIGN KEY ("active_approved_proposal_id") REFERENCES "event_proposals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_proposals" ADD CONSTRAINT "event_proposals_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_proposals" ADD CONSTRAINT "event_proposals_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_proposals" ADD CONSTRAINT "event_proposals_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposal_venue_requirements" ADD CONSTRAINT "proposal_venue_requirements_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "event_proposals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposal_venue_requirements" ADD CONSTRAINT "proposal_venue_requirements_venue_type_id_fkey" FOREIGN KEY ("venue_type_id") REFERENCES "venue_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_organizers" ADD CONSTRAINT "event_organizers_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_organizers" ADD CONSTRAINT "event_organizers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
