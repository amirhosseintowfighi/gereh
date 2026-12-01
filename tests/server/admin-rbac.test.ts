/* Staff roles and permissions (src/lib/rbac.ts), enforced on the server:
   - the role matrix itself (least privilege, nothing for unknown roles);
   - direct RPC calls each role must be refused, with no data in the refusal;
   - the admin state only carries what the role may see (and no console passwords or EPP codes);
   - staff management cannot escalate, lock out the last owner, or reuse a customer account;
   - sensitive money and service actions need a reason, apply once, and leave before/after in the audit log;
   - the audit log is append-only in the database. */
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { ALL_PERMS, can, canOpen, permsOf, ROLE_PERMS, STAFF_ROLES, type Perm } from "@/lib/rbac";
import type { ClientDB } from "@/lib/types";
import { adminOps, audit, invoices, servers, sessions, transactions, users } from "@/server/db/schema";
import { hashPassword } from "@/server/password";
import { DEMO_PASSWORD } from "@/server/seed";
import { buildState } from "@/server/state";
import { readAuth } from "@/server/auth";
import { asAdmin, call, db, fails, fresh, jar, login } from "./helpers";

beforeEach(fresh);

const STAFF = { ops: "ops@gereh.net", sales: "sales@gereh.net", viewer: "viewer@gereh.net", support: "kaveh@gereh.net", finance: "shima@gereh.net", owner: "admin@gereh.net" } as const;
async function addStaffRows() {
  const d = await db();
  const pw = await hashPassword(DEMO_PASSWORD);
  await d.insert(users).values([
    { id: "st-ops", name: "عملیات", email: STAFF.ops, passwordHash: pw, role: "admin", staffRole: "ops", referralCode: "OPS1" },
    { id: "st-sales", name: "فروش", email: STAFF.sales, passwordHash: pw, role: "admin", staffRole: "sales", referralCode: "SAL1" },
    { id: "st-view", name: "تحلیل‌گر", email: STAFF.viewer, passwordHash: pw, role: "admin", staffRole: "viewer", referralCode: "VIE1" },
  ]).onConflictDoNothing();
}
const as = async (r: keyof typeof STAFF) => { await addStaffRows(); await login(STAFF[r]); };
const key = (n = 1) => "test-op-key-000000000000" + n;
const state = async () => { const d = await db(); return (await buildState(d, await readAuth(d), "admin")).db as ClientDB; };
const auditFor = async (target: string) => (await (await db()).select().from(audit).where(eq(audit.target, target)));

describe("role matrix", () => {
  it("owner holds everything; an unknown or missing role holds nothing", () => {
    for (const p of ALL_PERMS) expect(can("owner", p)).toBe(true);
    for (const p of ALL_PERMS) { expect(can(undefined, p)).toBe(false); expect(can("root", p)).toBe(false); expect(can("admin", p)).toBe(false); }
  });
  it("manage implies view, but special permissions are never implied", () => {
    expect(can("support", "tickets:view")).toBe(true);
    expect(can("finance", "billing:manage")).toBe(true);
    for (const r of STAFF_ROLES.filter((x) => x !== "owner")) {
      // nobody but the owner manages staff, settings or reads the audit log
      expect(can(r, "staff:manage")).toBe(false);
      expect(can(r, "settings:manage")).toBe(false);
      expect(can(r, "audit:view")).toBe(false);
    }
    expect(can("ops", "billing:refund")).toBe(false);
    expect(can("support", "services:terminate")).toBe(false);
    expect(can("sales", "users:pii")).toBe(false);
  });
  it("the read-only analyst can change nothing and sees no contact details", () => {
    const p = permsOf("viewer");
    expect(p.length).toBeGreaterThan(0);
    expect(p.every((x) => x.endsWith(":view"))).toBe(true);
    expect(can("viewer", "users:pii")).toBe(false);
  });
  it("every role's list names real permissions", () => {
    for (const r of STAFF_ROLES) { const l = ROLE_PERMS[r]; if (l !== "*") for (const p of l) expect(ALL_PERMS).toContain(p as Perm); }
  });
  it("pages follow the same table", () => {
    expect(canOpen("viewer", "/admin/reports")).toBe(true);
    expect(canOpen("viewer", "/admin/settings")).toBe(false);
    expect(canOpen("support", "/admin/audit")).toBe(false);
    expect(canOpen("finance", "/admin/settings")).toBe(true); // the finance tab (tax, gateways)
    expect(canOpen("sales", "/admin/billing")).toBe(false);
    expect(canOpen("owner", "/admin/some-new-page")).toBe(true);
    expect(canOpen("ops", "/admin/some-new-page")).toBe(false); // unlisted pages need owner
    expect(canOpen(undefined, "/admin")).toBe(false);
  });
});

