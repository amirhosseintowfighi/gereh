import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoices, payments } from "@/server/db/schema";
import { buildState } from "@/server/state";
import { completePayment, sweepPayments } from "@/server/rpc/billing";
import { context } from "@/server/ctx";
import { asAdmin, asUser, call, db, fails, fresh, login } from "./helpers";

beforeEach(fresh);
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

type Req = { url: string; body: Record<string, unknown>; ua: string };
/** a fake iSunnyMoney: answers /request and /verify from `verifyStatus`, and records what it was sent */
function fakeIsunny(verify: () => Record<string, unknown> | "throw") {
  const seen: Req[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    seen.push({ url: String(url), body, ua: (init.headers as Record<string, string>)["user-agent"] });
    if (String(url).endsWith("/request")) return new Response(JSON.stringify({ success: true, data: { authority: 900000 + seen.length, payment_link: "https://pay.example/" + seen.length } }), { status: 200 });
    const v = verify();
    if (v === "throw") return new Response("<html>Forbidden</html>", { status: 403 });
    return new Response(JSON.stringify({ success: true, data: v }), { status: 200 });
  });
  return seen;
}

async function useIsunnyOnly() {
  await asAdmin();
  await call("admin.setPayGateway", "isunnymoney", { secret: "merchant-key-123" });
  await call("admin.saveSettings", { gateways: { zarinpal: false, idpay: false, isunnymoney: true, wallet: true } });
}

describe("iSunnyMoney", () => {
  it("starts with an integer order number from 100001, Toman, our callback with the payment id, and settles on paid", async () => {
    await useIsunnyOnly();
    let status: Record<string, unknown> = { status: "paid", trans_id: "T-1", amount: 0 };
    const seen = fakeIsunny(() => status);
    await asUser();
    const [inv] = await (await db()).select().from(invoices).where(eq(invoices.id, "INV-14058"));
    expect(inv.status).not.toBe("paid");
    const r = await call<{ redirect: string }>("billing.pay", "INV-14058", "gateway", "https://gereh.test");
    expect(r.redirect).toBe("https://pay.example/1");
    const req = seen[0];
    expect(req.url).toBe("https://core.isunnymoney.com/request");
    expect(req.body).toMatchObject({ currency: "IRT", merchant: "merchant-key-123", order_id: 100001 });
    expect(typeof req.body.order_id).toBe("number");
    expect(req.ua).toBe("Gereh/1.0");
    const [p] = await (await db()).select().from(payments).where(eq(payments.gateway, "isunnymoney"));
    expect(req.body.callback).toBe("https://gereh.test/api/pay/callback/isunnymoney?pid=" + p.id);
    expect(req.body.amount).toBe(p.amount);

    // a second payment gets the next order number
    await call("billing.pay", "INV-14058", "gateway", "https://gereh.test");
    expect(seen[1].body.order_id).toBe(100002);

    // the callback names our payment only; the amount is checked against the gateway's answer
    status = { status: "paid", trans_id: "T-1", amount: p.amount };
    const done = await completePayment(await db(), "isunnymoney", "", new URLSearchParams({ pid: p.id }));
    expect(done.ok).toBe(true);
    expect(seen.at(-1)!.body).toEqual({ authority: Number(p.authority), merchant: "merchant-key-123" });
    expect((await (await db()).select().from(invoices).where(eq(invoices.id, "INV-14058")))[0].status).toBe("paid");
  });

  it("a different amount is never settled; refused → failed", async () => {
    await useIsunnyOnly();
    let status: Record<string, unknown> = {};
    fakeIsunny(() => status);
    await asUser();
    await call("billing.pay", "INV-14058", "gateway", "https://gereh.test");
    const [p] = await (await db()).select().from(payments).where(eq(payments.gateway, "isunnymoney"));
    status = { status: "paid", amount: p.amount - 1000 };
    expect((await completePayment(await db(), "isunnymoney", "", new URLSearchParams({ pid: p.id }))).ok).toBe(false);
    expect((await (await db()).select().from(invoices).where(eq(invoices.id, "INV-14058")))[0].status).not.toBe("paid");

    await call("billing.pay", "INV-14058", "gateway", "https://gereh.test");
    const [p2] = await (await db()).select().from(payments).where(and(eq(payments.gateway, "isunnymoney"), eq(payments.status, "pending")));
    status = { status: "canceled" };
    expect((await completePayment(await db(), "isunnymoney", "", new URLSearchParams({ pid: p2.id }))).ok).toBe(false);
    expect((await (await db()).select().from(payments).where(eq(payments.id, p2.id)))[0].status).toBe("failed");
  });

  it("no payment is left hanging: pending stays open, the sweep settles it, or fails it after an hour", async () => {
    await useIsunnyOnly();
    let status: Record<string, unknown> | "throw" = { status: "pending" };
    fakeIsunny(() => status);
    await asUser();
    await call("billing.pay", "INV-14058", "gateway", "https://gereh.test");
    const [p] = await (await db()).select().from(payments).where(eq(payments.gateway, "isunnymoney"));
    const back = await completePayment(await db(), "isunnymoney", "", new URLSearchParams({ pid: p.id }));
    expect(back).toMatchObject({ ok: false, pending: true });
    expect((await (await db()).select().from(payments).where(eq(payments.id, p.id)))[0].status).toBe("pending");

    // a firewall page instead of JSON: still open (it may have been paid)
    status = "throw";
    const in10 = new Date(p.createdAt.getTime() + 10 * 60_000);
    await sweepPayments(await db(), in10);
    expect((await (await db()).select().from(payments).where(eq(payments.id, p.id)))[0].status).toBe("pending");

    // still "pending" after an hour: the bank session is gone
    status = { status: "pending" };
    await sweepPayments(await db(), new Date(p.createdAt.getTime() + 61 * 60_000));
    expect((await (await db()).select().from(payments).where(eq(payments.id, p.id)))[0].status).toBe("failed");

    // and a paid one is settled by the sweep without the customer coming back
    await call("billing.pay", "INV-14058", "gateway", "https://gereh.test");
    const [p2] = await (await db()).select().from(payments).where(and(eq(payments.gateway, "isunnymoney"), eq(payments.status, "pending")));
    status = { status: "paid", amount: p2.amount, trans_id: "T-9" };
    expect(await sweepPayments(await db(), new Date(p2.createdAt.getTime() + 5 * 60_000))).toMatchObject({ settled: 1 });
    expect((await (await db()).select().from(invoices).where(eq(invoices.id, "INV-14058")))[0].status).toBe("paid");
  });
});

