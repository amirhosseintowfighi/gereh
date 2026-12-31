-- 2FA codes work once (the last accepted 30-second step), and the builder's preview link is found by the hash of its
-- token: the token itself, like the other stored secrets, is sealed with APP_SECRET by the app at its next start
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "twofa_step" bigint;--> statement-breakpoint
ALTER TABLE "builder_projects" ADD COLUMN IF NOT EXISTS "preview_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "builder_preview_hash_uq" ON "builder_projects" USING btree ("preview_hash");
