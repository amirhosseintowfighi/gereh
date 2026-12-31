import "server-only";
import { orderCampaign } from "../campaigns";
import { alertStaff } from "../bots/staff";
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { priceSku, type CatalogView, type Plan, type Sku } from "@/lib/catalog";
import { couponDiscount, invGross } from "@/lib/money";
import { claimOp, needReason, opKey, reasonArg, staffAudit } from "../admin-ops";
import { actor, method, needPerm, needStaff, needUser, type Ctx } from "../ctx";
import type { DB, Tx } from "../db/client";
import { coupons, domainContacts, invoiceItems, invoices, payments, plans, servers, tlds, transactions, users } from "../db/schema";
import { demoMode } from "../demo";
import { enqueue } from "../jobs";
import { getLocations } from "../locations";
import { loadPayCreds } from "../pay/creds";
import { gatewayById, gatewaysFor } from "../pay/gateways";
import { SITE_URL } from "@/lib/seo";
import { serviceOffMessage, serviceOn, skuService } from "@/lib/services";
import { getSettings } from "../state";
import { AppError, fail, logActivity, logAudit, nextId, notify, rid } from "../util";
import { fulfil, type FulfilItem } from "./fulfil";

export async function catalog(db: DB | Tx): Promise<CatalogView> {
  await getLocations(db);
  const [ps, ts] = await Promise.all([db.select().from(plans), db.select().from(tlds)]);
  const out: CatalogView = { plans: { cloud: [], metal: [], hosting: [] }, tlds: ts.map((x) => ({ tld: x.tld, reg: x.reg, renew: x.renew, transfer: x.transfer, cat: x.cat, hot: x.hot, promo: x.promo })) };
  for (const p of ps.sort((a, b) => a.position - b.position)) out.plans[p.kind].push(p.data as Plan);
  return out;
}

/** issues an invoice; `fulfil` says what to activate or extend once it is paid */
export async function createInvoice(db: DB | Tx, userId: string, items: { desc: string; amount: number }[], opts: { dueDays?: number; fulfil?: FulfilItem[]; coupon?: string | null; campaignId?: string | null } = {}) {
  const id = await nextId(db, "INV", 14200);
  const tax = (await getSettings(db as DB)).tax;
  await db.insert(invoices).values({ id, userId, status: "unpaid", taxRate: tax, fulfil: opts.fulfil ?? [], coupon: opts.coupon ?? null, campaignId: opts.campaignId ?? null, dueAt: new Date(Date.now() + (opts.dueDays ?? 7) * 86400_000) });
  if (items.length) await db.insert(invoiceItems).values(items.map((i) => ({ invoiceId: id, desc: i.desc, amount: i.amount })));
  await notify(db, userId, "file-search", "صورتحساب " + id + " صادر شد");
  return id;
}

export async function loadInvoice(db: DB | Tx, id: string) {
  const [inv] = await db.select().from(invoices).where(eq(invoices.id, id));
  if (!inv) return null;
  const items = await db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, id));
  return { ...inv, items, gross: invGross({ items, tax: inv.taxRate }) };
}

