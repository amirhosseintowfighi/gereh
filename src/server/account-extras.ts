/* Account extras: 2FA recovery codes, Web Push delivery (VAPID, payload-less: the service worker
   fetches the newest notification itself) and custom team roles layered on the fixed ones. */
import { COMPANY } from "@/content/company";
import "server-only";
import { createPrivateKey, randomInt, sign } from "node:crypto";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import { toEnDigits } from "@/lib/format";
import { totpStep } from "@/lib/totp";
import { levelAllows, methodLevel, TEAM_SERVICES, type PermLevel } from "@/lib/vps-billing";
import type { Auth } from "./auth";
import { teamAllows } from "./ctx";
import type { DB, Tx } from "./db/client";
import { pushSubscriptions, recoveryCodes, teamMemberRoles, teamMembers, teamRoles, users } from "./db/schema";
import { outbox } from "./messaging";
import { AppError, sha256 } from "./util";

/* ---------- recovery codes ---------- */
const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const RECOVERY_RE = /^[A-Z2-9]{4}-?[A-Z2-9]{4}$/;
const norm = (code: string) => code.trim().toUpperCase().replace(/-/g, "");

/** replaces the user's codes with 10 new ones; the plain codes are returned once */
export async function newRecoveryCodes(db: DB | Tx, userId: string) {
  const codes = Array.from({ length: 10 }, () => { const c = Array.from({ length: 8 }, () => ABC[randomInt(ABC.length)]).join(""); return c.slice(0, 4) + "-" + c.slice(4); });
  await db.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
  await db.insert(recoveryCodes).values(codes.map((c) => ({ userId, codeHash: sha256("rc:" + norm(c)) })));
  return codes;
}
/** consumes a recovery code; true when it was valid and unused */
export async function redeemRecoveryCode(db: DB | Tx, userId: string, code: string) {
  if (!RECOVERY_RE.test(code.trim().toUpperCase())) return false;
  const r = await db.update(recoveryCodes).set({ usedAt: new Date() }).where(and(eq(recoveryCodes.userId, userId), eq(recoveryCodes.codeHash, sha256("rc:" + norm(code))), isNull(recoveryCodes.usedAt))).returning({ id: recoveryCodes.id });
  return r.length > 0;
}

/** the second factor: the app's code (each works once: only a step after the last accepted one counts), else a
    recovery code */
export async function useSecondFactor(db: DB | Tx, user: { id: string; twofaSecret: string | null }, code: string) {
  const step = user.twofaSecret ? await totpStep(user.twofaSecret, toEnDigits(code)).catch(() => null) : null; // unreadable secret: no code fits
  if (step !== null) {
    // one statement, so of two sign-ins racing with the same code only one passes
    const r = await db.update(users).set({ twofaStep: step }).where(and(eq(users.id, user.id), or(isNull(users.twofaStep), lt(users.twofaStep, step)))).returning({ id: users.id });
    return r.length > 0;
  }
  return redeemRecoveryCode(db, user.id, code);
}

/* ---------- Web Push ---------- */
/** only the browsers' push services: a subscription endpoint must never point anywhere else */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/, /^web\.push\.apple\.com$/, /^[a-z0-9.-]+\.push\.apple\.com$/];
export function pushEndpointOk(raw: string) {
  try { const u = new URL(raw); return u.protocol === "https:" && !u.port && !u.username && PUSH_HOSTS.some((re) => re.test(u.hostname)); } catch { return false; }
}
export const vapidPublic = () => process.env.VAPID_PUBLIC_KEY || "";
const b64u = (b: Buffer) => b.toString("base64url");

