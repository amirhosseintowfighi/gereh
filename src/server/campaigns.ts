/* Campaigns: a message to a group of customers (segments in src/lib/campaigns.ts) by panel notification, email, SMS
   and Telegram/Bale; an optional discount code; and a tracked link /c/<slug> whose clicks, sign-ups and orders are
   counted. Sending runs in the worker in batches of BATCH customers (job "campaign.send"), resumable and idempotent:
   one campaign_recipients row per customer, written before anything is sent to them.
   The customer's own notification settings are kept: news and offers follow «اخبار و پیشنهادها», alerts follow
   «سرویس‌ها»; a channel switched off there is skipped (counted as opted out). Every news/offer email carries an
   unsubscribe link (/unsub/<token>). */
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, count, countDistinct, eq, gt, inArray, isNotNull, like, lt, sql, type SQL } from "drizzle-orm";
import { cookies } from "next/headers";
import { fillTemplate, type AudiencePreview, type AutoAlerts, AUTO_DEFAULT, type Channel, type CampaignResult } from "@/lib/campaigns";
import { fa, toman } from "@/lib/format";
import { SITE_URL } from "@/lib/seo";
import type { DB, Tx } from "./db/client";
import { campaignClicks, campaignRecipients, campaigns, coupons, domains, geoZones, hosting, invoices, kv, notifications, notifyChannels, servers, users, type CampaignAudience } from "./db/schema";
import { enqueue } from "./jobs";
import { sendEmail, sendSms } from "./messaging";
import { rid } from "./util";

export const BATCH = 100;
export const CMP_COOKIE = "gereh_cmp";
export const VISITOR_COOKIE = "gereh_vid";
export const COUPON_COOKIE = "gereh_coupon";

/* ---------- audiences ---------- */
const uid = sql`"users"."id"`;
const SERVICE_SQL: Record<string, SQL> = {
  vps: sql`select 1 from servers x where x.user_id = ${uid} and x.status not in ('missing','failed')`,
  hosting: sql`select 1 from hosting x where x.user_id = ${uid} and x.status <> 'terminated'`,
  domain: sql`select 1 from domains x where x.user_id = ${uid} and x.status = 'active'`,
  paas: sql`select 1 from paas_apps x where x.user_id = ${uid} and x.status <> 'failed' union all select 1 from paas_dbs y where y.user_id = ${uid} and y.status <> 'failed'`,
  storage: sql`select 1 from storage_buckets x where x.user_id = ${uid}`,
  mail: sql`select 1 from mail_domains x where x.user_id = ${uid} and x.status <> 'pending'`,
  geo: sql`select 1 from geo_zones x where x.user_id = ${uid} and x.status <> 'pending'`,
  ai: sql`select 1 from ai_keys x where x.user_id = ${uid} and x.status = 'active'`,
};
const anyService = sql.join(Object.values(SERVICE_SQL).map((q) => sql`exists (${q})`), sql` or `);
const paidInvoice = (since?: Date) => sql`exists (select 1 from invoices i where i.user_id = ${uid} and i.status = 'paid'${since ? sql` and i.paid_at >= ${since}` : sql``})`;
const daysAgo = (d: number) => new Date(Date.now() - d * 86400_000);
const daysAhead = (d: number) => new Date(Date.now() + d * 86400_000);

