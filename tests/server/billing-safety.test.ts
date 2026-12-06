/* Regression tests for money paths found in the November 2026 audit:
   - an extra IPv4 can only be bought for one of the buyer's own servers;
   - a payment the gateway has verified is never lost: when no invoice can take it, it becomes wallet credit;
   - renewal invoices of a deleted server are cancelled and cannot be paid;
   - unpaid stopped servers are suspended like running ones. */
import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoices, jobs, payments, servers, tickets, transactions, users } from "@/server/db/schema";
import { cancelOpenRenewals, completePayment, createInvoice } from "@/server/rpc/billing";
import { asAdmin, asUser, call, db, fails, fresh } from "./helpers";

beforeEach(fresh);
const balance = async (id = "u1") => (await (await db()).select().from(users).where(eq(users.id, id)))[0].balance;
const authorityOf = (redirect: string) => new URLSearchParams(redirect.split("?")[1]).get("authority")!;

describe("extra IPv4 orders", () => {
  it("refuses another customer's server", async () => {
    await asUser(); // u1; srv-1200 belongs to u2
    expect(await fails("billing.checkout", [{ t: "ip", serverId: "srv-1200", serverName: "mine" }])).toContain("پیدا نشد");
  });

  it("uses the server's real name, not the one the browser sent", async () => {
    await asUser();
    const inv = await call<{ items: { desc: string }[] }>("billing.checkout", [{ t: "ip", serverId: "srv-1042", serverName: "<forged>" }]);
    expect(inv.items[0].desc).toContain("web-prod-1");
    expect(inv.items[0].desc).not.toContain("forged");
  });

  it("the worker does not open a ticket about a server the payer does not own", async () => {
    const d = await db();
    const { provisionIp } = await import("@/server/worker/provision");
    const before = (await d.select().from(tickets)).length;
    await provisionIp(d, { userId: "u1", invoiceId: "INV-X", index: 0, sku: { t: "ip", serverId: "srv-1200", serverName: "x" } } as never);
    expect((await d.select().from(tickets)).length).toBe(before);
  });
});

describe("a verified gateway payment is never lost", () => {
  it("credits the wallet when the invoice was refunded while the customer was at the bank", async () => {
    await asUser();
    const r = await call<{ redirect: string }>("billing.pay", "INV-14058", "gateway", "http://localhost:3000");
    const d = await db();
    await d.update(invoices).set({ status: "refunded" }).where(eq(invoices.id, "INV-14058"));
    const before = await balance();
    const [p] = await d.select().from(payments).where(eq(payments.invoiceId, "INV-14058"));
    const out = await completePayment(d, "sim", authorityOf(r.redirect), new URLSearchParams({ ok: "1" }));
    expect(out.ok).toBe(true);
    expect(await balance()).toBe(before + p.amount);
    expect((await d.select().from(payments).where(eq(payments.id, p.id)))[0].status).toBe("paid");
    // a repeated callback does not credit twice
    await completePayment(d, "sim", authorityOf(r.redirect), new URLSearchParams({ ok: "1" }));
    expect(await balance()).toBe(before + p.amount);
  });

  it("credits the wallet when settling the invoice fails after verification", async () => {
    await asUser();
    const d = await db();
    // an invoice whose fulfilment throws inside the settling transaction (an invalid renewal period → invalid date)
    const id = await createInvoice(d, "u1", [{ desc: "test", amount: 100_000 }]);
    await d.update(invoices).set({ fulfil: sql`'[{"type":"renew","kind":"server","id":"srv-1042","months":"bad"}]'::jsonb` }).where(eq(invoices.id, id));
    const r = await call<{ redirect: string }>("billing.pay", id, "gateway", "http://localhost:3000");
    const [p] = await d.select().from(payments).where(eq(payments.invoiceId, id));
    const before = await balance();
    const out = await completePayment(d, "sim", authorityOf(r.redirect), new URLSearchParams({ ok: "1" }));
    expect(out.ok).toBe(true);
    expect(out.message).toContain("کیف پول");
    expect(await balance()).toBe(before + p.amount);
    expect((await d.select().from(payments).where(eq(payments.id, p.id)))[0].status).toBe("paid");
    expect((await d.select().from(invoices).where(eq(invoices.id, id)))[0].status).toBe("unpaid");
    expect((await d.select().from(transactions).where(and(eq(transactions.userId, "u1"), eq(transactions.amount, p.amount))))).toHaveLength(1);
  });
});

