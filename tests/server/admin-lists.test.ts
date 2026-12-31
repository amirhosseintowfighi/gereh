/* ARCH-01: the staff customer and invoice lists are searched, filtered, sorted and paged by the server; the admin
   state carries totals and only the customers its own records name. */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { invGross } from "@/lib/money";
import { readAuth } from "@/server/auth";
import { invoiceItems, invoices, users } from "@/server/db/schema";
import { hashPassword } from "@/server/password";
import { DEMO_PASSWORD } from "@/server/seed";
import { buildState } from "@/server/state";
import type { Invoice, User } from "@/lib/types";
import { asAdmin, asUser, call, db, fails, fresh, login } from "./helpers";

type Page<T> = { total: number; offset: number; limit: number; rows: T[] };
type InvRow = Invoice & { customer: string };
const userList = (q: object = {}) => call<Page<User>>("admin.userList", q);
const invoiceList = (q: object = {}) => call<Page<InvRow>>("admin.invoiceList", q);
const state = async () => { const d = await db(); return (await buildState(d, await readAuth(d), "admin")).db; };
const staff = async (role: "sales" | "viewer") => {
  await (await db()).insert(users).values({ id: "st-" + role, name: role, email: role + "@gereh.net", passwordHash: await hashPassword(DEMO_PASSWORD), role: "admin", staffRole: role, referralCode: "R" + role });
  await login(role + "@gereh.net");
};
/** customers and paid invoices beyond the demo data */
const many = async (n: number) => {
  const d = await db();
  await d.insert(users).values(Array.from({ length: n }, (_, i) => ({ id: "m" + i, name: "مشتری " + i, email: "m" + i + "@many.test", phone: "", passwordHash: "x", referralCode: "M" + i, balance: i * 1000 })));
  await d.insert(invoices).values(Array.from({ length: n }, (_, i) => ({ id: "INV-M" + i, userId: "m" + i, status: "paid", taxRate: i % 2 ? 9 : 10, dueAt: new Date(), createdAt: new Date(Date.UTC(2020, 0, 1) + i * 60_000) })));
  await d.insert(invoiceItems).values(Array.from({ length: n }, (_, i) => ({ invoiceId: "INV-M" + i, desc: "شرح " + i, amount: 12_345 * (i + 1) })));
};

beforeEach(async () => { await fresh(); await asAdmin(); });

describe("admin.userList", () => {
  it("pages through every customer once, without staff", async () => {
    await many(30);
    const d = await db();
    const all = (await d.select().from(users)).filter((u) => u.role === "user");
    const seen: string[] = [];
    for (let o = 0; ; o += 25) { const p = await userList({ offset: o, limit: 25 }); expect(p.total).toBe(all.length); seen.push(...p.rows.map((r) => r.id)); if (o + 25 >= p.total) break; }
    expect(seen.length).toBe(all.length);
    expect(new Set(seen)).toEqual(new Set(all.map((u) => u.id)));
  });
  it("searches name, email and mobile (Persian digits too), literally", async () => {
    expect((await userList({ q: "DEMO@gereh" })).rows.map((r) => r.id)).toEqual(["u1"]);
    expect((await userList({ q: "۰۹۱۲۱۲۳۴۵۶۷" })).rows.map((r) => r.id)).toEqual(["u1"]);
    expect((await userList({ q: "امیر رضایی" })).rows.map((r) => r.id)).toContain("u1");
    expect((await userList({ q: "%" })).total).toBe(0);
  });
  it("filters and sorts on the server", async () => {
    const p = await userList({ kyc: "pending", limit: 100 });
    expect(p.total).toBeGreaterThan(0);
    expect(p.rows.every((r) => r.kyc === "pending")).toBe(true);
    const b = (await userList({ sort: "balance", dir: "desc", limit: 100 })).rows.map((r) => r.balance);
    expect(b).toEqual([...b].sort((x, y) => y - x));
    const s = (await userList({ sort: "services", dir: "desc", limit: 100 })).rows;
    expect(s[0].services).toBeGreaterThan(0);
    expect(s.map((r) => r.services)).toEqual(s.map((r) => r.services).sort((x, y) => y - x));
  });
  it("without the contact permission details are masked and cannot be searched", async () => {
    await staff("sales");
    const u1 = (await userList({ q: "امیر رضایی" })).rows.find((r) => r.id === "u1")!;
    expect(u1.email).toBe("d•••@gereh.net");
    expect(u1.phone).toBe("0912•••4567");
    expect((await userList({ q: "demo@" })).total).toBe(0);
  });
  it("refuses customers, unknown fields and oversized pages", async () => {
    await expect(userList({ limit: 1000 })).rejects.toThrow();
    await expect(userList({ sort: "passwordHash" })).rejects.toThrow();
    await asUser();
    expect(await fails("admin.userList", {})).toContain("اجازه");
    expect(await fails("admin.customerOptions", {})).toContain("اجازه");
    expect(await fails("admin.invoiceList", {})).toContain("اجازه");
  });
});

