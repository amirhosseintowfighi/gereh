/* admin › کمپین‌ها و پیام‌ها (permission area "announcements"): compose, preview the audience, test, send or schedule,
   cancel, and the results (clicks, sign-ups, orders, revenue). Delivery itself is src/server/campaigns.ts. */
import "server-only";
import { and, desc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { z } from "zod";
import { CHANNELS, KINDS, SEGMENTS, SERVICE_KINDS, SLUG_RE, safeTarget, type CampaignView, type Channel } from "@/lib/campaigns";
import { faDateTime } from "@/lib/jalali";
import { parseJalali } from "@/lib/jalali";
import { toEnDigits } from "@/lib/format";
import { actor, hasPerm, method, needPerm, needStaff } from "../ctx";
import { campaignRecipients, campaigns, coupons, kv, users, type CampaignAudience } from "../db/schema";
import { campaignLink, campaignResult, couponText, deliver, getAutoAlerts, prefKind, previewAudience, startCampaign } from "../campaigns";
import { fail, logAudit, rid } from "../util";

const audience = z.object({
  segment: z.enum(SEGMENTS.map((s) => s.id) as [string, ...string[]]),
  days: z.number().int().min(1).max(3650).optional(),
  amount: z.number().int().min(0).max(10_000_000_000).optional(),
  service: z.enum(SERVICE_KINDS.map((s) => s.id) as [string, ...string[]]).optional(),
  users: z.array(z.string().trim().max(120)).max(5000).optional(),
});
const channels = z.array(z.enum(CHANNELS.map((c) => c.id) as [Channel, ...Channel[]])).max(4);
const kind = z.enum(KINDS.map((k) => k.id) as [string, ...string[]]);
const couponIn = z.object({
  mode: z.enum(["none", "existing", "new"]),
  id: z.string().max(40).optional(),
  code: z.string().trim().max(20).optional(),
  type: z.enum(["percent", "fixed"]).optional(),
  value: z.number().int().min(0).max(1_000_000_000).optional(),
  limit: z.number().int().min(0).max(1_000_000).optional(),
  /** valid for this many days from now (0 = no end) */
  days: z.number().int().min(0).max(3650).optional(),
});
const draft = z.object({
  id: z.string().max(40).optional(),
  name: z.string().trim().min(2).max(80),
  kind,
  audience,
  channels,
  subject: z.string().trim().max(150).default(""),
  body: z.string().trim().max(4000).default(""),
  smsText: z.string().trim().max(600).default(""),
  slug: z.string().trim().toLowerCase().max(40).default(""),
  target: z.string().trim().max(300).default("/"),
  coupon: couponIn.default({ mode: "none" }),
  attributionDays: z.number().int().min(1).max(90).default(7),
});

async function view(db: Parameters<typeof previewAudience>[0], rows: (typeof campaigns.$inferSelect)[]): Promise<CampaignView[]> {
  const ids = rows.map((r) => r.couponId).filter(Boolean) as string[];
  const cps = ids.length ? await db.select().from(coupons).where(inArray(coupons.id, ids)) : [];
  return rows.map((c) => {
    const cp = cps.find((x) => x.id === c.couponId);
    return {
      id: c.id, name: c.name, kind: c.kind, status: c.status, audience: c.audience, channels: c.channels as Channel[],
      subject: c.subject, body: c.body, smsText: c.smsText, slug: c.slug ?? "", target: c.target, link: campaignLink(c.slug),
      coupon: cp ? { id: cp.id, code: cp.code, type: cp.type, value: cp.value, limit: cp.limit, used: cp.used, expires: cp.expiresAt ? faDateTime(cp.expiresAt) : "" } : null,
      attributionDays: c.attributionDays, scheduledAt: c.scheduledAt ? faDateTime(c.scheduledAt) : "", startedAt: c.startedAt ? faDateTime(c.startedAt) : "",
      finishedAt: c.finishedAt ? faDateTime(c.finishedAt) : "", createdAt: faDateTime(c.createdAt), createdBy: c.createdBy, stats: c.stats,
    };
  });
}

async function load(db: Parameters<typeof previewAudience>[0], id: string) {
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, id));
  if (!c) fail("کمپین پیدا نشد.", 404);
  return c!;
}

