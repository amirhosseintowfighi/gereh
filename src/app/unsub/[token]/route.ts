import { db } from "@/server/ctx";
import { unsubscribe } from "@/server/campaigns";

const page = (title: string, text: string, form = "") => new Response(
  `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>` +
  `<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#07080d;color:#e9ecf5;font:16px/1.9 Vazirmatn,Tahoma,sans-serif;padding:16px}main{max-width:440px;text-align:center}a{color:#8fb4ff}</style></head>` +
  `<body><main><h1 style="font-size:20px">${title}</h1><p>${text}</p>${form}<p><a href="/panel/account">تنظیمات اعلان‌ها در پنل</a></p></main></body></html>`,
  { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

/** the unsubscribe link in news and offer emails. Opening it only asks: mail scanners and link previews open links too. */
export async function GET(_req: Request, _ctx: RouteContext<"/unsub/[token]">) {
  return page("لغو خبرها و پیشنهادها", "دریافت خبر و پیشنهاد فروش از گره با ایمیل، پیامک و ربات خاموش شود؟ پیام‌های مربوط به سرویس‌ها، صورتحساب و امنیت حساب همچنان می‌رسند.",
    '<form method="post"><button type="submit" style="font:inherit;font-weight:700;border:0;border-radius:12px;padding:8px 24px;background:#f5f7fb;color:#05070d;cursor:pointer">لغو اشتراک</button></form>');
}

/** the button on that page: switches off news and offers by email, SMS and the bots */
export async function POST(_req: Request, { params }: RouteContext<"/unsub/[token]">) {
  const { token } = await params;
  const ok = /^[\w-]{8,40}$/.test(token) && (await unsubscribe(await db(), token).catch(() => false));
  return ok
    ? page("اشتراک خبرها لغو شد", "دیگر خبر و پیشنهاد فروش از گره دریافت نمی‌کنید. پیام‌های مربوط به سرویس‌ها، صورتحساب و امنیت حساب همچنان می‌رسند.")
    : page("لینک معتبر نیست", "این لینک لغو اشتراک پیدا نشد. می‌توانید دریافت خبرها را از تنظیمات اعلان پنل خاموش کنید.");
}
