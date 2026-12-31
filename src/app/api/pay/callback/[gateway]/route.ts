import { NextResponse } from "next/server";
import { db } from "@/server/ctx";
import { SITE_URL } from "@/lib/seo";
import { withFlash } from "@/server/flash";
import { completePayment } from "@/server/rpc/billing";

/** the bank redirects the customer here (GET or POST); we verify server-to-server, then send them to billing */
async function handle(req: Request, gateway: string) {
  const url = new URL(req.url);
  const params = new URLSearchParams(url.search);
  if (req.method === "POST") {
    const form = await req.formData().catch(() => null);
    form?.forEach((v, k) => typeof v === "string" && params.set(k, v));
  }
  const authority = params.get("Authority") || params.get("id") || params.get("authority") || "";
  let ok = false, pending = false, message = "تراکنش پیدا نشد.";
  // iSunnyMoney's callback carries our payment id (pid) rather than relying on what the gateway appends
  if (authority || params.get("pid")) {
    try { ({ ok, message, pending = false } = await completePayment(await db(), gateway, authority, params)); }
    catch (e) { console.error("[pay] callback", e); message = "تأیید پرداخت با خطا روبه‌رو شد؛ اگر مبلغ کسر شده، تا ۷۲ ساعت بازمی‌گردد یا با پشتیبانی تماس بگیرید."; }
  }
  // behind the reverse proxy the request's own address is the app's internal one (https://localhost:3000), so the
  // customer goes back to the site's public address (NEXT_PUBLIC_SITE_URL) whenever it is configured
  const dest = new URL("/panel/billing", process.env.NEXT_PUBLIC_SITE_URL ? SITE_URL : url.origin);
  dest.searchParams.set(ok ? "paid" : pending ? "pending" : "failed", "1");
  return withFlash(NextResponse.redirect(dest, 303), message);
}

export async function GET(req: Request, { params }: RouteContext<"/api/pay/callback/[gateway]">) { return handle(req, (await params).gateway); }
export async function POST(req: Request, { params }: RouteContext<"/api/pay/callback/[gateway]">) { return handle(req, (await params).gateway); }