describe("admin.customerOptions", () => {
  it("finds a few customers by text and always includes the chosen one", async () => {
    await many(60);
    const o = await call<User[]>("admin.customerOptions", { q: "many.test", id: "u1" });
    expect(o[0].id).toBe("u1");
    expect(o.length).toBeLessThanOrEqual(21);
    expect((await call<User[]>("admin.customerOptions", { q: "m59@many.test" })).map((u) => u.id)).toEqual(["m59"]);
  });
});

describe("admin.invoiceList", () => {
  it("newest first, with items and the customer's name; searched by number or customer", async () => {
    const p = await invoiceList({ limit: 10 });
    expect(p.rows).toHaveLength(10);
    expect(p.rows.every((r) => r.items.length > 0 && r.customer)).toBe(true);
    expect((await invoiceList({ q: "inv-14031" })).rows.map((r) => r.id)).toEqual(["INV-14031"]);
    expect((await invoiceList({ q: "u1", status: "paid", limit: 100 })).rows.every((r) => r.status === "paid")).toBe(true);
  });
  it("sorts by the amount payable, as the pages show it", async () => {
    await many(40);
    const g = (await invoiceList({ sort: "amount", dir: "asc", limit: 100 })).rows.map((r) => invGross(r));
    expect(g).toEqual([...g].sort((a, b) => a - b));
  });
  it("needs the billing permission", async () => {
    await staff("sales");
    expect(await fails("admin.invoiceList", {})).toMatch(/نقش شما|اجازه/);
  });
});

describe("the admin state", () => {
  it("carries totals that equal the records, to the toman", async () => {
    await many(55);
    const d = await db(), s = await state();
    const items = await d.select().from(invoiceItems);
    for (const st of ["paid", "unpaid", "overdue", "refunded"]) {
      const rows = (await d.select().from(invoices).where(eq(invoices.status, st)));
      expect(s.totals.invoices[st]?.count ?? 0).toBe(rows.length);
      expect(s.totals.invoices[st]?.gross ?? 0).toBe(rows.reduce((a, i) => a + invGross({ items: items.filter((x) => x.invoiceId === i.id), tax: i.taxRate }), 0));
    }
    const cs = (await d.select().from(users)).filter((u) => u.role === "user");
    expect(s.totals).toMatchObject({ customers: cs.filter((u) => u.status !== "deleted").length, activeCustomers: cs.filter((u) => u.status === "active").length, pendingKyc: cs.filter((u) => u.kyc === "pending").length });
  });
  it("does not grow with customers and invoices that nothing on the page shows", async () => {
    const before = await state();
    await many(200);
    const after = await state();
    expect(after.users.length).toBe(before.users.length);
    expect(after.invoices.length).toBe(6);
    expect(after.transactions).toEqual([]);
    expect(JSON.stringify(after).length - JSON.stringify(before).length).toBeLessThan(500);
  });
  it("names every customer its records mention", async () => {
    const s = await state(), known = new Set(s.users.map((u) => u.id));
    for (const x of [...s.servers, ...s.hosting, ...s.domains, ...s.tickets, ...s.invoices, ...s.paasApps, ...s.paasDbs, ...s.storage.buckets, ...s.geo.zones, ...s.inquiry.calls, ...s.devopsProjects]) expect(known).toContain(x.userId);
  });
  it("gives no totals outside the role", async () => {
    await staff("sales");
    const s = await state();
    expect(s.totals.invoices).toEqual({});
    expect(s.totals.customers).toBeGreaterThan(0);
  });
  it("a customer gets no totals", async () => {
    await asUser();
    const d = await db();
    expect((await buildState(d, await readAuth(d), "customer")).db.totals).toEqual({ customers: 0, activeCustomers: 0, pendingKyc: 0, invoices: {} });
  });
});
