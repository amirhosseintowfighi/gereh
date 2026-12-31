import "server-only";
import { createHash } from "node:crypto";
import { and, eq, like, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { EMAIL_RE, PHONE_RE, strength, toEnDigits } from "@/lib/format";
import { verifyTotp } from "@/lib/totp";
import { checkOtp, clearRateLimit, issueOtp, rateLimit } from "../auth";
import { useSecondFactor } from "../account-extras";
import { hideOnboarding, markPhoneVerified, onboardingOf, phoneVerified } from "../onboarding";
import { confirmPhoneCode, sendPhoneCode } from "./auth";
import { method, needUser, type Ctx } from "../ctx";
import { sendEmail, sendSms } from "../messaging";
import { headers } from "next/headers";
import { apiTokens, notifications, otpCodes, passkeys, recoveryCodes, sessions, sshKeys, users } from "../db/schema";
import { addPasskey, passkeyRow, registrationOptions } from "../passkeys";
import { googleEnabled } from "../google";
import { hashPassword, verifyPassword } from "../password";
import { fail, logActivity, randomSecret, rid, sha256 } from "../util";

const SSH_RE = /^(ssh-(rsa|ed25519)|ecdsa-sha2-nistp(256|384|521)|sk-(ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com) ([A-Za-z0-9+/]{40,}={0,3})( .*)?$/;
/** OpenSSH-style "SHA256:…" fingerprint of the key blob */
export function fingerprint(pub: string) {
  const m = SSH_RE.exec(pub.trim());
  if (!m) return null;
  const blob = Buffer.from(m[5], "base64");
  return "SHA256:" + createHash("sha256").update(blob).digest("base64").replace(/=+$/, "");
}
const TOKEN_TTL: Record<string, number | null> = { "۳۰ روز": 30, "۹۰ روز": 90, "یک سال": 365, "بدون انقضا": null };

/** an API token acts as the whole account, with no role and no link to who made it, and outlives a team membership or
    a staff session: only the owner makes and revokes them */
const tokenOwner = (a: ReturnType<typeof needUser>) => { if (a.uid !== a.user.id) fail("فقط صاحب حساب می‌تواند توکن API بسازد یا باطل کند.", 403); return a; };
/** the passkey belongs to the person signed in, never to an account they act for */
const ownSelf = (a: ReturnType<typeof needUser>) => { if (a.uid !== a.user.id) fail("هنگام کار در حساب دیگری نمی‌توان کلید عبور را تغییر داد.", 403); return a.user; };

/* ---- the email and mobile: password resets and sign-in codes go there, so whoever holds them holds the account.
   Changing one takes the password (and the second factor) plus a code sent to the new destination ---- */
const contactKind = z.enum(["email", "phone"]);
type Kind = z.infer<typeof contactKind>;
const CONTACT_TTL_MS = 10 * 60_000;
const ticketKey = (uid: string, kind: Kind) => "contact:" + uid + ":" + kind;
const mailKey = (uid: string) => "contact-mail:" + uid;
const reauthKey = (uid: string) => "reauth:" + uid;
const verifyKey = (uid: string) => "email-verify:" + uid;
const accountOwner = (a: ReturnType<typeof needUser>) => { if (a.uid !== a.user.id) fail("فقط صاحب حساب می‌تواند ایمیل و موبایل را تغییر دهد یا تأیید کند.", 403); return a; };

function contactValue(kind: Kind, raw: string) {
  const v = kind === "email" ? raw.trim().toLowerCase() : toEnDigits(raw.trim());
  if (kind === "email" ? !EMAIL_RE.test(v) : !PHONE_RE.test(v)) fail(kind === "email" ? "ایمیل معتبر نیست." : "شماره موبایل معتبر نیست.");
  return v;
}
async function contactFree(ctx: Ctx, uid: string, kind: Kind, v: string) {
  const [dup] = await ctx.db.select({ id: users.id }).from(users).where(and(ne(users.id, uid), kind === "email" ? eq(sql`lower(${users.email})`, v) : eq(users.phone, v))).limit(1);
  if (dup) fail("این ایمیل یا موبایل متعلق به حساب دیگری است.");
}
const proofArg = z.object({ password: z.string().max(200).optional(), tfa: z.string().max(10).optional(), mailCode: z.string().max(10).optional() });

export const accountRpc = {
  "account.passkeys": method(z.tuple([]), async (ctx) => {
    const u = ownSelf(needUser(ctx));
    const rows = await ctx.db.select().from(passkeys).where(eq(passkeys.userId, u.id));
    return rows.map((p) => ({ id: p.id, name: p.name, backedUp: p.backedUp, createdAt: p.createdAt.getTime(), lastUsedAt: p.lastUsedAt?.getTime() ?? null }));
  }),
  "account.google": method(z.tuple([]), async (ctx) => {
    const u = ownSelf(needUser(ctx));
    return { linked: !!u.googleSub, enabled: googleEnabled() };
  }),
  "account.googleUnlink": method(z.tuple([]), async (ctx) => {
    const u = ownSelf(needUser(ctx));
    await ctx.db.update(users).set({ googleSub: null }).where(eq(users.id, u.id));
    await logActivity(ctx.db, u.id, "link", "قطع اتصال حساب گوگل", ctx.ip);
  }),
  "account.passkeyOptions": method(z.tuple([]), async (ctx) => {
    const u = ownSelf(needUser(ctx));
    await rateLimit(ctx.db, "passkey:add:" + u.id, 10, 900);
    return registrationOptions(ctx.db, u, (await headers()).get("origin") ?? undefined);
  }),
  "account.passkeyAdd": method(z.tuple([passkeyRow, z.string().max(40)]), async (ctx, [response, name]) => {
    const u = ownSelf(needUser(ctx));
    await addPasskey(ctx.db, u.id, response as never, name, (await headers()).get("origin") ?? undefined);
    await logActivity(ctx.db, u.id, "fingerprint", "افزودن کلید عبور «" + (name.trim() || "کلید عبور") + "»", ctx.ip);
  }),
  "account.passkeyDelete": method(z.tuple([z.string().max(1400)]), async (ctx, [id]) => {
    const u = ownSelf(needUser(ctx));
    const [p] = await ctx.db.delete(passkeys).where(and(eq(passkeys.id, id), eq(passkeys.userId, u.id))).returning();
    if (!p) fail("کلید عبور پیدا نشد.", 404);
    await logActivity(ctx.db, u.id, "fingerprint", "حذف کلید عبور «" + p!.name + "»", ctx.ip);
  }),

  "account.updateProfile": method(z.tuple([z.object({ name: z.string().max(80).optional(), email: z.string().max(120).optional(), phone: z.string().max(20).optional(), company: z.string().max(120).optional() })]), async (ctx, [p]) => {
    const a = needUser(ctx);
    const patch: Partial<typeof users.$inferInsert> = {};
    if (p.name !== undefined) { if (p.name.trim().length < 2) fail("نام را وارد کنید."); patch.name = p.name.trim(); }
    if (p.company !== undefined) patch.company = p.company.trim();
    if (p.email !== undefined || p.phone !== undefined) {
      // sent unchanged is fine; a new one goes through account.contactStart
      const [u] = await ctx.db.select({ email: users.email, phone: users.phone }).from(users).where(eq(users.id, a.uid));
      if ((p.email !== undefined && p.email.trim().toLowerCase() !== u?.email.toLowerCase()) || (p.phone !== undefined && toEnDigits(p.phone.trim()) !== u?.phone))
        fail("تغییر ایمیل یا موبایل به تأیید رمز و کد نیاز دارد؛ از دکمه «تغییر» کنار همان مورد استفاده کنید.");
    }
    if (Object.keys(patch).length) await ctx.db.update(users).set(patch).where(eq(users.id, a.uid));
  }),

  /** what changing the email or mobile will ask for */
  "account.reauth": method(z.tuple([]), async (ctx) => {
    const { user } = accountOwner(needUser(ctx));
    return { password: !!user.passwordHash, twofa: !!user.twofaSecret };
  }),
  /** an account without a password (made with Google) proves its current mailbox instead */
  "account.reauthCode": method(z.tuple([]), async (ctx) => {
    const { user } = accountOwner(needUser(ctx));
    await rateLimit(ctx.db, "otp:mail:" + user.email.toLowerCase(), 3, 600);
    const code = await issueOtp(ctx.db, reauthKey(user.id), CONTACT_TTL_MS);
    await sendEmail(user.email, "کد تأیید هویت گره", "کد تأیید: " + code + "\nاین کد برای تغییر ایمیل یا موبایل حساب شما درخواست شده و ۱۰ دقیقه معتبر است.\nاگر شما درخواست نداده‌اید، کد را به هیچ‌کس ندهید و از بخش امنیت، نشست‌های دیگر را ببندید.");
  }),
  /** step 1: who is asking (password, second factor), then a code to the new email or mobile */
  "account.contactStart": method(z.tuple([contactKind, z.string().max(120), proofArg]), async (ctx, [kind, raw, proof]): Promise<{ retryIn: number; notice?: string }> => {
    const a = accountOwner(needUser(ctx)), u = a.user, v = contactValue(kind, raw);
    if (v === (kind === "email" ? u.email.toLowerCase() : u.phone)) fail(kind === "email" ? "این همان ایمیل فعلی شماست." : "این همان شماره فعلی شماست.");
    await contactFree(ctx, u.id, kind, v);
    await rateLimit(ctx.db, "pw:" + u.id, 5, 900);
    if (u.passwordHash ? !(await verifyPassword(proof.password || "", u.passwordHash)) : false) fail(proof.password ? "رمز فعلی درست نیست." : "رمز فعلی را وارد کنید.");
    if (!u.passwordHash && !proof.mailCode) fail("کدی را که به ایمیل فعلی شما فرستاده می‌شود وارد کنید.");
    if (u.twofaSecret && !(proof.tfa && (await useSecondFactor(ctx.db, u, proof.tfa)))) fail(proof.tfa ? "کد ورود دومرحله‌ای درست نیست یا یک بار استفاده شده است؛ کد بعدی اپلیکیشن را وارد کنید." : "کد ورود دومرحله‌ای را هم وارد کنید.");
    if (!u.passwordHash) await checkOtp(ctx.db, reauthKey(u.id), toEnDigits(proof.mailCode!));
    await clearRateLimit(ctx.db, "pw:" + u.id);
    await rateLimit(ctx.db, "otp:ip:" + ctx.ip, 10, 3600);
    await rateLimit(ctx.db, (kind === "email" ? "otp:mail:" : "otp:phone:") + v, 3, 600);
    // the proof above counts for this value and this session only
    const row = { phone: ticketKey(u.id, kind), codeHash: sha256(a.sessionId + ":" + v), attempts: 0, expiresAt: new Date(Date.now() + CONTACT_TTL_MS) };
    await ctx.db.insert(otpCodes).values(row).onConflictDoUpdate({ target: otpCodes.phone, set: row });
    if (kind === "phone") return sendPhoneCode(ctx.db, v);
    const code = await issueOtp(ctx.db, mailKey(u.id), CONTACT_TTL_MS);
    await sendEmail(v, "تأیید ایمیل جدید در گره", "کد تأیید: " + code + "\nبا وارد کردن این کد، این نشانی ایمیلِ یک حساب گره می‌شود. کد ۱۰ دقیقه معتبر است.\nاگر شما درخواست نداده‌اید، این پیام را نادیده بگیرید.");
    return { retryIn: 60 };
  }),
  /** step 2: the code from the new destination; the old one is told */
  "account.contactFinish": method(z.tuple([contactKind, z.string().max(120), z.string().max(10)]), async (ctx, [kind, raw, code]) => {
    const a = accountOwner(needUser(ctx)), u = a.user, v = contactValue(kind, raw), key = ticketKey(u.id, kind);
    await rateLimit(ctx.db, "otpv:ip:" + ctx.ip, 30, 600);
    const [ticket] = await ctx.db.select().from(otpCodes).where(eq(otpCodes.phone, key));
    if (!ticket || ticket.expiresAt < new Date() || ticket.codeHash !== sha256(a.sessionId + ":" + v)) fail("زمان این درخواست تمام شده است؛ دوباره شروع کنید.");
    await contactFree(ctx, u.id, kind, v);
    if (kind === "email") await checkOtp(ctx.db, mailKey(u.id), toEnDigits(code)); else await confirmPhoneCode(ctx.db, v, code);
    await ctx.db.delete(otpCodes).where(eq(otpCodes.phone, key));
    await ctx.db.update(users).set(kind === "email" ? { email: v, emailVerifiedAt: new Date() } : { phone: v }).where(eq(users.id, u.id));
    await logActivity(ctx.db, u.id, "shield-check", kind === "email" ? "تغییر ایمیل حساب" : "تغییر موبایل حساب", ctx.ip);
    if (kind === "phone") await markPhoneVerified(ctx.db, u.id, v, ctx.ip);
    const text = (kind === "email" ? "ایمیل" : "شماره موبایل") + " حساب گره شما تغییر کرد. اگر این کار شما نبوده، همین حالا با پشتیبانی گره تماس بگیرید.";
    const told = await Promise.allSettled([sendEmail(u.email, "تغییر " + (kind === "email" ? "ایمیل" : "موبایل") + " حساب گره", text), ...(u.phone ? [sendSms(u.phone, text)] : [])]);
    for (const r of told) if (r.status === "rejected") console.error("[account] contact change notice", r.reason);
  }),

  /** proves the account's own email: the mailed code and the password together. The code alone would let the real owner
      of the mailbox approve an account, and a password, that somebody else made with their address */
  "account.emailCode": method(z.tuple([]), async (ctx) => {
    const { user } = accountOwner(needUser(ctx));
    if (user.emailVerifiedAt) fail("این ایمیل قبلاً تأیید شده است.");
    await rateLimit(ctx.db, "otp:mail:" + user.email.toLowerCase(), 3, 600);
    const code = await issueOtp(ctx.db, verifyKey(user.id), CONTACT_TTL_MS);
    await sendEmail(user.email, "تأیید ایمیل گره", "کد تأیید: " + code + "\nاین کد ۱۰ دقیقه معتبر است. آن را همراه رمز حساب در تنظیمات حساب وارد کنید.\nاگر شما در گره حساب نساخته‌اید، این پیام را نادیده بگیرید و کد را به کسی ندهید.");
  }),
  "account.emailVerify": method(z.tuple([z.string().max(10), z.string().max(200)]), async (ctx, [code, password]) => {
    const { user } = accountOwner(needUser(ctx));
    if (user.passwordHash) {
      await rateLimit(ctx.db, "pw:" + user.id, 5, 900);
      if (!(await verifyPassword(password, user.passwordHash))) fail("رمز فعلی درست نیست.");
      await clearRateLimit(ctx.db, "pw:" + user.id);
    }
    await checkOtp(ctx.db, verifyKey(user.id), toEnDigits(code));
    await ctx.db.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, user.id));
    await logActivity(ctx.db, user.id, "mail", "تأیید ایمیل حساب", ctx.ip);
  }),

  "account.changePassword": method(z.tuple([z.string().max(200), z.string().max(200)]), async (ctx, [cur, next]) => {
    const a = needUser(ctx);
    if (a.uid !== a.user.id) fail("هنگام ورود به‌جای کاربر نمی‌توان رمز را تغییر داد.", 403);
    if (!cur) fail("رمز فعلی را وارد کنید.");
    if (next.length < 8 || strength(next) < 2) fail("رمز جدید باید حداقل ۸ کاراکتر با عدد یا حروف بزرگ باشد.");
    await rateLimit(ctx.db, "pw:" + a.user.id, 5, 900);
    if (!(await verifyPassword(cur, a.user.passwordHash))) fail("رمز فعلی درست نیست.");
    await ctx.db.update(users).set({ passwordHash: await hashPassword(next) }).where(eq(users.id, a.user.id));
    // sign out every other device
    await ctx.db.delete(sessions).where(and(eq(sessions.userId, a.user.id), ne(sessions.id, a.sessionId)));
    await logActivity(ctx.db, a.user.id, "lock", "تغییر رمز عبور", ctx.ip);
  }),

  /** enable: valid code for the new secret; disable: valid code for the stored one */
  "account.setTwofa": method(z.tuple([z.boolean(), z.string().max(64).optional(), z.string().max(10).optional()]), async (ctx, [on, secret, code]) => {
    const a = needUser(ctx);
    if (a.uid !== a.user.id) fail("هنگام ورود به‌جای کاربر نمی‌توان این تنظیم را تغییر داد.", 403);
    await rateLimit(ctx.db, "2fa:" + a.user.id, 10, 900);
    const check = on ? secret : a.user.twofaSecret;
    if (on && !/^[A-Z2-7]{32}$/.test(secret || "")) fail("کلید نامعتبر است؛ دوباره تلاش کنید.");
    if (!(check && code && (await verifyTotp(check, toEnDigits(code))))) fail("کد واردشده درست نیست؛ کد فعلی اپلیکیشن را وارد کنید.");
    await ctx.db.update(users).set({ twofaSecret: on ? check : null, twofaStep: null }).where(eq(users.id, a.user.id));
    if (!on) await ctx.db.delete(recoveryCodes).where(eq(recoveryCodes.userId, a.user.id));
    await logActivity(ctx.db, a.user.id, "shield-check", on ? "فعال‌سازی ورود دومرحله‌ای" : "غیرفعال‌سازی ورود دومرحله‌ای", ctx.ip);
  }),

  "account.revokeSession": method(z.tuple([z.string().min(8).max(16)]), async (ctx, [prefix]) => {
    const a = needUser(ctx);
    if (!/^[0-9a-f]+$/.test(prefix)) fail("نشست پیدا نشد.");
    await ctx.db.delete(sessions).where(and(eq(sessions.userId, a.user.id), like(sessions.id, prefix + "%"), ne(sessions.id, a.sessionId)));
  }),

  "account.setNotif": method(z.tuple([z.string().regex(/^[a-z]+_(email|sms|push|telegram)$/), z.boolean()]), async (ctx, [key, val]) => {
    const a = needUser(ctx);
    await ctx.db.update(users).set({ notifPrefs: sql`${users.notifPrefs} || ${JSON.stringify({ [key]: val })}::jsonb` }).where(eq(users.id, a.uid));
  }),

  "account.setAutoPay": method(z.tuple([z.boolean()]), async (ctx, [on]) => {
    const a = needUser(ctx);
    await ctx.db.update(users).set({ autoPay: on }).where(eq(users.id, a.uid));
  }),

  "account.addKey": method(z.tuple([z.object({ name: z.string().max(60), pub: z.string().max(16_000) })]), async (ctx, [k]) => {
    const a = needUser(ctx);
    if (!k.name.trim()) fail("یک نام برای کلید بنویسید.");
    const fp = fingerprint(k.pub);
    if (!fp) fail("کلید عمومی معتبر نیست؛ باید با ssh-ed25519 یا ssh-rsa شروع شود.");
    const [dup] = await ctx.db.select({ id: sshKeys.id }).from(sshKeys).where(and(eq(sshKeys.userId, a.uid), eq(sshKeys.fingerprint, fp!)));
    if (dup) fail("این کلید قبلا اضافه شده است.");
    await ctx.db.insert(sshKeys).values({ id: rid("key"), userId: a.uid, name: k.name.trim(), fingerprint: fp!, publicKey: k.pub.trim() });
  }),
  "account.removeKey": method(z.tuple([z.string().max(40)]), async (ctx, [id]) => {
    const a = needUser(ctx);
    await ctx.db.delete(sshKeys).where(and(eq(sshKeys.id, id), eq(sshKeys.userId, a.uid)));
  }),

  /** the plain token is returned once; only its SHA-256 is stored */
  "account.createToken": method(z.tuple([z.object({ name: z.string().max(41), scope: z.enum(["read", "read-write"]), expires: z.string().max(20) })]), async (ctx, [t]) => {
    const a = tokenOwner(needUser(ctx));
    const name = t.name.trim();
    if (!/^[a-z0-9][a-z0-9-_.]{1,40}$/i.test(name)) fail("نام توکن فقط حروف انگلیسی، عدد و خط تیره.");
    if (!(t.expires in TOKEN_TTL)) fail("مدت اعتبار نامعتبر است.");
    const days = TOKEN_TTL[t.expires];
    const secret = "grh_" + randomSecret(40, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789");
    await ctx.db.insert(apiTokens).values({ id: rid("tok"), userId: a.uid, name, scope: t.scope, tokenHash: sha256(secret), expiresAt: days ? new Date(Date.now() + days * 86400_000) : null });
    await logActivity(ctx.db, a.uid, "code-xml", "ساخت توکن API " + name, ctx.ip);
    return secret;
  }),
  "account.revokeToken": method(z.tuple([z.string().max(40)]), async (ctx, [id]) => {
    const a = tokenOwner(needUser(ctx));
    await ctx.db.delete(apiTokens).where(and(eq(apiTokens.id, id), eq(apiTokens.userId, a.uid)));
  }),

  "account.readAll": method(z.tuple([]), async (ctx) => {
    const a = needUser(ctx);
    await ctx.db.update(notifications).set({ read: true }).where(eq(notifications.userId, a.uid));
  }),
  "account.readOne": method(z.tuple([z.string().max(40)]), async (ctx, [id]) => {
    const a = needUser(ctx);
    await ctx.db.update(notifications).set({ read: true }).where(and(eq(notifications.id, id), eq(notifications.userId, a.uid)));
  }),
  /** the new-customer checklist on the dashboard (mobile, wallet, first service, first API key) */
  "account.onboarding": method(z.tuple([]), async (ctx) => onboardingOf(ctx.db, needUser(ctx).uid)),
  "account.hideOnboarding": method(z.tuple([z.boolean()]), async (ctx, [hidden]) => { await hideOnboarding(ctx.db, needUser(ctx).uid, hidden); }),

  /** proves the account's own mobile with an SMS code (the welcome credit, when staff turned it on, follows) */
  "account.phoneCode": method(z.tuple([]), async (ctx) => {
    const a = needUser(ctx);
    if (a.uid !== a.user.id) fail("فقط صاحب حساب می‌تواند موبایل را تأیید کند.", 403);
    if (!PHONE_RE.test(a.user.phone)) fail("اول شماره موبایل را در پروفایل وارد کنید.");
    if (await phoneVerified(ctx.db, a.uid, a.user.phone)) fail("این شماره قبلاً تأیید شده است.");
    await rateLimit(ctx.db, "otp:ip:" + ctx.ip, 10, 3600);
    await rateLimit(ctx.db, "otp:phone:" + a.user.phone, 3, 600);
    return sendPhoneCode(ctx.db, a.user.phone);
  }),
  "account.phoneVerify": method(z.tuple([z.string().max(10)]), async (ctx, [code]) => {
    const a = needUser(ctx);
    if (a.uid !== a.user.id) fail("فقط صاحب حساب می‌تواند موبایل را تأیید کند.", 403);
    if (!PHONE_RE.test(a.user.phone)) fail("اول شماره موبایل را در پروفایل وارد کنید.");
    await rateLimit(ctx.db, "otpv:ip:" + ctx.ip, 30, 600);
    await confirmPhoneCode(ctx.db, a.user.phone, code);
    await logActivity(ctx.db, a.uid, "smartphone", "تأیید شماره موبایل", ctx.ip);
    return { credit: await markPhoneVerified(ctx.db, a.uid, a.user.phone, ctx.ip) };
  }),
};
