/* Staff roles and permissions: one table shared by the server (enforcement, src/server/ctx.ts) and the
   admin panel (navigation, the access page). The server is the only gate; the panel only hides what the
   server would refuse anyway. Nothing is granted by default: a role has exactly the permissions listed. */
import type { StaffRole } from "./types";

/** permission areas; most admin RPC methods name one of these */
export const AREAS = ["users", "services", "billing", "tickets", "products", "coupons", "announcements", "infra", "virtualizor", "settings", "staff", "reports", "content", "devops", "inquiry", "geo", "ai", "mail", "audit"] as const;
export type Area = (typeof AREAS)[number];
/** permissions that are more dangerous than "manage" in their area, granted one by one */
export const SPECIAL = ["users:pii", "users:impersonate", "users:security", "services:terminate", "billing:refund", "billing:adjust"] as const;
export type Perm = `${Area}:view` | `${Area}:manage` | (typeof SPECIAL)[number];

export const STAFF_ROLES = ["owner", "ops", "support", "finance", "sales", "viewer"] as const satisfies readonly StaffRole[];

const M = (...a: Area[]) => a.map((x) => `${x}:manage` as Perm);
const V = (...a: Area[]) => a.map((x) => `${x}:view` as Perm);

/** the role table. "manage" implies "view"; special permissions imply nothing else */
export const ROLE_PERMS: Record<StaffRole, readonly Perm[] | "*"> = {
  owner: "*",
  ops: [...M("services", "infra", "virtualizor", "tickets", "geo", "mail"), ...V("users", "billing", "products", "reports"), "users:pii", "services:terminate"],
  support: [...M("tickets", "users", "geo", "mail"), ...V("services", "billing"), "users:pii", "users:impersonate", "users:security"],
  finance: [...M("billing", "coupons"), ...V("users", "services", "reports", "products"), "users:pii", "billing:refund", "billing:adjust"],
  // customer names for the tickets they answer, but no contact details
  sales: [...M("products", "coupons", "announcements", "tickets", "content", "devops", "inquiry", "geo", "ai", "mail"), ...V("reports", "users")],
  viewer: V("users", "services", "billing", "tickets", "reports", "products", "infra"),
};

export const ROLE_LABEL: Record<StaffRole, string> = { owner: "مدیر کل", ops: "مدیر عملیات سرویس", support: "پشتیبانی فنی", finance: "مالی", sales: "فروش", viewer: "فقط مشاهده" };
export const ROLE_HINT: Record<StaffRole, string> = {
  owner: "همه کارها، از جمله مدیریت مدیران، تنظیمات سیستم و گزارش ممیزی.",
  ops: "سرویس‌ها و سرورها: تعلیق، رفع تعلیق، تحویل سفارش، حذف سرور، زیرساخت و Virtualizor.",
  support: "تیکت‌ها و حساب مشتری: وضعیت حساب، احراز هویت، ورود به‌جای کاربر و بازنشانی ورود دومرحله‌ای. سرویس‌ها و مالی را فقط می‌بیند.",
  finance: "صورتحساب، بازگشت وجه، اصلاح دستی موجودی و ثبت پرداخت دستی، کدهای تخفیف و گزارش‌ها.",
  sales: "محصولات و قیمت، کدهای تخفیف، اطلاعیه‌ها، بلاگ، دواپس و تیکت‌ها. نام مشتریان را می‌بیند، ایمیل و شماره تماس و مالی آن‌ها را نه.",
  viewer: "تحلیل‌گر: فقط مشاهده، بدون ایمیل و شماره تماس مشتریان و بدون هیچ تغییری.",
};
export const roleLabel = (r: string | null | undefined) => (r && r in ROLE_LABEL ? ROLE_LABEL[r as StaffRole] : ROLE_LABEL.viewer);
export const ROLE_BY_LABEL = Object.fromEntries(Object.entries(ROLE_LABEL).map(([k, v]) => [v, k])) as Record<string, StaffRole>;
export const isStaffRole = (r: unknown): r is StaffRole => typeof r === "string" && (STAFF_ROLES as readonly string[]).includes(r);

