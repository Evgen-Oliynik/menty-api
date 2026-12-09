CREATE TABLE "content_bodies" (
	"content_item_id" uuid PRIMARY KEY NOT NULL,
	"html" text,
	"text" text NOT NULL,
	"word_count" integer,
	"extractor" varchar(32),
	"extracted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "content_bodies" ADD CONSTRAINT "content_bodies_content_item_id_content_items_id_fk" FOREIGN KEY ("content_item_id") REFERENCES "public"."content_items"("id") ON DELETE no action ON UPDATE no action;