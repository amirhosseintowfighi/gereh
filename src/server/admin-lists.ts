/* The staff customer and invoice lists: searched, filtered, sorted and paged in SQL, so neither the admin state nor
   the browser holds every customer and invoice. Contact details follow "users:pii" (src/lib/rbac.ts). */
import "server-only";
import { and, asc, count, desc, eq, getTableColumns, ilike, inArray, like, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { toEnDigits } from "@/lib/format";
import { faDate, faDateTime } from "@/lib/jalali";
import { maskEmail, maskPhone } from "@/lib/rbac";
import type { AdminTotals, ClientDB, Invoice, User } from "@/lib/types";
import type { DB } from "./db/client";
import * as t from "./db/schema";

const page = { q: z.string().max(120).optional(), dir: z.enum(["asc", "desc"]).optional(), offset: z.number().int().min(0).max(10_000_000).optional(), limit: z.number().int().min(1).max(100).optional() };
export const userQuery = z.object({ ...page, status: z.enum(["active", "pending", "suspended"]).optional(), kyc: z.enum(["verified", "pending", "none"]).optional(), sort: z.enum(["name", "services", "balance", "joined"]).optional() }).strict();
export const invoiceQuery = z.object({ ...page, status: z.enum(["paid", "unpaid", "overdue", "refunded", "cancelled"]).optional(), sort: z.enum(["date", "amount"]).optional() }).strict();
export const optionQuery = z.object({ q: z.string().max(120).optional(), id: z.string().max(40).optional() }).strict();
/** what the caller's role may see (hasPerm) */
export type ListScope = { pii: boolean; services: boolean };

const pattern = (q: string) => "%" + toEnDigits(q.trim()).replace(/[%_\\]/g, "\\$&") + "%";
const customer = eq(t.users.role, "user");
const by = (e: SQL | Parameters<typeof asc>[0], dir?: "asc" | "desc") => (dir === "desc" ? desc(e) : asc(e));

type Row = typeof t.users.$inferSelect;
/** a customer as staff see them; `services` only for roles that see services */
export const staffUser = (u: Row, pii: boolean, services = 0): User => ({
  id: u.id, name: u.name, email: pii ? u.email : maskEmail(u.email), phone: pii ? u.phone : maskPhone(u.phone), company: u.company, balance: u.balance,
  status: u.status, kyc: u.kyc, joined: faDate(u.createdAt), services, role: u.role, referralCode: u.referralCode, autoPay: u.autoPay,
});
// written out: in a one-table select drizzle drops the table name of a column, and "id" would then mean the inner table's
const services = sql<number>`((select count(*) from servers x where x.user_id = "users"."id") + (select count(*) from hosting x where x.user_id = "users"."id") + (select count(*) from domains x where x.user_id = "users"."id"))::int`;
/** name, and contact details only when the role may see them */
const matches = (q: string, pii: boolean) => { const p = pattern(q); return pii ? or(ilike(t.users.name, p), ilike(t.users.email, p), like(t.users.phone, p)) : ilike(t.users.name, p); };

export async function userPage(db: DB, f: z.infer<typeof userQuery>, scope: ListScope) {
  const where = and(customer, f.q?.trim() ? matches(f.q, scope.pii) : undefined, f.status ? eq(t.users.status, f.status) : undefined, f.kyc ? eq(t.users.kyc, f.kyc) : undefined);
  const limit = f.limit ?? 10, offset = f.offset ?? 0;
  const n = scope.services ? services : sql<number>`0`;
  const col = f.sort === "name" ? t.users.name : f.sort === "services" ? n : f.sort === "balance" ? t.users.balance : t.users.createdAt;
  const [[{ total }], rows] = await Promise.all([
    db.select({ total: count() }).from(t.users).where(where),
    db.select({ ...getTableColumns(t.users), n }).from(t.users).where(where).orderBy(by(col, f.dir), asc(t.users.id)).limit(limit).offset(offset),
  ]);
  return { total, offset, limit, rows: rows.map(({ n: k, ...u }) => staffUser(u, scope.pii, Number(k))) };
}

/** customers for a picker: the chosen one first, then up to 20 matches */
export async function customerOptions(db: DB, f: z.infer<typeof optionQuery>, pii: boolean) {
  const [picked, found] = await Promise.all([
    f.id ? db.select().from(t.users).where(and(customer, eq(t.users.id, f.id))) : [],
    db.select().from(t.users).where(and(customer, ne(t.users.status, "deleted"), f.id ? ne(t.users.id, f.id) : undefined, f.q?.trim() ? or(matches(f.q, pii), ilike(t.users.company, pattern(f.q))) : undefined)).orderBy(asc(t.users.name), asc(t.users.id)).limit(20),
  ]);
  return [...picked, ...found].map((u) => staffUser(u, pii));
}

/** customers whose documents wait for review, oldest account first */
export const kycQueue = async (db: DB, pii: boolean) =>
  (await db.select().from(t.users).where(and(customer, eq(t.users.kyc, "pending"))).orderBy(asc(t.users.createdAt), asc(t.users.id)).limit(200)).map((u) => staffUser(u, pii));

/** invGross (src/lib/money.ts) in SQL: the same floating-point steps, so both always agree */
const gross = sql<number>`(floor(coalesce((select sum(x.amount) from invoice_items x where x.invoice_id = "invoices"."id"), 0)::float8 * (1 + "invoices"."tax_rate"::float8 / 100) / 1000 + 0.5) * 1000)`;

/** an invoice as the panels show it */
export const clientInvoice = (i: typeof t.invoices.$inferSelect, items: { desc: string; amount: number }[]): Invoice => ({
  id: i.id, userId: i.userId, date: faDate(i.createdAt), due: faDate(i.dueAt), status: i.status, tax: i.taxRate, official: i.official ?? null, paidAt: i.paidAt ? faDateTime(i.paidAt) : "",
  items: items.map((x) => ({ desc: x.desc, amount: x.amount })),
});

export async function invoicePage(db: DB, f: z.infer<typeof invoiceQuery>, names: boolean) {
  const p = f.q?.trim() ? pattern(f.q) : "";
  const where = and(p ? or(ilike(t.invoices.id, p), ilike(t.invoices.userId, p)) : undefined, f.status ? eq(t.invoices.status, f.status) : undefined);
  const limit = f.limit ?? 10, offset = f.offset ?? 0;
  const [[{ total }], rows] = await Promise.all([
    db.select({ total: count() }).from(t.invoices).where(where),
    db.select({ i: t.invoices, name: t.users.name }).from(t.invoices).innerJoin(t.users, eq(t.users.id, t.invoices.userId)).where(where)
      .orderBy(by(f.sort === "amount" ? gross : t.invoices.createdAt, f.dir ?? "desc"), desc(t.invoices.id)).limit(limit).offset(offset),
  ]);
  const ids = rows.map((r) => r.i.id);
  const items = ids.length ? await db.select().from(t.invoiceItems).where(inArray(t.invoiceItems.invoiceId, ids)).orderBy(asc(t.invoiceItems.id)) : [];
  return { total, offset, limit, rows: rows.map((r) => ({ ...clientInvoice(r.i, items.filter((x) => x.invoiceId === r.i.id)), customer: names ? r.name : "" })) };
}

export const NO_TOTALS: AdminTotals = { customers: 0, activeCustomers: 0, pendingKyc: 0, invoices: {} };
/** the figures the dashboard, the billing cards and the menu badges show */
export async function adminTotals(db: DB, sees: { users: boolean; billing: boolean }): Promise<AdminTotals> {
  const n = (w: SQL) => sql<number>`(count(*) filter (where ${w}))::int`;
  const [[u], inv] = await Promise.all([
    sees.users ? db.select({ customers: n(sql`${t.users.status} <> 'deleted'`), activeCustomers: n(sql`${t.users.status} = 'active'`), pendingKyc: n(sql`${t.users.kyc} = 'pending'`) }).from(t.users).where(customer) : [undefined],
    sees.billing ? db.select({ status: t.invoices.status, count: sql<number>`count(*)::int`, gross: sql<number>`sum(${gross})::float8` }).from(t.invoices).groupBy(t.invoices.status) : [],
  ]);
  return { ...NO_TOTALS, ...u, invoices: Object.fromEntries(inv.map((r) => [r.status, { count: r.count, gross: Number(r.gross) }])) };
}

/** the customers the state's own records belong to: pages show an owner's name next to a service, ticket or invoice */
export async function namedCustomers(db: DB, s: ClientDB, o: { pii: boolean; me: string; services: Map<string, number> }) {
  const ids = new Set([s.servers, s.hosting, s.domains, s.tickets, s.invoices, s.paasApps, s.paasDbs, s.devopsProjects, s.storage.buckets, s.geo.zones, s.inquiry.calls].flatMap((l) => l.map((x) => x.userId)));
  ids.delete(o.me); // already there
  if (!ids.size) return [];
  // one parameter however many ids there are
  const rows = await db.select().from(t.users).where(sql`${t.users.id} in (select jsonb_array_elements_text(${JSON.stringify([...ids])}::jsonb))`).orderBy(asc(t.users.createdAt));
  return rows.map((u) => staffUser(u, o.pii, o.services.get(u.id) ?? 0));
}
