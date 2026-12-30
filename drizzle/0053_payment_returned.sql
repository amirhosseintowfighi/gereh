-- Payments the bank reported as paid whose verify call got no answer; pay.sweep asks the gateway again
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "returned_at" timestamp with time zone;
