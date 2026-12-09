CREATE TYPE "public"."content_status" AS ENUM('pending', 'ready', 'rejected', 'removed');--> statement-breakpoint
CREATE TYPE "public"."extraction_status" AS ENUM('not_needed', 'pending', 'extracted', 'failed', 'not_allowed');--> statement-breakpoint
CREATE TYPE "public"."player_kind" AS ENUM('reader', 'viewer', 'listener', 'external');--> statement-breakpoint
CREATE TYPE "public"."topic_link_method" AS ENUM('source_tag', 'feed_binding', 'embedding', 'llm');--> statement-breakpoint
CREATE TABLE "authors" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"source_id" uuid NOT NULL,
	"external_id" varchar(255) NOT NULL,
	"name" varchar(200),
	"handle" varchar(100),
	"url" text,
	"avatar_url" text
);
--> statement-breakpoint
CREATE TABLE "content_item_topics" (
	"content_item_id" uuid NOT NULL,
	"topic_id" uuid NOT NULL,
	"score" real NOT NULL,
	"method" "topic_link_method" NOT NULL,
	CONSTRAINT "content_item_topics_content_item_id_topic_id_pk" PRIMARY KEY("content_item_id","topic_id")
);
--> statement-breakpoint
CREATE TABLE "content_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"source_id" uuid NOT NULL,
	"source_feed_id" uuid,
	"author_id" uuid,
	"external_id" varchar(255),
	"canonical_url" text NOT NULL,
	"url_hash" char(64) NOT NULL,
	"title_fingerprint" char(64),
	"format" "content_format" NOT NULL,
	"player_kind" "player_kind" NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"image_url" text,
	"language" varchar(8),
	"published_at" timestamp with time zone,
	"duration_sec" integer,
	"reading_time_sec" integer,
	"playback" jsonb,
	"status" "content_status" DEFAULT 'pending' NOT NULL,
	"extraction_status" "extraction_status" DEFAULT 'not_needed' NOT NULL,
	"embedding" vector(384),
	"embedding_model" varchar(64),
	"quality_score" real,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_items_url_hash_unique" UNIQUE("url_hash")
);
--> statement-breakpoint
CREATE TABLE "ingest_runs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ingest_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"source_feed_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"status" "fetch_status",
	"items_seen" integer DEFAULT 0 NOT NULL,
	"items_new" integer DEFAULT 0 NOT NULL,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "authors" ADD CONSTRAINT "authors_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_item_topics" ADD CONSTRAINT "content_item_topics_content_item_id_content_items_id_fk" FOREIGN KEY ("content_item_id") REFERENCES "public"."content_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_item_topics" ADD CONSTRAINT "content_item_topics_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_source_feed_id_source_feeds_id_fk" FOREIGN KEY ("source_feed_id") REFERENCES "public"."source_feeds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_author_id_authors_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."authors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingest_runs" ADD CONSTRAINT "ingest_runs_source_feed_id_source_feeds_id_fk" FOREIGN KEY ("source_feed_id") REFERENCES "public"."source_feeds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "authors_source_id_external_id_index" ON "authors" USING btree ("source_id","external_id");--> statement-breakpoint
CREATE INDEX "content_item_topics_topic_id_score_index" ON "content_item_topics" USING btree ("topic_id","score");--> statement-breakpoint
CREATE UNIQUE INDEX "content_items_source_id_external_id_index" ON "content_items" USING btree ("source_id","external_id");--> statement-breakpoint
CREATE INDEX "content_items_status_published_at_index" ON "content_items" USING btree ("status","published_at");--> statement-breakpoint
CREATE INDEX "content_items_title_fingerprint_index" ON "content_items" USING btree ("title_fingerprint");--> statement-breakpoint
CREATE INDEX "ingest_runs_source_feed_id_started_at_index" ON "ingest_runs" USING btree ("source_feed_id","started_at");--> statement-breakpoint
CREATE INDEX "content_items_embedding_hnsw_index" ON "content_items" USING hnsw ("embedding" vector_cosine_ops);