/** the customers a campaign goes to: never staff, never suspended accounts */
export function audienceWhere(a: CampaignAudience): SQL {
  const base = and(eq(users.role, "user"), sql`${users.status} <> 'suspended'`)!;
  const days = Math.max(1, Math.min(3650, Math.round(a.days ?? 30)));
  const now = new Date();
  const seg: SQL | undefined = (() => {
    switch (a.segment) {
      case "active": return sql`(${anyService})`;
      case "inactive": return sql`not (${anyService})`;
      case "new": return sql`${users.createdAt} >= ${daysAgo(days)}`;
      case "old": return sql`${users.createdAt} < ${daysAgo(days)}`;
      case "expiring": {
        const end = daysAhead(days);
        return sql`(exists (select 1 from servers x where x.user_id = ${uid} and x.billing = 'monthly' and x.paid_until between ${now} and ${end})
          or exists (select 1 from hosting x where x.user_id = ${uid} and x.status = 'active' and x.expires_at between ${now} and ${end})
          or exists (select 1 from domains x where x.user_id = ${uid} and x.status = 'active' and x.expires_at between ${now} and ${end})
          or exists (select 1 from geo_zones x where x.user_id = ${uid} and x.status = 'active' and x.paid_until between ${now} and ${end}))`;
      }
      case "expired": return sql`(exists (select 1 from servers x where x.user_id = ${uid} and x.status = 'suspended')
          or exists (select 1 from hosting x where x.user_id = ${uid} and (x.status = 'suspended' or x.expires_at < ${now}))
          or exists (select 1 from domains x where x.user_id = ${uid} and x.status = 'expired')
          or exists (select 1 from paas_apps x where x.user_id = ${uid} and x.status = 'suspended')
          or exists (select 1 from storage_buckets x where x.user_id = ${uid} and x.status = 'suspended')
          or exists (select 1 from geo_zones x where x.user_id = ${uid} and x.status = 'suspended'))`;
      case "lowBalance": return sql`(${anyService}) and ${users.balance} < ${Math.max(0, Math.round(a.amount ?? 0))}`;
      case "unpaid": return sql`exists (select 1 from invoices i where i.user_id = ${uid} and i.status in ('unpaid','overdue'))`;
      case "buyers": return paidInvoice();
      case "neverBought": return sql`not ${paidInvoice()}`;
      case "dormant": return sql`${paidInvoice()} and not ${paidInvoice(daysAgo(days))}`;
      case "service": return sql`exists (${SERVICE_SQL[a.service ?? ""] ?? SERVICE_SQL.vps})`;
      case "users": {
        const list = (a.users ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean).slice(0, 5000);
        if (!list.length) return sql`false`;
        return sql`(lower(${users.email}) in ${list} or ${users.phone} in ${list} or ${users.id} in ${list})`;
      }
      default: return undefined;
    }
  })();
  return seg ? and(base, seg)! : base;
}

/** which notification setting a campaign kind follows */
export const prefKind = (kind: string) => (kind === "alert" ? "service" : "news");
const prefOff = (k: string, ch: string) => sql`(${users.notifPrefs} ->> ${k + "_" + ch}) = 'false'`;
const hasBot = sql`exists (select 1 from notify_channels c where c.user_id = ${uid} and c.active and c.kind in ('telegram','bale'))`;

export async function previewAudience(db: DB, a: CampaignAudience, kind: string): Promise<AudiencePreview> {
  const k = prefKind(kind);
  const where = audienceWhere(a);
  const [r] = await db.select({
    total: count(),
    emailOff: sql<number>`count(*) filter (where ${prefOff(k, "email")})`,
    smsAll: sql<number>`count(*) filter (where ${users.phone} <> '')`,
    smsOff: sql<number>`count(*) filter (where ${users.phone} <> '' and ${prefOff(k, "sms")})`,
    botAll: sql<number>`count(*) filter (where ${hasBot})`,
    botOff: sql<number>`count(*) filter (where ${hasBot} and ${prefOff(k, "telegram")})`,
  }).from(users).where(where);
  const sample = await db.select({ name: users.name }).from(users).where(where).orderBy(asc(users.createdAt)).limit(5);
  const n = (x: unknown) => Number(x) || 0;
  return {
    total: n(r.total),
    reach: { inapp: n(r.total), email: n(r.total) - n(r.emailOff), sms: n(r.smsAll) - n(r.smsOff), bot: n(r.botAll) - n(r.botOff) },
    optedOut: { inapp: 0, email: n(r.emailOff), sms: n(r.smsOff), bot: n(r.botOff) },
    sample: sample.map((s) => s.name),
  };
}

/* ---------- delivery ---------- */
type Person = { id: string; name: string; email: string; phone: string; balance: number; notifPrefs: Record<string, boolean> };
export type Message = { subject: string; body: string; sms: string; icon: string; vars?: Record<string, string>; unsubscribe?: string };