/** marks paid, records the payment, then activates/extends what the invoice was for (same transaction) */
export async function settleInvoice(tx: Tx, invoiceId: string, method: string, opts: { wallet?: boolean } = {}) {
  const [inv] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for("update");
  if (!inv) fail("صورتحساب پیدا نشد.", 404);
  if (inv!.status === "paid" || inv!.status === "refunded") fail("این صورتحساب قبلا پرداخت شده است.");
  if (inv!.status === "cancelled") fail("این صورتحساب لغو شده است؛ سرویس آن دیگر وجود ندارد.");
  const items = await tx.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, invoiceId));
  const gross = invGross({ items, tax: inv!.taxRate });
  await countCoupon(tx, inv!, !!opts.wallet);
  if (opts.wallet) {
    const [u] = await tx.update(users).set({ balance: sql`${users.balance} - ${gross}` }).where(and(eq(users.id, inv!.userId), sql`${users.balance} >= ${gross}`)).returning({ id: users.id });
    if (!u) fail("موجودی کیف پول کافی نیست. ابتدا کیف پول را شارژ کنید.");
  }
  await tx.update(invoices).set({ status: "paid", paidAt: new Date() }).where(eq(invoices.id, invoiceId));
  await tx.insert(transactions).values({ id: rid("TX"), userId: inv!.userId, type: "payment", amount: -gross, method, desc: "پرداخت " + invoiceId });
  await logActivity(tx, inv!.userId, "circle-check", "پرداخت صورتحساب " + invoiceId);
  await fulfil(tx, inv!.userId, invoiceId, (inv!.fulfil || []) as FulfilItem[]);
  // a new purchase (not a renewal) is told to staff chats in management mode
  if (((inv!.fulfil || []) as FulfilItem[]).some((f) => f.type === "order")) {
    const [buyer] = await tx.select({ name: users.name }).from(users).where(eq(users.id, inv!.userId));
    await alertStaff(tx, { area: "services:view", text: "🛒 **خرید جدید** — " + (buyer?.name ?? inv!.userId) + "\n" + items.map((i) => "• " + i.desc).join("\n") + "\nمبلغ: " + gross.toLocaleString("fa-IR") + " تومان · " + invoiceId + " · " + method, path: "/admin/orders" });
  }
  await payCommission(tx, inv!.userId, invoiceId, items.reduce((s, i) => s + i.amount, 0));
  await enqueue(tx, "notify.send", { userId: inv!.userId, kind: "billing", subject: "پرداخت " + invoiceId, text: "پرداخت صورتحساب " + invoiceId + " به مبلغ " + gross.toLocaleString("fa-IR") + " تومان ثبت شد." });
}

/** Iranian national code checksum */
export function validNationalCode(code: string) {
  if (!/^\d{10}$/.test(code) || /^(\d)\1{9}$/.test(code)) return false;
  const sum = [...code.slice(0, 9)].reduce((s, d, i) => s + Number(d) * (10 - i), 0) % 11;
  const check = Number(code[9]);
  return sum < 2 ? check === sum : check === 11 - sum;
}

/** referral programme: the referrer earns affiliateRate % of the net invoice during the customer's first year */
async function payCommission(tx: Tx, userId: string, invoiceId: string, net: number) {
  const [u] = await tx.select({ referredBy: users.referredBy, createdAt: users.createdAt }).from(users).where(eq(users.id, userId));
  if (!u?.referredBy || Date.now() - u.createdAt.getTime() > 365 * 86400_000) return;
  const rate = (await getSettings(tx as unknown as DB)).affiliateRate ?? 0;
  const amount = Math.floor((net * rate) / 100 / 1000) * 1000;
  if (amount <= 0) return;
  await tx.update(users).set({ balance: sql`${users.balance} + ${amount}` }).where(eq(users.id, u.referredBy));
  await tx.insert(transactions).values({ id: rid("TX"), userId: u.referredBy, type: "commission", amount, method: "کیف پول", desc: "پورسانت معرفی (" + invoiceId + ")" });
  await notify(tx, u.referredBy, "gift", "پورسانت معرفی " + amount.toLocaleString("fa-IR") + " تومان به کیف پول شما اضافه شد");
}

const amount = z.number().int().safe();
const skuSchema: z.ZodType<Sku> = z.discriminatedUnion("t", [
  z.object({ t: z.literal("plan"), kind: z.enum(["cloud", "metal"]), plan: z.string().max(20), loc: z.string().max(10), cycle: z.enum(["m", "q", "y"]), os: z.string().max(20).optional(), app: z.string().max(30).optional(), hourly: z.boolean().optional() }),
  z.object({ t: z.literal("custom"), cpu: z.number().int(), ram: z.number().int(), disk: z.number().int(), tb: z.number().positive().max(1000).optional(), loc: z.string().max(10), os: z.string().max(20), ips: z.number().int(), backup: z.boolean(), app: z.string().max(30).optional(), hourly: z.boolean().optional(), disks: z.array(z.number().int().min(1).max(100_000)).min(1).max(4).optional() }),
  z.object({ t: z.literal("hosting"), plan: z.string().max(20), yearly: z.boolean(), domain: z.string().max(253).optional() }),
  z.object({ t: z.literal("domain"), name: z.string().max(253), years: z.number().int() }),
  z.object({ t: z.literal("ip"), serverId: z.string().max(40), serverName: z.string().max(60) }),
]);

