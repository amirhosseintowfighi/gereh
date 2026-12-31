-- A coupon use is counted when its order is paid, not when it is placed. "coupon_counted" says whether an invoice is in
-- coupons.used; orders from before that were never paid are taken out of the count once (null = not looked at yet)
ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "coupon_counted" boolean;--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "coupon_counted" SET DEFAULT false;--> statement-breakpoint
WITH seen AS (
  UPDATE "invoices" SET "coupon_counted" = "status" NOT IN ('unpaid', 'overdue', 'cancelled')
  WHERE "coupon" IS NOT NULL AND "coupon_counted" IS NULL RETURNING "coupon", "coupon_counted"
)
UPDATE "coupons" c SET "used" = greatest(0, c."used" - o.n)
FROM (SELECT "coupon", count(*)::int AS n FROM seen WHERE NOT "coupon_counted" GROUP BY "coupon") o WHERE c."code" = o."coupon";
