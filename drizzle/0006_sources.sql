CREATE TYPE "public"."fetch_status" AS ENUM('ok', 'not_modified', 'failed');--> statement-breakpoint
CREATE TYPE "public"."source_connector" AS ENUM('rss', 'youtube_api', 'podcast_search', 'reddit_json', 'other');--> statement-breakpoint
CREATE TABLE "source_feeds" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"source_id" uuid NOT NULL,
	"connector" "source_connector" NOT NULL,
	"locator" text NOT NULL,
	"topic_id" uuid,
	"language" varchar(8),
	"fetch_interval_minutes" integer DEFAULT 60 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"etag" text,
	"last_modified" text,
	"last_fetched_at" timestamp with time zone,
	"last_status" "fetch_status",
	"consecutive_failures" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sources" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"key" varchar(32) NOT NULL,
	"name" varchar(80) NOT NULL,
	"icon_url" text,
	"homepage_url" text,
	"default_enabled" boolean DEFAULT true NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"allows_full_text" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sources_key_unique" UNIQUE("key")
);
--> statement-breakpoint
ALTER TABLE "source_feeds" ADD CONSTRAINT "source_feeds_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_feeds" ADD CONSTRAINT "source_feeds_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "source_feeds_connector_locator_index" ON "source_feeds" USING btree ("connector","locator");--> statement-breakpoint
CREATE INDEX "source_feeds_source_id_index" ON "source_feeds" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "source_feeds_topic_id_index" ON "source_feeds" USING btree ("topic_id");