async function couponRule(db: DB | Tx, raw: string, lock = false) {
  const code = raw.trim().toUpperCase();
  const q = db.select().from(coupons).where(eq(coupons.code, code));
  const [c] = lock ? await q.for("update") : await q;
  if (!c || !c.active) fail("کد تخفیف معتبر نیست.");
  if (c!.limit && c!.used >= c!.limit) fail("ظرفیت این کد تخفیف تمام شده است.");
  if (c!.expiresAt && c!.expiresAt < new Date()) fail("این کد تخفیف منقضی شده است.");
  return c!;
}

const couponGone = (c: { limit: number; used: number } | undefined) => !!c && c.limit > 0 && c.used >= c.limit;
const COUPON_GONE = "ظرفیت کد تخفیف این سفارش تمام شده است؛ سفارش تازه‌ای بدون این کد ثبت کنید.";

/** counts the order's coupon as used, once, now that it is being paid. Checked against the limit only when the money
    has not moved yet (wallet); what a bank or staff already received is honoured. */
async function countCoupon(tx: Tx, inv: typeof invoices.$inferSelect, check: boolean) {
  if (!inv.coupon || inv.couponCounted) return;
  const [c] = await tx.select().from(coupons).where(eq(coupons.code, inv.coupon)).for("update");
  if (check && couponGone(c)) fail(COUPON_GONE);
  if (c) await tx.update(coupons).set({ used: sql`${coupons.used} + 1` }).where(eq(coupons.id, c.id));
  await tx.update(invoices).set({ couponCounted: true }).where(eq(invoices.id, inv.id));
}

async function startPayment(ctx: Ctx, userId: string, amountToman: number, invoiceId: string | null, description: string, origin: string) {
  const settings = await getSettings(ctx.db);
  const gw = gatewaysFor(settings, await loadPayCreds(ctx.db))[0];
  if (!gw) fail("درگاه پرداخت آنلاین موقتا غیرفعال است.");
  const [u] = await ctx.db.select({ phone: users.phone, email: users.email }).from(users).where(eq(users.id, userId));
  const pid = rid("pay");
  await ctx.db.insert(payments).values({ id: pid, userId, invoiceId, amount: amountToman, gateway: gw!.id });
  try {
    // iSunnyMoney wants a unique integer order number (100001 upwards, atomic) and calls back without a reliable id of
    // its own, so its callback names our payment
    const orderNo = gw!.id === "isunnymoney" ? Number((await nextId(ctx.db, "ISM", 100000)).slice(4)) : undefined;
    // the browser's own address counts only on a demo or test install with no NEXT_PUBLIC_SITE_URL
    const site = process.env.NEXT_PUBLIC_SITE_URL || !demoMode() ? SITE_URL : origin;
    const callback = site + "/api/pay/callback/" + gw!.id + (gw!.id === "isunnymoney" ? "?pid=" + pid : "");
    const r = await gw!.start({ paymentId: pid, amount: amountToman, callback, description, mobile: u?.phone || undefined, email: u?.email, orderNo });
    await ctx.db.update(payments).set({ authority: r.authority }).where(eq(payments.id, pid));
    return { redirect: r.redirect };
  } catch (e) {
    await ctx.db.update(payments).set({ status: "failed" }).where(eq(payments.id, pid));
    console.error("[pay] start failed", e);
    throw new AppError("اتصال به درگاه پرداخت برقرار نشد؛ چند دقیقه دیگر دوباره تلاش کنید.", 502);
  }
}

/** an invoice that renews a service which no longer exists can never deliver anything: renewal invoices still
    open for a deleted server are cancelled (status "cancelled"), so nobody pays for nothing */
export async function cancelOpenRenewals(db: DB | Tx, kind: "server" | "hosting" | "domain", id: string) {
  return db.update(invoices).set({ status: "cancelled" }).where(and(
    inArray(invoices.status, ["unpaid", "overdue"]),
    sql`jsonb_array_length(${invoices.fulfil}) = 1`,
    sql`${invoices.fulfil} @> ${JSON.stringify([{ type: "renew", kind, id }])}::jsonb`,
  )).returning({ id: invoices.id });
}

