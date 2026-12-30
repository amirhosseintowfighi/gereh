/* «ورود با گوگل»: OpenID Connect authorization-code flow with PKCE and a nonce.
   The browser is bound to the flow by a short-lived HttpOnly cookie holding the state; the verifier, nonce and
   next page stay on the server (otp_codes, "goauth:<state>", 10 minutes, single use). The ID token comes straight
   from Google's token endpoint over TLS, so (OIDC Core 3.1.3.7) its claims are checked, not its signature.
   Configure GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET; the redirect URI is <site>/api/auth/google/callback. */
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { SITE_URL } from "@/lib/seo";
import { cookieCampaign } from "./campaigns";
import type { DB } from "./db/client";
import { aiKeys, apiTokens, assistantBotChats, notifyChannels, otpCodes, passkeys, pushSubscriptions, sessions, sshKeys, storageKeys, teamInvites, teamMembers, users } from "./db/schema";
import { sendEmail } from "./messaging";
import { getSettings } from "./state";
import { AppError, randomSecret, rid } from "./util";

export const GOOGLE_COOKIE = "gereh_goauth";
/** the pending second step for an account with 2FA: the session starts only after the app code */
export const GOOGLE_2FA_COOKIE = "gereh_g2fa";
const FLOW_MS = 10 * 60_000;
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export const googleEnabled = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
export const googleRedirectUri = () => process.env.GOOGLE_REDIRECT_URI || SITE_URL + "/api/auth/google/callback";
const secure = () => (process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE !== "0" : process.env.NODE_ENV === "production");
const b64url = (b: Buffer) => b.toString("base64url");

type Flow = { verifier: string; nonce: string; next: string | null; link: string | null };

/** the URL to send the browser to; `link` = the signed-in user who is connecting a Google account */
export async function startGoogle(db: DB, next: string | null, link: string | null) {
  if (!googleEnabled()) throw new AppError("ورود با گوگل هنوز راه‌اندازی نشده است.", 503);
  const state = b64url(randomBytes(24)), verifier = b64url(randomBytes(32)), nonce = b64url(randomBytes(16));
  const flow: Flow = { verifier, nonce, next, link };
  const row = { phone: "goauth:" + state, codeHash: JSON.stringify(flow), attempts: 0, expiresAt: new Date(Date.now() + FLOW_MS) };
  await db.insert(otpCodes).values(row).onConflictDoUpdate({ target: otpCodes.phone, set: row });
  (await cookies()).set(GOOGLE_COOKIE, state, { httpOnly: true, sameSite: "lax", secure: secure(), path: "/api/auth/google", maxAge: FLOW_MS / 1000 });
  const u = new URL(AUTH_URL);
  u.search = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: googleRedirectUri(), response_type: "code", scope: "openid email profile",
    state, nonce, code_challenge: b64url(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256", prompt: "select_account",
  }).toString();
  return u.toString();
}

export type GoogleClaims = { sub: string; email: string; email_verified?: boolean | string; name?: string; given_name?: string; family_name?: string; nonce?: string; aud: string | string[]; iss: string; exp: number };

/** the code exchanged at Google for an ID token; replaced in tests */
let exchange = async (code: string, verifier: string): Promise<string> => {
  const r = await fetch(TOKEN_URL, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(15_000),
    body: new URLSearchParams({ code, code_verifier: verifier, client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, redirect_uri: googleRedirectUri(), grant_type: "authorization_code" }),
  });
  const j = (await r.json().catch(() => ({}))) as { id_token?: string; error?: string };
  if (!r.ok || !j.id_token) { console.warn("[google] token", r.status, j.error); throw new AppError("پاسخ گوگل معتبر نبود؛ دوباره تلاش کنید.", 502); }
  return j.id_token;
};
export const setGoogleExchange = (f: typeof exchange) => { exchange = f; };

