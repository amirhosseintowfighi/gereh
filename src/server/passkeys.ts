/* Passkeys («کلید عبور»): WebAuthn credentials that replace the password and the second factor at once
   (a passkey is something you have, unlocked by a fingerprint, face or PIN: user verification is required).
   Challenges are single use and live 5 minutes in otp_codes under "wa:reg:<user>" / "wa:auth:<random>". */
import "server-only";
import { randomBytes } from "node:crypto";
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { and, eq, gt } from "drizzle-orm";
import { SITE_URL } from "@/lib/seo";
import type { DB } from "./db/client";
import { otpCodes, passkeys, users } from "./db/schema";
import { z } from "zod";
import { fail } from "./util";

/** a WebAuthn response as the browser library sends it (checked in depth by @simplewebauthn/server) */
export const passkeyRow = z.object({ id: z.string().max(1400), rawId: z.string().max(1400), type: z.literal("public-key"), response: z.record(z.string(), z.unknown()), clientExtensionResults: z.record(z.string(), z.unknown()).optional(), authenticatorAttachment: z.string().max(40).optional() }).passthrough();

const CHALLENGE_MS = 5 * 60_000;
export const MAX_PASSKEYS = 10;

/** the site's domain and the origins a passkey may be used from. WEBAUTHN_RP_ID / WEBAUTHN_ORIGINS override
    (e.g. a staging domain); outside production, localhost on any port is allowed for development */
export function relyingParty() {
  const site = new URL(SITE_URL);
  const rpID = process.env.WEBAUTHN_RP_ID || site.hostname;
  const origins = [site.origin, ...(process.env.WEBAUTHN_ORIGINS || "").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean)];
  return { rpID, origins };
}
/** where this ceremony runs: the configured site, or (outside production) a page on localhost, for development */
function rpFor(reqOrigin?: string) {
  const rp = relyingParty();
  const local = process.env.NODE_ENV !== "production" && !!reqOrigin && /^http:\/\/localhost(:\d+)?$/.test(reqOrigin);
  return local ? { rpID: "localhost", origins: [reqOrigin!] } : rp;
}

async function putChallenge(db: DB, key: string, challenge: string) {
  const row = { phone: key, codeHash: challenge, attempts: 0, expiresAt: new Date(Date.now() + CHALLENGE_MS) };
  await db.insert(otpCodes).values(row).onConflictDoUpdate({ target: otpCodes.phone, set: row });
}
/** the stored challenge, used up whatever the outcome */
async function takeChallenge(db: DB, key: string) {
  const [row] = await db.delete(otpCodes).where(and(eq(otpCodes.phone, key), gt(otpCodes.expiresAt, new Date()))).returning();
  if (!row) fail("زمان تأیید کلید عبور تمام شد؛ دوباره تلاش کنید.");
  return row!.codeHash;
}

const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64url");

export async function registrationOptions(db: DB, user: typeof users.$inferSelect, reqOrigin?: string) {
  const have = await db.select({ id: passkeys.id, transports: passkeys.transports }).from(passkeys).where(eq(passkeys.userId, user.id));
  if (have.length >= MAX_PASSKEYS) fail("حداکثر " + MAX_PASSKEYS.toLocaleString("fa-IR") + " کلید عبور می‌توانید ثبت کنید؛ یکی را حذف کنید.");
  const opts = await generateRegistrationOptions({
    rpName: "گره", rpID: rpFor(reqOrigin).rpID,
    userName: user.email, userDisplayName: user.name, userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    excludeCredentials: have.map((p) => ({ id: p.id, transports: p.transports })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  await putChallenge(db, "wa:reg:" + user.id, opts.challenge);
  return opts;
}

export async function addPasskey(db: DB, userId: string, response: RegistrationResponseJSON, name: string, reqOrigin?: string) {
  const rp = rpFor(reqOrigin);
  const challenge = await takeChallenge(db, "wa:reg:" + userId);
  let v: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
  try {
    v = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: rp.origins, expectedRPID: rp.rpID, requireUserVerification: true });
  } catch { fail("کلید عبور تأیید نشد؛ دوباره تلاش کنید."); }
  if (!v!.verified) fail("کلید عبور تأیید نشد؛ دوباره تلاش کنید.");
  const c = v!.registrationInfo!.credential;
  const [dup] = await db.select({ id: passkeys.id }).from(passkeys).where(eq(passkeys.id, c.id));
  if (dup) fail("این کلید عبور قبلاً ثبت شده است.");
  await db.insert(passkeys).values({ id: c.id, userId, publicKey: b64(c.publicKey), counter: c.counter, transports: c.transports ?? [], name: name.trim().slice(0, 40) || "کلید عبور", backedUp: v!.registrationInfo!.credentialBackedUp });
}

/** options for a usernameless sign-in: the browser offers the passkeys it holds for this site */
export async function authenticationOptions(db: DB, reqOrigin?: string) {
  const id = randomBytes(16).toString("base64url");
  const opts = await generateAuthenticationOptions({ rpID: rpFor(reqOrigin).rpID, userVerification: "required" });
  await putChallenge(db, "wa:auth:" + id, opts.challenge);
  return { id, options: opts };
}

/** the user a passkey assertion proves, or a failure */
export async function verifyPasskey(db: DB, id: string, response: AuthenticationResponseJSON, reqOrigin?: string) {
  const rp = rpFor(reqOrigin);
  const challenge = await takeChallenge(db, "wa:auth:" + id);
  const [pk] = await db.select().from(passkeys).where(eq(passkeys.id, String(response?.id ?? "")));
  if (!pk) fail("این کلید عبور در گره ثبت نشده یا حذف شده است.", 401);
  let v: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
  try {
    v = await verifyAuthenticationResponse({
      response, expectedChallenge: challenge, expectedOrigin: rp.origins, expectedRPID: rp.rpID,
      credential: { id: pk!.id, publicKey: new Uint8Array(Buffer.from(pk!.publicKey, "base64url")), counter: pk!.counter, transports: pk!.transports as never },
      requireUserVerification: true,
    });
  } catch { fail("ورود با کلید عبور تأیید نشد.", 401); }
  if (!v!.verified) fail("ورود با کلید عبور تأیید نشد.", 401);
  await db.update(passkeys).set({ counter: v!.authenticationInfo.newCounter, lastUsedAt: new Date() }).where(eq(passkeys.id, pk!.id));
  const [user] = await db.select().from(users).where(eq(users.id, pk!.userId));
  return user!;
}

