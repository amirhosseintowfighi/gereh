/* OTPy (api.otpy.ir): login codes made, sent and checked by OTPy itself. POST /v1/otp/send {phone} sends a random
   6-digit code (never returned); POST /v1/otp/verify {phone, code} answers only {verified: true|false}, and a code is
   accepted once. GET /v1/usage is today's usage. Errors are JSON {error: code} (some with retry_in seconds).
   The key (Bearer) is the admin's, saved sealed in settings (otpyKeyEnc), else OTPY_API_KEY; it stays on the server. */
import "server-only";
import { eq } from "drizzle-orm";
import type { DB } from "../db/client";
import { kv } from "../db/schema";
import { open } from "../secrets";

const BASE = () => (process.env.OTPY_BASE_URL || "https://api.otpy.ir").replace(/\/$/, "");

export class OtpyError extends Error {
  constructor(public code: string, public status: number, public retryIn = 0, public cap = "") { super("OTPy " + status + " " + code); }
}

async function call<T>(key: string, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE() + path, { method, headers: { authorization: "Bearer " + key, ...(body ? { "content-type": "application/json" } : {}), accept: "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12_000) });
  } catch (e) {
    throw new OtpyError("network", 0, 0, (e as Error).message.slice(0, 120));
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new OtpyError(String(json.error || "http_" + res.status), res.status, Number(json.retry_in) || 0, String(json.cap || ""));
  return json as T;
}

export const otpySend = (key: string, phone: string) => call<{ request_id: string; ttl_seconds: number; free: boolean }>(key, "POST", "/v1/otp/send", { phone });
export const otpyVerify = async (key: string, phone: string, code: string) => (await call<{ verified?: boolean }>(key, "POST", "/v1/otp/verify", { phone, code })).verified === true;
export const otpyUsage = (key: string) => call<{ free_used_today: number; free_quota_today: number; paid_today: number; daily_limit: number | null }>(key, "GET", "/v1/usage");

/** the key in force: the admin's (sealed in settings), else the environment's; "" = none */
export async function otpyKey(db: DB): Promise<string> {
  const [row] = await db.select().from(kv).where(eq(kv.key, "settings"));
  const enc = (row?.value as { otpyKeyEnc?: string } | undefined)?.otpyKeyEnc;
  return (enc ? open(enc) ?? "" : "") || (process.env.OTPY_API_KEY || "").trim();
}

/** OTPy sends the login codes when the admin chose it as the SMS service and a key is set */
export async function otpyActive(db: DB): Promise<string> {
  const [row] = await db.select().from(kv).where(eq(kv.key, "settings"));
  const provider = (row?.value as { smsProvider?: string } | undefined)?.smsProvider;
  return provider === "OTPy" ? otpyKey(db) : "";
}

/** what the person at the login form is told (Persian), and whether staff must act (balance, key, limits) */
export function otpyProblem(e: OtpyError): { message: string; status: number; staff: string } {
  switch (e.code) {
    case "bad_phone": case "bad_input": return { message: "شماره موبایل معتبر نیست؛ مثل ۰۹۱۲۱۲۳۴۵۶۷.", status: 400, staff: "" };
    case "insufficient_balance": return { message: "ورود با پیامک موقتاً در دسترس نیست؛ با ایمیل و رمز عبور وارد شوید.", status: 503, staff: "سهمیه رایگان OTPy تمام شده و موجودی کافی نیست؛ پیامک ورود ارسال نمی‌شود. شارژ: https://dash.otpy.ir/balance" };
    case "unauthorized": return { message: "ورود با پیامک موقتاً در دسترس نیست؛ با ایمیل و رمز عبور وارد شوید.", status: 503, staff: "کلید API اوتی‌پای (OTPy) اشتباه یا غیرفعال است؛ پیامک ورود ارسال نمی‌شود. کلید جدید را در تنظیمات › پیامک و ایمیل وارد کنید." };
    case "daily_limit": case "hourly_limit": return { message: "سقف ارسال پیامک ورود پر شده است؛ کمی بعد یا با ایمیل و رمز عبور وارد شوید.", status: 429, staff: "سقف " + (e.code === "daily_limit" ? "روزانه" : "ساعتی") + " پلن OTPy پر شده است؛ پیامک ورود ارسال نمی‌شود." };
    case "key_limit": return { message: "سقف ارسال پیامک ورود پر شده است؛ کمی بعد یا با ایمیل و رمز عبور وارد شوید.", status: 429, staff: "کلید OTPy به سقف خود (" + (e.cap || "?") + ") رسیده است؛ در dash.otpy.ir › کلیدهای اتصال سقف را بالاتر ببرید." };
    default: return { message: "ارسال پیامک موقتاً ممکن نیست؛ چند دقیقه دیگر دوباره تلاش کنید یا با ایمیل و رمز عبور وارد شوید.", status: 503, staff: "" };
  }
}
