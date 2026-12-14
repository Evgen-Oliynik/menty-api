CREATE TYPE "public"."wellbeing_goal" AS ENUM('sleep', 'anxiety', 'focus');--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "wellbeing_goal" "wellbeing_goal";
--> statement-breakpoint
-- Users who finished the quiz before the column existed. `not_sure` stays NULL.
UPDATE "user_settings" SET "wellbeing_goal" = (a."answer"->>'goal')::"wellbeing_goal"
FROM "onboarding_answers" a
JOIN "users" u ON u."id" = a."user_id"
WHERE a."user_id" = "user_settings"."user_id"
  AND a."question_key" = 'q4_goal'
  AND a."answer"->>'goal' <> 'not_sure'
  AND u."onboarding_completed_at" IS NOT NULL;
