-- Whether the account's email was proven by the person who signs in to it (see google.ts)
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verified_at" timestamp with time zone;--> statement-breakpoint
-- accounts made by Google sign-in never had a password someone else could know, and Google verified the address
UPDATE "users" SET "email_verified_at" = "created_at" WHERE "google_sub" IS NOT NULL AND "password_hash" IS NULL AND "email_verified_at" IS NULL;