describe("renewals of a deleted server", () => {
  it("are cancelled when the customer deletes the server, and cannot be paid", async () => {
    const d = await db();
    await d.update(users).set({ autoPay: false }).where(eq(users.id, "u1"));
    await d.update(servers).set({ paidUntil: new Date(Date.now() + 2 * 86400_000) }).where(eq(servers.id, "srv-1042"));
    await (await import("@/server/worker/billing")).renewals(d);
    const [inv] = await d.select().from(invoices).where(and(eq(invoices.status, "unpaid"), sql`${invoices.fulfil} @> '[{"id":"srv-1042"}]'::jsonb`));
    expect(inv).toBeTruthy();
    await asUser();
    await call("servers.remove", "srv-1042");
    expect((await d.select().from(invoices).where(eq(invoices.id, inv.id)))[0].status).toBe("cancelled");
    const before = await balance();
    expect(await fails("billing.pay", inv.id, "wallet")).toContain("لغو");
    expect(await balance()).toBe(before);
  });

  it("only single-renewal invoices of that service are cancelled", async () => {
    const d = await db();
    const keep = await createInvoice(d, "u1", [{ desc: "a", amount: 1000 }], { fulfil: [{ type: "renew", kind: "server", id: "srv-1043", months: 1 }] });
    const gone = await createInvoice(d, "u1", [{ desc: "b", amount: 1000 }], { fulfil: [{ type: "renew", kind: "server", id: "srv-1042", months: 1 }] });
    const ids = (await cancelOpenRenewals(d, "server", "srv-1042")).map((r) => r.id);
    expect(ids).toEqual([gone]);
    expect((await d.select().from(invoices).where(eq(invoices.id, keep)))[0].status).toBe("unpaid");
  });

  it("are cancelled when the worker terminates an unpaid server", async () => {
    const d = await db();
    const id = await createInvoice(d, "u1", [{ desc: "renew", amount: 1000 }], { fulfil: [{ type: "renew", kind: "server", id: "srv-1042", months: 1 }] });
    await d.update(servers).set({ status: "suspended", suspendedAt: new Date(Date.now() - 15 * 86400_000), paidUntil: new Date(Date.now() - 22 * 86400_000) }).where(eq(servers.id, "srv-1042"));
    await (await import("@/server/worker/billing")).overdue(d);
    expect(await d.select().from(servers).where(eq(servers.id, "srv-1042"))).toHaveLength(0);
    expect((await d.select().from(invoices).where(eq(invoices.id, id)))[0].status).toBe("cancelled");
  });
});

describe("overdue", () => {
  it("suspends an unpaid server that is switched off, too", async () => {
    const d = await db();
    await d.update(servers).set({ status: "stopped", billing: "monthly", paidUntil: new Date(Date.now() - 8 * 86400_000) }).where(eq(servers.id, "srv-1042"));
    await (await import("@/server/worker/billing")).overdue(d);
    expect((await d.select().from(servers).where(eq(servers.id, "srv-1042")))[0].status).toBe("suspended");
  });
});

describe("staff still settle normally", () => {
  it("markPaid refuses a cancelled invoice", async () => {
    const d = await db();
    const id = await createInvoice(d, "u1", [{ desc: "x", amount: 1000 }], { fulfil: [{ type: "renew", kind: "server", id: "srv-gone", months: 1 }] });
    await cancelOpenRenewals(d, "server", "srv-gone");
    await asAdmin();
    expect(await fails("billing.markPaid", id, "کارت‌به‌کارت")).toContain("لغو");
    expect((await d.select().from(jobs).where(eq(jobs.type, "provision.server")))).toHaveLength(0);
  });
});

describe("server transfer to a team member", () => {
  it("cancels the old owner's open renewal so the new owner is billed", async () => {
    const d = await db();
    const { teamMembers } = await import("@/server/db/schema");
    await d.insert(teamMembers).values({ id: "tm-t", ownerId: "u1", memberId: "u2", role: "admin" });
    const old = await createInvoice(d, "u1", [{ desc: "renew", amount: 1000 }], { fulfil: [{ type: "renew", kind: "server", id: "srv-1042", months: 1 }] });
    await asUser();
    await call("team.transferServers", ["srv-1042"], "u2", "user2@mail.ir");
    expect((await d.select().from(invoices).where(eq(invoices.id, old)))[0].status).toBe("cancelled");
    await d.update(servers).set({ paidUntil: new Date(Date.now() + 2 * 86400_000), billing: "monthly" }).where(eq(servers.id, "srv-1042"));
    await (await import("@/server/worker/billing")).renewals(d);
    const issued = await d.select().from(invoices).where(and(eq(invoices.status, "unpaid"), sql`${invoices.fulfil} @> '[{"id":"srv-1042"}]'::jsonb`));
    expect(issued.map((i) => i.userId)).toEqual(["u2"]);
  });
});

