"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useState } from "react";
import { canOpen, roleLabel as staffRoleLabel } from "@/lib/rbac";
import { ADVISOR } from "@/lib/advisor";
import { ASSISTANT } from "@/lib/assistant";
import { MONITOR } from "@/lib/monitor";
import { BUILDER } from "@/lib/builder";
import { DBQ } from "@/lib/dbquery";
import { BTN_G, BTN_MD, BTN_P, BTN_SM } from "@/lib/cls";
import { fa, toman } from "@/lib/format";
import { api, byId, setScope, useDB, useMyId, useSession } from "@/lib/store";
import { useLocs } from "@/lib/use-locs";
import { useApp } from "../app-context";
import { VirguleLink, VirguleMark, Wordmark } from "../brand";
import { AssistantLauncher } from "./assistant";
import { AccountSwitcher, roleLabel } from "./team";
import { AdminSearch } from "./admin-user";
import { Icon } from "../icon";
import { Badge, Empty } from "../ui";
import { AsyncButton, Menu, useDialog } from "../ui-client";
import { DemoBadge } from "../demo-badge";

/* Panel content width. Up to ~1920px screens the content fills the space beside the sidebar; past that (2K, 4K and
   ultrawide monitors) it stops at a comfortable reading width and is centred, instead of sticking to the sidebar
   with a wide empty band on the other side. The header bar and the banners use the same width. */
const PANEL_WIDTH = "w-full max-w-[1760px] mx-auto";
/* the same column with the page padding around it (border-box), for <main> and the banners above it */
const PANEL_COLUMN = "w-full max-w-[1824px] mx-auto px-4 sm:px-8";

