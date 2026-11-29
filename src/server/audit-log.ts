/* Reading the audit log: server-side filters and paging for Admin › گزارش فعالیت, and one customer's history
   (actions on their account, servers, hosting, domains and invoices) for the customer 360 view. */
import "server-only";
import { and, count, desc, eq, gte, ilike, inArray, lt, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import { toEnDigits } from "@/lib/format";
import { faDateTime, parseJalali } from "@/lib/jalali";
import type { DB } from "./db/client";
import * as t from "./db/schema";
import { fail } from "./util";

export const auditFilter = z.object({
  q: z.string().max(80).optional(), actorId: z.string().max(40).optional(), entity: z.string().max(20).optional(), target: z.string().max(60).optional(),
  result: z.enum(["ok", "noop", "error"]).optional(),
  /** Jalali dates, e.g. 1405/09/01 (whole days, Asia/Tehran) */
  from: z.string().max(10).optional(), to: z.string().max(10).optional(),
  offset: z.number().int().min(0).max(1_000_000).optional(), limit: z.number().int().min(1).max(100).optional(),
}).strict();
export type AuditFilter = z.infer<typeof auditFilter>;

export type AuditRow = { id: string; at: string; actor: string; actorId: string; action: string; entity: string; target: string; reason: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; result: string; ip: string; requestId: string };
const view = (a: typeof t.audit.$inferSelect): AuditRow => ({ id: a.id, at: faDateTime(a.createdAt), actor: a.actor, actorId: a.actorId, action: a.action, entity: a.entity, target: a.target, reason: a.reason, before: a.before ?? null, after: a.after ?? null, result: a.result, ip: a.ip, requestId: a.requestId });

export async function auditPage(db: DB, f: AuditFilter) {
  const w: SQL[] = [];
  if (f.q?.trim()) { const p = "%" + toEnDigits(f.q.trim()).replace(/[%_\\]/g, "\\$&") + "%"; w.push(or(ilike(t.audit.action, p), ilike(t.audit.target, p), ilike(t.audit.actor, p), ilike(t.audit.reason, p))!); }
  if (f.actorId) w.push(eq(t.audit.actorId, f.actorId));
  if (f.entity) w.push(eq(t.audit.entity, f.entity));
  if (f.target) w.push(eq(t.audit.target, f.target));
  if (f.result) w.push(eq(t.audit.result, f.result));
  const from = f.from ? parseJalali(toEnDigits(f.from)) : null, to = f.to ? parseJalali(toEnDigits(f.to)) : null;
  if ((f.from && !from) || (f.to && !to)) fail("تاریخ باید به شکل ۱۴۰۵/۰۹/۰۱ باشد.");
  if (from) w.push(gte(t.audit.createdAt, from));
  if (to) w.push(lt(t.audit.createdAt, new Date(to.getTime() + 86_400_000)));
  const where = w.length ? and(...w) : undefined;
  const limit = f.limit ?? 25, offset = f.offset ?? 0;
  const [[{ n }], rows, actors] = await Promise.all([
    db.select({ n: count() }).from(t.audit).where(where),
    db.select().from(t.audit).where(where).orderBy(desc(t.audit.createdAt), desc(t.audit.id)).limit(limit).offset(offset),
    db.selectDistinct({ id: t.audit.actorId, name: t.audit.actor }).from(t.audit).limit(200),
  ]);
  return { total: n, offset, limit, rows: rows.map(view), actors: actors.filter((a) => a.id).map((a) => ({ id: a.id, name: a.name.replace(/ \(به‌جای .*\)$/, "") })).filter((a, i, all) => all.findIndex((x) => x.id === a.id) === i) };
}

/** audit rows whose target is the customer or one of their services/invoices */
export async function userAuditHistory(db: DB, uid: string, offset = 0, limit = 20) {
  const [srv, hst, dom, inv] = await Promise.all([
    db.select({ id: t.servers.id }).from(t.servers).where(eq(t.servers.userId, uid)),
    db.select({ id: t.hosting.id }).from(t.hosting).where(eq(t.hosting.userId, uid)),
    db.select({ id: t.domains.id }).from(t.domains).where(eq(t.domains.userId, uid)),
    db.select({ id: t.invoices.id }).from(t.invoices).where(eq(t.invoices.userId, uid)),
  ]);
  const ids = [uid, ...srv, ...hst, ...dom, ...inv].map((x) => (typeof x === "string" ? x : x.id));
  const where = inArray(t.audit.target, ids);
  const [[{ n }], rows] = await Promise.all([
    db.select({ n: count() }).from(t.audit).where(where),
    db.select().from(t.audit).where(where).orderBy(desc(t.audit.createdAt), desc(t.audit.id)).limit(limit).offset(offset),
  ]);
  return { total: n, offset, limit, rows: rows.map(view) };
}
