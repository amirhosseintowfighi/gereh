-- AI API on OpenRouter: where a catalog row came from, its raw USD prices (repriced when the dollar rate changes) and its description
ALTER TABLE "ai_models" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_models" ADD COLUMN IF NOT EXISTS "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_models" ADD COLUMN IF NOT EXISTS "usd" jsonb;--> statement-breakpoint
ALTER TABLE "ai_models" ADD COLUMN IF NOT EXISTS "synced_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_models_source_ix" ON "ai_models" ("source");