/** money the gateway has already verified but no invoice can take (paid another way, refunded, cancelled, or settling
    failed): it is kept as wallet credit, never lost */
async function creditVerified(tx: Tx, p: typeof payments.$inferSelect, label: string, refId: string, why: string) {
  await tx.update(users).set({ balance: sql`${users.balance} + ${p.amount}` }).where(eq(users.id, p.userId));
  await tx.insert(transactions).values({ id: rid("TX"), userId: p.userId, type: "topup", amount: p.amount, method: label, desc: why + " (کد پیگیری " + refId + ")" });
  await notify(tx, p.userId, "wallet", "مبلغ " + p.amount.toLocaleString("fa-IR") + " تومان به کیف پول شما اضافه شد");
}

async function tellFinance(db: DB, text: string) {
  const staff = await db.select({ id: users.id }).from(users).where(and(eq(users.role, "admin"), inArray(users.staffRole, ["owner", "finance"])));
  for (const s of staff) await notify(db, s.id, "wallet", text);
}

/** gateway callback → verify → settle; idempotent on repeated callbacks. The payment is found by the gateway's
    authority, or by our own id (`pid` in the callback, iSunnyMoney); either way it is verified server to server with
    the authority stored when it started, so neither value from the callback is trusted. */
export async function completePayment(db: DB, gatewayId: string, authority: string, params: URLSearchParams): Promise<{ ok: boolean; invoiceId: string | null; message: string; pending?: boolean; unanswered?: boolean }> {
  const gw = gatewayById(gatewayId, await loadPayCreds(db));
  const pid = params.get("pid") || "";
  const [p] = authority || pid ? await db.select().from(payments).where(and(eq(payments.gateway, gatewayId), authority ? eq(payments.authority, authority) : eq(payments.id, pid))) : [];
  if (!gw || !p || !p.authority) return { ok: false, invoiceId: null, message: "تراکنش پیدا نشد." };
  if (p.status === "paid") return { ok: true, invoiceId: p.invoiceId, message: "پرداخت قبلا ثبت شده است." };
  if (p.status === "failed") return { ok: false, invoiceId: p.invoiceId, message: "این تراکنش ناموفق بوده است." };
  const v = await gw.verify(p.authority, p.amount, params);
  // not decided yet: the payment stays open and pay.sweep asks the gateway again
  if (!v.ok && v.pending && v.unanswered && !p.returnedAt) {
    const first = await db.update(payments).set({ returnedAt: new Date() }).where(and(eq(payments.id, p.id), eq(payments.status, "pending"), isNull(payments.returnedAt))).returning({ id: payments.id });
    if (v.review && first.length) await tellFinance(db, "پرداخت " + p.id + " (" + p.amount.toLocaleString("fa-IR") + " تومان): " + v.review);
  }
  if (!v.ok && v.pending) return { ok: false, invoiceId: p.invoiceId, message: v.reason, pending: true, unanswered: v.unanswered };
  if (!v.ok) {
    await db.update(payments).set({ status: "failed", verifiedAt: new Date() }).where(and(eq(payments.id, p.id), eq(payments.status, "pending")));
    return { ok: false, invoiceId: p.invoiceId, message: v.reason };
  }
  // the bank has the money now (a verified payment is not reversed by the gateway): from here on it must end up
  // either settling the invoice or as wallet credit
  const claim = (tx: Tx) => tx.update(payments).set({ status: "paid", refId: v.refId, verifiedAt: new Date() }).where(and(eq(payments.id, p.id), eq(payments.status, "pending"))).returning();
  let outcome = "settled" as "settled" | "credited" | "duplicate"; // set inside the transaction callbacks
  try {
    await db.transaction(async (tx) => {
      const [claimed] = await claim(tx);
      if (!claimed) { outcome = "duplicate"; return; } // a concurrent callback already settled it
      if (p.invoiceId) {
        const [inv] = await tx.select({ status: invoices.status }).from(invoices).where(eq(invoices.id, p.invoiceId));
        if (inv?.status === "unpaid" || inv?.status === "overdue") await settleInvoice(tx, p.invoiceId, gw.label + " (کد پیگیری " + v.refId + ")");
        else {
          // paid another way meanwhile, refunded, cancelled or gone → keep the money as wallet credit
          await creditVerified(tx, p, gw.label, v.refId, "واریز اضافه " + p.invoiceId);
          outcome = "credited";
        }
      } else {
        await tx.update(users).set({ balance: sql`${users.balance} + ${p.amount}` }).where(eq(users.id, p.userId));
        await tx.insert(transactions).values({ id: rid("TX"), userId: p.userId, type: "topup", amount: p.amount, method: gw.label, desc: "شارژ کیف پول (کد پیگیری " + v.refId + ")" });
        await logActivity(tx, p.userId, "wallet", "شارژ کیف پول به مبلغ " + p.amount.toLocaleString("fa-IR") + " تومان");
      }
    });
  } catch (e) {
    if (!p.invoiceId) throw e;
    // settling failed (e.g. what the invoice activates could not be reached): the verified money becomes wallet credit
    // and staff are told, instead of the payment staying "pending" with the customer's money taken
    console.error("[pay] settle after verify failed; crediting the wallet", p.id, e);
    let credited = false;
    await db.transaction(async (tx) => {
      const [claimed] = await claim(tx);
      if (!claimed) return;
      await creditVerified(tx, p, gw.label, v.refId, "پرداخت " + p.invoiceId + " (ثبت صورتحساب ناموفق بود)");
      await logAudit(tx, "سیستم", "پرداخت تأییدشده به کیف پول رفت (تسویه صورتحساب ناموفق بود)", p.invoiceId + " / " + p.id, "");
      credited = true;
    });
    if (!credited) return { ok: true, invoiceId: p.invoiceId, message: "پرداخت قبلا ثبت شده است." };
    outcome = "credited";
  }
  if (outcome === "duplicate") return { ok: true, invoiceId: p.invoiceId, message: "پرداخت قبلا ثبت شده است." };
  if (outcome === "credited") return { ok: true, invoiceId: p.invoiceId, message: "پرداخت تأیید شد و مبلغ به کیف پول شما اضافه شد (کد پیگیری " + v.refId + "). صورتحساب را از کیف پول پرداخت کنید یا با پشتیبانی تماس بگیرید." };
  return { ok: true, invoiceId: p.invoiceId, message: "پرداخت با موفقیت انجام شد. کد پیگیری: " + v.refId };
}

