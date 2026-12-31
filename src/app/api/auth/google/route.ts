import { NextResponse } from "next/server";
import { SITE_URL } from "@/lib/seo";
import { safeNext } from "@/lib/url";
import { context } from "@/server/ctx";
import { rateLimit } from "@/server/auth";
import { withFlash } from "@/server/flash";
import { startGoogle } from "@/server/google";
import { AppError } from "@/server/util";

const site = (req: Request) => (process.env.NEXT_PUBLIC_SITE_URL ? SITE_URL : new URL(req.url).origin);

/** GET /api/auth/google?next=/panel — off to Google's account chooser; ?link=1 connects Google to the signed-in account */
export async function GET(req: Request) {
  const url = new URL(req.url);
  try {
    const ctx = await context();
    await rateLimit(ctx.db, "google:ip:" + ctx.ip, 20, 600);
    const link = url.searchParams.get("link") === "1" && ctx.auth && ctx.auth.uid === ctx.auth.user.id ? ctx.auth.user.id : null;
    return NextResponse.redirect(await startGoogle(ctx.db, safeNext(url.searchParams.get("next")), link), 303);
  } catch (e) {
    const back = new URL("/auth", site(req));
    back.searchParams.set("error", "google");
    return withFlash(NextResponse.redirect(back, 303), e instanceof AppError ? e.message : "ورود با گوگل ممکن نشد.");
  }
}
