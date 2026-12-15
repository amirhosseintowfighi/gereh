import "server-only";
import { cookieCampaign } from "../campaigns";
import { and, eq, gt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { EMAIL_RE, PHONE_RE, strength, toEnDigits } from "@/lib/format";
import { verifyTotp } from "@/lib/totp";
import { redeemRecoveryCode } from "../account-extras";
import { checkOtp, clearRateLimit, createSession, destroySession, issueOtp, otpMiss, rateLimit } from "../auth";
import { actor, method, needPerm, type Ctx } from "../ctx";
import { otpCodes, sessions, users } from "../db/schema";
import { sendEmail, sendOtpSms } from "../messaging";
import { hashPassword, verifyPassword } from "../password";
import { getSettings } from "../state";
import { fail, logActivity, logAudit, notify, randomSecret, rid, sha256 } from "../util";
import { markPhoneVerified } from "../onboarding";
import { otpyActive, OtpyError, otpyProblem, otpySend, otpyVerify } from "../sms/otpy";
import { headers } from "next/headers";
import { authenticationOptions, passkeyRow, verifyPasskey } from "../passkeys";
import { dropTwofa, googleEnabled, heldTwofa } from "../google";
import type { DB } from "../db/client";

const str = (max = 200) => z.string().max(max);
const refCode = () => randomSecret(8, "ABCDEFGHJKLMNPQRSTUVWXYZ23456789");
/** the UI shows a TOTP field when it sees this exact message */
export const TWOFA_REQUIRED = "TWOFA_REQUIRED";
/** temporary passwords live in otp_codes under this key (the table is keyed by text), next to the SMS codes */
const resetKey = (userId: string) => "reset:" + userId;
const RESET_TTL_MS = 30 * 60_000;

async function startSession(ctx: Ctx, user: typeof users.$inferSelect, how: string) {
  await createSession(ctx.db, user.id, { ip: ctx.ip, device: ctx.device });
  await logActivity(ctx.db, user.id, "lock", "ورود موفق به حساب (" + how + ")", ctx.ip);
  return { userId: user.id, role: user.role, name: user.name };
}

const RESEND_SEC = 90;
/** emailed codes: mail can take a minute to arrive, so they live longer than SMS codes */
const MAIL_OTP_TTL_MS = 10 * 60_000;
const MAIL_RESEND_SEC = 60;

/** where a sign-in code goes: a mobile number (SMS, OTPy when it is on) or an email address (always made here) */
type OtpTarget = { mail: false; to: string; key: string } | { mail: true; to: string; key: string };
function otpTarget(raw: string): OtpTarget {
  const v = toEnDigits(raw.trim());
  if (v.includes("@")) {
    const email = v.toLowerCase();
    if (!EMAIL_RE.test(email)) fail("ایمیل معتبر نیست.");
    return { mail: true, to: email, key: "mail:" + email };
  }
  if (!PHONE_RE.test(v)) fail("ایمیل یا شماره موبایل معتبر وارد کنید؛ موبایل ۱۱ رقم و با ۰۹ شروع می‌شود.");
  return { mail: false, to: v, key: v };
}
const userOf = async (db: DB, t: OtpTarget) =>
  (await db.select().from(users).where(t.mail ? eq(sql`lower(${users.email})`, t.to) : eq(users.phone, t.to)).limit(1))[0];

/** a code OTPy confirmed: kept hashed for 5 minutes so the 2FA step can follow (OTPy accepts each code once) */
async function confirmOtpy(db: DB, key: string, phone: string, code: string) {
  const hash = sha256(phone + ":" + code);
  const [row] = await db.select().from(otpCodes).where(eq(otpCodes.phone, phone));
  if (row && row.codeHash === hash && row.expiresAt > new Date()) return;
  let ok = false;
  try { ok = await otpyVerify(key, phone, code); }
  catch (e) {
    if (!(e instanceof OtpyError)) throw e;
    console.warn("[otpy] verify", e.status, e.code);
    if (e.code === "bad_input") fail("کد ۶ رقمی را کامل وارد کنید.");
    if (e.code === "unauthorized") await tellOwners(db, "otpy:unauthorized", otpyProblem(e).staff);
    fail("بررسی کد موقتاً ممکن نیست؛ چند لحظه دیگر دوباره تلاش کنید.", 503);
  }
  if (!ok) fail("کد واردشده درست نیست.");
  const value = { phone, codeHash: hash, attempts: 0, expiresAt: new Date(Date.now() + 5 * 60_000) };
  await db.insert(otpCodes).values(value).onConflictDoUpdate({ target: otpCodes.phone, set: value });
}

/** an SMS-service problem only the owner can fix (balance, key, limits): an in-app notice, at most once an hour */
async function tellOwners(db: DB, key: string, text: string) {
  try { await rateLimit(db, "staffnote:" + key, 1, 3600); } catch { return; }
  const owners = await db.select({ id: users.id }).from(users).where(and(eq(users.role, "admin"), or(eq(users.staffRole, "owner"), sql`${users.staffRole} is null`)));
  for (const o of owners) await notify(db, o.id, "triangle-alert", text);
}

/** an SMS code to `phone` (sign-in, or proving the account's own number): OTPy when it is on, else a code made here */
export async function sendPhoneCode(db: DB, phone: string): Promise<{ retryIn: number; notice?: string }> {
  const otpy = await otpyActive(db);
  if (!otpy) { await sendOtpSms(phone, await issueOtp(db, phone)); return { retryIn: RESEND_SEC }; }
  // OTPy makes, sends and later checks the code itself
  try { await otpySend(otpy, phone); }
  catch (e) {
    if (!(e instanceof OtpyError)) throw e;
    if (e.code === "rate_limited") return { retryIn: Math.max(1, e.retryIn || RESEND_SEC), notice: "کد قبلی هنوز معتبر است؛ برای ارسال دوباره کمی صبر کنید." };
    const p = otpyProblem(e);
    console.warn("[otpy] send", e.status, e.code, e.cap);
    if (p.staff) await tellOwners(db, "otpy:" + e.code, p.staff);
    fail(p.message, p.status);
  }
  return { retryIn: RESEND_SEC };
}

/** checks (and uses up) an SMS code sent by sendPhoneCode */
export async function confirmPhoneCode(db: DB, phone: string, code: string) {
  const c = toEnDigits(code);
  if (c.length !== 6) fail("کد ۶ رقمی را کامل وارد کنید.");
  const otpy = await otpyActive(db);
  if (otpy) await confirmOtpy(db, otpy, phone, c);
  await checkOtp(db, phone, c);
}

export const authRpc = {
  "auth.login": method(z.tuple([str(), str(), str(10).optional()]), async (ctx, [rawId, password, code]) => {
    const id = toEnDigits(rawId.trim()).toLowerCase();
    if (!id || !password) fail("ایمیل یا موبایل و رمز عبور را وارد کنید.");
    await rateLimit(ctx.db, "login:ip:" + ctx.ip, 30, 600);
    await rateLimit(ctx.db, "login:id:" + id, 8, 900);
    const [user] = await ctx.db.select().from(users).where(or(eq(sql`lower(${users.email})`, id), eq(users.phone, id))).limit(1);
    let temp: string | null = null; // the hash of a temporary password from «فراموشی رمز», when that is what was typed
    if (!(await verifyPassword(password, user?.passwordHash))) {
      const [r] = user ? await ctx.db.select().from(otpCodes).where(and(eq(otpCodes.phone, resetKey(user.id)), gt(otpCodes.expiresAt, new Date()))) : [];
      if (!r || !(await verifyPassword(password, r.codeHash))) fail("ایمیل، موبایل یا رمز عبور درست نیست.", 401);
      temp = r!.codeHash;
    }
    if (user!.status === "suspended") fail("حساب شما معلق است؛ با پشتیبانی تماس بگیرید.", 403);
    if (user!.twofaSecret) {
      if (!code) fail(TWOFA_REQUIRED, 401);
      // a one-time recovery code (XXXX-XXXX) stands in for the app code
      if (!(await verifyTotp(user!.twofaSecret, toEnDigits(code!))) && !(await redeemRecoveryCode(ctx.db, user!.id, code!))) fail("کد ورود دومرحله‌ای درست نیست.", 401);
    }
    if (temp) {
      // only now, with the mailbox (and 2FA) proven, does the temporary password replace the old one and sign other devices out
      await ctx.db.update(users).set({ passwordHash: temp }).where(eq(users.id, user!.id));
      await ctx.db.delete(sessions).where(eq(sessions.userId, user!.id));
      await ctx.db.delete(otpCodes).where(eq(otpCodes.phone, resetKey(user!.id)));
    }
    await clearRateLimit(ctx.db, "login:id:" + id);
    return startSession(ctx, user!, temp ? "رمز موقت" : "رمز عبور");
  }),

  /** retryIn: seconds before «ارسال دوباره» may be pressed (OTPy's retry_in when it says rate_limited).
      Takes a mobile number (SMS) or an email address (the code is emailed) */
  "auth.sendOtp": method(z.tuple([str(120)]), async (ctx, [raw]): Promise<{ retryIn: number; notice?: string }> => {
    const t = otpTarget(raw);
    await rateLimit(ctx.db, "otp:ip:" + ctx.ip, 10, 3600);
    await rateLimit(ctx.db, (t.mail ? "otp:mail:" : "otp:phone:") + t.to, 3, 600);
    const user = await userOf(ctx.db, t);
    // do not reveal whether the number or address is registered: only registered ones get a code
    if (!user) return { retryIn: t.mail ? MAIL_RESEND_SEC : RESEND_SEC };
    if (t.mail) {
      const code = await issueOtp(ctx.db, t.key, MAIL_OTP_TTL_MS);
      await sendEmail(user.email, "کد ورود گره: " + code, "کد ورود شما به گره: " + code + "\nاین کد ۱۰ دقیقه معتبر است و فقط یک بار کار می‌کند.\nاگر شما درخواست ورود نداده‌اید، این ایمیل را نادیده بگیرید و رمز حساب را عوض کنید. کد را به هیچ‌کس، حتی پشتیبانی گره، ندهید.");
      return { retryIn: MAIL_RESEND_SEC };
    }
    return sendPhoneCode(ctx.db, t.to);
  }),

  "auth.verifyOtp": method(z.tuple([str(120), str(10), str(10).optional()]), async (ctx, [raw, code, tfa]) => {
    const t = otpTarget(raw);
    if (toEnDigits(code).length !== 6) fail("کد ۶ رقمی را کامل وارد کنید.");
    await rateLimit(ctx.db, "otpv:ip:" + ctx.ip, 30, 600);
    const user = await userOf(ctx.db, t);
    // OTPy checks its own codes, once each: a code it confirms is kept here (hashed, 5 minutes) so the local checks below,
    // the 2FA step included, run on it as on a code made here. Unregistered numbers never reach OTPy. Emailed codes are ours.
    const otpy = t.mail ? null : await otpyActive(ctx.db);
    if (otpy) {
      if (!user) fail("کد واردشده درست نیست.");
      await confirmOtpy(ctx.db, otpy, t.key, toEnDigits(code));
    }
    // a one-time code replaces the password, never the second factor: with 2FA on, the app code (or a recovery code) is
    // asked for too. The code stays valid for that step; a wrong 2FA code counts as a wrong guess against it.
    if (user?.twofaSecret) {
      await checkOtp(ctx.db, t.key, toEnDigits(code), { keep: true });
      if (!tfa) fail(TWOFA_REQUIRED, 401);
      if (!(await verifyTotp(user.twofaSecret, toEnDigits(tfa!))) && !(await redeemRecoveryCode(ctx.db, user.id, tfa!))) {
        await otpMiss(ctx.db, t.key);
        fail("کد ورود دومرحله‌ای درست نیست.", 401);
      }
    }
    await checkOtp(ctx.db, t.key, toEnDigits(code));
    if (!user) fail("کد واردشده درست نیست.");
    if (user!.status === "suspended") fail("حساب شما معلق است؛ با پشتیبانی تماس بگیرید.", 403);
    // the SMS code proved the number: the onboarding step (and any welcome credit) follows
    if (!t.mail) await markPhoneVerified(ctx.db, user!.id, user!.phone, ctx.ip);
    return startSession(ctx, user!, t.mail ? "کد ایمیلی" : "کد پیامکی");
  }),

  /** a passkey sign-in: options for the browser, then the signed answer. A passkey is verified with the device's
      fingerprint, face or PIN, so it stands for the password and the second factor together */
  /** sign-in methods this server offers beyond password and codes (read by the static /auth page) */
  "auth.providers": method(z.tuple([]), async () => ({ google: googleEnabled() })),

  "auth.passkeyOptions": method(z.tuple([]), async (ctx) => {
    await rateLimit(ctx.db, "passkey:ip:" + ctx.ip, 30, 600);
    return authenticationOptions(ctx.db, (await headers()).get("origin") ?? undefined);
  }),
  "auth.passkeyLogin": method(z.tuple([z.string().max(40), passkeyRow]), async (ctx, [id, response]) => {
    await rateLimit(ctx.db, "passkeyv:ip:" + ctx.ip, 30, 600);
    const user = await verifyPasskey(ctx.db, id, response as never, (await headers()).get("origin") ?? undefined);
    if (user.status === "suspended") fail("حساب شما معلق است؛ با پشتیبانی تماس بگیرید.", 403);
    return startSession(ctx, user, "کلید عبور");
  }),

  /** the second step of a Google sign-in on an account with 2FA (the ticket is an HttpOnly cookie set by the callback) */
  "auth.googleTwofa": method(z.tuple([str(10)]), async (ctx, [code]) => {
    await rateLimit(ctx.db, "g2fa:ip:" + ctx.ip, 30, 600);
    const held = await heldTwofa(ctx.db);
    if (!held) fail("زمان ورود با گوگل تمام شد؛ دوباره «ورود با گوگل» را بزنید.", 401);
    if (held!.attempts >= 5) { await dropTwofa(ctx.db, held!.key); fail("تعداد تلاش زیاد بود؛ دوباره «ورود با گوگل» را بزنید.", 429); }
    const [user] = await ctx.db.select().from(users).where(eq(users.id, held!.userId));
    if (!user || user.status === "suspended") { await dropTwofa(ctx.db, held!.key); fail("ورود ممکن نیست.", 403); }
    if (user!.twofaSecret && !(await verifyTotp(user!.twofaSecret, toEnDigits(code))) && !(await redeemRecoveryCode(ctx.db, user!.id, code))) {
      await ctx.db.update(otpCodes).set({ attempts: sql`${otpCodes.attempts} + 1` }).where(eq(otpCodes.phone, held!.key));
      fail("کد ورود دومرحله‌ای درست نیست.", 401);
    }
    await dropTwofa(ctx.db, held!.key);
    return { ...(await startSession(ctx, user!, "گوگل")), next: held!.next };
  }),

  "auth.register": method(z.tuple([z.object({ name: str(80), email: str(120), phone: str(20), password: str(200), ref: str(20).optional() })]), async (ctx, [d]) => {
    if (!(await getSettings(ctx.db)).registration) fail("ثبت‌نام کاربران جدید موقتا بسته است.");
    const email = d.email.trim().toLowerCase(), phone = toEnDigits(d.phone.trim()), name = d.name.trim();
    if (name.length < 2) fail("نام را وارد کنید.");
    if (!EMAIL_RE.test(email)) fail("ایمیل معتبر نیست.");
    if (!PHONE_RE.test(phone)) fail("شماره موبایل معتبر نیست.");
    if (strength(d.password) < 2 || d.password.length < 8) fail("رمز ضعیف است؛ حداقل ۸ کاراکتر با عدد یا حروف بزرگ.");
    await rateLimit(ctx.db, "register:ip:" + ctx.ip, 5, 3600);
    const [dup] = await ctx.db.select({ id: users.id }).from(users).where(or(eq(sql`lower(${users.email})`, email), eq(users.phone, phone))).limit(1);
    if (dup) fail("با این ایمیل یا موبایل قبلا حساب ساخته شده است.");
    let referredBy: string | null = null;
    if (d.ref) {
      const [r] = await ctx.db.select({ id: users.id }).from(users).where(eq(users.referralCode, d.ref.trim().toUpperCase())).limit(1);
      referredBy = r?.id ?? null;
    }
    const [user] = await ctx.db.insert(users).values({ id: rid("u"), name, email, phone, passwordHash: await hashPassword(d.password), referralCode: refCode(), referredBy, campaignId: await cookieCampaign(ctx.db),
      notifPrefs: { billing_email: true, billing_sms: true, service_email: true, service_sms: true, security_email: true, security_sms: true, news_email: false } }).returning();
    await sendEmail(email, "به گره خوش آمدید", "سلام " + name + "،\nحساب شما در گره ساخته شد. برای خرید سرویس وارد پنل شوید: https://gereh.net/panel");
    return startSession(ctx, user, "ثبت‌نام");
  }),

  "auth.forgot": method(z.tuple([str(120)]), async (ctx, [raw]) => {
    const email = raw.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) fail("یک ایمیل معتبر وارد کنید.");
    await rateLimit(ctx.db, "forgot:ip:" + ctx.ip, 5, 3600);
    const [user] = await ctx.db.select().from(users).where(eq(sql`lower(${users.email})`, email)).limit(1);
    if (user) {
      // a temporary password, valid for 30 minutes. The current password and sessions stay as they are until someone
      // signs in with it: otherwise anyone who knows an email address could lock its owner out of the account
      // per account as well as per IP; answered like any other request, so the limit does not reveal that the account exists
      try { await rateLimit(ctx.db, "forgot:id:" + user.id, 3, 3600); } catch { return true; }
      const temp = randomSecret(12, "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789");
      const row = { phone: resetKey(user.id), codeHash: await hashPassword(temp), attempts: 0, expiresAt: new Date(Date.now() + RESET_TTL_MS) };
      await ctx.db.insert(otpCodes).values(row).onConflictDoUpdate({ target: otpCodes.phone, set: row });
      await sendEmail(user.email, "بازیابی رمز عبور گره", "رمز موقت شما: " + temp + "\nاین رمز ۳۰ دقیقه معتبر است و رمز فعلی شما تا زمان ورود با آن تغییر نمی‌کند.\nپس از ورود، از بخش تنظیمات حساب رمز را تغییر دهید. اگر این درخواست از طرف شما نبوده، با پشتیبانی تماس بگیرید.");
    }
    return true; // same answer either way
  }),

  "auth.logout": method(z.tuple([]), async (ctx) => { await destroySession(ctx.db); }),

  /** POST /admin/users/:id/impersonate */
  "admin.impersonate": method(z.tuple([str(40)]), async (ctx, [id]) => {
    const a = needPerm(ctx, "users:impersonate");
    const [u] = await ctx.db.select({ id: users.id, role: users.role }).from(users).where(eq(users.id, id));
    if (!u || u.role !== "user") fail("کاربر پیدا نشد.", 404);
    await ctx.db.update(sessions).set({ actingAs: id }).where(and(eq(sessions.id, a.sessionId), eq(sessions.userId, a.user.id)));
    await logAudit(ctx.db, a.user.name, "ورود به‌جای کاربر", id, ctx.ip, { actorId: a.user.id, entity: "user", requestId: ctx.reqId });
  }),
  "admin.stopImpersonate": method(z.tuple([]), async (ctx) => {
    const a = ctx.auth;
    if (!a || a.user.role !== "admin") return;
    await ctx.db.update(sessions).set({ actingAs: null }).where(eq(sessions.id, a.sessionId));
    await logAudit(ctx.db, actor(ctx), "پایان ورود به‌جای کاربر", a.uid, ctx.ip);
  }),
};
