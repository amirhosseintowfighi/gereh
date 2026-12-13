/* Campaigns, shared by the admin panel and the server (src/server/campaigns.ts): who a message goes to (segments),
   by which channels, and the placeholders a message may use. */

export type SegmentParam = "days" | "amount" | "service" | "users";
export type Segment = { id: string; label: string; hint: string; param?: SegmentParam; def?: number | string };

/** customers only: staff and suspended accounts never receive a campaign */
export const SEGMENTS: Segment[] = [
  { id: "all", label: "همه مشتری‌ها", hint: "همه حساب‌های فعال مشتری." },
  { id: "active", label: "دارای سرویس فعال", hint: "حداقل یک سرور، هاست، دامنه، اپ، دیتابیس، فضای ذخیره‌سازی، ایمیل، Geo DNS یا کلید هوش مصنوعی دارند." },
  { id: "inactive", label: "بدون سرویس فعال", hint: "هیچ سرویسی ندارند؛ برای برگرداندن یا اولین خرید." },
  { id: "new", label: "کاربران جدید", hint: "در این چند روز اخیر ثبت‌نام کرده‌اند.", param: "days", def: 30 },
  { id: "old", label: "کاربران قدیمی", hint: "بیش از این چند روز از ثبت‌نامشان گذشته است.", param: "days", def: 365 },
  { id: "expiring", label: "سرویسشان رو به اتمام است", hint: "سرور ماهانه، هاست، دامنه یا Geo DNS آن‌ها در این چند روز آینده تمام می‌شود.", param: "days", def: 7 },
  { id: "expired", label: "سرویس معلق یا منقضی دارند", hint: "سرویسی که به‌خاطر پرداخت‌نشدن معلق شده یا دامنه منقضی‌شده." },
  { id: "lowBalance", label: "اعتبار کیف پول کم", hint: "سرویس فعال دارند و موجودی کیف پولشان کمتر از این مبلغ (تومان) است.", param: "amount", def: 100_000 },
  { id: "unpaid", label: "صورتحساب پرداخت‌نشده دارند", hint: "صورتحساب پرداخت‌نشده یا سررسیدگذشته دارند." },
  { id: "buyers", label: "خریداران", hint: "حداقل یک صورتحساب پرداخت‌شده دارند." },
  { id: "neverBought", label: "هنوز خرید نکرده‌اند", hint: "ثبت‌نام کرده‌اند ولی هیچ صورتحساب پرداخت‌شده‌ای ندارند." },
  { id: "dormant", label: "مدتی خرید نکرده‌اند", hint: "قبلاً خرید کرده‌اند ولی در این چند روز اخیر نه.", param: "days", def: 90 },
  { id: "service", label: "دارندگان یک سرویس خاص", hint: "سرویس فعالی از این نوع دارند.", param: "service", def: "vps" },
  { id: "users", label: "کاربران مشخص", hint: "ایمیل، موبایل یا شناسه کاربران (هر کدام در یک خط).", param: "users" },
];
export const segmentOf = (id: string) => SEGMENTS.find((s) => s.id === id) ?? SEGMENTS[0];

export const SERVICE_KINDS: { id: string; label: string }[] = [
  { id: "vps", label: "سرور ابری" }, { id: "hosting", label: "هاست" }, { id: "domain", label: "دامنه" }, { id: "paas", label: "گره اپ و دیتابیس" },
  { id: "storage", label: "فضای ذخیره‌سازی" }, { id: "mail", label: "سرویس ایمیل" }, { id: "geo", label: "Geo DNS" }, { id: "ai", label: "API هوش مصنوعی" },
];

export const CHANNELS = [
  { id: "inapp", label: "اعلان در پنل", hint: "زنگوله پنل کاربری؛ رایگان و همیشه." },
  { id: "email", label: "ایمیل", hint: "با لینک لغو اشتراک برای خبر و تخفیف." },
  { id: "sms", label: "پیامک", hint: "از کاوه‌نگار؛ هزینه دارد. اوتی‌پای فقط کد ورود می‌فرستد." },
  { id: "bot", label: "تلگرام و بله", hint: "برای کسانی که ربات را به حسابشان وصل کرده‌اند." },
] as const;
export type Channel = (typeof CHANNELS)[number]["id"];