type NavItem = { href: string; label: string; icon: string; group?: string; tag?: string };
const USER_NAV: NavItem[] = [
  { href: "/panel", label: "داشبورد", icon: "layout-dashboard" },
  { href: "/panel/assistant", label: ASSISTANT.name, icon: "bot", tag: "AI" },
  { href: "/panel/build", label: BUILDER.name, icon: "sparkles", tag: "AI" },
  { href: "/panel/servers", label: "سرورهای ابری", icon: "server", group: "زیرساخت" },
  { href: "/panel/hosting", label: "هاست‌ها", icon: "layers", group: "زیرساخت" },
  { href: "/panel/domains", label: "دامنه‌ها", icon: "globe", group: "زیرساخت" },
  { href: "/panel/geo", label: "Geo DNS", icon: "radar", group: "زیرساخت" },
  { href: "/panel/storage", label: "فضای ذخیره‌سازی", icon: "hard-drive", group: "زیرساخت" },
  { href: "/panel/monitor", label: MONITOR.name, icon: "shield-alert", group: "زیرساخت", tag: "AI" },
  { href: "/panel/apps", label: "اپ‌ها", icon: "rocket", group: "گره اپ" },
  { href: "/panel/databases", label: "پایگاه داده", icon: "database", group: "گره اپ" },
  { href: "/panel/db-ask", label: DBQ.name, icon: "sparkles", group: "گره اپ", tag: "AI" },
  { href: "/panel/wordpress", label: "وردپرس", icon: "layers", group: "گره اپ" },
  { href: "/panel/ai", label: "API هوش مصنوعی", icon: "bot", group: "سرویس‌ها" },
  { href: "/panel/inquiry", label: "API استعلام", icon: "fingerprint", group: "سرویس‌ها" },
  { href: "/panel/mail", label: "سرویس ایمیل", icon: "mail", group: "سرویس‌ها" },
  { href: "/panel/devops", label: "خدمات دواپس", icon: "workflow", group: "سرویس‌ها" },
  { href: "/panel/billing", label: "صورتحساب و کیف پول", icon: "wallet", group: "حساب" },
  { href: "/panel/advisor", label: ADVISOR.name, icon: "trending-down", group: "حساب", tag: "AI" },
  { href: "/panel/tickets", label: "تیکت‌ها", icon: "message-circle", group: "حساب" },
  { href: "/panel/keys", label: "SSH و API", icon: "key-round", group: "حساب" },
  { href: "/panel/affiliate", label: "کسب درآمد با معرفی", icon: "gift", group: "حساب" },
  { href: "/panel/account", label: "تنظیمات حساب", icon: "settings-2", group: "حساب" },
];
const ADMIN_NAV: NavItem[] = [
  { href: "/admin", label: "داشبورد", icon: "layout-dashboard" },
  { href: "/admin/users", label: "کاربران", icon: "users" },
  { href: "/admin/kyc", label: "احراز هویت", icon: "fingerprint" },
  { href: "/admin/services", label: "سرویس‌ها", icon: "server" },
  { href: "/admin/orders", label: "سفارش‌های تحویل‌نشده", icon: "package-open" },
  { href: "/admin/domains", label: "دامنه‌ها و انتقال", icon: "globe" },
  { href: "/admin/billing", label: "مالی", icon: "receipt" },
  { href: "/admin/reports", label: "گزارش‌ها", icon: "chart-column" },
  { href: "/admin/paas", label: "گره اپ (PaaS)", icon: "rocket" },
  { href: "/admin/ai", label: "API هوش مصنوعی", icon: "bot" },
  { href: "/admin/inquiry", label: "API استعلام", icon: "fingerprint" },
  { href: "/admin/geo", label: "Geo DNS", icon: "radar" },
  { href: "/admin/storage", label: "فضای ذخیره‌سازی", icon: "hard-drive" },
  { href: "/admin/mail", label: "سرویس ایمیل", icon: "mail" },
  { href: "/admin/devops", label: "خدمات دواپس", icon: "workflow" },
  { href: "/admin/tickets", label: "تیکت‌ها", icon: "message-circle" },
  { href: "/admin/chats", label: "گفتگوی آنلاین", icon: "headset" },
  { href: "/admin/products", label: "محصولات و قیمت", icon: "tag" },
  { href: "/admin/infra", label: "زیرساخت", icon: "radio-tower" },
  { href: "/admin/status", label: "وضعیت و رخدادها", icon: "activity" },
  { href: "/admin/monitor", label: MONITOR.name, icon: "shield-alert" },
  { href: "/admin/virtualizor", label: "اتصال Virtualizor", icon: "network" },
  { href: "/admin/vps-billing", label: "افزونه‌های سرور و کیف پول", icon: "wallet" },
  { href: "/admin/campaigns", label: "کمپین‌ها و پیام‌ها", icon: "send" },
  { href: "/admin/coupons", label: "کدهای تخفیف", icon: "badge-percent" },
  { href: "/admin/announcements", label: "اطلاعیه‌ها", icon: "megaphone" },
  { href: "/admin/blog", label: "بلاگ", icon: "newspaper" },
  { href: "/admin/audit", label: "گزارش فعالیت", icon: "scroll-text" },
  { href: "/admin/access", label: "نقش و دسترسی من", icon: "key-round" },
  { href: "/admin/settings", label: "تنظیمات سیستم", icon: "settings-2" },
];

/** Guards: /panel/* needs a session, /admin/* needs role=admin. */
export function PanelGate({ kind, children }: { kind: "user" | "admin"; children: React.ReactNode }) {
  const session = useSession();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => { if (session === null) router.replace(("/auth?next=" + encodeURIComponent(path)) as never); }, [session, path, router]);
  useEffect(() => setScope(kind === "admin" ? "admin" : "customer"), [kind]);
  if (!session) return <div className="min-h-screen grid place-items-center" aria-busy="true"><Icon name="loader-circle" size={28} className="animate-spin text-white/50" /><span className="sr-only-focusable">در حال بارگذاری</span></div>;
  if (kind === "admin" && session.role !== "admin") return (
    <main id="main" className="max-w-lg mx-auto px-4 py-28 text-center">
      <Empty icon="lock" title="دسترسی به پنل مدیریت ندارید" text="با حساب مدیر وارد شوید." action={<Link href="/panel" className={BTN_P + BTN_MD}>رفتن به پنل کاربری</Link>} />
    </main>
  );
  return <PanelShell kind={kind}>{children}</PanelShell>;
}