/** every 5 minutes: payments a gateway left undecided are asked again, so none is left hanging (iSunnyMoney: all of them;
    the others: only once the bank sent the customer back as paid, since asking earlier could fail a payment that is still
    being made): paid →
    settled; refused → failed; still "pending" an hour after it started → failed (the bank session is long gone); no
    readable answer for six hours → staff are told to check it by hand (it may have been paid) */
export async function sweepPayments(db: DB, now = new Date()) {
  const open = await db.select().from(payments).where(and(eq(payments.status, "pending"), or(eq(payments.gateway, "isunnymoney"), isNotNull(payments.returnedAt)), isNotNull(payments.authority),
    sql`${payments.createdAt} < ${new Date(now.getTime() - 2 * 60_000)}`, sql`${payments.createdAt} > ${new Date(now.getTime() - 6 * 3600_000)}`));
  let settled = 0, failed = 0;
  const creds = await loadPayCreds(db);
  for (const p of open) {
    const label = gatewayById(p.gateway, creds)?.label ?? p.gateway;
    const r = await completePayment(db, p.gateway, p.authority!, new URLSearchParams({ Status: "OK", status: "10", order_id: p.id })); // what the bank said when it sent the customer back
    const age = now.getTime() - p.createdAt.getTime();
    if (r.ok) { settled++; continue; }
    if (!r.pending) { failed++; continue; }
    if (!r.unanswered && age > 60 * 60_000) {
      await db.update(payments).set({ status: "failed", verifiedAt: now }).where(and(eq(payments.id, p.id), eq(payments.status, "pending")));
      failed++;
    } else if (age > 6 * 3600_000 - 5 * 60_000) {
      await tellFinance(db, "پرداخت " + p.id + " (" + p.amount.toLocaleString("fa-IR") + " تومان) شش ساعت بی‌پاسخ ماند؛ در پنل " + label + " بررسی کنید.");
    }
  }
  return { checked: open.length, settled, failed };
}