describe("gateway credentials from the panel", () => {
  it("a key saved in the panel wins over the environment, is never returned, and only billing staff manage it", async () => {
    vi.stubEnv("ZARINPAL_MERCHANT", "env-merchant-0000");
    await asAdmin();
    type V = { id: string; set: boolean; source: string; tail: string; sandbox: boolean }[];
    let v = await call<V>("admin.payGateways");
    expect(v.find((x) => x.id === "zarinpal")).toMatchObject({ set: true, source: "env", tail: "…0000" });
    v = await call<V>("admin.setPayGateway", "zarinpal", { secret: "panel-merchant-1234" });
    expect(v.find((x) => x.id === "zarinpal")).toMatchObject({ source: "panel", tail: "…1234" });
    expect(JSON.stringify(v)).not.toContain("panel-merchant");
    v = await call<V>("admin.setPayGateway", "zarinpal", { sandbox: true });
    expect(v.find((x) => x.id === "zarinpal")!.sandbox).toBe(true);
    v = await call<V>("admin.setPayGateway", "zarinpal", { secret: "" });
    expect(v.find((x) => x.id === "zarinpal")).toMatchObject({ source: "env", tail: "…0000" });
    expect(await fails("admin.setPayGateway", "zarinpal", { secret: "has space here" })).toContain("معتبر نیست");
    // the state the panel loads never carries a key
    const c = await context();
    expect(JSON.stringify((await buildState(c.db, c.auth, "admin")).db)).not.toContain("panel-merchant");

    await login("kaveh@gereh.net"); // support
    await fails("admin.setPayGateway", "zarinpal", { secret: "x-123456" });
    await fails("admin.payGateways");
    await asUser();
    await fails("admin.payGateways");
  });
});

describe("services switched off for sale", () => {
  const vpsSku = { t: "plan", kind: "cloud", plan: "c1", loc: "thr", cycle: "m", os: "debian" };
  it("a switched-off service takes no new order from customers; the rest and existing services are untouched", async () => {
    await asAdmin();
    await call("admin.saveSettings", { services: { vps: false, paas: false } });
    const c = await context();
    expect((await buildState(c.db, null, "customer")).db.settings.services).toMatchObject({ vps: false, paas: false, hosting: true });

    await asUser();
    expect(await fails("billing.checkout", [vpsSku])).toContain("فعلاً برای خرید جدید ارائه نمی‌شود");
    expect(await fails("paas.createApp", { name: "off-app", stack: "docker", source: "image", gitUrl: "", gitBranch: "main", image: "nginx:1.27", rootDir: "", buildCommand: "", startCommand: "", port: 80, planId: "app-s", instances: 1, diskGb: 0, env: [] })).toContain("گره اپ");
    // hosting is still on sale
    await call("billing.checkout", [{ t: "hosting", plan: "h1", yearly: false }]);
    // what the customer already has keeps working: renewing hosting is not a new purchase
    const st = await buildState((await context()).db, (await context()).auth, "customer");
    await call("hosting.renew", st.db.hosting[0].id, 1);

    // staff are not stopped
    await asAdmin();
    await call("admin.saveSettings", { services: { vps: true } });
    await asUser();
    await call("billing.checkout", [vpsSku]);
  });

  it("only staff with the settings area switch services", async () => {
    await asUser();
    await fails("admin.saveSettings", { services: { vps: false } });
    await asAdmin();
    await fails("admin.saveSettings", { services: { nope: false } });
  });
});

describe("the bank's return link", () => {
  it("sends the customer back to the site's public address, not the app's internal one", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://gereh.example");
    const { SITE_URL } = await import("@/lib/seo");
    const { GET } = await import("@/app/api/pay/callback/[gateway]/route");
    const res = await GET(new Request("https://localhost:3000/api/pay/callback/zarinpal?Authority=nope&Status=OK"), { params: Promise.resolve({ gateway: "zarinpal" }) } as never);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")!.startsWith(SITE_URL + "/panel/billing?failed=1")).toBe(true);
    expect(res.headers.get("location")).not.toContain("localhost");
  });
});