/** sends one message to one person on the channels they have not switched off; returns what went and what was skipped */
export async function deliver(db: DB, p: Person, channels: Channel[], kind: "news" | "service" | "billing", m: Message) {
  const off = (ch: string) => p.notifPrefs?.[kind + "_" + ch] === false;
  const vars = { name: p.name, balance: toman(p.balance), ...m.vars };
  const subject = fillTemplate(m.subject, vars), body = fillTemplate(m.body, vars), sms = fillTemplate(m.sms || m.subject, vars);
  const sent: Channel[] = [], skipped: Channel[] = [], errors: string[] = [];
  for (const ch of channels) {
    try {
      if (ch === "inapp") {
        await db.insert(notifications).values({ id: rid("n"), userId: p.id, icon: m.icon, text: (subject + (body ? " — " + body.replace(/\s+/g, " ") : "")).slice(0, 400) });
      } else if (ch === "email") {
        if (off("email")) { skipped.push(ch); continue; }
        await sendEmail(p.email, subject, body + (m.unsubscribe ? "\n\n—\nلغو دریافت خبرها و پیشنهادهای گره: " + m.unsubscribe : ""));
      } else if (ch === "sms") {
        if (!p.phone || off("sms")) { skipped.push(ch); continue; }
        await sendSms(p.phone, sms.slice(0, 600));
      } else if (ch === "bot") {
        const chats = await db.select({ id: notifyChannels.id }).from(notifyChannels).where(and(eq(notifyChannels.userId, p.id), eq(notifyChannels.active, true), inArray(notifyChannels.kind, ["telegram", "bale"])));
        if (!chats.length || off("telegram")) { skipped.push(ch); continue; }
        // queued per chat with retries (channels.ts channelSend)
        for (const c of chats) await enqueue(db, "notify.channel", { channelId: c.id, kind, subject, text: body, attempt: 1 });
      }
      sent.push(ch);
    } catch (e) {
      errors.push(ch + ": " + (e as Error).message.slice(0, 120));
    }
  }
  return { sent, skipped, error: errors.join(" · ") };
}

const KIND_ICON: Record<string, string> = { news: "megaphone", offer: "badge-percent", alert: "triangle-alert", link: "link" };
export const campaignLink = (slug: string | null, token?: string) => (slug ? SITE_URL + "/c/" + slug + (token ? "?r=" + token : "") : "");
export const couponText = (c: { type: string; value: number }) => (c.type === "percent" ? fa(c.value) + "٪" : toman(c.value));

/** worker "campaign.send": the next batch; queues itself again until the audience is done */
export async function sendBatch(db: DB, id: string, at?: number) {
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, id));
  if (!c || !["scheduled", "sending"].includes(c.status)) return;
  // a rescheduled campaign leaves its old job behind: that one finds a different time and stops
  if (c.status === "scheduled" && at && c.scheduledAt && c.scheduledAt.getTime() !== at) return;
  if (c.status === "scheduled") await db.update(campaigns).set({ status: "sending", startedAt: new Date() }).where(eq(campaigns.id, id));
  const [cp] = c.couponId ? await db.select().from(coupons).where(eq(coupons.id, c.couponId)) : [];
  const rows = await db.select({ id: users.id, name: users.name, email: users.email, phone: users.phone, balance: users.balance, notifPrefs: users.notifPrefs })
    .from(users).where(and(audienceWhere(c.audience), c.cursor ? gt(users.id, c.cursor) : undefined)).orderBy(asc(users.id)).limit(BATCH);
  const stats = { ...c.stats };
  const kind = prefKind(c.kind) as "news" | "service";
  for (const p of rows) {
    const token = randomBytes(9).toString("base64url");
    // the row first: a batch that is retried after a crash never messages the same person twice
    const [claimed] = await db.insert(campaignRecipients).values({ campaignId: c.id, userId: p.id, token }).onConflictDoNothing().returning();
    if (!claimed) continue;
    const r = await deliver(db, p, c.channels as Channel[], kind, {
      subject: c.subject, body: c.body, sms: c.smsText, icon: KIND_ICON[c.kind] ?? "megaphone",
      vars: { code: cp?.code ?? "", discount: cp ? couponText(cp) : "", link: campaignLink(c.slug, token) || SITE_URL },
      unsubscribe: kind === "news" ? SITE_URL + "/unsub/" + token : undefined,
    });
    await db.update(campaignRecipients).set({ channels: r.sent, error: r.error }).where(and(eq(campaignRecipients.campaignId, c.id), eq(campaignRecipients.userId, p.id)));
    stats.recipients++;
    for (const ch of r.sent) stats[ch]++;
    if (r.skipped.length) stats.optedOut++;
    if (r.error) stats.failed++;
  }
  const last = rows.at(-1)?.id ?? c.cursor;
  const done = rows.length < BATCH;
  await db.update(campaigns).set({ stats, cursor: last, ...(done ? { status: "sent", finishedAt: new Date() } : {}) }).where(eq(campaigns.id, id));
  if (!done) await enqueue(db, "campaign.send", { id }, { dedupe: "cmp:" + id + ":" + last });
}