/** VAPID JWT (ES256) for one push service origin */
export function vapidJwt(aud: string, now = Math.floor(Date.now() / 1000)) {
  const pub = Buffer.from(vapidPublic(), "base64url");
  const d = process.env.VAPID_PRIVATE_KEY || "";
  if (pub.length !== 65 || !d) return null;
  const key = createPrivateKey({ key: { kty: "EC", crv: "P-256", d, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) }, format: "jwk" });
  const head = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(Buffer.from(JSON.stringify({ aud, exp: now + 12 * 3600, sub: process.env.VAPID_SUBJECT || "mailto:" + COMPANY.email })));
  const sig = sign("sha256", Buffer.from(head + "." + body), { key, dsaEncoding: "ieee-p1363" });
  return head + "." + body + "." + b64u(sig);
}

/** wakes every browser the user subscribed; dead subscriptions (404/410) are dropped */
export async function pushSend(db: DB, userId: string, subject: string) {
  const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  for (const s of subs) {
    if (!pushEndpointOk(s.endpoint)) continue;
    const jwt = vapidJwt(new URL(s.endpoint).origin);
    if (!jwt) { outbox.unshift({ channel: "push" as never, to: s.endpoint, text: subject, at: Date.now() }); continue; }
    try {
      const res = await fetch(s.endpoint, { method: "POST", redirect: "manual", headers: { authorization: "vapid t=" + jwt + ", k=" + vapidPublic(), ttl: "86400", urgency: "normal" }, signal: AbortSignal.timeout(10_000) });
      if (res.status === 404 || res.status === 410) await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
    } catch { /* push is best effort */ }
  }
}

/* ---------- custom team roles ---------- */
export async function memberPerms(db: DB, ownerId: string, memberId: string): Promise<Record<string, PermLevel> | null> {
  const [r] = await db.select({ perms: teamRoles.perms }).from(teamMembers)
    .innerJoin(teamMemberRoles, eq(teamMemberRoles.memberRowId, teamMembers.id))
    .innerJoin(teamRoles, eq(teamRoles.id, teamMemberRoles.roleId))
    .where(and(eq(teamMembers.ownerId, ownerId), eq(teamMembers.memberId, memberId)));
  return r?.perms ?? null;
}
/** the account's SSH keys are installed on its servers: a custom role changes them only when it manages servers */
const COUNTS_AS: Record<string, string> = { "account.addKey": "servers.addKey", "account.removeKey": "servers.removeKey" };
const customMay = (perms: Record<string, PermLevel> | null, raw: string) => {
  const method = COUNTS_AS[raw] ?? raw, group = method.split(".")[0];
  return !perms || !(group in TEAM_SERVICES) || levelAllows(perms[group], methodLevel(method));
};
/** a member with a custom role may call a service method only at or below the role's level for that service
    (the fixed base role is checked first by teamAllows) */
export async function customAllows(db: DB, auth: Auth | null, method: string) {
  return !auth?.teamRole || customMay(await memberPerms(db, auth.uid, auth.user.id), method);
}

/** the one rule for team members: may this session call `method`? The fixed role, then the custom one. RPC, the REST
    routes and /api/state all ask here. Owners (and staff, whose own checks apply) get true. */
export async function memberAccess(db: DB, auth: Auth | null): Promise<(method: string) => boolean> {
  if (!auth?.teamRole) return () => true;
  const perms = await memberPerms(db, auth.uid, auth.user.id);
  return (m) => teamAllows(auth.teamRole, m) && customMay(perms, m);
}
/** refuses the request (403) unless the member's role allows `method` */
export async function needMember(ctx: { db: DB; auth: Auth | null }, method: string) {
  if (!(await memberAccess(ctx.db, ctx.auth))(method)) throw new AppError("نقش شما در این حساب اجازه این کار را ندارد.", 403);
}
/** the fixed role that carries a custom role: billing-only, technical-only or both */
export function baseRole(perms: Record<string, PermLevel>): "admin" | "tech" | "billing" {
  const billing = levelAllows(perms.billing, "view");
  const tech = Object.entries(perms).some(([k, v]) => k !== "billing" && k !== "tickets" && levelAllows(v, "view"));
  return billing && tech ? "admin" : billing ? "billing" : "tech";
}
