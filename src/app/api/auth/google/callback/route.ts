import { NextResponse } from "next/server";
import { SITE_URL } from "@/lib/seo";
import { createSession } from "@/server/auth";
import { context } from "@/server/ctx";
import { withFlash } from "@/server/flash";
import { finishGoogle, holdForTwofa } from "@/server/google";
import { AppError, logActivity } from "@/server/util";

const site = (req: Request) => (process.env.NEXT_PUBLIC_SITE_URL ? SITE_URL : new URL(req.url).origin);

/** Google sends the browser back here with ?code&state (or ?error when the person cancelled) */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const back = (path: string, params: Record<string, string> = {}) => {
    const u = new URL(path, site(req));
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    return NextResponse.redirect(u, 303);
  };
  const failed = (text: string) => withFlash(back("/auth", { error: "google" }), text);
  if (url.searchParams.get("error")) return failed("ورود با گوگل لغو شد.");
  try {
    const ctx = await context();
    const r = await finishGoogle(ctx.db, url.searchParams.get("state") ?? "", url.searchParams.get("code") ?? "");
    if (r.user.status === "suspended") throw new AppError("حساب شما معلق است؛ با پشتیبانی تماس بگیرید.", 403);
    if (r.linked) await logActivity(ctx.db, r.user.id, "link", "اتصال حساب گوگل", ctx.ip);
    // connecting from account settings: the person is already signed in
    if (ctx.auth && ctx.auth.user.id === r.user.id && r.linked && !r.created && !("reset" in r)) return back(r.next ?? "/panel/account", { google: "linked" });
    if (r.user.twofaSecret) {
      await holdForTwofa(ctx.db, r.user.id, r.next);
      return back("/auth", { step: "google-2fa", ...(r.next ? { next: r.next } : {}) });
    }
    await createSession(ctx.db, r.user.id, { ip: ctx.ip, device: ctx.device });
    await logActivity(ctx.db, r.user.id, "lock", "ورود موفق به حساب (گوگل)", ctx.ip);
    return back(r.next ?? (r.user.role === "admin" ? "/admin" : "/panel"));
  } catch (e) {
    if (!(e instanceof AppError)) console.error("[google] callback", e);
    return failed(e instanceof AppError ? e.message : "ورود با گوگل ممکن نشد؛ دوباره تلاش کنید.");
  }
}