/** queues the campaign now or at its scheduled time */
export async function startCampaign(db: DB | Tx, id: string, at: Date | null) {
  const when = at ?? new Date();
  await db.update(campaigns).set({ status: "scheduled", scheduledAt: when, cursor: "" }).where(eq(campaigns.id, id));
  await enqueue(db, "campaign.send", { id, at: when.getTime() }, { runAt: when, dedupe: "cmp:" + id + ":start:" + when.getTime() });
}

/* ---------- the tracked link ---------- */
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** /c/<slug>: counts the click (and the recipient's, with ?r=), remembers the campaign for sign-up and checkout,
    and returns where to go. A cancelled campaign's link still lands on its page but counts nothing. */
export async function openLink(db: DB, slug: string, token: string, visitor: string, userId: string | null) {
  const [c] = await db.select().from(campaigns).where(eq(campaigns.slug, slug.toLowerCase()));
  if (!c) return null;
  const [cp] = c.couponId ? await db.select().from(coupons).where(and(eq(coupons.id, c.couponId), eq(coupons.active, true))) : [];
  if (c.status === "cancelled") return { target: c.target, campaignId: "", coupon: "" };
  await db.insert(campaignClicks).values({ campaignId: c.id, visitor: sha(visitor), userId });
  if (token) await db.update(campaignRecipients).set({ clickedAt: new Date() }).where(and(eq(campaignRecipients.token, token), eq(campaignRecipients.campaignId, c.id), sql`${campaignRecipients.clickedAt} is null`));
  return { target: c.target, campaignId: c.id, coupon: cp && (!cp.expiresAt || cp.expiresAt > new Date()) ? cp.code : "" };
}

/** the campaign remembered for this browser (its link was opened in the last 30 days) */
export async function cookieCampaign(db: DB | Tx): Promise<string | null> {
  let v = "";
  try { v = (await cookies()).get(CMP_COOKIE)?.value ?? ""; } catch { return null; }
  if (!/^cmp-[\w]{4,20}$/.test(v)) return null;
  const [c] = await db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.id, v));
  return c?.id ?? null;
}
/** an order's campaign: the one whose discount code it used, else the one whose link the buyer came from */
export async function orderCampaign(db: DB | Tx, couponId: string | null) {
  if (couponId) {
    const [c] = await db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.couponId, couponId)).limit(1);
    if (c) return c.id;
  }
  return cookieCampaign(db);
}

/** /unsub/<token>: switches off news and offers (email, SMS, bots) for the recipient */
export async function unsubscribe(db: DB, token: string) {
  const [r] = await db.select({ userId: campaignRecipients.userId }).from(campaignRecipients).where(eq(campaignRecipients.token, token));
  if (!r) return false;
  await db.update(users).set({ notifPrefs: sql`${users.notifPrefs} || ${JSON.stringify({ news_email: false, news_sms: false, news_telegram: false })}::jsonb` }).where(eq(users.id, r.userId));
  return true;
}

