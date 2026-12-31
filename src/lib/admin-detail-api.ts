/* Client calls for the staff order detail, customer 360 view and admin search. Reads return a view the
   component keeps; fixes also refresh the shared panel state. */
import { refresh } from "./store";
import type { TableQuery } from "@/components/ui-client";
import type { Invoice, User } from "./types";
import type { Check, OrderDetail, SearchHit, TxFilter, UserActivity, UserOrders, UserServices, UserSummary, UserUsage } from "./admin-detail";

type Page<T> = { total: number; offset: number; limit: number; rows: T[] };
/** an invoice in the staff list, with the customer's name ("" when the role may not see customers) */
export type InvoiceRow = Invoice & { customer: string };

/** one audit log entry as the server pages it (src/server/audit-log.ts) */
export type AuditRow = { id: string; at: string; actor: string; actorId: string; action: string; entity: string; target: string; reason: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; result: string; ip: string; requestId: string };
export type AuditQuery = { q?: string; actorId?: string; entity?: string; target?: string; result?: "ok" | "noop" | "error"; from?: string; to?: string; offset?: number; limit?: number };

async function rpc<T = void>(name: string, args: unknown[], write = true): Promise<T> {
  let res: Response;
  try {
    res = await fetch("/api/rpc/" + name, { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ args }) });
  } catch {
    throw new Error("ارتباط با سرور برقرار نشد؛ اتصال اینترنت را بررسی کنید.");
  }
  const j = (await res.json().catch(() => ({}))) as { result?: T; error?: string };
  if (!res.ok) throw new Error(j.error || "خطای سرور؛ چند لحظه دیگر دوباره تلاش کنید.");
  if (write) await refresh();
  return j.result as T;
}
const read = <T>(name: string, ...args: unknown[]) => rpc<T>(name, args, false);
const write = <T = void>(name: string, ...args: unknown[]) => rpc<T>(name, args, true);

export const adminDetailApi = {
  order: (invoiceId: string, index: number) => read<OrderDetail>("admin.orderDetail", invoiceId, index),
  preflight: (invoiceId: string, index: number) => read<Check[]>("admin.orderPreflight", invoiceId, index),
  editOrder: (invoiceId: string, index: number, patch: { os?: string; osid?: number; loc?: string; plid?: number }) => write<string[]>("admin.orderEdit", invoiceId, index, patch),
  summary: (id: string) => read<UserSummary>("admin.userDetail", id, "summary"),
  orders: (id: string, offset = 0) => read<UserOrders>("admin.userDetail", id, "orders", { offset }),
  services: (id: string) => read<UserServices>("admin.userDetail", id, "services"),
  usage: (id: string, tx: TxFilter) => read<UserUsage>("admin.userDetail", id, "usage", { tx }),
  activity: (id: string, offset = 0) => read<UserActivity>("admin.userDetail", id, "activity", { offset }),
  txCsv: (id: string, tx: TxFilter) => read<string>("admin.userTxCsv", id, tx),
  search: (q: string) => read<SearchHit[]>("admin.search", q),
  resetTwofa: (id: string, reason: string) => write("admin.resetTwofa", id, reason),
  notifyUser: (id: string, text: string) => write("admin.notifyUser", id, text),
  history: (id: string, offset = 0) => read<{ total: number; offset: number; limit: number; rows: AuditRow[] }>("admin.userHistory", id, { offset }),
  users: (f: TableQuery) => read<Page<User>>("admin.userList", f),
  customerOptions: (f: { q?: string; id?: string }) => read<User[]>("admin.customerOptions", f),
  kycQueue: () => read<User[]>("admin.kycQueue"),
  invoices: (f: TableQuery) => read<Page<InvoiceRow>>("admin.invoiceList", f),
  audit: (f: AuditQuery) => read<{ total: number; offset: number; limit: number; rows: AuditRow[]; actors: { id: string; name: string }[] }>("admin.auditList", f),
};