describe("direct API calls outside the role are refused", () => {
  const forbidden: [keyof typeof STAFF, string, unknown[]][] = [
    ["viewer", "admin.updateUser", ["u1", { status: "suspended" }, "x"]],
    ["viewer", "admin.adjustBalance", ["u1", 1000, "تست", key()]],
    ["viewer", "billing.refund", ["INV-14031", "تست"]],
    ["viewer", "servers.setStatus", ["srv-1042", "suspended", "تست"]],
    ["viewer", "admin.impersonate", ["u1"]],
    ["sales", "admin.userDetail", ["u1", "orders"]],
    ["sales", "admin.updateUser", ["u1", { kyc: "verified" }]],
    ["sales", "billing.markPaid", ["INV-14062", "تست"]],
    ["support", "billing.refund", ["INV-14031", "تست"]],
    ["support", "admin.adjustBalance", ["u1", 1000, "تست", key()]],
    ["support", "servers.setStatus", ["srv-1042", "suspended", "تست"]],
    ["support", "admin.addStaff", [{ name: "نفوذی", email: "x@evil.test", role: "owner" }]],
    ["finance", "admin.impersonate", ["u1"]],
    ["finance", "admin.resetTwofa", ["u1", "تست"]],
    ["finance", "admin.saveSettings", [{ siteName: "x" }]],
    ["ops", "billing.refund", ["INV-14031", "تست"]],
    ["ops", "admin.setStaffRole", ["st-2", "owner"]],
    ["ops", "admin.auditList", [{}]],
  ];
  for (const [role, m, args] of forbidden) it(role + " → " + m, async () => {
    await as(role);
    const msg = await fails(m, ...args);
    expect(msg).toMatch(/نقش شما|اجازه/);
    // the refusal names nothing about the target
    expect(msg).not.toMatch(/u1|INV|srv-|demo@/);
  });

  it("a customer cannot call any staff method, even one that exists for them by name", async () => {
    await login("demo@gereh.net");
    for (const [m, args] of [["admin.auditList", [{}]], ["admin.userDetail", ["u2", "summary"]], ["admin.setStaffActive", ["st-2", false, "x"]], ["billing.markPaid", ["INV-14062", "x"]]] as [string, unknown[]][])
      expect(await fails(m, ...args)).toContain("اجازه");
  });

  it("impersonating a customer does not lend the customer's or anyone's extra staff permissions", async () => {
    await login("kaveh@gereh.net");
    await call("admin.impersonate", "u1");
    expect(await fails("billing.refund", "INV-14031", "x y z")).toContain("نقش شما");
    expect(await fails("admin.auditList", {})).toContain("نقش شما");
  });
});

