/* Operational jobs: usage sampling + alerts, nightly reconciliation, ticket SLA and auto-replies,
   and outbound notifications that respect each customer's preferences. */
import { pushSend } from "../account-extras";
import { fanout } from "../channels";
import "server-only";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import { activity, chats, devopsLeads, notifications, servers, ticketMessages, tickets, usageHourly, usageSamples, users, virtLog, vpsTraffic } from "../db/schema";
import { monthKey } from "../billing-extras";
import { purgeCredentials } from "../credentials";
import { sendEmail, sendSms } from "../messaging";
import { virt } from "../virt/driver";
import { relayoutBusy } from "../virt/layout";
import { confirmFromPoll, pendingPower, purgePower } from "../virt/power";
import { quotaOf } from "../virt/sync";
import { logActivity, rid } from "../util";
import { deleteKycFiles, kycOwners } from "../kyc";
import { getSettings } from "../state";
import { RETENTION } from "@/lib/retention";

const monthsAgo = (n: number, now = new Date()) => { const d = new Date(now); d.setMonth(d.getMonth() - n); return d; };

/** every 5 minutes: one batched status call per 50 VPSs. Samples are stored (and rolled up per hour for the
    long charts) only for VPSs the hypervisor reported usage for; the power state is corrected only from an
    explicit reading and never while a power action is still being confirmed (../virt/power.ts). A batch that
    fails is skipped, not the whole run. */
export async function collectUsage(db: DB) {
  const all = await db.select().from(servers).where(and(isNotNull(servers.vpsid), inArray(servers.status, ["running", "stopped"])));
  // nor while the VPS is being recreated for a new disk layout (../virt/relayout.ts)
  const busy = await relayoutBusy(db, all.map((s) => s.id));
  const list = all.filter((s) => !busy.has(s.id));
  const v = await virt();
  const pending = await pendingPower(db, list.map((s) => s.id));
  const now = new Date();
  const hour = new Date(Math.floor(now.getTime() / 3600_000) * 3600_000);
  for (let i = 0; i < list.length; i += 50) {
    const chunk = list.slice(i, i + 50);
    let live: Awaited<ReturnType<typeof v.status>>;
    try { live = await v.status(chunk.map((s) => s.vpsid!)); } catch (e) { console.error("[usage.collect] status call failed", e); continue; }
    const byVps = new Map(live.map((l) => [l.vpsid, l]));
    const rows = chunk.flatMap((s) => {
      const l = byVps.get(s.vpsid!);
      return l && l.usage !== false ? [{ serverId: s.id, cpu: l.cpu, ram: l.ram, disk: l.disk, netIn: l.netIn, netOut: l.netOut, ioRead: l.ioRead ?? 0, ioWrite: l.ioWrite ?? 0, bwUsed: l.bwUsed, createdAt: now }] : [];
    });
    if (rows.length) {
      await db.insert(usageSamples).values(rows);
      // running hourly average: avg' = (avg * n + x) / (n + 1)
      const avg = (col: string) => sql.raw(`("usage_hourly"."${col}" * "usage_hourly"."n" + excluded."${col}") / ("usage_hourly"."n" + 1)`);
      await db.insert(usageHourly).values(rows.map((r) => ({ serverId: r.serverId, hour, cpu: r.cpu, ram: r.ram, disk: r.disk, netIn: r.netIn, netOut: r.netOut, ioRead: r.ioRead, ioWrite: r.ioWrite, n: 1 })))
        .onConflictDoUpdate({ target: [usageHourly.serverId, usageHourly.hour], set: { cpu: avg("cpu"), ram: avg("ram"), disk: avg("disk"), netIn: avg("net_in"), netOut: avg("net_out"), ioRead: avg("io_read"), ioWrite: avg("io_write"), n: sql`${usageHourly.n} + 1` } });
    }
    for (const s of chunk) {
      const l = byVps.get(s.vpsid!);
      if (!l || l.noPower || l.status === "suspended") continue;
      const p = pending.get(s.id);
      if (p) { await confirmFromPoll(db, s, l.status, p); continue; }
      if (l.status !== s.status) await db.update(servers).set({ status: l.status }).where(eq(servers.id, s.id));
    }
  }
  await db.delete(usageSamples).where(lt(usageSamples.createdAt, new Date(Date.now() - 8 * 86400_000)));
  await db.delete(usageHourly).where(lt(usageHourly.hour, new Date(Date.now() - 400 * 86400_000)));
}

