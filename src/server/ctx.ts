import "server-only";
import { randomBytes } from "node:crypto";
import { count } from "drizzle-orm";
import { headers } from "next/headers";
import type { z } from "zod";
import { can as roleCan, type Area, type Perm } from "@/lib/rbac";
import type { StaffRole } from "@/lib/types";
import { readAuth, type Auth } from "./auth";
import { getDb, type DB } from "./db/client";
import { kv } from "./db/schema";
import { demoMode } from "./demo";
import { seed, upgrade } from "./seed";
import { AppError } from "./util";

/** reqId: X-Request-Id from the proxy when present, otherwise generated; it ties audit rows to one request */
export type Ctx = { db: DB; auth: Auth | null; ip: string; device: string; reqId?: string };

let booted: Promise<void> | null = null;
/** first request on an empty database seeds it (demo data only in demo mode, ./demo.ts) */
export async function db(): Promise<DB> {
  const d = await getDb();
  booted ??= (async () => {
    const [{ n }] = await d.select({ n: count() }).from(kv);
    if (n === 0) {
      await seed(d, { demo: demoMode(), adminEmail: process.env.ADMIN_EMAIL, adminPassword: process.env.ADMIN_PASSWORD });
    }
    await upgrade(d);
  })().catch((e) => { booted = null; throw e; });
  await booted;
  return d;
}
export const resetBoot = () => { booted = null; };

const device = (ua: string) => {
  const b = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "مرورگر";
  const os = /iPhone|iPad/.test(ua) ? "iPhone" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return os ? b + "، " + os : b;
};

export async function context(): Promise<Ctx> {
  const h = await headers();
  const d = await db();
  // behind a reverse proxy set TRUST_PROXY=1 so the first X-Forwarded-For hop is the client
  const ip = (process.env.TRUST_PROXY === "1" ? h.get("x-forwarded-for")?.split(",")[0]?.trim() : h.get("x-real-ip")) || "";
  const reqId = (h.get("x-request-id") || "").replace(/[^\w.-]/g, "").slice(0, 64) || randomBytes(8).toString("hex");
  return { db: d, auth: await readAuth(d), ip, device: device(h.get("user-agent") || ""), reqId };
}

export function needUser(ctx: Ctx): Auth {
  if (!ctx.auth) throw new AppError("برای ادامه وارد حساب شوید.", 401);
  return ctx.auth;
}

export type { Area, Perm } from "@/lib/rbac";
/** does the role hold the permission (src/lib/rbac.ts)? An area alone means "<area>:manage" */
export const can = (role: StaffRole | null | undefined, p: Area | Perm) => roleCan(role, (p.includes(":") ? p : p + ":manage") as Perm);

/** the signed-in staff member, if they hold `perm`; refuses customers, impersonation targets and other roles alike.
    The refusal never says what the data is or whether it exists. */
export function needPerm(ctx: Ctx, perm: Perm | Area): Auth {
  const a = needUser(ctx);
  if (a.user.role !== "admin") throw new AppError("اجازه این کار را ندارید.", 403);
  if (!can(a.user.staffRole, perm)) throw new AppError("نقش شما اجازه این کار را ندارد.", 403);
  return a;
}
/** staff with "<area>:manage" (every mutation); reads use needPerm(ctx, "<area>:view") */
export const needStaff = (ctx: Ctx, area: Area): Auth => needPerm(ctx, area);
/** staff holding any of the permissions (the first one names the refusal) */
export function needAnyPerm(ctx: Ctx, perms: (Perm | Area)[]): Auth {
  for (const p of perms) if (hasPerm(ctx, p)) return ctx.auth!;
  return needPerm(ctx, perms[0]);
}
export const hasPerm = (ctx: Ctx, p: Perm | Area) => !!ctx.auth && ctx.auth.user.role === "admin" && can(ctx.auth.user.staffRole, p);
export const isStaff = (ctx: Ctx, area: Area) => hasPerm(ctx, area);

/** label for audit entries: the staff member, plus the customer while impersonating */
export const actor = (ctx: Ctx) => ctx.auth ? ctx.auth.user.name + (ctx.auth.uid !== ctx.auth.user.id ? " (به‌جای " + ctx.auth.uid + ")" : "") : "سیستم";

/** what a team member may do inside the owner's account (enforced for every RPC call) */
const MEMBER_SELF = ["team.switch", "team.leave", "team.accept", "account.readAll", "account.readOne"];
const TEAM_POLICY: Record<"admin" | "tech" | "billing", { groups: string[]; allow: string[]; deny: string[] }> = {
  admin: { groups: ["auth", "servers", "hosting", "domains", "billing", "tickets", "contact", "devops", "paas", "builder", "dbaas", "inquiry", "geo", "ai", "storage", "mail", "assistant", "advisor", "monitor", "watch", "dbquery"], allow: [...MEMBER_SELF, "account.addKey", "account.removeKey", "account.createToken", "account.revokeToken", "account.setNotif"], deny: [] },
  tech: { groups: ["auth", "servers", "hosting", "domains", "tickets", "contact", "devops", "paas", "builder", "dbaas", "inquiry", "geo", "ai", "storage", "mail", "assistant", "advisor", "monitor", "watch", "dbquery"], allow: [...MEMBER_SELF, "account.addKey", "account.removeKey"], deny: ["domains.renew", "hosting.renew", "domains.transferIn"] },
  billing: { groups: ["auth", "billing", "tickets", "contact", "assistant", "advisor", "monitor", "watch"], allow: [...MEMBER_SELF, "domains.renew", "hosting.renew", "domains.transferIn"], deny: [] },
};
export function teamAllows(role: "admin" | "tech" | "billing" | undefined, methodName: string) {
  if (!role) return true;
  const p = TEAM_POLICY[role];
  if (p.deny.includes(methodName)) return false;
  return p.allow.includes(methodName) || p.groups.includes(methodName.split(".")[0]);
}

export type Method<A extends z.ZodTypeAny = z.ZodTypeAny, R = unknown> = { args: A; run: (ctx: Ctx, args: z.infer<A>) => Promise<R> };
export const method = <A extends z.ZodTypeAny, R>(args: A, run: (ctx: Ctx, args: z.infer<A>) => Promise<R>): Method<A, R> => ({ args, run });
