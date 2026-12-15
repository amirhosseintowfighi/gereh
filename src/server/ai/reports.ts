/* Request logs and usage reports for the panel, plus the periodic housekeeping: log retention and the
   low-balance alert. */
import "server-only";
import { and, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { fa } from "@/lib/format";
import { faDate, faDateTime } from "@/lib/jalali";
import type { DB } from "../db/client";
import { aiBodies, aiKeys, aiProjects, aiSettings, aiUsage, kv, teamMembers, users } from "../db/schema";
import { notify } from "../util";
import { tehranStarts } from "./service";

export type LogFilter = { keyId?: string; model?: string; status?: string; projectId?: string; days: number; q?: string; offset?: number };

export async function aiLogs(db: DB, userId: string, f: LogFilter) {
  const since = new Date(Date.now() - f.days * 86400_000);
  const conds: (SQL | undefined)[] = [eq(aiUsage.userId, userId), gte(aiUsage.createdAt, since)];
  if (f.keyId) conds.push(f.keyId === "panel" ? isNull(aiUsage.keyId) : eq(aiUsage.keyId, f.keyId));
  if (f.model) conds.push(eq(aiUsage.model, f.model));
  if (f.status) conds.push(eq(aiUsage.status, f.status as "success"));
  if (f.projectId) conds.push(eq(aiUsage.projectId, f.projectId));
  if (f.q) conds.push(or(ilike(aiUsage.id, f.q.replace(/[%_\\]/g, "\\$&") + "%"), ilike(aiUsage.error, "%" + f.q.replace(/[%_\\]/g, "\\$&") + "%")));
  const where = and(...conds);
  const [rows, [{ n }]] = await Promise.all([
    db.select({ u: aiUsage, keyName: aiKeys.name, body: aiBodies.id }).from(aiUsage).leftJoin(aiKeys, eq(aiKeys.id, aiUsage.keyId)).leftJoin(aiBodies, eq(aiBodies.id, aiUsage.id))
      .where(where).orderBy(desc(aiUsage.createdAt)).limit(100).offset(Math.max(0, f.offset ?? 0)),
    db.select({ n: sql<number>`count(*)::int` }).from(aiUsage).where(where),
  ]);
  return {
    total: n,
    rows: rows.map(({ u, keyName, body }) => ({
      id: u.id, keyId: u.keyId ?? "", keyName: keyName ?? (u.keyId ? "—" : "پنل"), model: u.model, format: u.format, stream: u.stream, status: u.status,
      inTokens: u.inTokens, outTokens: u.outTokens, units: u.units, charged: u.charged, estimated: u.estimated, latencyMs: u.latencyMs, finish: u.finish, error: u.error,
      hasBody: !!body, at: faDateTime(u.createdAt), iso: u.createdAt.toISOString(),
    })),
  };
}

export async function aiLogBody(db: DB, userId: string, id: string) {
  const [b] = await db.select().from(aiBodies).where(and(eq(aiBodies.id, id), eq(aiBodies.userId, userId)));
  return b ? { request: b.request, response: b.response } : null;
}

export async function aiReport(db: DB, userId: string, days: number) {
  const { day } = tehranStarts();
  const since = new Date(day.getTime() - (days - 1) * 86400_000);
  const mine = and(eq(aiUsage.userId, userId), gte(aiUsage.createdAt, since));
  const agg = { count: sql<number>`count(*)::int`, spend: sql<number>`coalesce(sum(${aiUsage.charged}),0)::bigint`, inTokens: sql<number>`coalesce(sum(${aiUsage.inTokens}),0)::bigint`, outTokens: sql<number>`coalesce(sum(${aiUsage.outTokens}),0)::bigint`, errors: sql<number>`(count(*) filter (where ${aiUsage.status} = 'error'))::int` };
  const [daily, byModel, byKey, byProject] = await Promise.all([
    db.select({ day: sql<string>`to_char(${aiUsage.createdAt} at time zone 'Asia/Tehran', 'YYYY-MM-DD')`, ...agg }).from(aiUsage).where(mine).groupBy(sql`1`).orderBy(sql`1`),
    db.select({ model: aiUsage.model, ...agg }).from(aiUsage).where(mine).groupBy(aiUsage.model).orderBy(sql`3 desc`),
    db.select({ keyId: aiUsage.keyId, keyName: sql<string | null>`max(${aiKeys.name})`, ...agg }).from(aiUsage).leftJoin(aiKeys, eq(aiKeys.id, aiUsage.keyId)).where(mine).groupBy(aiUsage.keyId).orderBy(sql`4 desc`),
    db.select({ projectId: aiUsage.projectId, name: sql<string | null>`max(${aiProjects.name})`, ...agg }).from(aiUsage).leftJoin(aiProjects, eq(aiProjects.id, aiUsage.projectId)).where(mine).groupBy(aiUsage.projectId).orderBy(sql`4 desc`),
  ]);
  const num = <T extends { spend: number; inTokens: number; outTokens: number }>(r: T) => ({ ...r, spend: Number(r.spend), inTokens: Number(r.inTokens), outTokens: Number(r.outTokens) });
  return {
    days,
    daily: daily.map((d) => ({ ...num(d), label: faDate(new Date(d.day + "T12:00:00")) })),
    byModel: byModel.map(num),
    byKey: byKey.map((k) => ({ ...num(k), keyId: k.keyId ?? "", keyName: k.keyName ?? (k.keyId ? "کلید حذف‌شده" : "پنل") })),
    byProject: byProject.map((p) => ({ ...num(p), projectId: p.projectId ?? "", name: p.name ?? "بدون پروژه" })),
  };
}

/** deletes billed request logs (and stored bodies) older than each customer's retention; never this month's rows, which budgets still read */
export async function purgeAiLogs(db: DB) {
  const { month } = tehranStarts();
  const ret = sql`coalesce((select ${aiSettings.retentionDays} from ${aiSettings} where ${aiSettings.userId} = ${aiUsage.userId}), 30)`;
  await db.delete(aiUsage).where(and(eq(aiUsage.billed, true), lt(aiUsage.createdAt, month), sql`${aiUsage.createdAt} < now() - make_interval(days => ${ret})`));
  const retB = sql`coalesce((select ${aiSettings.retentionDays} from ${aiSettings} where ${aiSettings.userId} = ${aiBodies.userId}), 30)`;
  await db.delete(aiBodies).where(sql`${aiBodies.createdAt} < now() - make_interval(days => ${retB})`);
}

/** one notification when the wallet drops under the customer's AI threshold; re-armed once it is topped up */
export async function lowBalanceAlerts(db: DB) {
  const rows = await db.select({ userId: aiSettings.userId, threshold: aiSettings.lowBalance, alerted: aiSettings.lowAlertedAt, balance: users.balance })
    .from(aiSettings).innerJoin(users, eq(users.id, aiSettings.userId)).where(sql`${aiSettings.lowBalance} > 0`);
  for (const r of rows) {
    if (r.balance < r.threshold && !r.alerted) {
      await db.update(aiSettings).set({ lowAlertedAt: new Date() }).where(eq(aiSettings.userId, r.userId));
      await notify(db, r.userId, "wallet", "موجودی کیف پول (" + fa(r.balance) + " تومان) کمتر از حد هشدار API هوش مصنوعی (" + fa(r.threshold) + " تومان) است؛ برای قطع نشدن درخواست‌ها کیف پول را شارژ کنید.");
    } else if (r.balance >= r.threshold && r.alerted) {
      await db.update(aiSettings).set({ lowAlertedAt: null }).where(eq(aiSettings.userId, r.userId));
    }
  }
}

/* ---- spend caps: a heads-up at 80% and a notice at 100%, once per cap and period ---- */
type CapHit = { userId: string; scope: "key" | "project" | "member"; id: string; name: string; period: "d" | "m"; cap: number; spent: number; to?: string };
export const capLevel = (spent: number, cap: number) => (cap > 0 && spent >= cap ? 100 : cap > 0 && spent >= cap * 0.8 ? 80 : 0);

export async function capAlerts(db: DB) {
  const { day, month } = tehranStarts();
  const hits: CapHit[] = [];
  const sums = (col: typeof aiUsage.keyId | typeof aiUsage.projectId, ids: string[]) => ids.length ? db.select({ id: col, d: sql<number>`coalesce(sum(${aiUsage.charged}) filter (where ${aiUsage.createdAt} >= ${day.toISOString()}::timestamptz), 0)::bigint`, m: sql<number>`coalesce(sum(${aiUsage.charged}), 0)::bigint` })
    .from(aiUsage).where(and(inArray(col, ids), gte(aiUsage.createdAt, month))).groupBy(col) : Promise.resolve([]);

  const keys = await db.select().from(aiKeys).where(and(eq(aiKeys.status, "active"), or(gt(aiKeys.dailyCap, 0), gt(aiKeys.monthlyCap, 0))));
  const ks = new Map((await sums(aiUsage.keyId, keys.map((k) => k.id))).map((r) => [r.id, r]));
  for (const k of keys) {
    const r = ks.get(k.id);
    if (k.dailyCap) hits.push({ userId: k.userId, scope: "key", id: k.id, name: k.name, period: "d", cap: k.dailyCap, spent: Number(r?.d ?? 0) });
    if (k.monthlyCap) hits.push({ userId: k.userId, scope: "key", id: k.id, name: k.name, period: "m", cap: k.monthlyCap, spent: Number(r?.m ?? 0) });
  }
  const projects = await db.select().from(aiProjects).where(gt(aiProjects.monthlyLimit, 0));
  const ps = new Map((await sums(aiUsage.projectId, projects.map((p) => p.id))).map((r) => [r.id, r]));
  for (const p of projects) hits.push({ userId: p.userId, scope: "project", id: p.id, name: p.name, period: "m", cap: p.monthlyLimit, spent: Number(ps.get(p.id)?.m ?? 0) });

  // team members with a monthly AI limit: the member hears about it, and so does the owner
  const members = await db.select({ ownerId: teamMembers.ownerId, memberId: teamMembers.memberId, limit: teamMembers.aiMonthlyLimit, name: users.name }).from(teamMembers).innerJoin(users, eq(users.id, teamMembers.memberId)).where(gt(teamMembers.aiMonthlyLimit, 0));
  if (members.length) {
    const ms = await db.select({ owner: aiUsage.userId, member: aiUsage.memberId, m: sql<number>`coalesce(sum(${aiUsage.charged}), 0)::bigint` }).from(aiUsage)
      .where(and(isNotNull(aiUsage.memberId), gte(aiUsage.createdAt, month), inArray(aiUsage.userId, [...new Set(members.map((m) => m.ownerId))]))).groupBy(aiUsage.userId, aiUsage.memberId);
    const spentOf = new Map(ms.map((r) => [r.owner + ":" + r.member, Number(r.m)]));
    for (const m of members) hits.push({ userId: m.ownerId, to: m.memberId, scope: "member", id: m.ownerId + ":" + m.memberId, name: m.name, period: "m", cap: m.limit, spent: spentOf.get(m.ownerId + ":" + m.memberId) ?? 0 });
  }

  const due = hits.map((h) => ({ ...h, level: capLevel(h.spent, h.cap), key: "ai:cap:" + h.scope + ":" + h.id + ":" + h.period })).filter((h) => h.level);
  if (!due.length) return 0;
  const seen = new Map((await db.select().from(kv).where(inArray(kv.key, due.map((h) => h.key)))).map((r) => [r.key, r.value as { p: string; l: number }]));
  let sent = 0;
  for (const h of due) {
    const p = (h.period === "d" ? day : month).toISOString();
    const was = seen.get(h.key);
    if (was && was.p === p && was.l >= h.level) continue;
    await db.insert(kv).values({ key: h.key, value: { p, l: h.level } }).onConflictDoUpdate({ target: kv.key, set: { value: { p, l: h.level } } });
    const when = h.period === "d" ? "روزانه" : "ماهانه";
    const what = h.scope === "key" ? "کلید «" + h.name + "»" : h.scope === "project" ? "پروژه «" + h.name + "»" : "عضو تیم «" + h.name + "»";
    const text = h.level === 100
      ? "سقف هزینه " + when + " " + what + " در API هوش مصنوعی پر شد (" + fa(h.spent) + " از " + fa(h.cap) + " تومان)؛ درخواست‌های بعدی " + (h.period === "d" ? "تا فردا" : "تا ماه بعد") + " رد می‌شوند مگر سقف را بالا ببرید."
      : fa(Math.floor((h.spent / h.cap) * 100)) + "٪ از سقف هزینه " + when + " " + what + " در API هوش مصنوعی مصرف شده است (" + fa(h.spent) + " از " + fa(h.cap) + " تومان).";
    await notify(db, h.userId, "gauge", text);
    if (h.to) await notify(db, h.to, "gauge", h.level === 100 ? "سقف هزینه ماهانه هوش مصنوعی که صاحب حساب برای شما گذاشته پر شد؛ برای ادامه با او هماهنگ کنید." : "۸۰٪ از سقف هزینه ماهانه هوش مصنوعی شما در این تیم مصرف شده است.");
    sent++;
  }
  return sent;
}