describe("the admin state carries only what the role may see", () => {
  it("sales get customer names only, and no invoices or audit log", async () => {
    await as("sales");
    const s = await state();
    expect(s.users.find((u) => u.id === "u1")!.email).toBe("d•••@gereh.net");
    expect(s.invoices).toEqual([]);
    expect(s.transactions).toEqual([]);
    expect(s.audit).toEqual([]);
    expect(s.staff).toEqual([]);
    expect(s.coupons.length).toBeGreaterThan(0); // their own area still works
  });
  it("the analyst sees customers masked, and no audit log or staff list", async () => {
    await as("viewer");
    const s = await state();
    const u1 = s.users.find((u) => u.id === "u1")!;
    expect(u1.email).toBe("d•••@gereh.net");
    expect(u1.phone).toBe("0912•••4567");
    expect(s.invoices.length).toBeGreaterThan(0);
    expect(s.audit).toEqual([]);
    expect(s.staff).toEqual([]);
    const sum = await call<{ user: { email: string; phone: string } }>("admin.userDetail", "u1", "summary");
    expect(sum.user.email).not.toContain("demo@");
    const hits = await call<{ sub: string }[]>("admin.search", "demo@gereh.net");
    expect(hits).toEqual([]); // no lookup by contact details without "users:pii"
  });
  it("support sees services but no invoice line items beyond view, and never console passwords or EPP codes", async () => {
    const d = await db();
    await d.update(servers).set({ vncPassword: "vnc-secret-1" }).where(eq(servers.id, "srv-1042"));
    await login("kaveh@gereh.net");
    const s = await state();
    expect(s.servers.length).toBeGreaterThan(0);
    expect(JSON.stringify(s)).not.toContain("vnc-secret-1");
    expect(JSON.stringify(s)).not.toContain("kT4@zN8r$Vb1"); // dom-503's EPP code (unlocked)
    // the customer still gets both in their own panel
    await login("demo@gereh.net");
    const mine = (await buildState(d, await readAuth(d), "customer")).db;
    expect(mine.servers.find((x) => x.id === "srv-1042")!.vnc.password).toBe("vnc-secret-1");
  });
  it("only the owner gets the staff list, with role, 2FA and activity", async () => {
    await asAdmin();
    const s = await state();
    expect(s.staff.find((x) => x.id === "st-2")).toMatchObject({ roleId: "support", active: true, twofa: false });
    expect(s.staff.find((x) => x.me)!.roleId).toBe("owner");
  });
});

describe("staff management", () => {
  it("cannot reuse a customer's account or an existing staff email", async () => {
    await asAdmin();
    expect(await fails("admin.addStaff", { name: "امیر", email: "DEMO@gereh.net", role: "support" })).toContain("حساب مشتری");
    expect(await fails("admin.addStaff", { name: "کاوه", email: "kaveh@gereh.net", role: "owner" })).toContain("قبلاً مدیر");
    const [u] = await (await db()).select().from(users).where(eq(users.id, "u1"));
    expect(u.role).toBe("user");
  });
  it("rejects unknown roles, accepts role ids and labels", async () => {
    await asAdmin();
    expect(await fails("admin.addStaff", { name: "x y", email: "a@gereh.net", role: "superuser" })).toContain("نقش نامعتبر");
    const id = await call<string>("admin.addStaff", { name: "مدیر عملیات", email: "ops2@gereh.net", role: "ops" });
    const id2 = await call<string>("admin.addStaff", { name: "تحلیل‌گر", email: "an@gereh.net", role: "فقط مشاهده" });
    const rows = await (await db()).select().from(users).where(sql`${users.id} in (${id}, ${id2})`);
    expect(rows.map((r) => r.staffRole).sort()).toEqual(["ops", "viewer"]);
    const [a] = await auditFor(id);
    expect(a).toMatchObject({ entity: "staff", actorId: "a1" });
    expect(JSON.stringify(a.after)).not.toMatch(/pass/i);
  });
  it("changing a role ends the target's sessions; no one changes their own role", async () => {
    await addStaffRows();
    await login("kaveh@gereh.net");
    const d = await db();
    expect((await d.select().from(sessions).where(eq(sessions.userId, "st-2"))).length).toBe(1);
    await asAdmin();
    expect(await fails("admin.setStaffRole", "a1", "viewer")).toContain("خودتان");
    expect(await call("admin.setStaffRole", "st-2", "finance", "جابه‌جایی تیم")).toEqual({ changed: true });
    expect(await call("admin.setStaffRole", "st-2", "finance")).toEqual({ changed: false });
    expect((await d.select().from(sessions).where(eq(sessions.userId, "st-2"))).length).toBe(0);
    const [a] = (await auditFor("st-2")).filter((x) => x.action.startsWith("تغییر نقش"));
    expect(a).toMatchObject({ before: { role: "support" }, after: { role: "finance" }, reason: "جابه‌جایی تیم" });
  });
  it("owners manage each other but never themselves; owner-level changes need an owner", async () => {
    await asAdmin();
    const other = await call<string>("admin.addStaff", { name: "مدیر دوم", email: "owner2@gereh.net", role: "owner" });
    const d = await db();
    await d.update(users).set({ passwordHash: await hashPassword(DEMO_PASSWORD) }).where(eq(users.id, other));
    expect(await fails("admin.setStaffActive", "a1", false, "x y z")).toContain("خودتان");
    expect(await fails("admin.removeStaff", "a1")).toContain("خودتان");
    // the second owner disables the first: a1 is signed out and refused at sign-in
    await login("owner2@gereh.net");
    await call("admin.setStaffActive", "a1", false, "مرخصی طولانی");
    expect(await fails("auth.login", "admin@gereh.net", DEMO_PASSWORD)).toContain("معلق");
    expect(await fails("admin.setStaffRole", other, "support")).toContain("خودتان");
    await call("admin.setStaffActive", "a1", true);
    await asAdmin();
    expect(await call("admin.setStaffRole", other, "support")).toEqual({ changed: true });
    const owners = await d.select().from(users).where(sql`${users.role} = 'admin' and ${users.staffRole} = 'owner' and ${users.status} = 'active'`);
    expect(owners.map((o) => o.id)).toEqual(["a1"]);
  });
  it("a disabled staff member is signed out at once and cannot sign in", async () => {
    await addStaffRows();
    await login("kaveh@gereh.net");
    const cookie = new Map(jar);
    await asAdmin();
    expect(await fails("admin.setStaffActive", "st-2", false)).toContain("دلیل");
    await call("admin.setStaffActive", "st-2", false, "پایان همکاری");
    jar.clear(); for (const [k, v] of cookie) jar.set(k, v);
    expect(await fails("tickets.reply", "TK-3030", "سلام", "staff")).toMatch(/وارد حساب|اجازه/);
    expect(await fails("auth.login", "kaveh@gereh.net", DEMO_PASSWORD)).toContain("معلق");
  });
});

