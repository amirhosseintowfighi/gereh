-- AI spending per team member: who made a key or a panel request, and each member's monthly limit set by the owner
ALTER TABLE "ai_keys" ADD COLUMN IF NOT EXISTS "created_by" text;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD COLUMN IF NOT EXISTS "member_id" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_usage_member_ix" ON "ai_usage" ("user_id", "member_id", "created_at") WHERE "member_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "team_members" ADD COLUMN IF NOT EXISTS "ai_monthly_limit" bigint DEFAULT 0 NOT NULL;
