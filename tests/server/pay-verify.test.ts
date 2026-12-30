/* PAY-01: when Zarinpal or IDPay does not answer the verify call, the payment stays open and is asked again;
   only a clear "no" from the gateway fails it. */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifications, payments, users } from "@/server/db/schema";
import { IdPay, Zarinpal } from "@/server/pay/gateways";
import { completePayment, sweepPayments } from "@/server/rpc/billing";
import { asUser, db, fresh } from "./helpers";

beforeEach(fresh);
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

type Reply = { status?: number; body: unknown } | "timeout";
/** the gateway's next answers, in order (the last one repeats) */
function gateway(...replies: Reply[]) {
  let i = 0;
  const bodies: unknown[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_u, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    const r = replies[Math.min(i++, replies.length - 1)];
    if (r === "timeout") throw new DOMException("timed out", "TimeoutError");
    return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status: r.status ?? 200 });
  });
  return bodies;
}
const HTML: Reply = { status: 502, body: "<html>502</html>" };
const zpOk = new URLSearchParams({ Status: "OK" }), idOk = new URLSearchParams({ status: "10", order_id: "p1" });

describe("verify: no answer is not a refusal", () => {
  it.each<[string, Reply]>([
    ["a 502 page", HTML], ["a timeout", "timeout"], ["an empty object", { body: {} }], ["a 500 with JSON", { status: 500, body: { data: { code: -51 } } }],
    ["too many attempts (-12)", { body: { data: [], errors: { code: -12 } } }], ["paid without a reference", { body: { data: { code: 100 } } }],
  ])("zarinpal: %s stays undecided", async (_n, r) => {
    gateway(r); vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await new Zarinpal("m").verify("A1", 1000, zpOk)).toMatchObject({ ok: false, pending: true, unanswered: true });
  });
  it.each<[string, Reply]>([["a 502 page", HTML], ["a timeout", "timeout"], ["an empty object", { body: {} }], ["still waiting (10)", { body: { status: 10 } }]])("idpay: %s stays undecided", async (_n, r) => {
    gateway(r); vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await new IdPay("k").verify("A1", 1000, idOk)).toMatchObject({ ok: false, pending: true, unanswered: true });
  });

  it("a clear refusal, a cancelled payment or a wrong amount is final", async () => {
    gateway({ body: { data: [], errors: { code: -51 } } });
    expect((await new Zarinpal("m").verify("A1", 1000, zpOk) as { pending?: boolean }).pending).toBeUndefined();
    expect((await new Zarinpal("m").verify("A1", 1000, new URLSearchParams({ Status: "NOK" })) as { pending?: boolean }).pending).toBeUndefined();
    gateway({ status: 406, body: { error_code: 53, error_message: "x" } });
    expect((await new IdPay("k").verify("A1", 1000, idOk) as { pending?: boolean }).pending).toBeUndefined();
    gateway({ body: { status: 100, amount: 10, track_id: 1 } });
    expect((await new IdPay("k").verify("A1", 1000, idOk) as { pending?: boolean }).pending).toBeUndefined();
  });

  it("paid answers still settle", async () => {
    gateway({ body: { data: { code: 101, ref_id: 77 } } });
    expect(await new Zarinpal("m").verify("A1", 1000, zpOk)).toEqual({ ok: true, refId: "77" });
    gateway({ body: { status: 100, amount: "10000", payment: { track_id: "88" } } });
    expect(await new IdPay("k").verify("A1", 1000, idOk)).toEqual({ ok: true, refId: "88" });
  });
});

describe("pay.sweep asks again", () => {
  const AMOUNT = 50_000;
  const row = async () => (await (await db()).select().from(payments).where(eq(payments.id, "p1")))[0];
  const balance = async () => Number((await (await db()).select().from(users).where(eq(users.id, "u1")))[0].balance);
  async function open(gw: "zarinpal" | "idpay", minutesAgo = 5) {
    vi.stubEnv("ZARINPAL_MERCHANT", "merchant-1"); vi.stubEnv("IDPAY_API_KEY", "key-1");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await asUser();
    await (await db()).insert(payments).values({ id: "p1", userId: "u1", amount: AMOUNT, gateway: gw, authority: "A1", createdAt: new Date(Date.now() - minutesAgo * 60_000) });
  }

  it.each([
    ["zarinpal", zpOk, { data: { code: 100, ref_id: 77 } }],
    ["idpay", idOk, { status: 100, amount: AMOUNT * 10, track_id: 77 }],
  ] as const)("%s: the callback finds the gateway down, the sweep settles it once", async (gw, cb, paid) => {
    await open(gw);
    const before = await balance();
    const sent = gateway(HTML, HTML, { body: paid });
    expect(await completePayment(await db(), gw, "A1", cb)).toMatchObject({ ok: false, pending: true });
    expect((await row()).status).toBe("pending");
    expect(await sweepPayments(await db())).toMatchObject({ checked: 1, settled: 0, failed: 0 });
    expect(await sweepPayments(await db())).toMatchObject({ checked: 1, settled: 1 });
    expect(await row()).toMatchObject({ status: "paid", refId: "77" });
    expect(await sweepPayments(await db())).toMatchObject({ checked: 0 });
    expect(await balance()).toBe(before + AMOUNT);
    if (gw === "idpay") expect(sent[2]).toMatchObject({ order_id: "p1" });
  });

  it("a customer still on the bank page is left alone", async () => {
    await open("zarinpal");
    const sent = gateway({ body: { data: [], errors: { code: -51 } } });
    expect(await sweepPayments(await db())).toMatchObject({ checked: 0 });
    expect(sent).toEqual([]);
    expect((await row()).status).toBe("pending");
  });

  it("a refusal on a later try fails it", async () => {
    await open("zarinpal");
    gateway(HTML, { body: { data: [], errors: { code: -51 } } });
    await completePayment(await db(), "zarinpal", "A1", zpOk);
    expect(await sweepPayments(await db())).toMatchObject({ failed: 1 });
    expect((await row()).status).toBe("failed");
  });

  it("unanswered for six hours: it stays open and staff are told, naming the gateway", async () => {
    await open("zarinpal", 5 * 60 + 57);
    gateway(HTML);
    await completePayment(await db(), "zarinpal", "A1", zpOk);
    await sweepPayments(await db());
    expect((await row()).status).toBe("pending");
    const n = await (await db()).select().from(notifications);
    expect(n.some((x) => x.text.includes("p1") && x.text.includes("زرین‌پال"))).toBe(true);
  });
});