/* ---------- results ---------- */
const net = sql<number>`coalesce((select sum(ii.amount) from invoice_items ii where ii.invoice_id = ${invoices.id}), 0)`;
export async function campaignResult(db: DB, id: string): Promise<CampaignResult> {
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, id));
  if (!c) throw new Error("not found");
  const [[clk], [rc], [su], [ord], [infl], [cp], days] = await Promise.all([
    db.select({ clicks: count(), visitors: countDistinct(campaignClicks.visitor) }).from(campaignClicks).where(eq(campaignClicks.campaignId, id)),
    db.select({ n: count() }).from(campaignRecipients).where(and(eq(campaignRecipients.campaignId, id), isNotNull(campaignRecipients.clickedAt))),
    db.select({ n: count() }).from(users).where(eq(users.campaignId, id)),
    db.select({ orders: count(), paid: sql<number>`count(*) filter (where ${invoices.status} = 'paid')`, revenue: sql<number>`coalesce(sum(${net}) filter (where ${invoices.status} = 'paid'), 0)` })
      .from(invoices).where(and(eq(invoices.campaignId, id), sql`${invoices.status} <> 'cancelled'`)),
    db.select({ orders: count(), revenue: sql<number>`coalesce(sum(${net}), 0)` }).from(invoices)
      .innerJoin(campaignRecipients, and(eq(campaignRecipients.userId, invoices.userId), eq(campaignRecipients.campaignId, id)))
      .where(and(eq(invoices.status, "paid"), sql`${invoices.paidAt} >= ${campaignRecipients.sentAt}`, sql`${invoices.paidAt} < ${campaignRecipients.sentAt} + make_interval(days => ${c.attributionDays})`,
        sql`${invoices.campaignId} is distinct from ${id}`)),
    c.couponId ? db.select({ used: coupons.used }).from(coupons).where(eq(coupons.id, c.couponId)) : Promise.resolve([{ used: 0 }]),
    db.execute(sql`with d as (select generate_series(current_date - 29, current_date, interval '1 day')::date as day)
      select to_char(d.day, 'YYYY-MM-DD') as day,
        (select count(*) from campaign_clicks k where k.campaign_id = ${id} and k.at::date = d.day) as clicks,
        (select coalesce(sum((select sum(ii.amount) from invoice_items ii where ii.invoice_id = i.id)), 0) from invoices i where i.campaign_id = ${id} and i.status = 'paid' and i.paid_at::date = d.day) as revenue
      from d order by d.day`),
  ]);
  const n = (x: unknown) => Number(x) || 0;
  const dayRows = ((days as unknown as { rows?: unknown[] }).rows ?? (days as unknown as unknown[])) as { day: string; clicks: unknown; revenue: unknown }[];
  return {
    clicks: n(clk?.clicks), visitors: n(clk?.visitors), recipientsClicked: n(rc?.n), signups: n(su?.n),
    orders: n(ord?.orders), paidOrders: n(ord?.paid), revenue: n(ord?.revenue),
    influencedOrders: n(infl?.orders), influencedRevenue: n(infl?.revenue),
    couponUses: n(cp?.used),
    daily: dayRows.map((d) => ({ day: d.day, clicks: n(d.clicks), revenue: n(d.revenue) })),
  };
}

/* ---------- automatic alerts (job "campaign.alerts", hourly) ---------- */
export async function getAutoAlerts(db: DB | Tx): Promise<AutoAlerts> {
  const [r] = await db.select().from(kv).where(eq(kv.key, "autoAlerts"));
  const v = (r?.value ?? {}) as Partial<AutoAlerts>;
  return { expiring: { ...AUTO_DEFAULT.expiring, ...v.expiring }, lowBalance: { ...AUTO_DEFAULT.lowBalance, ...v.lowBalance } };
}

/** once per key: true the first time */
async function once(db: DB, key: string) {
  const r = await db.insert(kv).values({ key, value: { at: Date.now() } }).onConflictDoNothing().returning();
  return r.length > 0;
}
const person = { id: users.id, name: users.name, email: users.email, phone: users.phone, balance: users.balance, notifPrefs: users.notifPrefs };

