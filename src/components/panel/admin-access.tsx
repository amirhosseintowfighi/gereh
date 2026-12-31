"use client";
/* Staff access: the "my role" page with the full role/permission matrix, staff management (role change,
   disable, remove), the server-paged audit log, and one customer's staff-action history. Hiding a control
   here is a convenience only: every action is checked again on the server (src/lib/rbac.ts, src/server/ctx.ts). */
import { useCallback, useEffect, useState } from "react";
import { adminDetailApi, type AuditQuery, type AuditRow } from "@/lib/admin-detail-api";
import { BTN_G, BTN_MD, BTN_P, BTN_SM, INPUT } from "@/lib/cls";
import { fa } from "@/lib/format";
import { ALL_PERMS, AREA_LABEL, AREAS, can, permsOf, ROLE_HINT, ROLE_LABEL, SPECIAL, SPECIAL_LABEL, STAFF_ROLES, type Perm } from "@/lib/rbac";
import { api, useDB, useSession } from "@/lib/store";
import type { StaffRole } from "@/lib/types";
import { useApp } from "../app-context";
import { Icon } from "../icon";
import { Badge, Card, Empty, Field } from "../ui";
import { AsyncButton, Modal, PageTitle, Select, SideDrawer } from "../ui-client";

/** does the signed-in staff member hold `perm`? (for showing controls; the server decides) */
export function useCan() {
  const s = useSession();
  return (p: Perm) => !!s && s.role === "admin" && can(s.staffRole, p);
}

const permLabel = (p: Perm) => {
  if ((SPECIAL as readonly string[]).includes(p)) return SPECIAL_LABEL[p as (typeof SPECIAL)[number]];
  const [a, l] = p.split(":");
  return AREA_LABEL[a as keyof typeof AREA_LABEL] + (l === "view" ? "، مشاهده" : "، مدیریت");
};
const cell = (r: StaffRole, a: string) => can(r, `${a}:manage` as Perm) ? "manage" : can(r, `${a}:view` as Perm) ? "view" : "none";

