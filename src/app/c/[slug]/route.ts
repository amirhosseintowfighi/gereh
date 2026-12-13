import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { SITE_URL } from "@/lib/seo";
import { CMP_COOKIE, COUPON_COOKIE, VISITOR_COOKIE, openLink } from "@/server/campaigns";
import { context } from "@/server/ctx";

/** a campaign's tracked link: counts the visit, remembers the campaign for 30 days (sign-up and checkout are credited
    to it) and the discount code for the cart, then goes to the campaign's page on this site */
export async function GET(req: Request, { params }: RouteContext<"/c/[slug]">) {
  const { slug } = await params;
  const url = new URL(req.url);
  const base = process.env.NEXT_PUBLIC_SITE_URL ? SITE_URL : url.origin;
  const vid = req.headers.get("cookie")?.match(new RegExp("(?:^|; )" + VISITOR_COOKIE + "=([\\w-]{8,64})"))?.[1] || randomBytes(16).toString("base64url");
  let hit: Awaited<ReturnType<typeof openLink>> = null;
  try {
    const ctx = await context();
    hit = await openLink(ctx.db, slug.slice(0, 40), (url.searchParams.get("r") || "").slice(0, 40), vid, ctx.auth?.uid ?? null);
  } catch (e) { console.error("[campaign] link", e); }
  const res = NextResponse.redirect(new URL(hit?.target || "/", base), 302);
  const secure = base.startsWith("https:");
  const month = 30 * 86400;
  res.cookies.set(VISITOR_COOKIE, vid, { maxAge: 365 * 86400, httpOnly: true, sameSite: "lax", secure, path: "/" });
  if (hit?.campaignId) res.cookies.set(CMP_COOKIE, hit.campaignId, { maxAge: month, httpOnly: true, sameSite: "lax", secure, path: "/" });
  // read by the cart, which fills the code in for the customer
  if (hit?.coupon) res.cookies.set(COUPON_COOKIE, hit.coupon, { maxAge: month, sameSite: "lax", secure, path: "/" });
  res.headers.set("cache-control", "no-store");
  res.headers.set("x-robots-tag", "noindex");
  return res;
}