export const KINDS = [
  { id: "news", label: "خبر و اطلاعیه", icon: "megaphone", hint: "خبر، قابلیت جدید، تغییرات. فقط به کسانی که خبرنامه را خاموش نکرده‌اند." },
  { id: "offer", label: "تخفیف و پیشنهاد", icon: "badge-percent", hint: "کمپین فروش با کد تخفیف و لینک اختصاصی. مثل خبر، تنظیمات «اخبار و پیشنهادها»ی کاربر رعایت می‌شود." },
  { id: "alert", label: "هشدار", icon: "triangle-alert", hint: "اتمام سرویس، کمبود اعتبار، تعمیرات. به همه گیرنده‌ها می‌رسد مگر اعلان «سرویس‌ها» را برای آن کانال خاموش کرده باشند." },
  { id: "link", label: "فقط لینک ردیابی", icon: "link", hint: "بدون پیام؛ لینکی برای اینستاگرام، تبلیغ یا همکار که بازدید، ثبت‌نام و فروشش شمرده می‌شود." },
] as const;
export type CampaignKind = (typeof KINDS)[number]["id"];

export const STATUS_LABEL: Record<string, string> = { draft: "پیش‌نویس", scheduled: "زمان‌بندی‌شده", sending: "در حال ارسال", sent: "ارسال شد", cancelled: "لغو شد" };

export const PLACEHOLDERS: [string, string][] = [
  ["{name}", "نام مشتری"], ["{balance}", "موجودی کیف پول"], ["{code}", "کد تخفیف کمپین"], ["{discount}", "مقدار تخفیف"], ["{link}", "لینک اختصاصی همین گیرنده"],
];
/** fills the placeholders; unknown ones stay as written */
export const fillTemplate = (t: string, v: Record<string, string>) => t.replace(/\{(name|balance|code|discount|link)\}/g, (m, k: string) => v[k] ?? m);

/** a campaign link's target: a path on this site only (never another host) */
export const safeTarget = (t: string) => /^\/(?!\/)[^\s\\]*$/.test(t) && t.length <= 300;
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;

export type CampaignView = {
  id: string; name: string; kind: CampaignKind; status: string;
  audience: { segment: string; days?: number; amount?: number; service?: string; users?: string[] };
  channels: Channel[]; subject: string; body: string; smsText: string;
  slug: string; target: string; link: string; coupon: { id: string; code: string; type: "percent" | "fixed"; value: number; limit: number; used: number; expires: string } | null;
  attributionDays: number; scheduledAt: string; startedAt: string; finishedAt: string; createdAt: string; createdBy: string;
  stats: { recipients: number; inapp: number; email: number; sms: number; bot: number; failed: number; optedOut: number };
};
export type CampaignResult = {
  clicks: number; visitors: number; recipientsClicked: number; signups: number;
  /** orders tagged with the campaign (its link or its code) */
  orders: number; revenue: number; paidOrders: number;
  /** purchases by recipients within attributionDays of the message, not already tagged with it */
  influencedOrders: number; influencedRevenue: number;
  couponUses: number;
  daily: { day: string; clicks: number; revenue: number }[];
};
export type AudiencePreview = { total: number; reach: Record<Channel, number>; optedOut: Record<Channel, number>; sample: string[] };
export type AutoAlerts = {
  expiring: { on: boolean; days: number[]; channels: Channel[] };
  lowBalance: { on: boolean; amount: number; channels: Channel[] };
};
export const AUTO_DEFAULT: AutoAlerts = {
  expiring: { on: false, days: [7, 3, 1], channels: ["inapp", "email", "sms"] },
  lowBalance: { on: false, amount: 50_000, channels: ["inapp", "email", "sms"] },
};