export function AdminAccess() {
  const s = useSession();
  const role = (s?.staffRole ?? "viewer") as StaffRole;
  const mine = permsOf(role);
  return (
    <div>
      <PageTitle title="نقش و دسترسی من" sub="آنچه نقش شما اجازه می‌دهد. هر درخواست در سرور دوباره بررسی می‌شود؛ پنهان بودن دکمه‌ها تنها برای راحتی است." />
      <div className="grid lg:grid-cols-3 gap-4 mb-4">
        <Card title="نقش شما" icon="key-round">
          <div className="text-lg font-black">{ROLE_LABEL[role]}</div>
          <p className="mt-2 text-sm text-white/65 leading-7">{ROLE_HINT[role]}</p>
          <p className="mt-3 text-xs text-white/50 leading-6">برای تغییر نقش از مدیر کل بخواهید. با تغییر نقش، نشست‌های فعلی شما بسته می‌شوند.</p>
        </Card>
        <Card title={"مجوزهای شما (" + fa(mine.length) + " از " + fa(ALL_PERMS.length) + ")"} icon="shield-check" className="lg:col-span-2">
          {mine.length === 0 ? <p className="text-sm text-white/55">این نقش هیچ مجوزی ندارد.</p> : <ul className="flex flex-wrap gap-1.5">{mine.map((p) => <li key={p}><Badge tone={p.endsWith(":view") ? "gray" : "violet"}>{permLabel(p)}</Badge></li>)}</ul>}
        </Card>
      </div>
      <Card title="ماتریس نقش‌ها و مجوزها" icon="table" pad="p-0">
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="ماتریس نقش‌ها و مجوزها">
          <table className="w-full text-sm min-w-[760px]">
            <caption className="sr-only">برای هر بخش، سطح دسترسی هر نقش</caption>
            <thead><tr className="text-white/55 text-xs"><th scope="col" className="p-3 text-start">بخش</th>{STAFF_ROLES.map((r) => <th key={r} scope="col" className={"p-3 text-center " + (r === role ? "text-white" : "")}>{ROLE_LABEL[r]}</th>)}</tr></thead>
            <tbody className="divide-y divide-white/[0.06]">
              {AREAS.map((a) => (
                <tr key={a}><th scope="row" className="p-3 text-start font-normal">{AREA_LABEL[a]}</th>
                  {STAFF_ROLES.map((r) => { const c = cell(r, a); return <td key={r} className="p-3 text-center">{c === "manage" ? <Badge tone="violet">مدیریت</Badge> : c === "view" ? <Badge>مشاهده</Badge> : <span className="text-white/30" role="img" aria-label="بدون دسترسی">—</span>}</td>; })}
                </tr>
              ))}
              {SPECIAL.map((p) => (
                <tr key={p}><th scope="row" className="p-3 text-start font-normal">{SPECIAL_LABEL[p]} <span className="text-[11px] text-white/45">(مجوز ویژه)</span></th>
                  {STAFF_ROLES.map((r) => <td key={r} className="p-3 text-center">{can(r, p) ? <span role="img" aria-label="دارد"><Icon name="check" size={16} className="inline text-emerald-300" /></span> : <span className="text-white/30" role="img" aria-label="ندارد">—</span>}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

/* ---------- staff management (Settings › مدیران و دسترسی) ---------- */
export function StaffManager() {
  const db = useDB();
  const { notify, confirm, prompt } = useApp();
  const [add, setAdd] = useState<{ name: string; email: string; role: StaffRole } | null>(null);
  const roles = STAFF_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }));
  return (
    <>
      <Card title="مدیران" icon="users" pad="p-3 sm:p-4" action={<button type="button" onClick={() => setAdd({ name: "", email: "", role: "support" })} className={BTN_P + BTN_SM}><Icon name="plus" size={14} /> افزودن مدیر</button>}>
        <p className="px-3 pb-2 text-xs text-white/55 leading-6">تغییر نقش یا غیرفعال کردن، همهٔ نشست‌های آن مدیر را می‌بندد. دست‌کم یک مدیر کل فعال همیشه باقی می‌ماند. هر تغییر با دلیل در گزارش فعالیت ثبت می‌شود.</p>
        {db.staff.length === 0 && <Empty icon="users" title="مدیری برای نمایش نیست" />}
        <ul className="divide-y divide-white/[0.05]">
          {db.staff.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl tile grid place-items-center font-black text-sm shrink-0" aria-hidden="true">{m.name[0]}</span>
                <div className="min-w-0">
                  <div className="text-sm font-bold flex flex-wrap items-center gap-1.5">{m.name}{m.me && <Badge tone="blue">شما</Badge>}{m.active === false && <Badge tone="red">غیرفعال</Badge>}{m.twofa ? <Badge tone="green">ورود دومرحله‌ای</Badge> : <Badge tone="amber">بدون ورود دومرحله‌ای</Badge>}</div>
                  <div className="text-[11px] text-white/55 ltr text-end truncate">{m.email}</div>
                  <div className="text-[11px] text-white/45">آخرین فعالیت: {m.lastSeen || "—"}</div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {m.me ? <Badge tone="violet">{m.role}</Badge> : <Select value={m.roleId ?? "viewer"} label={"نقش " + m.name} options={roles} onChange={async (v) => {
                  if (!(await confirm("نقش " + m.name + " به «" + ROLE_LABEL[v as StaffRole] + "» تغییر کند؟ نشست‌های فعلی او بسته می‌شوند.", { ok: "تغییر نقش" }))) return;
                  try { const r = await api.admin.setStaffRole(m.id, v); notify(r.changed ? "نقش تغییر کرد" : "نقش از قبل همین بود", "key-round"); } catch (e) { notify(e instanceof Error ? e.message : "خطا", "circle-alert"); }
                }} />}
                {!m.me && (m.active === false
                  ? <AsyncButton className={BTN_G + BTN_SM} onClick={async () => { await api.admin.setStaffActive(m.id, true); notify("حساب مدیر فعال شد"); }}>فعال‌سازی</AsyncButton>
                  : <AsyncButton className={BTN_G + BTN_SM + " text-amber-200"} onClick={async () => { const r = await prompt("دلیل غیرفعال کردن " + m.name, { title: "غیرفعال کردن مدیر", ok: "غیرفعال کن", hint: "همهٔ نشست‌های او فوراً بسته می‌شود؛ حساب حذف نمی‌شود." }); if (r === null) return; await api.admin.setStaffActive(m.id, false, r); notify("حساب مدیر غیرفعال شد"); }}>غیرفعال</AsyncButton>)}
                {!m.me && <AsyncButton className={BTN_G + BTN_SM + " text-rose-200"} onClick={async () => { const r = await prompt("دلیل حذف دسترسی " + m.name, { title: "حذف دسترسی مدیریت", ok: "حذف دسترسی", hint: "حساب به کاربر عادی تبدیل می‌شود و نشست‌هایش بسته می‌شود." }); if (r === null) return; await api.admin.removeStaff(m.id, r); notify("دسترسی مدیر حذف شد"); }}>حذف دسترسی</AsyncButton>}
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <Modal open={!!add} onClose={() => setAdd(null)} title="افزودن مدیر" icon="user-plus"
        footer={<><AsyncButton onClick={async () => { if (!add) return; if (add.name.trim().length < 2 || !add.email.trim()) throw new Error("نام و ایمیل لازم است."); await api.admin.addStaff({ name: add.name.trim(), email: add.email.trim().toLowerCase(), role: add.role }); setAdd(null); notify("مدیر اضافه شد؛ رمز موقت برایش ایمیل شد"); }}>افزودن</AsyncButton><button type="button" onClick={() => setAdd(null)} className={BTN_G + BTN_MD}>انصراف</button></>}>
        {add && <div className="space-y-4">
          <Field label="نام"><input value={add.name} onChange={(e) => setAdd((x) => x && { ...x, name: e.target.value })} className={INPUT} /></Field>
          <Field label="ایمیل" hint="ایمیل حساب مشتری پذیرفته نمی‌شود؛ حساب مدیریت جدا ساخته می‌شود."><input type="email" value={add.email} onChange={(e) => setAdd((x) => x && { ...x, email: e.target.value })} dir="ltr" className={INPUT + " text-start"} /></Field>
          <Field label="نقش" hint={ROLE_HINT[add.role]}><Select value={add.role} label="نقش" onChange={(v) => setAdd((x) => x && { ...x, role: v as StaffRole })} options={roles} /></Field>
        </div>}
      </Modal>
    </>
  );
}

/* ---------- audit log (server-side filters and paging) ---------- */
const RESULT: Record<string, [string, "green" | "gray" | "red"]> = { ok: ["انجام شد", "green"], noop: ["بدون تغییر", "gray"], error: ["خطا", "red"] };
const ENTITIES = [{ value: "", label: "همه موجودیت‌ها" }, ...["user", "staff", "wallet", "invoice", "server", "hosting"].map((e) => ({ value: e, label: ({ user: "کاربر", staff: "مدیر", wallet: "کیف پول", invoice: "صورتحساب", server: "سرور", hosting: "هاست" } as Record<string, string>)[e] }))];

function Diff({ before, after }: { before: Record<string, unknown> | null; after: Record<string, unknown> | null }) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  if (!keys.length) return <p className="text-sm text-white/55">مقدار قبل/بعد ثبت نشده است.</p>;
  const show = (v: unknown) => (v === undefined ? "—" : v === null ? "خالی" : typeof v === "object" ? JSON.stringify(v) : String(v));
  return (
    <table className="w-full text-sm"><thead><tr className="text-xs text-white/50"><th className="p-2 text-start">فیلد</th><th className="p-2 text-start">قبل</th><th className="p-2 text-start">بعد</th></tr></thead>
      <tbody className="divide-y divide-white/[0.06]">{keys.map((k) => <tr key={k}><td className="p-2 mono text-xs">{k}</td><td className="p-2 [overflow-wrap:anywhere]">{show(before?.[k])}</td><td className="p-2 [overflow-wrap:anywhere]">{show(after?.[k])}</td></tr>)}</tbody>
    </table>
  );
}

export function AdminAuditLog() {
  const [f, setF] = useState<AuditQuery>({ limit: 25, offset: 0 });
  const [q, setQ] = useState("");
  const [data, setData] = useState<Awaited<ReturnType<typeof adminDetailApi.audit>> | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<AuditRow | null>(null);
  const load = useCallback(async (next: AuditQuery) => {
    setErr("");
    try { setData(await adminDetailApi.audit(next)); } catch (e) { setErr(e instanceof Error ? e.message : "خطا در بارگذاری"); }
  }, []);
  useEffect(() => { const t = setTimeout(() => load(f), 0); return () => clearTimeout(t); }, [f, load]);
  const set = (patch: AuditQuery) => setF((x) => ({ ...x, ...patch, offset: 0 }));
  const page = data ? Math.floor(data.offset / data.limit) + 1 : 1, pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  return (
    <div>
      <PageTitle title="گزارش فعالیت" sub="هر اقدام مدیران با زمان (به وقت تهران)، هدف، دلیل و مقدار قبل/بعد ثبت می‌شود. این گزارش فقط افزودنی است و کسی نمی‌تواند آن را ویرایش یا پاک کند." />
      <form className="grid sm:grid-cols-2 lg:grid-cols-5 gap-2 mb-4" onSubmit={(e) => { e.preventDefault(); set({ q: q.trim() || undefined }); }} role="search">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="جست‌وجو در اقدام، هدف، دلیل" aria-label="جست‌وجو در گزارش فعالیت" className={INPUT + " lg:col-span-2"} />
        <Select value={f.actorId ?? ""} label="مدیر" onChange={(v) => set({ actorId: v || undefined })} options={[{ value: "", label: "همه مدیران" }, ...(data?.actors ?? []).map((a) => ({ value: a.id, label: a.name }))]} />
        <Select value={f.entity ?? ""} label="موجودیت" onChange={(v) => set({ entity: v || undefined })} options={ENTITIES} />
        <button type="submit" className={BTN_P + BTN_MD}><Icon name="search" size={16} /> جست‌وجو</button>
      </form>
      {err && <p role="alert" className="mb-4 p-3 rounded-xl bg-rose-400/10 text-rose-200 text-sm">{err} <button type="button" className="underline" onClick={() => load(f)}>تلاش دوباره</button></p>}
      <Card pad="p-0">
        {!data && !err ? <div className="p-8 text-center text-white/55" aria-busy="true"><Icon name="loader-circle" size={22} className="inline animate-spin" /> در حال بارگذاری</div>
          : data && data.rows.length === 0 ? <Empty icon="scroll-text" title="رویدادی با این فیلترها نیست" />
          : data && <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="گزارش فعالیت"><table className="w-full text-sm min-w-[720px]">
            <thead><tr className="text-xs text-white/55"><th className="p-3 text-start">زمان</th><th className="p-3 text-start">مدیر</th><th className="p-3 text-start">اقدام</th><th className="p-3 text-start">هدف</th><th className="p-3 text-start">دلیل</th><th className="p-3 text-start">نتیجه</th></tr></thead>
            <tbody className="divide-y divide-white/[0.06]">{data.rows.map((r) => (
              <tr key={r.id} className="hover:bg-white/[0.03] cursor-pointer" onClick={() => setOpen(r)}>
                <td className="p-3 whitespace-nowrap text-xs text-white/65">{r.at}</td><td className="p-3 font-bold">{r.actor}</td>
                <td className="p-3"><button type="button" className="text-start hover:underline" onClick={(e) => { e.stopPropagation(); setOpen(r); }}>{r.action}</button></td>
                <td className="p-3 mono text-xs text-white/60">{r.target}</td><td className="p-3 text-white/70 max-w-[220px] truncate">{r.reason || "—"}</td>
                <td className="p-3"><Badge tone={(RESULT[r.result] ?? RESULT.ok)[1]}>{(RESULT[r.result] ?? RESULT.ok)[0]}</Badge></td>
              </tr>))}</tbody>
          </table></div>}
      </Card>
      {data && data.total > data.limit && (
        <nav aria-label="صفحه‌بندی" className="mt-4 flex items-center justify-between gap-2 text-sm">
          <span className="text-white/55">{fa(data.total)} رویداد · صفحه {fa(page)} از {fa(pages)}</span>
          <span className="flex gap-2">
            <button type="button" disabled={page <= 1} onClick={() => setF((x) => ({ ...x, offset: Math.max(0, (x.offset ?? 0) - (x.limit ?? 25)) }))} className={BTN_G + BTN_SM + " disabled:opacity-40"}>قبلی</button>
            <button type="button" disabled={page >= pages} onClick={() => setF((x) => ({ ...x, offset: (x.offset ?? 0) + (x.limit ?? 25) }))} className={BTN_G + BTN_SM + " disabled:opacity-40"}>بعدی</button>
          </span>
        </nav>
      )}
      <SideDrawer open={!!open} onClose={() => setOpen(null)} title="جزئیات رویداد">
        {open && <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-2 gap-3">
            {([["زمان", open.at], ["مدیر", open.actor], ["اقدام", open.action], ["موجودیت", open.entity || "—"], ["هدف", open.target], ["نتیجه", (RESULT[open.result] ?? RESULT.ok)[0]], ["IP", open.ip || "—"], ["شناسهٔ درخواست", open.requestId || "—"]] as [string, string][]).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-[11px] text-white/50">{k}</dt><dd className="[overflow-wrap:anywhere]">{v}</dd></div>)}
          </dl>
          <div><div className="text-[11px] text-white/50 mb-1">دلیل</div><p className="leading-7">{open.reason || "ثبت نشده"}</p></div>
          <Diff before={open.before} after={open.after} />
        </div>}
      </SideDrawer>
    </div>
  );
}

/** staff actions about one customer, for Admin › کاربران › [id] */
export function UserHistoryCard({ uid }: { uid: string }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof adminDetailApi.history>> | null>(null);
  const [err, setErr] = useState("");
  const [offset, setOffset] = useState(0);
  useEffect(() => { const t = setTimeout(async () => { try { setData(await adminDetailApi.history(uid, offset)); setErr(""); } catch (e) { setErr(e instanceof Error ? e.message : "خطا"); } }, 0); return () => clearTimeout(t); }, [uid, offset]);
  return (
    <Card title="سابقهٔ اقدامات مدیران" icon="scroll-text">
      {err ? <p role="alert" className="text-sm text-rose-200">{err}</p> : !data ? <p className="text-sm text-white/55" aria-busy="true">در حال بارگذاری…</p> : data.rows.length === 0 ? <p className="text-sm text-white/55">هنوز اقدامی از طرف مدیران روی این حساب ثبت نشده است.</p> : (
        <ul className="text-sm divide-y divide-white/[0.06]">{data.rows.map((r) => (
          <li key={r.id} className="py-2.5"><div className="flex flex-wrap justify-between gap-2"><span className="font-bold">{r.action}</span><span className="text-xs text-white/50">{r.at}</span></div>
            <div className="text-xs text-white/60 mt-1">{r.actor} · <span className="mono">{r.target}</span>{r.reason && <> · دلیل: {r.reason}</>}</div></li>))}</ul>
      )}
      {data && data.total > data.limit && <div className="mt-3 flex justify-between text-xs"><button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - data.limit))} className={BTN_G + BTN_SM + " disabled:opacity-40"}>جدیدتر</button><button type="button" disabled={offset + data.limit >= data.total} onClick={() => setOffset(offset + data.limit)} className={BTN_G + BTN_SM + " disabled:opacity-40"}>قدیمی‌تر</button></div>}
    </Card>
  );
}