/** after each collection: CPU above the customer's threshold for 15 min, or bandwidth past the threshold % */
export async function usageAlerts(db: DB) {
  const watched = await db.select().from(servers).where(sql`(${servers.alerts}->>'cpu')::int > 0 or (${servers.alerts}->>'bw')::int > 0`);
  for (const s of watched) {
    const recent = await db.select().from(usageSamples).where(and(eq(usageSamples.serverId, s.id), gte(usageSamples.createdAt, new Date(Date.now() - 15 * 60_000)))).orderBy(desc(usageSamples.createdAt));
    if (!recent.length) continue;
    const today = new Date().toISOString().slice(0, 10);
    const already = async (kind: string) => (await db.select({ id: notifications.id }).from(notifications).where(eq(notifications.id, "al-" + s.id + "-" + kind + "-" + today))).length > 0;
    if (s.alerts.cpu > 0 && recent.length >= 3 && recent.every((r) => r.cpu >= s.alerts.cpu) && !(await already("cpu"))) {
      await db.insert(notifications).values({ id: "al-" + s.id + "-cpu-" + today, userId: s.userId, icon: "cpu", text: "مصرف CPU سرور " + s.name + " بیش از " + s.alerts.cpu.toLocaleString("fa-IR") + "٪ است" });
      await notifySend(db, { userId: s.userId, kind: "service", subject: "هشدار CPU سرور " + s.name, text: "مصرف CPU سرور " + s.name + " در ۱۵ دقیقه اخیر بالای " + s.alerts.cpu + "٪ بوده است." });
    }
    // the synced quota: Virtualizor's limit (plan traffic + this month's packs)
    const [tr] = await db.select().from(vpsTraffic).where(and(eq(vpsTraffic.serverId, s.id), eq(vpsTraffic.month, monthKey())));
    const quota = quotaOf(s.bwLimit, tr?.extraGb ?? 0);
    const bwPct = quota ? (recent[0].bwUsed / quota) * 100 : 0;
    if (s.alerts.bw > 0 && bwPct >= s.alerts.bw && !(await already("bw"))) {
      await db.insert(notifications).values({ id: "al-" + s.id + "-bw-" + today, userId: s.userId, icon: "activity", text: "ترافیک ماهانه " + s.name + " به " + Math.round(bwPct).toLocaleString("fa-IR") + "٪ سهمیه رسید" });
      await notifySend(db, { userId: s.userId, kind: "service", subject: "هشدار ترافیک " + s.name, text: "ترافیک ماهانه سرور " + s.name + " به " + Math.round(bwPct) + "٪ سهمیه رسیده است." });
    }
  }
}

/** nightly: VPSs that exist on one side only */
export async function reconcile(db: DB) {
  const ours = await db.select({ vpsid: servers.vpsid }).from(servers).where(isNotNull(servers.vpsid));
  const v = await virt();
  let answered = 0;
  for (let i = 0; i < ours.length; i += 50) answered += (await v.status(ours.slice(i, i + 50).map((s) => s.vpsid!)).catch(() => [])).length;
  // a VPS left out of the status answer is unanswered (it used to be counted as a stopped VPS)
  const missing = ours.length - answered;
  await purgePower(db);
  await db.insert(virtLog).values({ id: rid("vl"), kind: "تطبیق شبانه", result: missing ? "warn" : "ok", detail: ours.length.toLocaleString("fa-IR") + " VPS بررسی شد" + (missing ? "، " + missing.toLocaleString("fa-IR") + " مورد بدون پاسخ" : "") });
}

/** first-response targets in minutes, by ticket priority */
export const SLA_MIN: Record<string, number> = { high: 60, normal: 240, low: 1440 };
export const AUTO_REPLY_NAME = "پاسخ خودکار گره";
const inBusinessHours = (d = new Date()) => {
  const h = (d.getUTCHours() * 60 + d.getUTCMinutes() + 210) / 60 % 24; // Tehran UTC+3:30
  const day = new Date(d.getTime() + 3.5 * 3600_000).getUTCDay(); // 5 = Friday
  return day !== 5 && h >= 8 && h < 20;
};