/** the sidebar as a drawer below lg: scroll lock, Escape, focus trap; closes itself if the screen grows to lg */
function NavDrawer({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useDialog<HTMLElement>(true, onClose);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const f = () => { if (mq.matches) onClose(); };
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, [onClose]);
  return (
    <div className="lg:hidden fixed inset-0 z-[70] fade-in">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} aria-hidden="true" />
      <aside ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label} className="drawer-in-r absolute inset-y-0 start-0 w-[280px] max-w-[86vw] bg-[#06070e] border-e border-white/10 outline-none"
        style={{ paddingTop: "env(safe-area-inset-top, 0px)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }}>
        {children}
      </aside>
    </div>
  );
}

function PanelShell({ kind, children }: { kind: "user" | "admin"; children: React.ReactNode }) {
  const db = useDB();
  useLocs(db.locations); // keeps location labels (locLabel) in sync with what the admin saved
  const myId = useMyId();
  const session = useSession();
  const path = usePathname();
  const router = useRouter();
  const { notify, openPalette } = useApp();
  const [mobile, setMobile] = useState(false);
  const closeNav = useCallback(() => setMobile(false), []);
  // team members only see the sections their role can use
  const TEAM_HIDE: Record<string, string[]> = { admin: ["/panel/account", "/panel/affiliate"], tech: ["/panel/billing", "/panel/account", "/panel/affiliate"], billing: ["/panel/build", "/panel/servers", "/panel/monitor", "/panel/apps", "/panel/databases", "/panel/db-ask", "/panel/wordpress", "/panel/geo", "/panel/storage", "/panel/ai", "/panel/inquiry", "/panel/mail", "/panel/hosting", "/panel/domains", "/panel/devops", "/panel/keys", "/panel/account", "/panel/affiliate"] };
  // staff see the pages their role can open (src/lib/rbac.ts); the server refuses the rest regardless
  const nav = kind === "admin" ? ADMIN_NAV.filter((n) => canOpen(session?.staffRole, n.href)) : USER_NAV.filter((n) => !session?.teamRole || !TEAM_HIDE[session.teamRole].includes(n.href));
  const active = nav.slice().sort((a, b) => b.href.length - a.href.length).find((n) => path === n.href || path.startsWith(n.href + "/")) || nav[0];
  const user = byId(db.users, myId)!;
  const me = kind === "admin" ? { name: session?.name || "مدیر سیستم" } : user;
  const unread = db.notifications.filter((n) => !n.read).length;
  const badges: Record<string, number> = kind === "admin"
    ? { "/admin/tickets": db.tickets.filter((t) => t.status === "open" || t.status === "customer-reply").length, "/admin/chats": db.chats.filter((c) => c.status === "open" && c.unread).length, "/admin/devops": db.devopsLeads.filter((l) => l.status === "new").length, "/admin/inquiry": db.inquiry.grants.filter((g) => g.status === "pending").length, "/admin/orders": db.undelivered, "/admin/kyc": db.users.filter((u) => u.role === "user" && u.kyc === "pending").length }
    : { "/panel/billing": db.invoices.filter((i) => i.userId === myId && (i.status === "unpaid" || i.status === "overdue")).length, "/panel/tickets": db.tickets.filter((t) => t.userId === myId && t.status === "answered").length };
  const logout = async () => { await api.auth.logout(); notify("از حساب خارج شدید", "log-out"); router.push("/"); };
  const [navPath, setNavPath] = useState(path);
  if (navPath !== path) { setNavPath(path); setMobile(false); }

  const side = (close?: () => void) => (
    <div className="flex flex-col h-full">
      <div className="h-16 px-5 flex items-center justify-between gap-2 border-b border-white/[0.07] shrink-0">
        <Link href="/" aria-label="گره، بازگشت به سایت"><Wordmark size={30} sub={false} /></Link>
        <span className="flex items-center gap-1.5">
          <Badge tone={kind === "admin" ? "violet" : "blue"}>{kind === "admin" ? staffRoleLabel(session?.staffRole) : "کاربری"}</Badge>
          {close && <button type="button" data-close onClick={close} aria-label="بستن منو" className="-me-2 w-10 h-10 grid place-items-center rounded-xl text-white/70 hover:text-white hover:bg-white/10"><Icon name="x" size={18} /></button>}
        </span>
      </div>
      <nav aria-label={kind === "admin" ? "منوی مدیریت" : "منوی پنل"} className="flex-1 overflow-auto p-3 space-y-0.5">
        {nav.map((n, i) => (<Fragment key={n.href}>
          {n.group && n.group !== nav[i - 1]?.group && <div className="px-3 pt-4 pb-1.5 text-[11px] font-bold text-white/50">{n.group}</div>}
          <Link href={n.href as never} aria-current={active.href === n.href ? "page" : undefined}
            className={"w-full flex items-center gap-3 px-3 h-11 rounded-xl text-sm text-start transition " + (active.href === n.href ? "bg-white/[0.09] text-white font-bold shadow-[inset_0_1px_0_rgba(255,255,255,.08)]" : "text-white/55 hover:text-white hover:bg-white/[0.04]")}>
            <Icon name={n.icon} size={18} className={active.href === n.href ? "acc" : ""} />
            <span className="flex-1">{n.label}</span>
            {n.tag && <span className="text-[10px] font-black px-1.5 py-0.5 rounded-md bg-violet-400/20 text-violet-200 border border-violet-300/25">{n.tag}</span>}
            {badges[n.href] > 0 && <span className="min-w-[20px] h-5 px-1.5 rounded-full acc-bg text-[10px] font-black grid place-items-center" aria-label={fa(badges[n.href]) + " مورد"}>{fa(badges[n.href])}</span>}
          </Link>
        </Fragment>))}
      </nav>
      {kind === "user" && !user.balanceHidden && (
        <div className="mx-3 mb-3 rounded-2xl p-4 bg-white/[0.04] border border-white/[0.08]">
          <div className="text-[11px] text-white/55">موجودی کیف پول</div>
          <div className="font-black mt-1 tabular">{toman(user.balance)}</div>
          <Link href="/panel/billing?tab=wallet" className="text-xs acc mt-2 flex items-center gap-1 hover:gap-2 transition-all">شارژ کیف پول <Icon name="chevron-left" size={13} /></Link>
        </div>
      )}
      <div className="px-5 py-4 border-t border-white/[0.07] text-[11px] text-white/50 flex items-center gap-2">
        <VirguleMark size={16} /> قدرت‌گرفته از <VirguleLink className="text-white/60 text-[11px]" />
      </div>
    </div>
  );

  return (
    <div className="relative z-10 min-h-screen flex">
      <aside className="hidden lg:block w-[264px] shrink-0 fixed inset-y-0 start-0 bg-[#06070e]/70 backdrop-blur-2xl border-e border-white/[0.07]" style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}>{side()}</aside>
      {mobile && <NavDrawer label={kind === "admin" ? "منوی مدیریت" : "منوی پنل"} onClose={closeNav}>{side(closeNav)}</NavDrawer>}
      <div className="flex-1 lg:ms-[264px] min-w-0">
        <header className="sticky z-30 h-16 px-4 sm:px-8 bg-[#04050b]/70 backdrop-blur-2xl border-b border-white/[0.07]" style={{ top: "env(safe-area-inset-top, 0px)" }}>
          {/* the bar's contents line up with <main> below, so on a wide monitor they do not drift to the screen edges */}
          <div className={"h-full flex items-center justify-between gap-3 " + PANEL_WIDTH}>
          <div className="flex items-center gap-2">
            <button type="button" className="lg:hidden w-10 h-10 grid place-items-center rounded-xl bg-white/[0.05] border border-white/10" onClick={() => setMobile(true)} aria-label="منو" aria-expanded={mobile}><Icon name="menu" size={19} /></button>
            <button type="button" onClick={openPalette} className="hidden sm:flex items-center gap-2 h-10 px-3 rounded-xl bg-white/[0.04] border border-white/[0.1] text-white/55 hover:text-white text-sm w-56 lg:w-64 min-w-0 transition">
              <Icon name="search" size={16} /> جست‌وجو در پنل <kbd className="me-auto ltr text-[10px] px-1.5 py-0.5 rounded bg-white/10">Ctrl K</kbd>
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <DemoBadge />
            {kind === "user" && <AccountSwitcher />}
            {kind === "admin" && <AdminSearch />}
            {session?.role === "admin" && <Link href={kind === "admin" ? "/panel" : "/admin"} className={BTN_G + BTN_MD + " max-sm:hidden"}><Icon name="arrow-left-right" size={16} />{kind === "admin" ? "نمای کاربر" : "نمای مدیریت"}</Link>}
            <Menu label={"اعلان‌ها" + (unread ? "، " + fa(unread) + " خوانده‌نشده" : "")} triggerClass="relative w-10 h-10 grid place-items-center rounded-xl hover:bg-white/[0.06]"
              trigger={<><Icon name="bell" size={19} />{unread > 0 && <span className="absolute top-2 end-2 w-2 h-2 rounded-full bg-[#9cc9ff]" />}</>}
              width="w-80"
              items={[...(db.notifications.length ? db.notifications.map((n) => ({ icon: n.icon, label: n.text, dot: !n.read, run: () => api.account.readOne(n.id) })) : [{ icon: "bell", label: "اعلان تازه‌ای ندارید", run: () => {} }]), "-", { icon: "check", label: "علامت‌گذاری همه به‌عنوان خوانده‌شده", run: () => api.account.readAll() }]} />
            <Menu label={"حساب " + me.name} triggerClass="flex items-center gap-2.5 h-10 ps-1 pe-3 rounded-xl hover:bg-white/[0.06]"
              trigger={<><span className="w-8 h-8 rounded-lg tile grid place-items-center text-sm font-black" aria-hidden="true">{me.name[0]}</span><span className="hidden sm:block text-sm">{me.name}</span><Icon name="chevron-down" size={14} className="text-white/55" /></>}
              items={[
                kind === "user" && { icon: "settings-2", label: "تنظیمات حساب", run: () => router.push("/panel/account") },
                { icon: "house", label: "بازگشت به سایت", run: () => router.push("/") },
                "-",
                { icon: "log-out", label: "خروج از حساب", danger: true, run: logout },
              ]} />
          </div>
          </div>
        </header>
        {kind === "user" && session?.role === "admin" && session.actorId && session.userId !== session.actorId && (
          <div className={PANEL_COLUMN}><div role="status" className="mt-4 rounded-xl border border-amber-300/30 bg-amber-400/[0.08] px-4 py-3 text-sm text-amber-100 flex flex-wrap items-center justify-between gap-3">
            <span className="flex items-center gap-2"><Icon name="eye" size={16} />در حال مشاهده پنل <b>{user.name}</b> به‌عنوان مدیر؛ همه اقدامات در گزارش فعالیت ثبت می‌شود.</span>
            <AsyncButton className={BTN_G + BTN_SM} onClick={async () => { await api.admin.stopImpersonate(); notify("به حساب مدیر برگشتید", "shield-half"); router.push("/admin/users"); }}>پایان و بازگشت به مدیریت</AsyncButton>
          </div></div>
        )}
        {kind === "user" && session?.teamRole && (
          <div className={PANEL_COLUMN}><div role="status" className="mt-4 rounded-xl border border-sky-300/25 bg-sky-400/[0.07] px-4 py-3 text-sm text-sky-100 flex flex-wrap items-center justify-between gap-3">
            <span className="flex items-center gap-2"><Icon name="users-round" size={16} />در حساب <b>{user?.name}</b> با نقش «{roleLabel(session.teamRole)}» کار می‌کنید.</span>
            <AsyncButton className={BTN_G + BTN_SM} onClick={async () => { await api.team.switchTo(null); router.push("/panel"); }}>بازگشت به حساب خودم</AsyncButton>
          </div></div>
        )}
        <main id="main" key={path} className={"fade-page py-4 max-sm:pb-24 sm:py-8 " + PANEL_COLUMN}>{kind === "admin" && !canOpen(session?.staffRole, path)
          ? <Empty icon="lock" title="نقش شما به این بخش دسترسی ندارد" text={"نقش فعلی: " + staffRoleLabel(session?.staffRole) + ". اگر به این بخش نیاز دارید، از مدیر کل بخواهید نقشتان را تغییر دهد."} action={<Link href="/admin/access" className={BTN_G + BTN_MD}>دیدن دسترسی‌های من</Link>} />
          : children}</main>
      </div>
      {kind === "user" && <AssistantLauncher />}
      {kind === "admin" && session?.role === "admin" && (!session.actorId || session.actorId === session.userId) && <AssistantLauncher staff />}
    </div>
  );
}
