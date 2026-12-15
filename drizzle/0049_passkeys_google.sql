-- Sign in with a passkey (WebAuthn) or a Google account
CREATE TABLE IF NOT EXISTS "passkeys" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "public_key" text NOT NULL,
  "counter" bigint DEFAULT 0 NOT NULL,
  "transports" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "name" text DEFAULT '' NOT NULL,
  "backed_up" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_used_at" timestamp with time zone
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "passkeys_user_ix" ON "passkeys" ("user_id");--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "google_sub" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "users_google_uq" ON "users" ("google_sub") WHERE "google_sub" IS NOT NULL;