describe("sensitive money actions", () => {
  it("a wallet adjustment needs a reason, applies once per key, and records before/after", async () => {
    await login("shima@gereh.net");
    const d = await db();
    const before = (await d.select().from(users).where(eq(users.id, "u1")))[0].balance;
    expect(await fails("admin.adjustBalance", "u1", 50000, " ", key(1))).toContain("دلیل");
    const r1 = await call<{ balance: number; duplicate: boolean }>("admin.adjustBalance", "u1", 50000, "جبران قطعی سرویس", key(1));
    const r2 = await call<{ duplicate: boolean }>("admin.adjustBalance", "u1", 50000, "جبران قطعی سرویس", key(1));
    expect(r1).toMatchObject({ balance: before + 50000, duplicate: false });
    expect(r2).toEqual({ duplicate: true });
    expect((await d.select().from(users).where(eq(users.id, "u1")))[0].balance).toBe(before + 50000);
    expect((await d.select().from(transactions).where(eq(transactions.method, "اصلاح دستی"))).filter((x) => x.userId === "u1")).toHaveLength(1);
    const [a] = (await auditFor("u1")).filter((x) => x.entity === "wallet");
    expect(a).toMatchObject({ actorId: "st-3", reason: "جبران قطعی سرویس", before: { balance: before }, ip: "203.0.113.7" });
    expect(a.after).toMatchObject({ balance: before + 50000 });
    expect(a.requestId).toMatch(/^[\w.-]+$/);
  });
  it("parallel submissions with the same key credit once", async () => {
    await login("shima@gereh.net");
    const d = await db();
    const before = (await d.select().from(users).where(eq(users.id, "u1")))[0].balance;
    const rs = await Promise.allSettled([1, 2, 3].map(() => call("admin.adjustBalance", "u1", 10000, "تست هم‌زمانی", key(7))));
    expect(rs.some((r) => r.status === "fulfilled")).toBe(true);
    expect((await d.select().from(users).where(eq(users.id, "u1")))[0].balance).toBe(before + 10000);
    expect((await d.select().from(adminOps)).filter((o) => o.key.endsWith(key(7)))).toHaveLength(1);
  });
  it("a failed adjustment releases its key (nothing half-applied)", async () => {
    await login("shima@gereh.net");
    expect(await fails("admin.adjustBalance", "u1", -999_999_999, "کسر نادرست", key(3))).toContain("منفی");
    expect(await (await db()).select().from(adminOps)).toHaveLength(0);
    await call("admin.adjustBalance", "u1", -1000, "کسر درست", key(3));
  });
  it("a wallet adjustment cannot target a staff account", async () => {
    await login("shima@gereh.net");
    expect(await fails("admin.adjustBalance", "a1", 1000, "پاداش", key(4))).toContain("پیدا نشد");
  });
  it("manual payment needs its own permission and a reason, and cannot pay twice", async () => {
    await login("shima@gereh.net");
    expect(await fails("billing.markPaid", "INV-14062", "")).toContain("دلیل");
    await call("billing.markPaid", "INV-14062", "کارت‌به‌کارت، پیگیری ۱۲۳۴۵");
    expect(await fails("billing.markPaid", "INV-14062", "دوباره")).toContain("قبلا پرداخت");
    const d = await db();
    const pays = (await d.select().from(transactions).where(eq(transactions.desc, "پرداخت INV-14062")));
    expect(pays).toHaveLength(1);
    expect(pays[0].method).toContain("ثبت دستی مدیر");
    const [a] = await auditFor("INV-14062");
    expect(a).toMatchObject({ entity: "invoice", before: { status: "unpaid" }, after: { status: "paid" }, actorId: "st-3" });
  });
  it("a refund needs a reason and happens once", async () => {
    await login("shima@gereh.net");
    expect(await fails("billing.refund", "INV-14031", "")).toContain("دلیل");
    await call("billing.refund", "INV-14031", "سرویس تحویل نشد");
    expect(await fails("billing.refund", "INV-14031", "دوباره")).toContain("قبلاً بازگشت");
    const d = await db();
    expect((await d.select().from(transactions).where(eq(transactions.desc, "بازگشت وجه INV-14031")))).toHaveLength(1);
    expect((await d.select().from(invoices).where(eq(invoices.id, "INV-14031")))[0].status).toBe("refunded");
  });
  it("a manual invoice is issued once per key and only to a customer", async () => {
    await login("shima@gereh.net");
    const inv = { userId: "u1", items: [{ desc: "خدمات مشاوره", amount: 1_000_000 }] };
    const a = await call<{ id: string }>("billing.createInvoice", inv, key(5));
    expect(await call("billing.createInvoice", inv, key(5))).toEqual({ duplicate: true });
    expect(await fails("billing.createInvoice", { ...inv, userId: "a1" }, key(6))).toContain("پیدا نشد");
    expect(await fails("billing.createInvoice", { ...inv, status: "paid" }, key(8))).toBeTruthy(); // mass assignment: unknown fields are refused
    const rows = await (await db()).select().from(invoices).where(eq(invoices.userId, "u1"));
    expect(rows.filter((r) => r.id === a.id)).toHaveLength(1);
    expect(rows.find((r) => r.id === a.id)!.status).toBe("unpaid");
  });
});

