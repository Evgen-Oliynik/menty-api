CREATE TYPE "public"."topic_ingest_status" AS ENUM('new', 'backfilling', 'ready', 'failed');--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "embedding" vector(384);--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "embedding_model" varchar(64);--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "ingest_status" "topic_ingest_status" DEFAULT 'new' NOT NULL;--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "backfilled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "last_ingested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "followers_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "topics_ingest_status_followers_count_index" ON "topics" USING btree ("ingest_status","followers_count");