function claimsOf(idToken: string, nonce: string): GoogleClaims {
  let c: GoogleClaims;
  try { c = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")); }
  catch { throw new AppError("پاسخ گوگل معتبر نبود.", 502); }
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!["https://accounts.google.com", "accounts.google.com"].includes(c.iss) || !aud.includes(process.env.GOOGLE_CLIENT_ID!) || !(c.exp * 1000 > Date.now()) || c.nonce !== nonce || !c.sub)
    throw new AppError("پاسخ گوگل معتبر نبود؛ دوباره تلاش کنید.", 401);
  if (!(c.email_verified === true || c.email_verified === "true") || !c.email) throw new AppError("ایمیل این حساب گوگل تأیید نشده است.", 403);
  return c;
}

/** connects an account whose email nobody proved to the Google account that does own the address, and takes away every way
    in that existed before. An account that is protected or in use by programs or a team is not guessed about: nothing
    changes, and its owner connects Google from the settings, signed in */
async function claimUnverified(db: DB, u: typeof users.$inferSelect, sub: string) {
  const inUse = await Promise.all([
    db.$count(apiTokens, eq(apiTokens.userId, u.id)), db.$count(sshKeys, eq(sshKeys.userId, u.id)), db.$count(aiKeys, eq(aiKeys.userId, u.id)),
    db.$count(storageKeys, eq(storageKeys.userId, u.id)), db.$count(teamMembers, eq(teamMembers.ownerId, u.id)),
  ]);
  if (u.googleSub || u.twofaSecret || inUse.some(Boolean))
    throw new AppError("حسابی با این ایمیل هست که ایمیلش هنوز تأیید نشده است. با رمز وارد شوید و گوگل را از «تنظیمات حساب › امنیت» وصل کنید؛ اگر این حساب را شما نساخته‌اید، به پشتیبانی پیام دهید.", 409);
  const user = await db.transaction(async (tx) => {
    for (const x of [sessions, passkeys, notifyChannels, pushSubscriptions]) await tx.delete(x).where(eq(x.userId, u.id));
    await tx.delete(assistantBotChats).where(eq(assistantBotChats.accountId, u.id));
    await tx.delete(teamInvites).where(eq(teamInvites.ownerId, u.id));
    await tx.delete(otpCodes).where(eq(otpCodes.phone, "reset:" + u.id));
    const [row] = await tx.update(users).set({ googleSub: sub, passwordHash: null, emailVerifiedAt: new Date() }).where(eq(users.id, u.id)).returning();
    return row;
  });
  await sendEmail(user.email, "حساب گره شما به گوگل وصل شد", "سلام،\nایمیل حساب گره شما با «ورود با گوگل» تأیید شد. چون این ایمیل پیش‌تر تأیید نشده بود، رمز قبلی، کلیدهای عبور، نشست‌ها و کانال‌های اعلان قبلی حساب برای امنیت شما حذف شدند.\nاگر رمز می‌خواهید، از «فراموشی رمز» در صفحه ورود رمز تازه بگیرید.")
    .catch((e) => console.error("[google] claim notice", e));
  return user;
}

