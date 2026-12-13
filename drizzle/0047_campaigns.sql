-- campaigns: messages to groups of customers, discount offers, tracked links and their sales (src/server/campaigns.ts)
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "campaign_id" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "campaign_id" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "invoices_campaign_ix" ON "invoices" ("campaign_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "campaigns" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"audience" jsonb DEFAULT '{"segment":"all"}'::jsonb NOT NULL,
	"channels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"sms_text" text DEFAULT '' NOT NULL,
	"slug" text,
	"target" text DEFAULT '/' NOT NULL,
	"coupon_id" text,
	"attribution_days" integer DEFAULT 7 NOT NULL,
	"stats" jsonb DEFAULT '{"recipients":0,"inapp":0,"email":0,"sms":0,"bot":0,"failed":0,"optedOut":0}'::jsonb NOT NULL,
	"cursor" text DEFAULT '' NOT NULL,
	"scheduled_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_by" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "campaigns_slug_uq" ON "campaigns" ("slug");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "campaigns_created_ix" ON "campaigns" ("created_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "campaign_recipients" (
	"campaign_id" text NOT NULL REFERENCES "campaigns"("id") ON DELETE CASCADE,
	"user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"token" text NOT NULL,
	"channels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"clicked_at" timestamp with time zone
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "campaign_rcpt_uq" ON "campaign_recipients" ("campaign_id", "user_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "campaign_rcpt_token_uq" ON "campaign_recipients" ("token");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "campaign_rcpt_user_ix" ON "campaign_recipients" ("user_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "campaign_clicks" (
	"id" serial PRIMARY KEY NOT NULL,
	"campaign_id" text NOT NULL REFERENCES "campaigns"("id") ON DELETE CASCADE,
	"visitor" text NOT NULL,
	"user_id" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "campaign_clicks_ix" ON "campaign_clicks" ("campaign_id", "at");
