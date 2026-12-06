/* Services the owner can switch off for sale (admin › تنظیمات › «سرویس‌های قابل فروش»). Off means: no new purchase
   or new resource of that kind (the server refuses it, the site hides it from its menus and says so on its page);
   what customers already have keeps running, renewing and being managed as before. */

export type ServiceId = "vps" | "hosting" | "domains" | "paas" | "dbaas" | "wordpress" | "storage" | "mail" | "geo" | "ai" | "inquiry" | "builder" | "devops" | "watch";

export const SERVICES: { id: ServiceId; label: string; hint: string; pages: string[] }[] = [
  { id: "vps", label: "سرور ابری و اختصاصی", hint: "خرید سرور جدید و IP اضافه", pages: ["/vps"] },
  { id: "hosting", label: "هاست وب", hint: "خرید هاست جدید", pages: ["/hosting"] },
  { id: "domains", label: "ثبت و انتقال دامنه", hint: "ثبت دامنه جدید و انتقال به گره", pages: ["/domains"] },
  { id: "paas", label: "گره اپ (PaaS)", hint: "ساخت اپ، اپ آماده و قالب ترکیبی", pages: ["/paas"] },
  { id: "dbaas", label: "پایگاه داده مدیریت‌شده", hint: "ساخت پایگاه داده جدید", pages: ["/paas/databases"] },
  { id: "wordpress", label: "وردپرس مدیریت‌شده", hint: "ساخت سایت وردپرس جدید", pages: ["/wordpress"] },
  { id: "storage", label: "فضای ذخیره‌سازی", hint: "ساخت باکت جدید", pages: ["/storage"] },
  { id: "mail", label: "سرویس ایمیل", hint: "افزودن دامنه ایمیل جدید", pages: ["/mail"] },
  { id: "geo", label: "Geo DNS", hint: "ثبت دامنه جدید در Geo DNS", pages: ["/geo-dns"] },
  { id: "ai", label: "API هوش مصنوعی", hint: "ساخت کلید API جدید", pages: ["/ai-api"] },
  { id: "inquiry", label: "API استعلام", hint: "فعال‌سازی حساب استعلام", pages: ["/inquiry"] },
  { id: "builder", label: "سازنده سایت با AI", hint: "ساخت پروژه جدید", pages: ["/build"] },
  { id: "devops", label: "خدمات دواپس", hint: "فرم درخواست مشاوره", pages: ["/devops"] },
  { id: "watch", label: "پایش پیشرفته", hint: "روشن کردن پایش برای سرویس جدید", pages: [] },
];

/** the RPC methods that start something new, by service (checked on the server for customers) */
export const SERVICE_METHODS: Record<string, ServiceId> = {
  "domains.transferIn": "domains",
  "paas.createApp": "paas", "paas.createFromTemplate": "paas", "paas.createStack": "paas",
  "paas.createDb": "dbaas",
  "wp.create": "wordpress",
  "storage.create": "storage",
  "mail.create": "mail",
  "geo.create": "geo",
  "ai.createKey": "ai",
  "inquiry.activate": "inquiry",
  "builder.create": "builder",
  "devops.request": "devops",
  "watch.enable": "watch",
};

/** cart items → service (billing.checkout) */
export const skuService = (t: string): ServiceId | null => (t === "plan" || t === "custom" || t === "ip" ? "vps" : t === "hosting" ? "hosting" : t === "domain" ? "domains" : null);

/** a missing entry means on: services added by a later release start on */
export const serviceOn = (services: Partial<Record<string, boolean>> | undefined, id: ServiceId) => services?.[id] !== false;
export const serviceLabel = (id: ServiceId) => SERVICES.find((s) => s.id === id)?.label ?? id;
export const serviceOffMessage = (id: ServiceId) => "«" + serviceLabel(id) + "» فعلاً برای خرید جدید ارائه نمی‌شود. سرویس‌هایی که از قبل دارید مثل همیشه کار می‌کنند.";
/** the service a public page belongs to (longest matching prefix) */
export const serviceOfPage = (path: string): ServiceId | null => {
  let best: { id: ServiceId; len: number } | null = null;
  for (const s of SERVICES) for (const p of s.pages) if ((path === p || path.startsWith(p + "/")) && (!best || p.length > best.len)) best = { id: s.id, len: p.length };
  return best?.id ?? null;
};
