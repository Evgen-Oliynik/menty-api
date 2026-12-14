CREATE TABLE "content_filters" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"key" varchar(32) NOT NULL,
	"description" text NOT NULL,
	"threshold" real NOT NULL,
	"embedding" vector(384),
	"embedding_model" varchar(64),
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_filters_key_unique" UNIQUE("key")
);
