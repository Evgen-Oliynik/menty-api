CREATE TYPE "public"."feed_item_kind" AS ENUM('content', 'practice', 'poll');--> statement-breakpoint
CREATE TYPE "public"."feed_item_state" AS ENUM('unseen', 'seen', 'done', 'hidden');--> statement-breakpoint
CREATE TYPE "public"."feed_status" AS ENUM('scheduled', 'generating', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."feed_trigger" AS ENUM('scheduled', 'topics_changed');--> statement-breakpoint
CREATE TABLE "feed_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"feed_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"kind" "feed_item_kind" NOT NULL,
	"content_item_id" uuid,
	"practice_id" uuid,
	"poll_id" uuid,
	"topic_id" uuid,
	"reason" text,
	"score" real,
	"state" "feed_item_state" DEFAULT 'unseen' NOT NULL,
	"seen_at" timestamp with time zone,
	"done_at" timestamp with time zone,
	"hidden_at" timestamp with time zone,
	CONSTRAINT "feed_items_content_check" CHECK ("feed_items"."kind" <> 'content' or "feed_items"."content_item_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "feeds" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"local_date" date NOT NULL,
	"version" smallint DEFAULT 1 NOT NULL,
	"trigger" "feed_trigger" NOT NULL,
	"status" "feed_status" DEFAULT 'scheduled' NOT NULL,
	"item_limit" smallint NOT NULL,
	"topics_snapshot" uuid[],
	"algorithm_version" varchar(32),
	"generated_at" timestamp with time zone,
	"superseded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "saved_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"content_item_id" uuid,
	"practice_id" uuid,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "saved_items_one_target_check" CHECK (num_nonnulls("saved_items"."content_item_id", "saved_items"."practice_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "feed_items" ADD CONSTRAINT "feed_items_feed_id_feeds_id_fk" FOREIGN KEY ("feed_id") REFERENCES "public"."feeds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed_items" ADD CONSTRAINT "feed_items_content_item_id_content_items_id_fk" FOREIGN KEY ("content_item_id") REFERENCES "public"."content_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed_items" ADD CONSTRAINT "feed_items_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feeds" ADD CONSTRAINT "feeds_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_items" ADD CONSTRAINT "saved_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_items" ADD CONSTRAINT "saved_items_content_item_id_content_items_id_fk" FOREIGN KEY ("content_item_id") REFERENCES "public"."content_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "feed_items_feed_id_position_index" ON "feed_items" USING btree ("feed_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "feed_items_feed_id_content_item_id_index" ON "feed_items" USING btree ("feed_id","content_item_id");--> statement-breakpoint
CREATE INDEX "feed_items_content_item_id_index" ON "feed_items" USING btree ("content_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "feeds_user_id_local_date_version_index" ON "feeds" USING btree ("user_id","local_date","version");--> statement-breakpoint
CREATE UNIQUE INDEX "feeds_active_index" ON "feeds" USING btree ("user_id","local_date") WHERE "feeds"."superseded_at" is null;--> statement-breakpoint
CREATE INDEX "saved_items_user_id_saved_at_index" ON "saved_items" USING btree ("user_id","saved_at");--> statement-breakpoint
CREATE UNIQUE INDEX "saved_items_content_index" ON "saved_items" USING btree ("user_id","content_item_id") WHERE "saved_items"."content_item_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "saved_items_practice_index" ON "saved_items" USING btree ("user_id","practice_id") WHERE "saved_items"."practice_id" is not null;