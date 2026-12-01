import "server-only";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import type { DB, Tx } from "./db/client";
import { activity, audit, counters, notifications, serverTasks } from "./db/schema";

/** user-facing error: the message is shown in the UI as-is */
export class AppError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export const fail = (message: string, status = 400): never => { throw new AppError(message, status); };

export const rid = (prefix: string) => prefix + "-" + randomBytes(6).toString("base64url").replace(/[-_]/g, "x").slice(0, 8).toLowerCase();
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const randomSecret = (n: number, abc: string) => Array.from({ length: n }, () => abc[randomInt(abc.length)]).join("");
export const genPassword = () => randomSecret(16, "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#%");

/** next human id: INV-14231 … (atomic upsert; floor is the value before the first id) */
export async function nextId(db: DB | Tx, name: string, floor: number) {
  const [row] = await db.insert(counters).values({ name, value: floor + 1 })
    .onConflictDoUpdate({ target: counters.name, set: { value: sql`${counters.value} + 1` } })
    .returning({ value: counters.value });
  return name + "-" + row.value;
}

export const logActivity = (db: DB | Tx, userId: string, icon: string, text: string, ip = "") =>
  db.insert(activity).values({ id: rid("a"), userId, icon, text, ip });
export type AuditExtra = { actorId?: string; entity?: string; reason?: string; before?: Record<string, unknown> | null; after?: Record<string, unknown> | null; result?: "ok" | "noop" | "error"; requestId?: string };
/** appends to the audit log (append-only in the database); before/after are redacted of anything secret */
export const logAudit = (db: DB | Tx, actor: string, action: string, target: string, ip = "", x: AuditExtra = {}) =>
  db.insert(audit).values({
    id: rid("au"), actor, action, target, ip,
    actorId: x.actorId ?? "", entity: x.entity ?? "", reason: (x.reason ?? "").slice(0, 500), result: x.result ?? "ok", requestId: x.requestId ?? "",
    before: x.before ? redact(x.before) : null, after: x.after ? redact(x.after) : null,
  });

/** field names never written to the audit log: passwords, keys, tokens, OTP/2FA secrets, VPN/VNC configs and credentials */
const SECRET_KEY = /pass|secret|token|hash|otp|twofa|key|cred|config|vnc|cookie|session|private|seed/i;
export function redact(o: Record<string, unknown>, depth = 0): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (SECRET_KEY.test(k)) out[k] = "[محرمانه]";
    else if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date)) out[k] = depth < 2 ? redact(v as Record<string, unknown>, depth + 1) : "…";
    else if (typeof v === "string") out[k] = v.slice(0, 300);
    else out[k] = v;
  }
  return out;
}
/** in-app notification; also goes to the user's Telegram/Bale/webhook channels (kind "service") */
export async function notify(db: DB | Tx, userId: string, icon: string, text: string) {
  await db.insert(notifications).values({ id: rid("n"), userId, icon, text });
  const { fanout } = await import("./channels");
  await fanout(db, userId, icon === "wallet" || icon === "receipt" ? "billing" : icon === "shield-check" || icon === "lock" ? "security" : "service", text);
}
export const addTask = (db: DB | Tx, serverId: string, action: string, status: "done" | "running" | "failed" = "done", progress = 100) =>
  db.insert(serverTasks).values({ id: rid("t"), serverId, action, status, progress });
