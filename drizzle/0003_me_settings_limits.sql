CREATE TYPE "public"."content_format" AS ENUM('read', 'watch', 'listen');--> statement-breakpoint
CREATE TYPE "public"."phone_time_estimate" AS ENUM('under_2h', 'h2_4', 'h4_6', 'h6_plus', 'not_sure');--> statement-breakpoint
CREATE TYPE "public"."scroll_category" AS ENUM('news', 'social', 'work_chats', 'games');--> statement-breakpoint
CREATE TYPE "public"."limit_scope" AS ENUM('feed', 'read', 'watch', 'listen');--> statement-breakpoint
CREATE TABLE "onboarding_answers" (
	"user_id" uuid NOT NULL,
	"question_key" varchar(48) NOT NULL,
	"answer" jsonb NOT NULL,
	"answered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "onboarding_answers_user_id_question_key_pk" PRIMARY KEY("user_id","question_key")
);
--> statement-breakpoint
CREATE TABLE "user_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"feed_max_items" smallint DEFAULT 30 NOT NULL,
	"feed_delivery_time" time DEFAULT '18:00' NOT NULL,
	"quiet_hours_start" time DEFAULT '23:00',
	"quiet_hours_end" time DEFAULT '08:00',
	"reader_text_scale" real DEFAULT 1 NOT NULL,
	"preferred_formats" "content_format"[],
	"drain_categories" "scroll_category"[],
	"phone_time_estimate" "phone_time_estimate",
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usage_limits" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"scope" "limit_scope" NOT NULL,
	"daily_seconds" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_limits_user_id_scope_unique" UNIQUE("user_id","scope")
);
--> statement-breakpoint
ALTER TABLE "onboarding_answers" ADD CONSTRAINT "onboarding_answers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_limits" ADD CONSTRAINT "usage_limits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Users who signed up before settings existed get the defaults row too.
INSERT INTO "user_settings" ("user_id") SELECT "id" FROM "users";