export async function autoAlerts(db: DB) {
  const cfg = await getAutoAlerts(db);
  let sent = 0;
  if (cfg.expiring.on && cfg.expiring.days.length) {
    const max = Math.max(...cfg.expiring.days);
    const now = Date.now(), end = new Date(now + max * 86400_000 + 3600_000);
    const due: { userId: string; key: string; label: string; at: Date; path: string }[] = [
      ...(await db.select().from(servers).where(and(eq(servers.billing, "monthly"), isNotNull(servers.paidUntil), sql`${servers.paidUntil} between now() and ${end}`)))
        .map((s) => ({ userId: s.userId, key: "srv:" + s.id, label: "سرور " + s.name, at: s.paidUntil!, path: "/panel/servers" })),
      ...(await db.select().from(hosting).where(and(eq(hosting.status, "active"), sql`${hosting.expiresAt} between now() and ${end}`)))
        .map((h) => ({ userId: h.userId, key: "hst:" + h.id, label: "هاست " + h.domain, at: h.expiresAt, path: "/panel/hosting" })),
      ...(await db.select().from(domains).where(and(eq(domains.status, "active"), sql`${domains.expiresAt} between now() and ${end}`)))
        .map((d) => ({ userId: d.userId, key: "dom:" + d.id, label: "دامنه " + d.name, at: d.expiresAt, path: "/panel/domains" })),
      ...(await db.select().from(geoZones).where(and(eq(geoZones.status, "active"), sql`${geoZones.paidUntil} between now() and ${end}`)))
        .map((z) => ({ userId: z.userId, key: "geo:" + z.id, label: "Geo DNS " + z.domain, at: z.paidUntil, path: "/panel/geo" })),
    ];
    for (const d of due) {
      const left = Math.ceil((d.at.getTime() - now) / 86400_000);
      // the largest threshold not yet passed: 7 → 3 → 1 days, each once for this expiry date
      const step = [...cfg.expiring.days].sort((a, b) => a - b).find((x) => left <= x);
      if (step === undefined || !(await once(db, "alert:exp:" + d.key + ":" + d.at.toISOString().slice(0, 10) + ":" + step))) continue;
      const [p] = await db.select(person).from(users).where(and(eq(users.id, d.userId), eq(users.role, "user")));
      if (!p) continue;
      const when = left <= 1 ? "تا فردا" : fa(left) + " روز دیگر";
      await deliver(db, p, cfg.expiring.channels, "service", {
        subject: d.label + " " + when + " تمام می‌شود", icon: "clock",
        body: "سلام {name}،\n" + d.label + " " + when + " به پایان می‌رسد. برای قطع‌نشدن سرویس، آن را تمدید کنید یا کیف پول را شارژ نگه دارید.\n" + SITE_URL + d.path,
        sms: "گره: " + d.label + " " + when + " تمام می‌شود. تمدید: " + SITE_URL + d.path,
      });
      sent++;
    }
  }
  if (cfg.lowBalance.on && cfg.lowBalance.amount > 0) {
    const amount = cfg.lowBalance.amount;
    const low = await db.select(person).from(users).where(audienceWhere({ segment: "lowBalance", amount }));
    for (const p of low) {
      if (!(await once(db, "alert:low:" + p.id))) continue;
      await deliver(db, p, cfg.lowBalance.channels, "billing", {
        subject: "موجودی کیف پول شما رو به اتمام است", icon: "wallet",
        body: "سلام {name}،\nموجودی کیف پول شما {balance} است. سرویس‌هایی که از کیف پول پرداخت می‌شوند با تمام شدن موجودی معلق می‌شوند؛ کیف پول را شارژ کنید.\n" + SITE_URL + "/panel/billing",
        sms: "گره: موجودی کیف پول شما {balance} است؛ برای جلوگیری از تعلیق سرویس‌ها شارژ کنید: " + SITE_URL + "/panel/billing",
      });
      sent++;
    }
    // balance back above the line: the next drop alerts again
    const flagged = await db.select({ key: kv.key }).from(kv).where(like(kv.key, "alert:low:%"));
    const ids = flagged.map((f) => f.key.slice("alert:low:".length));
    if (ids.length) {
      const ok = await db.select({ id: users.id }).from(users).where(and(inArray(users.id, ids), sql`${users.balance} >= ${amount}`));
      if (ok.length) await db.delete(kv).where(inArray(kv.key, ok.map((u) => "alert:low:" + u.id)));
    }
  }
  // expiry flags are kept 120 days
  await db.delete(kv).where(and(like(kv.key, "alert:exp:%"), lt(sql`(${kv.value} ->> 'at')::bigint`, Date.now() - 120 * 86400_000)));
  return sent;
}