describe("team invitations", () => {
  it("the email links to this site, whatever origin the browser sent", async () => {
    const { outbox } = await import("@/server/messaging");
    await asUser();
    await call("team.invite", "sara@example.com", "tech", "https://evil.example");
    const mail = outbox.find((m) => m.subject?.startsWith("دعوت"))!;
    expect(mail.text).not.toContain("evil.example");
    expect(mail.text).toContain("/team/accept?token=");
  });

  it("staff cannot join a customer's team (their session would act without a team role)", async () => {
    const { outbox } = await import("@/server/messaging");
    await asUser();
    await call("team.invite", "kaveh@gereh.net", "billing", "http://localhost:3000");
    const token = /token=([\w-]+)/.exec(outbox.find((m) => m.subject?.startsWith("دعوت"))!.text)![1];
    const { login } = await import("./helpers");
    await login("kaveh@gereh.net");
    expect(await fails("team.accept", token)).toContain("مدیران");
  });
});

describe("production configuration guards", () => {
  it("the payment simulator is never offered by a production server outside demo mode", async () => {
    const { gatewayById, gatewaysFor } = await import("@/server/pay/gateways");
    const none = { zarinpal: { secret: "", sandbox: false, source: "" as const }, idpay: { secret: "", sandbox: false, source: "" as const }, isunnymoney: { secret: "", sandbox: false, source: "" as const } };
    vi.stubEnv("DEMO", "0");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PAY_SIMULATOR", "1");
    vi.stubEnv("ZARINPAL_MERCHANT", "");
    vi.stubEnv("IDPAY_API_KEY", "");
    try {
      expect(gatewayById("sim", none)).toBeNull();
      expect(gatewaysFor({ gateways: { zarinpal: true, idpay: true } }, none)).toEqual([]);
      vi.stubEnv("DEMO", "1");
      expect(gatewayById("sim", none)?.id).toBe("sim");
    } finally { vi.unstubAllEnvs(); }
  });

  it("HMAC-derived secrets refuse the public fallback in production", async () => {
    const { appSecret } = await import("@/server/secrets");
    vi.stubEnv("APP_SECRET", "");
    try {
      expect(appSecret("x")).toBe("x");
      vi.stubEnv("NODE_ENV", "production");
      expect(() => appSecret()).toThrow(/APP_SECRET/);
      vi.stubEnv("APP_SECRET", "s".repeat(40));
      expect(appSecret()).toBe("s".repeat(40));
    } finally { vi.unstubAllEnvs(); }
  });
});

describe("hourly meters are never retried", () => {
  it("a failed billing.hourly run is marked failed, not re-queued (a retry would charge again)", async () => {
    const d = await db();
    const { enqueue } = await import("@/server/jobs");
    const { drain, NO_RETRY } = await import("@/server/worker");
    expect([...NO_RETRY]).toEqual(expect.arrayContaining(["billing.hourly", "vps.billing", "paas.billing", "storage.billing", "mail.billing"]));
    await enqueue(d, "billing.hourly");
    await d.execute(sql`alter table servers rename to servers_gone`);
    const err = console.error; console.error = () => {};
    try { await drain(d, 5, { only: ["billing.hourly"] }); } finally { console.error = err; await d.execute(sql`alter table servers_gone rename to servers`); }
    const rows = await d.select().from(jobs).where(eq(jobs.type, "billing.hourly"));
    expect(rows.map((r) => r.status)).toEqual(["failed"]);
  });

  it("other jobs keep their retries", async () => {
    const d = await db();
    const { retry } = await import("@/server/jobs");
    await d.insert(jobs).values({ type: "notify.send", payload: {}, runAt: new Date() });
    const [j] = await d.select().from(jobs).where(eq(jobs.type, "notify.send"));
    expect(await retry(d, j.id, 1, "x")).toBe(false);
    expect(await retry(d, j.id, 1, "x", true)).toBe(true);
  });
});

describe("staff payment reminder", () => {
  it("really queues a message to the customer, once a day per invoice", async () => {
    const d = await db();
    const id = await createInvoice(d, "u1", [{ desc: "x", amount: 1000 }]);
    await asAdmin();
    await call("billing.remind", id);
    await call("billing.remind", id);
    const queued = (await d.select().from(jobs).where(eq(jobs.type, "notify.send"))).filter((j) => JSON.stringify(j.payload).includes("یادآوری صورتحساب " + id));
    expect(queued).toHaveLength(1);
    await asUser();
    expect(await fails("billing.remind", id)).toBeTruthy();
  });
});