export const billingRpc = {
  /** POST /checkout/quote — validates a coupon and returns its rule (the cart prices it locally) */
  "billing.quote": method(z.tuple([z.string().max(40), amount]), async (ctx, [code, subtotal]) => {
    const c = await couponRule(ctx.db, code);
    const rule = { code: c.code, type: c.type, value: c.value };
    return { ...rule, discount: couponDiscount(rule, Math.max(0, subtotal)) };
  }),

  "billing.checkout": method(z.tuple([z.array(skuSchema).min(1).max(30), z.string().max(40).optional()]), async (ctx, [skus, coupon]) => {
    const a = needUser(ctx);
    // services the owner switched off take no new orders (admin › تنظیمات › «سرویس‌های قابل فروش»)
    const { services } = await getSettings(ctx.db);
    for (const s of skus) { const sv = skuService(s.t); if (sv && !serviceOn(services, sv)) fail(serviceOffMessage(sv)); }
    const cat = await catalog(ctx.db);
    // an extra IPv4 is bought for one of the buyer's own servers (the name on the invoice is the server's real name)
    for (const s of skus) {
      if (s.t !== "ip") continue;
      const [own] = await ctx.db.select({ name: servers.name }).from(servers).where(and(eq(servers.id, s.serverId), eq(servers.userId, a.uid)));
      if (!own) fail("سرور پیدا نشد.", 404);
      s.serverName = own!.name;
    }
    const priced = skus.map((s) => { const p = priceSku(s, cat); if ("error" in p) fail(p.error); return p as Exclude<typeof p, { error: string }>; });
    if (skus.some((s) => s.t === "domain" && /\.ir$/i.test(s.name))) {
      const [c] = await ctx.db.select().from(domainContacts).where(eq(domainContacts.userId, a.uid));
      if (!c?.irnicHandle) fail("برای ثبت دامنه .ir شناسه ایرنیک مالک لازم است؛ آن را در پنل، بخش دامنه‌ها ثبت کنید (مثل ab1234-irnic).");
    }
    return ctx.db.transaction(async (tx) => {
      const items = priced.map((p) => ({ desc: p.title + (p.meta ? "، " + p.meta : ""), amount: p.base }));
      const subtotal = items.reduce((s, i) => s + i.amount, 0);
      let code: string | null = null, couponId: string | null = null;
      if (coupon) {
        const c = await couponRule(tx, coupon, true);
        const discount = couponDiscount({ code: c.code, type: c.type, value: c.value }, subtotal);
        if (discount) items.push({ desc: "کد تخفیف " + c.code, amount: -discount });
        code = c.code; couponId = c.id;
      }
      // the campaign it came from: its discount code, else its link (admin › کمپین‌ها)
      const campaignId = await orderCampaign(tx, couponId);
      const id = await createInvoice(tx, a.uid, items, { dueDays: 3, coupon: code, campaignId, fulfil: skus.map((sku) => ({ type: "order" as const, sku })) });
      const inv = await loadInvoice(tx, id);
      return { id, userId: a.uid, date: "", due: "", status: "unpaid", items: inv!.items.map((i) => ({ desc: i.desc, amount: i.amount })), tax: inv!.taxRate, official: null, paidAt: "" };
    });
  }),

  /** wallet → settles now; gateway → { redirect } to the bank page */
  "billing.pay": method(z.tuple([z.string().max(40), z.enum(["wallet", "gateway"]), z.string().url().max(200).optional()]), async (ctx, [invId, how, origin]) => {
    const a = needUser(ctx);
    const settings = await getSettings(ctx.db);
    const inv = await loadInvoice(ctx.db, invId);
    if (!inv || inv.userId !== a.uid) fail("صورتحساب پیدا نشد.", 404);
    if (inv!.status === "paid" || inv!.status === "refunded") fail("این صورتحساب قبلا پرداخت شده است.");
    if (inv!.status === "cancelled") fail("این صورتحساب لغو شده است؛ سرویس آن دیگر وجود ندارد.");
    if (how === "wallet") {
      if (!settings.gateways.wallet) fail("پرداخت با کیف پول موقتا غیرفعال است.");
      await ctx.db.transaction((tx) => settleInvoice(tx, invId, "کیف پول", { wallet: true }));
      return { paid: true };
    }
    if (inv!.coupon && !inv!.couponCounted) {
      const [c] = await ctx.db.select().from(coupons).where(eq(coupons.code, inv!.coupon));
      if (couponGone(c)) fail(COUPON_GONE);
    }
    return startPayment(ctx, a.uid, inv!.gross, invId, "پرداخت صورتحساب " + invId, origin || "");
  }),

  "billing.topup": method(z.tuple([amount, z.string().url().max(200).optional()]), async (ctx, [amt, origin]) => {
    const a = needUser(ctx);
    if (amt < 100000) fail("حداقل مبلغ شارژ ۱۰۰٬۰۰۰ تومان است.");
    if (amt > 500_000_000) fail("حداکثر مبلغ شارژ ۵۰۰ میلیون تومان است.");
    return startPayment(ctx, a.uid, amt, null, "شارژ کیف پول گره", origin || "");
  }),

  /** buyer's legal details for an official (رسمی) invoice; national id: 10 digits (person) or 11 (company) */
  "billing.setOfficial": method(z.tuple([z.string().max(40), z.object({ name: z.string().max(120), nationalId: z.string().max(20), economicCode: z.string().max(20), address: z.string().max(300), postalCode: z.string().max(20) })]), async (ctx, [invId, raw]) => {
    const a = needUser(ctx);
    const en = (s: string) => s.replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))).replace(/\D/g, "");
    const info = { name: raw.name.trim(), nationalId: en(raw.nationalId), economicCode: en(raw.economicCode), address: raw.address.trim(), postalCode: en(raw.postalCode) };
    if (info.name.length < 2) fail("نام شخص یا شرکت را وارد کنید.");
    if (!/^\d{10}$|^\d{11}$/.test(info.nationalId)) fail("کد ملی ۱۰ رقم یا شناسه ملی شرکت ۱۱ رقم است.");
    if (info.nationalId.length === 10 && !validNationalCode(info.nationalId)) fail("کد ملی معتبر نیست.");
    if (info.economicCode && !/^\d{12}$|^\d{14}$/.test(info.economicCode)) fail("کد اقتصادی ۱۲ یا ۱۴ رقم است.");
    if (!/^\d{10}$/.test(info.postalCode)) fail("کد پستی ۱۰ رقم است.");
    if (info.address.length < 10) fail("نشانی کامل را وارد کنید.");
    const r = await ctx.db.update(invoices).set({ official: info }).where(and(eq(invoices.id, invId), eq(invoices.userId, a.uid))).returning({ id: invoices.id });
    if (!r.length) fail("صورتحساب پیدا نشد.", 404);
  }),

  /** a payment received outside the gateways (bank transfer, cash): its own permission and a reason (e.g. the bank
      reference). The ledger line says it was entered by staff, so it is never confused with a gateway-verified payment.
      Settling locks the invoice row and refuses a paid one, so a second click cannot pay it twice. */
  "billing.markPaid": method(z.tuple([z.string().max(40), reasonArg]), async (ctx, [invId, raw]) => {
    needPerm(ctx, "billing:adjust");
    const reason = needReason(raw);
    await ctx.db.transaction(async (tx) => {
      const [prev] = await tx.select({ status: invoices.status }).from(invoices).where(eq(invoices.id, invId));
      await settleInvoice(tx, invId, "ثبت دستی مدیر: " + reason.slice(0, 120));
      await staffAudit(tx, ctx, "ثبت پرداخت دستی", invId, { entity: "invoice", reason, before: { status: prev?.status }, after: { status: "paid" } });
    });
  }),

  /** staff: emails/SMSes the customer a reminder for an open invoice (at most once a day per invoice) */
  "billing.remind": method(z.tuple([z.string().max(40)]), async (ctx, [invId]) => {
    needStaff(ctx, "billing");
    const inv = await loadInvoice(ctx.db, invId);
    if (!inv) fail("صورتحساب پیدا نشد.", 404);
    if (inv!.status !== "unpaid" && inv!.status !== "overdue") fail("فقط برای صورتحساب پرداخت‌نشده می‌توان یادآوری فرستاد.");
    await enqueue(ctx.db, "notify.send", { userId: inv!.userId, kind: "billing", subject: "یادآوری صورتحساب " + inv!.id, text: "صورتحساب " + inv!.id + " به مبلغ " + inv!.gross.toLocaleString("fa-IR") + " تومان هنوز پرداخت نشده است.\nپرداخت: https://gereh.net/panel/billing" }, { dedupe: "staff-remind:" + inv!.id + ":" + new Date().toISOString().slice(0, 10) });
    await logAudit(ctx.db, actor(ctx), "ارسال یادآوری پرداخت", invId, ctx.ip);
  }),

  /** refunds a paid invoice to the customer's wallet (no gateway refund API exists; see the admin report).
      The invoice row is locked and must still be "paid", so a repeated request refunds once. */
  "billing.refund": method(z.tuple([z.string().max(40), reasonArg]), async (ctx, [invId, raw]) => {
    needPerm(ctx, "billing:refund");
    const reason = needReason(raw);
    await ctx.db.transaction(async (tx) => {
      const [inv] = await tx.select().from(invoices).where(eq(invoices.id, invId)).for("update");
      if (!inv) fail("صورتحساب پیدا نشد.", 404);
      if (inv!.status === "refunded") fail("این صورتحساب قبلاً بازگشت وجه شده است.", 409);
      if (inv!.status !== "paid") fail("فقط صورتحساب پرداخت‌شده قابل بازگشت وجه است.");
      const items = await tx.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, invId));
      const gross = invGross({ items, tax: inv!.taxRate });
      await tx.update(invoices).set({ status: "refunded" }).where(eq(invoices.id, invId));
      await tx.update(users).set({ balance: sql`${users.balance} + ${gross}` }).where(eq(users.id, inv!.userId));
      await tx.insert(transactions).values({ id: rid("TX"), userId: inv!.userId, type: "refund", amount: gross, method: "کیف پول", desc: "بازگشت وجه " + invId });
      await notify(tx, inv!.userId, "wallet", "مبلغ صورتحساب " + invId + " به کیف پول بازگشت");
      await staffAudit(tx, ctx, "بازگشت وجه " + gross.toLocaleString("fa-IR") + " تومان به کیف پول", invId, { entity: "invoice", reason, before: { status: "paid" }, after: { status: "refunded", amount: gross, userId: inv!.userId } });
    });
  }),

  /** a manual invoice; the idempotency key makes a double submit issue one invoice */
  "billing.createInvoice": method(z.tuple([z.object({ userId: z.string().max(40), due: z.string().max(20).optional(), items: z.array(z.object({ desc: z.string().min(1).max(200), amount }).strict()).min(1).max(50) }).strict(), opKey]), async (ctx, [d, key]) => {
    needStaff(ctx, "billing");
    const [u] = await ctx.db.select({ id: users.id }).from(users).where(and(eq(users.id, d.userId), eq(users.role, "user")));
    if (!u) fail("مشتری پیدا نشد.");
    if (d.items.some((i) => i.amount <= 0)) fail("مبلغ هر ردیف باید مثبت باشد.");
    return ctx.db.transaction(async (tx) => {
      if (!(await claimOp(tx, ctx, key, "createInvoice"))) return { duplicate: true };
      const id = await createInvoice(tx, d.userId, d.items.map((i) => ({ desc: i.desc.trim(), amount: i.amount })), { dueDays: 7 });
      await staffAudit(tx, ctx, "صدور صورتحساب دستی", id, { entity: "invoice", after: { userId: d.userId, items: d.items.length, net: d.items.reduce((s, i) => s + i.amount, 0) } });
      return { id, duplicate: false };
    });
  }),
};