/** the callback: checks the flow, exchanges the code, and finds, links or creates the account */
export async function finishGoogle(db: DB, state: string, code: string) {
  const jar = await cookies();
  const bound = jar.get(GOOGLE_COOKIE)?.value;
  jar.delete({ name: GOOGLE_COOKIE, path: "/api/auth/google" });
  if (!state || !bound || bound !== state) throw new AppError("نشست ورود با گوگل منقضی شده است؛ دوباره تلاش کنید.", 400);
  const [row] = await db.delete(otpCodes).where(and(eq(otpCodes.phone, "goauth:" + state), gt(otpCodes.expiresAt, new Date()))).returning();
  if (!row) throw new AppError("نشست ورود با گوگل منقضی شده است؛ دوباره تلاش کنید.", 400);
  const flow = JSON.parse(row.codeHash) as Flow;
  const c = claimsOf(await exchange(code, flow.verifier), flow.nonce);
  const email = c.email.trim().toLowerCase();

  const [bySub] = await db.select().from(users).where(eq(users.googleSub, c.sub)).limit(1);
  if (flow.link) {
    // connecting Google from account settings: the Google account must not belong to someone else
    if (bySub && bySub.id !== flow.link) throw new AppError("این حساب گوگل به حساب دیگری در گره وصل است.", 409);
    await db.update(users).set({ googleSub: c.sub }).where(eq(users.id, flow.link));
    const [u] = await db.select().from(users).where(eq(users.id, flow.link));
    return { user: u!, next: flow.next, linked: true, created: false };
  }
  if (bySub) return { user: bySub, next: flow.next, linked: false, created: false };
  // the same verified address as an existing account: that account, now connected to Google
  const [byEmail] = await db.select().from(users).where(eq(sql`lower(${users.email})`, email)).limit(1);
  if (byEmail) {
    if (byEmail.googleSub && byEmail.googleSub !== c.sub) throw new AppError("حساب گره با این ایمیل به حساب گوگل دیگری وصل است.", 409);
    // anyone can sign up with someone else's address and wait for its owner. Until one person has proved both the mailbox
    // and the password, what was set up before belongs to whoever signed up, not to the owner of this mailbox.
    // Staff accounts are made by staff, never by sign-up
    if (!byEmail.emailVerifiedAt && byEmail.role !== "admin") return { user: await claimUnverified(db, byEmail, c.sub), next: flow.next, linked: true, created: false, reset: true };
    await db.update(users).set({ googleSub: c.sub }).where(eq(users.id, byEmail.id));
    return { user: { ...byEmail, googleSub: c.sub }, next: flow.next, linked: true, created: false };
  }
  if (!(await getSettings(db)).registration) throw new AppError("ثبت‌نام کاربران جدید موقتا بسته است.", 403);
  const name = (c.name || [c.given_name, c.family_name].filter(Boolean).join(" ") || email.split("@")[0]).trim().slice(0, 80);
  const [user] = await db.insert(users).values({
    id: rid("u"), name, email, phone: "", passwordHash: null, googleSub: c.sub, emailVerifiedAt: new Date(), referralCode: randomSecret(8, "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"), campaignId: await cookieCampaign(db),
    notifPrefs: { billing_email: true, billing_sms: true, service_email: true, service_sms: true, security_email: true, security_sms: true, news_email: false },
  }).returning();
  await sendEmail(email, "به گره خوش آمدید", "سلام " + name + "،\nحساب شما با گوگل در گره ساخته شد. برای خرید سرویس وارد پنل شوید: " + SITE_URL + "/panel\nبرای دریافت پیامک‌های سرویس، شماره موبایل را در تنظیمات حساب وارد کنید.");
  return { user, next: flow.next, linked: false, created: true };
}

/** with 2FA on, the session waits for the app code: a 5-minute ticket in otp_codes and an HttpOnly cookie */
export async function holdForTwofa(db: DB, userId: string, next: string | null) {
  const token = b64url(randomBytes(24));
  const row = { phone: "g2fa:" + createHash("sha256").update(token).digest("hex"), codeHash: JSON.stringify({ userId, next }), attempts: 0, expiresAt: new Date(Date.now() + 5 * 60_000) };
  await db.insert(otpCodes).values(row).onConflictDoUpdate({ target: otpCodes.phone, set: row });
  (await cookies()).set(GOOGLE_2FA_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: secure(), path: "/", maxAge: 300 });
}
/** the held ticket, without using it up (a wrong app code counts against it) */
export async function heldTwofa(db: DB) {
  const token = (await cookies()).get(GOOGLE_2FA_COOKIE)?.value;
  if (!token || token.length > 100) return null;
  const key = "g2fa:" + createHash("sha256").update(token).digest("hex");
  const [row] = await db.select().from(otpCodes).where(and(eq(otpCodes.phone, key), gt(otpCodes.expiresAt, new Date())));
  return row ? { key, attempts: row.attempts, ...(JSON.parse(row.codeHash) as { userId: string; next: string | null }) } : null;
}
export async function dropTwofa(db: DB, key: string) {
  await db.delete(otpCodes).where(eq(otpCodes.phone, key));
  (await cookies()).delete(GOOGLE_2FA_COOKIE);
}
