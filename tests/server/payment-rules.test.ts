/* PAY-02: a coupon is used up by paid orders only. PAY-03: the bank returns to our own address.
   PAY-04: a "paid" answer without an amount is never settled by itself. */
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { coupons, invoices, notifications, payments, users } from "@/server/db/schema";
import { completePayment, sweepPayments } from "@/server/rpc/billing";
import { asAdmin, asUser, call, db, fails, fresh } from "./helpers";

beforeEach(fresh);
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const sku = [{ t: "hosting", plan: "h1", yearly: false }];
const order = async (code?: string) => (await call<{ id: string }>("billing.checkout", sku, code)).id;
const used = async () => (await (await db()).select().from(coupons).where(eq(coupons.code, "WELCOME")))[0].used;
const set = async (v: { used: number; limit: number }) => (await db()).update(coupons).set(v).where(eq(coupons.code, "WELCOME"));

describe("coupons (PAY-02)", () => {
  it("unpaid orders do not use up the capacity; a paid one counts once", async () => {
    await set({ used: 0, limit: 2 });
    await asUser();
    const ids = [await order("WELCOME"), await order("WELCOME"), await order("WELCOME")];
    expect(await used()).toBe(0);
    await call("billing.pay", ids[0], "wallet");
    expect(await used()).toBe(1);
  });
  it("the limit holds when paying: an order whose code ran out meanwhile is refused before any money moves", async () => {
    await set({ used: 0, limit: 1 });
    await asUser();
    const [a, b] = [await order("WELCOME"), await order("WELCOME")];
    await call("billing.pay", a, "wallet");
    const before = (await (await db()).select().from(users).where(eq(users.id, "u1")))[0].balance;
    expect(await fails("billing.pay", b, "wallet")).toContain("ظرفیت کد تخفیف");
    expect(await fails("billing.pay", b, "gateway", "https://gereh.test")).toContain("ظرفیت کد تخفیف");
    expect((await (await db()).select().from(users).where(eq(users.id, "u1")))[0].balance).toBe(before);
    expect(await used()).toBe(1);
  });
  it("money the bank already took is honoured even when the code ran out meanwhile", async () => {
    await set({ used: 0, limit: 1 });
    await asUser();
    const id = await order("WELCOME");
    await call("billing.pay", id, "gateway", "https://gereh.test");
    const d = await db();
    const [p] = await d.select().from(payments).where(eq(payments.invoiceId, id));
    await set({ used: 1, limit: 1 });
    expect((await completePayment(d, "sim", p.authority!, new URLSearchParams({ ok: "1" }))).ok).toBe(true);
    expect((await d.select().from(invoices).where(eq(invoices.id, id)))[0].status).toBe("paid");
  });
  it("migration 0055 gives back what unpaid orders had taken, and can run twice", async () => {
    await asUser();
    const paid = await order("WELCOME"); await order("WELCOME"); await order("WELCOME");
    await call("billing.pay", paid, "wallet");
    const d = await db();
    await set({ used: 13, limit: 50 }); // 10 older uses with no invoice left, plus these three orders, as the old code counted them
    await d.execute(sql`update invoices set coupon_counted = null`);
    const run = async () => { for (const q of readFileSync("drizzle/0055_coupon_used_on_payment.sql", "utf8").split("--> statement-breakpoint")) await d.execute(sql.raw(q)); };
    await run();
    expect(await used()).toBe(11);
    await run();
    expect(await used()).toBe(11);
  });
});

/** a fake Zarinpal that records the callback it was given */
function bank(calls: Record<string, unknown>[], verify: Record<string, unknown> = {}) {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)); calls.push(body);
    if (String(url).includes("isunnymoney")) return new Response(JSON.stringify({ success: true, data: String(url).endsWith("/request") ? { authority: 900001, payment_link: "https://pay.example/1" } : verify }), { status: 200 });
    return new Response(JSON.stringify({ data: { code: 100, authority: "A1" } }), { status: 200 });
  });
}

describe("the bank's return address (PAY-03)", () => {
  it("in production it is the site's own address, whatever the browser says", async () => {
    await asAdmin();
    await call("admin.setPayGateway", "zarinpal", { secret: "merchant-0000" });
    await asUser();
    const id = await order(), calls: Record<string, unknown>[] = [];
    bank(calls);
    vi.stubEnv("DEMO", "0");
    await call("billing.pay", id, "gateway", "https://evil.example");
    expect(calls[0].callback_url).toBe("https://gereh.net/api/pay/callback/zarinpal");
  });
});

describe("iSunnyMoney without an amount (PAY-04)", () => {
  it("is not settled: it waits for staff, who are told once", async () => {
    await asAdmin();
    await call("admin.setPayGateway", "isunnymoney", { secret: "merchant-0000" });
    await call("admin.saveSettings", { gateways: { zarinpal: false, idpay: false, isunnymoney: true, wallet: true } });
    await asUser();
    const id = await order(), d = await db();
    bank([], { status: "paid", trans_id: "T-1" });
    await call("billing.pay", id, "gateway", "https://gereh.test");
    const [p] = await d.select().from(payments).where(eq(payments.invoiceId, id));
    expect(await completePayment(d, "isunnymoney", "", new URLSearchParams({ pid: p.id }))).toMatchObject({ ok: false, pending: true });
    await sweepPayments(d, new Date(p.createdAt.getTime() + 90 * 60_000));
    expect((await d.select().from(payments).where(eq(payments.id, p.id)))[0].status).toBe("pending");
    expect((await d.select().from(invoices).where(eq(invoices.id, id)))[0].status).toBe("unpaid");
    const told = (await d.select().from(notifications)).filter((n) => n.text.includes(p.id) && n.text.includes("مبلغ")).map((n) => n.userId);
    expect(told.length).toBeGreaterThan(0);
    expect(new Set(told).size).toBe(told.length); // each of them once
  });
});