/** on creation: instant acknowledgement; periodically: SLA breaches are escalated to the owner */
export async function ticketSla(db: DB, payload: { ticketId?: string; kind?: string }) {
  if (payload.kind === "auto-reply" && payload.ticketId) {
    const [t] = await db.select().from(tickets).where(eq(tickets.id, payload.ticketId));
    if (!t) return;
    const eta = SLA_MIN[t.priority] ?? 240;
    await db.insert(ticketMessages).values({ ticketId: t.id, from: "staff", name: AUTO_REPLY_NAME, text: "تیکت شما با شماره " + t.id + " ثبت شد." + (inBusinessHours() ? "" : " اکنون خارج از ساعت کاری است؛ موارد فوری فنی همچنان رسیدگی می‌شوند.") + " زمان هدف اولین پاسخ برای این اولویت: " + (eta >= 60 ? (eta / 60).toLocaleString("fa-IR") + " ساعت" : eta.toLocaleString("fa-IR") + " دقیقه") + "." });
    return;
  }
  const open = await db.select().from(tickets).where(and(inArray(tickets.status, ["open", "customer-reply"]), isNull(tickets.firstResponseAt)));
  const owners = await db.select().from(users).where(and(eq(users.role, "admin"), eq(users.staffRole, "owner")));
  for (const t of open) {
    const limit = (SLA_MIN[t.priority] ?? 240) * 60_000;
    if (Date.now() - t.createdAt.getTime() < limit) continue;
    const key = "sla-" + t.id;
    if ((await db.select({ id: notifications.id }).from(notifications).where(eq(notifications.id, key + "-" + (owners[0]?.id ?? "")))).length) continue;
    for (const o of owners) await db.insert(notifications).values({ id: key + "-" + o.id, userId: o.id, icon: "clock", text: "تیکت " + t.id + " از زمان هدف پاسخ گذشته است" }).onConflictDoNothing();
  }
}

type NotifyPayload = { userId?: string; to?: string; kind?: "billing" | "service" | "security" | "news"; subject: string; text: string; secret?: boolean };
/** honours notif prefs (kind_email / kind_sms); "secret" mails (credentials) always go by email only */
export async function notifySend(db: DB, p: NotifyPayload) {
  if (p.to) return sendEmail(p.to, p.subject, p.text);
  if (!p.userId) return;
  const [u] = await db.select().from(users).where(eq(users.id, p.userId));
  if (!u) return;
  const prefs = u.notifPrefs || {};
  const kind = p.kind ?? "service";
  if (p.secret || prefs[kind + "_email"] !== false) await sendEmail(u.email, p.subject, p.text);
  if (!p.secret && prefs[kind + "_sms"] && u.phone) await sendSms(u.phone, p.subject + "\n" + p.text.slice(0, 250));
  if (!p.secret) await fanout(db, u.id, kind, p.subject, p.text);
  if (!p.secret && prefs[kind + "_push"]) await pushSend(db, u.id, p.subject);
}

/** identity documents older than the period the owner set (admin › settings; 0 = keep), except of customers waiting for review */
export async function purgeKyc(db: DB, now = new Date()) {
  const months = (await getSettings(db)).kycRetentionMonths;
  if (!(months > 0)) return;
  const before = monthsAgo(months, now);
  for (const uid of await kycOwners()) {
    const [u] = await db.select({ kyc: users.kyc }).from(users).where(eq(users.id, uid));
    if (u?.kyc === "pending") continue;
    const n = await deleteKycFiles(uid, before);
    if (n && u) await logActivity(db, uid, "trash-2", n.toLocaleString("fa-IR") + " مدرک هویتی پس از پایان مدت نگهداری حذف شد");
  }
}

/** daily; the periods are in src/lib/retention.ts, which the privacy policy quotes */
export const purgeOld = async (db: DB) => {
  await purgeCredentials(db);
  await db.delete(activity).where(lt(activity.createdAt, new Date(Date.now() - RETENTION.activityDays * 86400_000)));
  await db.delete(notifications).where(and(eq(notifications.read, true), lt(notifications.createdAt, new Date(Date.now() - RETENTION.notificationDays * 86400_000))));
  await db.delete(chats).where(and(eq(chats.status, "closed"), lt(chats.lastAt, new Date(Date.now() - RETENTION.chatDays * 86400_000))));
  await db.delete(devopsLeads).where(and(ne(devopsLeads.status, "won"), lt(devopsLeads.updatedAt, monthsAgo(RETENTION.devopsLeadMonths))));
  await purgeKyc(db);
};
