CREATE TABLE "auth_rotated_tokens" (
	"token_hash" varchar(128) PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"rotated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "auth_rotated_tokens" ADD CONSTRAINT "auth_rotated_tokens_session_id_auth_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."auth_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auth_rotated_tokens_session_id_index" ON "auth_rotated_tokens" USING btree ("session_id");