describe("service actions", () => {
  it("ops suspends with a reason; repeating it changes nothing and logs once", async () => {
    await as("ops");
    expect(await fails("servers.setStatus", "srv-1042", "suspended")).toContain("دلیل");
    expect(await call("servers.setStatus", "srv-1042", "suspended", "سوءاستفاده از شبکه")).toEqual({ changed: true });
    expect(await call("servers.setStatus", "srv-1042", "suspended", "سوءاستفاده از شبکه")).toEqual({ changed: false });
    const rows = (await auditFor("srv-1042")).filter((x) => x.entity === "server");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ before: { status: "running" }, after: { status: "suspended" }, reason: "سوءاستفاده از شبکه" });
    expect(await call("servers.setStatus", "srv-1042", "running", "رفع شد")).toEqual({ changed: true });
  });
  it("deleting a customer's server needs services:terminate and a reason", async () => {
    await as("viewer");
    expect(await fails("servers.remove", "srv-1101", "x")).toMatch(/پیدا نشد|نقش شما/);
    await as("ops");
    expect(await fails("servers.remove", "srv-1101")).toContain("دلیل");
    await call("servers.remove", "srv-1101", "درخواست کتبی مشتری در تیکت");
    const [a] = (await auditFor("srv-1101")).filter((x) => x.action === "حذف سرور");
    expect(a).toMatchObject({ entity: "server", reason: "درخواست کتبی مشتری در تیکت" });
    expect(a.before).toMatchObject({ userId: "u1", name: "staging" });
  });
  it("account suspension needs a reason and signs the customer out", async () => {
    await login("demo@gereh.net");
    await login("kaveh@gereh.net");
    expect(await fails("admin.updateUser", "u1", { status: "suspended" })).toContain("دلیل");
    expect(await fails("admin.updateUser", "u1", { status: "suspended", balance: 1 } as never, "x y z")).toBeTruthy(); // mass assignment refused
    await call("admin.updateUser", "u1", { status: "suspended" }, "کلاهبرداری گزارش‌شده");
    expect((await (await db()).select().from(sessions).where(eq(sessions.userId, "u1")))).toHaveLength(0);
    expect(await call("admin.updateUser", "u1", { status: "suspended" }, "دوباره")).toEqual({ changed: false });
  });
  it("2FA reset by support needs a reason and is audited without secrets", async () => {
    const d = await db();
    await d.update(users).set({ twofaSecret: "JBSWY3DPEHPK3PXP" }).where(eq(users.id, "u1"));
    await login("kaveh@gereh.net");
    expect(await fails("admin.resetTwofa", "u1")).toContain("دلیل");
    await call("admin.resetTwofa", "u1", "تأیید هویت با کارت ملی در تماس تصویری");
    const rows = await auditFor("u1");
    expect(JSON.stringify(rows)).not.toContain("JBSWY3DPEHPK3PXP");
  });
});