/** "1405/09/20" + "10:30" (Tehran) → Date */
function when(date: string, time: string) {
  const d = parseJalali(date);
  const m = /^(\d{1,2}):(\d{2})$/.exec(toEnDigits(time.trim() || "00:00"));
  if (!d || !m || +m[1] > 23 || +m[2] > 59) fail("زمان ارسال را به شکل ۱۴۰۵/۰۹/۲۰ و ساعت ۱۰:۳۰ وارد کنید.");
  return new Date(d!.getTime() + (+m![1] * 60 + +m![2]) * 60_000);
}

export const campaignsRpc = {
  "campaigns.list": method(z.tuple([]), async (ctx) => {
    needPerm(ctx, "announcements:view");
    return view(ctx.db, await ctx.db.select().from(campaigns).orderBy(desc(campaigns.createdAt)).limit(200));
  }),

  "campaigns.preview": method(z.tuple([audience, kind]), async (ctx, [a, k]) => {
    needPerm(ctx, "announcements:view");
    return previewAudience(ctx.db, a as CampaignAudience, k);
  }),

  /** creates or edits a draft (or a scheduled campaign, which goes back to draft until it is sent again) */
  "campaigns.save": method(z.tuple([draft]), async (ctx, [d]) => {
    needStaff(ctx, "announcements");
    if (d.id) {
      const c = await load(ctx.db, d.id);
      if (!["draft", "scheduled"].includes(c.status) && c.kind !== "link") fail("کمپین ارسال‌شده را نمی‌توان تغییر داد؛ از آن کپی بگیرید.");
    }
    const isLink = d.kind === "link";
    if (!isLink) {
      if (!d.channels.length) fail("حداقل یک کانال ارسال را انتخاب کنید.");
      if (!d.subject) fail("عنوان پیام را بنویسید.");
      if (d.channels.includes("sms") && !d.smsText && d.subject.length > 160) fail("متن پیامک را کوتاه بنویسید.");
    }
    if (!safeTarget(d.target)) fail("مقصد لینک باید مسیری در همین سایت باشد، مثل /vps یا /hosting.");
    let slug: string | null = d.slug || null;
    if (isLink && !slug) fail("برای لینک ردیابی یک نام کوتاه انگلیسی بنویسید.");
    if (slug) {
      if (!SLUG_RE.test(slug)) fail("نام لینک فقط حروف کوچک انگلیسی، عدد و خط تیره (۲ تا ۴۰).");
      const [dup] = await ctx.db.select({ id: campaigns.id }).from(campaigns).where(and(eq(campaigns.slug, slug), d.id ? ne(campaigns.id, d.id) : undefined));
      if (dup) fail("این نام لینک برای کمپین دیگری است.");
    } else if (d.coupon.mode !== "none" || d.body.includes("{link}") || d.smsText.includes("{link}")) {
      // every recipient gets their own link: one is made when the message uses {link} or carries a discount
      slug = "c" + rid("x").slice(2).replace(/[^a-z0-9]/g, "");
    }
    // the discount code: an existing one, or a new one made for this campaign
    let couponId: string | null = null;
    if (d.coupon.mode === "existing") {
      const [cp] = await ctx.db.select().from(coupons).where(eq(coupons.id, d.coupon.id ?? ""));
      if (!cp) fail("کد تخفیف پیدا نشد.");
      couponId = cp!.id;
    } else if (d.coupon.mode === "new") {
      needStaff(ctx, "coupons");
      const code = (d.coupon.code ?? "").toUpperCase();
      if (!/^[A-Z0-9]{3,20}$/.test(code)) fail("کد تخفیف فقط حروف بزرگ انگلیسی و عدد، ۳ تا ۲۰ کاراکتر.");
      if (!d.coupon.value) fail("مقدار تخفیف را وارد کنید.");
      if (d.coupon.type !== "fixed" && d.coupon.value! > 100) fail("درصد تخفیف حداکثر ۱۰۰ است.");
      const [dup] = await ctx.db.select({ id: coupons.id }).from(coupons).where(eq(coupons.code, code));
      if (dup) fail("این کد تخفیف قبلا تعریف شده است؛ «کد موجود» را انتخاب کنید یا کد دیگری بنویسید.");
      couponId = rid("cp");
      await ctx.db.insert(coupons).values({ id: couponId, code, type: d.coupon.type ?? "percent", value: d.coupon.value!, limit: d.coupon.limit ?? 0, active: true,
        expiresAt: d.coupon.days ? new Date(Date.now() + d.coupon.days * 86400_000) : null });
    }
    const row = { name: d.name, kind: d.kind as CampaignView["kind"], audience: d.audience as CampaignAudience, channels: isLink ? [] : d.channels, subject: d.subject, body: d.body, smsText: d.smsText,
      slug, target: d.target, couponId, attributionDays: d.attributionDays };
    let id = d.id;
    if (id) await ctx.db.update(campaigns).set({ ...row, ...(isLink ? {} : { status: "draft" as const }) }).where(eq(campaigns.id, id));
    else {
      id = rid("cmp");
      await ctx.db.insert(campaigns).values({ id, ...row, status: isLink ? "sent" : "draft", createdBy: ctx.auth!.user.name, ...(isLink ? { startedAt: new Date() } : {}) });
    }
    await logAudit(ctx.db, actor(ctx), "ذخیره کمپین", d.name, ctx.ip, { actorId: ctx.auth!.user.id, entity: "campaign", requestId: ctx.reqId });
    return id!;
  }),

  /** sends now, or at date + time (Tehran) */
  "campaigns.send": method(z.tuple([z.string().max(40), z.object({ date: z.string().max(12), time: z.string().max(5) }).nullable()]), async (ctx, [id, at]) => {
    needStaff(ctx, "announcements");
    const c = await load(ctx.db, id);
    if (c.kind === "link") fail("لینک ردیابی پیامی ندارد که ارسال شود.");
    if (!["draft", "scheduled"].includes(c.status)) fail("این کمپین قبلا ارسال شده است.");
    const t = at ? when(at.date, at.time) : null;
    if (t && t.getTime() < Date.now() - 60_000) fail("زمان ارسال گذشته است.");
    const p = await previewAudience(ctx.db, c.audience, c.kind);
    if (!p.total) fail("هیچ مشتری‌ای در این گروه نیست.");
    await startCampaign(ctx.db, id, t);
    await logAudit(ctx.db, actor(ctx), t ? "زمان‌بندی کمپین" : "ارسال کمپین", c.name + " · " + p.total + " نفر", ctx.ip, { actorId: ctx.auth!.user.id, entity: "campaign", requestId: ctx.reqId });
    return { total: p.total };
  }),

  "campaigns.cancel": method(z.tuple([z.string().max(40)]), async (ctx, [id]) => {
    needStaff(ctx, "announcements");
    const c = await load(ctx.db, id);
    if (!["scheduled", "sending", "draft"].includes(c.status) && c.kind !== "link") fail("این کمپین تمام شده است.");
    await ctx.db.update(campaigns).set({ status: "cancelled", finishedAt: new Date() }).where(eq(campaigns.id, id));
    await logAudit(ctx.db, actor(ctx), "لغو کمپین", c.name, ctx.ip, { actorId: ctx.auth!.user.id, entity: "campaign", requestId: ctx.reqId });
  }),

  /** only drafts (nothing was sent, nothing to count) */
  "campaigns.delete": method(z.tuple([z.string().max(40)]), async (ctx, [id]) => {
    needStaff(ctx, "announcements");
    const c = await load(ctx.db, id);
    if (c.status !== "draft") fail("فقط پیش‌نویس حذف می‌شود؛ کمپین ارسال‌شده را لغو کنید تا آمارش بماند.");
    await ctx.db.delete(campaigns).where(eq(campaigns.id, id));
  }),

  "campaigns.duplicate": method(z.tuple([z.string().max(40)]), async (ctx, [id]) => {
    needStaff(ctx, "announcements");
    const c = await load(ctx.db, id);
    const nid = rid("cmp");
    await ctx.db.insert(campaigns).values({ id: nid, name: (c.name + " (کپی)").slice(0, 80), kind: c.kind, audience: c.audience, channels: c.channels, subject: c.subject, body: c.body, smsText: c.smsText,
      slug: null, target: c.target, couponId: c.couponId, attributionDays: c.attributionDays, status: "draft", createdBy: ctx.auth!.user.name });
    return nid;
  }),

  /** the message to the staff member themselves, on the campaign's channels */
  "campaigns.test": method(z.tuple([z.string().max(40)]), async (ctx, [id]) => {
    const a = needStaff(ctx, "announcements");
    const c = await load(ctx.db, id);
    const [me] = await ctx.db.select({ id: users.id, name: users.name, email: users.email, phone: users.phone, balance: users.balance, notifPrefs: users.notifPrefs }).from(users).where(eq(users.id, a.user.id));
    const [cp] = c.couponId ? await ctx.db.select().from(coupons).where(eq(coupons.id, c.couponId)) : [];
    const r = await deliver(ctx.db, { ...me, notifPrefs: {} }, c.channels as Channel[], prefKind(c.kind) as "news", {
      subject: "[آزمایشی] " + c.subject, body: c.body, sms: c.smsText, icon: "flask-conical",
      vars: { code: cp?.code ?? "", discount: cp ? couponText(cp) : "", link: campaignLink(c.slug) },
    });
    if (r.error) fail("ارسال آزمایشی ناموفق بود: " + r.error);
    return r.sent;
  }),

  "campaigns.result": method(z.tuple([z.string().max(40)]), async (ctx, [id]) => {
    needPerm(ctx, "announcements:view");
    await load(ctx.db, id);
    return campaignResult(ctx.db, id);
  }),

  "campaigns.recipients": method(z.tuple([z.string().max(40), z.enum(["all", "clicked", "failed"])]), async (ctx, [id, f]) => {
    needPerm(ctx, "announcements:view");
    const pii = hasPerm(ctx, "users:pii");
    const rows = await ctx.db.select({ r: campaignRecipients, name: users.name, email: users.email, phone: users.phone }).from(campaignRecipients)
      .innerJoin(users, eq(users.id, campaignRecipients.userId))
      .where(and(eq(campaignRecipients.campaignId, id), f === "clicked" ? isNotNull(campaignRecipients.clickedAt) : f === "failed" ? ne(campaignRecipients.error, "") : undefined))
      .orderBy(desc(campaignRecipients.sentAt)).limit(300);
    return rows.map(({ r, name, email, phone }) => ({ userId: r.userId, name, contact: pii ? email + (phone ? " · " + phone : "") : "", channels: r.channels, error: r.error, sentAt: faDateTime(r.sentAt), clickedAt: r.clickedAt ? faDateTime(r.clickedAt) : "" }));
  }),

  "campaigns.autoAlerts": method(z.tuple([]), async (ctx) => {
    needPerm(ctx, "announcements:view");
    return getAutoAlerts(ctx.db);
  }),
  "campaigns.saveAutoAlerts": method(z.tuple([z.object({
    expiring: z.object({ on: z.boolean(), days: z.array(z.number().int().min(1).max(60)).min(1).max(5), channels }),
    lowBalance: z.object({ on: z.boolean(), amount: z.number().int().min(1000).max(1_000_000_000), channels }),
  })]), async (ctx, [v]) => {
    needStaff(ctx, "announcements");
    const value = { expiring: { ...v.expiring, days: [...new Set(v.expiring.days)].sort((a, b) => b - a) }, lowBalance: v.lowBalance };
    await ctx.db.insert(kv).values({ key: "autoAlerts", value }).onConflictDoUpdate({ target: kv.key, set: { value } });
    await logAudit(ctx.db, actor(ctx), "تنظیم هشدارهای خودکار", (v.expiring.on ? "اتمام سرویس ✓ " : "") + (v.lowBalance.on ? "کمبود اعتبار ✓" : ""), ctx.ip, { actorId: ctx.auth!.user.id, entity: "settings", requestId: ctx.reqId });
    return value;
  }),
};