/** does `role` hold `perm`? An unknown or missing role holds nothing */
export function can(role: StaffRole | string | null | undefined, perm: Perm): boolean {
  if (!isStaffRole(role)) return false;
  const p = ROLE_PERMS[role];
  if (p === "*") return true;
  if (p.includes(perm)) return true;
  const [area, level] = perm.split(":");
  return level === "view" && p.includes(`${area}:manage` as Perm);
}
/** every permission `role` holds, for the panel's access page */
export function permsOf(role: StaffRole | string | null | undefined): Perm[] {
  return ALL_PERMS.filter((p) => can(role, p));
}
export const ALL_PERMS: Perm[] = [...AREAS.flatMap((a) => [`${a}:view`, `${a}:manage`] as Perm[]), ...SPECIAL];

export const AREA_LABEL: Record<Area, string> = {
  users: "کاربران", services: "سرویس‌ها و سرورها", billing: "مالی و صورتحساب", tickets: "تیکت و گفتگو", products: "محصولات و قیمت", coupons: "کد تخفیف",
  announcements: "اطلاعیه‌ها و کمپین‌ها", infra: "زیرساخت و وضعیت", virtualizor: "Virtualizor", settings: "تنظیمات سیستم", staff: "مدیران", reports: "گزارش‌ها",
  content: "بلاگ", devops: "دواپس", inquiry: "API استعلام", geo: "Geo DNS", ai: "API هوش مصنوعی", mail: "سرویس ایمیل", audit: "گزارش ممیزی",
};
export const SPECIAL_LABEL: Record<(typeof SPECIAL)[number], string> = {
  "users:pii": "دیدن ایمیل و شماره تماس مشتری", "users:impersonate": "ورود به‌جای کاربر", "users:security": "بازنشانی ورود دومرحله‌ای مشتری",
  "services:terminate": "حذف سرور مشتری", "billing:refund": "بازگشت وجه", "billing:adjust": "اصلاح دستی موجودی و ثبت پرداخت دستی",
};

/** the permission an admin page needs; pages not listed need owner */
export const PAGE_PERM: Record<string, Perm | Perm[]> = {
  "/admin": [],
  "/admin/access": [],
  "/admin/users": "users:view",
  "/admin/kyc": "users:pii",
  "/admin/services": "services:view",
  "/admin/orders": "services:view",
  "/admin/domains": "services:view",
  "/admin/billing": "billing:view",
  "/admin/reports": "reports:view",
  "/admin/paas": "services:view",
  "/admin/ai": "ai:view",
  "/admin/inquiry": "inquiry:view",
  "/admin/geo": "geo:view",
  "/admin/storage": "services:view",
  "/admin/mail": "mail:view",
  "/admin/devops": "devops:view",
  "/admin/tickets": "tickets:view",
  "/admin/chats": "tickets:view",
  "/admin/products": "products:view",
  "/admin/infra": "infra:view",
  "/admin/status": "infra:view",
  "/admin/monitor": "services:view",
  "/admin/virtualizor": "virtualizor:view",
  "/admin/vps-billing": "products:view",
  "/admin/coupons": "coupons:view",
  "/admin/announcements": "announcements:view",
  "/admin/campaigns": "announcements:view",
  "/admin/blog": "content:view",
  "/admin/audit": "audit:view",
  "/admin/settings": ["settings:view", "billing:manage", "staff:manage"],
};
/** may `role` open the admin page at `path` (longest matching prefix decides)? */
export function canOpen(role: StaffRole | string | null | undefined, path: string): boolean {
  // "/admin" (the dashboard) matches only itself, so a page missing from the table falls back to owner-only
  const key = Object.keys(PAGE_PERM).filter((k) => path === k || (k !== "/admin" && path.startsWith(k + "/"))).sort((a, b) => b.length - a.length)[0];
  const need = key ? PAGE_PERM[key] : ("settings:manage" as Perm);
  const list = Array.isArray(need) ? need : [need];
  return isStaffRole(role) && (list.length === 0 || list.some((p) => can(role, p)));
}

/** "ali@example.com" → "a•••@example.com", "09121234567" → "0912•••4567": enough to recognise, not to contact */
export const maskEmail = (e: string) => { const [n, d] = e.split("@"); return d ? (n[0] || "") + "•••@" + d : "•••"; };
export const maskPhone = (p: string) => (p.length > 6 ? p.slice(0, 4) + "•••" + p.slice(-4) : p ? "•••" : "");