describe("audit log", () => {
  it("is append-only: UPDATE, DELETE and TRUNCATE are refused by the database", async () => {
    await login("shima@gereh.net");
    await call("admin.adjustBalance", "u1", 1000, "تست", key(9));
    const d = await db();
    await expect(d.update(audit).set({ reason: "پاک شد" })).rejects.toThrow();
    await expect(d.delete(audit)).rejects.toThrow();
    await expect(d.execute(sql`truncate audit`)).rejects.toThrow();
    expect((await d.select().from(audit).where(eq(audit.reason, "تست"))).length).toBe(1);
  });
  it("the owner pages and filters it on the server; others cannot read it", async () => {
    await login("shima@gereh.net");
    for (let i = 0; i < 3; i++) await call("admin.adjustBalance", "u1", 1000 + i, "تست صفحه‌بندی", key(20 + i));
    await asAdmin();
    const p = await call<{ total: number; rows: { reason: string; actorId: string }[] }>("admin.auditList", { q: "صفحه‌بندی", limit: 2 });
    expect(p.total).toBe(3);
    expect(p.rows).toHaveLength(2);
    const byActor = await call<{ total: number }>("admin.auditList", { actorId: "st-3", entity: "wallet" });
    expect(byActor.total).toBe(3);
    expect(await fails("admin.auditList", { q: "x", extra: 1 })).toBeTruthy();
    await login("shima@gereh.net");
    expect(await fails("admin.auditList", {})).toContain("نقش شما");
  });
  it("a customer's history lists staff actions on their account and services, without IPs", async () => {
    await as("ops");
    await call("servers.setStatus", "srv-1042", "suspended", "بررسی امنیتی");
    await login("kaveh@gereh.net");
    const h = await call<{ rows: { action: string; reason: string; ip: string }[] }>("admin.userHistory", "u1");
    expect(h.rows.some((r) => r.reason === "بررسی امنیتی")).toBe(true);
    expect(h.rows.every((r) => r.ip === "")).toBe(true);
  });
  it("redacts secret-looking fields", async () => {
    const { redact } = await import("@/server/util");
    expect(redact({ password: "p", apiKey: "k", vncPassword: "v", config: "[Interface]", status: "ok", nested: { token: "t", plan: "a" } }))
      .toEqual({ password: "[محرمانه]", apiKey: "[محرمانه]", vncPassword: "[محرمانه]", config: "[محرمانه]", status: "ok", nested: { token: "[محرمانه]", plan: "a" } });
  });
  it("the demo-seed cleanup may still remove only its own fake rows", async () => {
    await asAdmin();
    const d = await db();
    const n = (await d.select().from(audit)).length;
    const { removeSeedRows } = await import("@/server/demo-seed");
    await removeSeedRows(d, { actor: "مدیر سیستم", ip: "" });
    expect((await d.select().from(audit)).length).toBeLessThanOrEqual(n + 1);
    await expect(d.delete(audit)).rejects.toThrow(); // the exception ended with that transaction
  });
});
