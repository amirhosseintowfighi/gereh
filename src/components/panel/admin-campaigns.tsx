"use client";
/* admin › کمپین‌ها و پیام‌ها: messages to groups of customers (panel, email, SMS, Telegram/Bale), discount campaigns,
   tracked links and what each one sold; and the automatic alerts (service ending, low wallet). Server: src/server/campaigns.ts */
import { useEffect, useState } from "react";
import { AUTO_DEFAULT, CHANNELS, KINDS, PLACEHOLDERS, SEGMENTS, SERVICE_KINDS, STATUS_LABEL, segmentOf, type AudiencePreview, type AutoAlerts, type CampaignResult, type CampaignView, type Channel } from "@/lib/campaigns";
import { BTN_D, BTN_G, BTN_MD, BTN_P, BTN_SM, INPUT, TEXTAREA } from "@/lib/cls";
import { fa, nowFa, toEnDigits, toman } from "@/lib/format";
import { api, useDB } from "@/lib/store";
import { useApp } from "../app-context";
import { Icon } from "../icon";
import { Badge, Card, Empty, Field } from "../ui";
import { AsyncButton, Bars, CopyText, DataTable, Modal, PageTitle, Select, SideDrawer, StatCard, Switch, Tabs } from "../ui-client";
import { useCan } from "./admin-access";

const digits = (v: string) => toEnDigits(v).replace(/\D/g, "");
const kindOf = (k: string) => KINDS.find((x) => x.id === k) ?? KINDS[0];
const STATUS_TONE: Record<string, "gray" | "blue" | "amber" | "green" | "red"> = { draft: "gray", scheduled: "blue", sending: "amber", sent: "green", cancelled: "red" };
const TARGETS = [["/", "صفحه اصلی"], ["/vps", "سرور ابری"], ["/hosting", "هاست"], ["/domains", "دامنه"], ["/paas", "گره اپ"], ["/storage", "فضای ذخیره‌سازی"], ["/pricing", "قیمت‌ها"], ["/auth?mode=register", "ثبت‌نام"], ["/panel/billing", "کیف پول و صورتحساب"]];

export function audienceLabel(a: CampaignView["audience"]) {
  const s = segmentOf(a.segment);
  if (s.param === "days") return s.label + " (" + fa(a.days ?? Number(s.def)) + " روز)";
  if (s.param === "amount") return s.label + " (زیر " + toman(a.amount ?? Number(s.def)) + ")";
  if (s.param === "service") return s.label + ": " + (SERVICE_KINDS.find((k) => k.id === a.service)?.label ?? "");
  if (s.param === "users") return s.label + " (" + fa(a.users?.length ?? 0) + ")";
  return s.label;
}
/** a Persian SMS part is 70 characters (67 when split) */
const smsParts = (t: string) => (t.length <= 70 ? 1 : Math.ceil(t.length / 67));

export function AdminCampaigns() {
  const can = useCan();
  const manage = can("announcements:manage");
  const [tab, setTab] = useState("campaigns");
  const [list, setList] = useState<CampaignView[] | null>(null);
  const [edit, setEdit] = useState<Partial<CampaignView> | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const reload = () => api.campaigns.list().then(setList).catch(() => setList([]));
  useEffect(() => { void reload(); }, []);
  const rows = (list ?? []).filter((c) => (tab === "links" ? !!c.slug : c.kind !== "link"));
  const sent = (list ?? []).filter((c) => c.status === "sent" && c.kind !== "link");
  return (
    <div>
      <PageTitle title="کمپین‌ها و پیام‌ها" sub="پیام به گروه‌های مشتری با اعلان پنل، ایمیل، پیامک و تلگرام/بله؛ کمپین تخفیف، لینک اختصاصی و فروش هر کدام."
        action={manage && <div className="flex gap-2">
          <button type="button" className={BTN_G + BTN_MD} onClick={() => setEdit({ kind: "link", target: "/" })}><Icon name="link" size={16} /> لینک اختصاصی</button>
          <button type="button" className={BTN_P + BTN_MD} onClick={() => setEdit({ kind: "news" })}><Icon name="plus" size={16} /> کمپین جدید</button>
        </div>} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
        <StatCard icon="send" label="کمپین‌های ارسال‌شده" value={sent.length} />
        <StatCard icon="users" label="پیام رسیده به مشتری‌ها" value={sent.reduce((s, c) => s + c.stats.recipients, 0)} />
        <StatCard icon="message-square-text" label="پیامک ارسال‌شده" value={sent.reduce((s, c) => s + c.stats.sms, 0)} />
        <StatCard icon="link" label="لینک‌های ردیابی" value={(list ?? []).filter((c) => c.slug).length} />
      </div>
      <Tabs value={tab} onChange={setTab} label="بخش" options={[{ id: "campaigns", label: "کمپین‌ها", icon: "megaphone" }, { id: "links", label: "لینک‌های اختصاصی", icon: "link" }, { id: "auto", label: "هشدارهای خودکار", icon: "bell-ring" }]} />
      <div className="mt-4">
        {tab === "auto" ? <AutoAlertsCard manage={manage} /> : list === null ? <div className="py-16 grid place-items-center"><Icon name="loader-circle" size={24} className="animate-spin text-white/50" /></div> : (
          <DataTable rows={rows} searchKeys={["name", "slug"]} onRowClick={(r) => setOpen(r.id)}
            empty={tab === "links" ? "لینکی ساخته نشده است. برای اینستاگرام، تبلیغ یا همکار یک لینک اختصاصی بسازید." : "هنوز کمپینی نساخته‌اید."}
            columns={[
              { key: "name", label: "نام", render: (r) => <span className="flex items-center gap-2 font-bold"><Icon name={kindOf(r.kind).icon} size={15} className="text-white/55" />{r.name}</span> },
              { key: "kind", label: "نوع", render: (r) => kindOf(r.kind).label },
              ...(tab === "links"
                ? [{ key: "slug", label: "لینک", render: (r: CampaignView) => <span dir="ltr" className="mono text-xs">{r.link.replace(/^https?:\/\//, "")}</span> }, { key: "target", label: "مقصد", render: (r: CampaignView) => <span dir="ltr" className="mono text-xs">{r.target}</span> }]
                : [{ key: "audience", label: "گیرنده‌ها", render: (r: CampaignView) => audienceLabel(r.audience) }, { key: "recipients", label: "ارسال", sortValue: (r: CampaignView) => r.stats.recipients, render: (r: CampaignView) => fa(r.stats.recipients) }]),
              { key: "status", label: "وضعیت", render: (r) => <Badge tone={STATUS_TONE[r.status]}>{r.kind === "link" && r.status === "sent" ? "فعال" : STATUS_LABEL[r.status]}</Badge> },
              { key: "createdAt", label: "تاریخ", render: (r) => <span className="text-xs text-white/60">{r.scheduledAt && r.status === "scheduled" ? "ارسال " + r.scheduledAt : r.createdAt}</span> },
            ]} />
        )}
      </div>
      {edit && <Composer init={edit} onClose={() => setEdit(null)} onSaved={(id) => { setEdit(null); void reload(); setOpen(id); }} />}
      {open && <Detail id={open} list={list ?? []} manage={manage} onClose={() => setOpen(null)} onChange={reload} onEdit={(c) => { setOpen(null); setEdit(c); }} onOpen={setOpen} />}
    </div>
  );
}

/* ---------- composing ---------- */
type CouponMode = "none" | "existing" | "new";
function Composer({ init, onClose, onSaved }: { init: Partial<CampaignView>; onClose: () => void; onSaved: (id: string) => void }) {
  const db = useDB();
  const [kind, setKind] = useState<string>(init.kind ?? "news");
  const [name, setName] = useState(init.name ?? "");
  const [segment, setSegment] = useState(init.audience?.segment ?? "all");
  const [param, setParam] = useState(() => { const a = init.audience; return a?.days ? String(a.days) : a?.amount ? String(a.amount) : a?.service ?? (a?.users ?? []).join("\n"); });
  const [channels, setChannels] = useState<Channel[]>(init.channels ?? ["inapp", "email"]);
  const [subject, setSubject] = useState(init.subject ?? "");
  const [body, setBody] = useState(init.body ?? "");
  const [smsText, setSmsText] = useState(init.smsText ?? "");
  const [target, setTarget] = useState(init.target ?? "/");
  const [slug, setSlug] = useState(init.slug ?? "");
  const [days, setDays] = useState(String(init.attributionDays ?? 7));
  const [cMode, setCMode] = useState<CouponMode>(init.coupon ? "existing" : kind === "offer" ? "new" : "none");
  const [cId, setCId] = useState(init.coupon?.id ?? "");
  const [cp, setCp] = useState({ code: "", type: "percent" as "percent" | "fixed", value: "", limit: "", days: "14" });
  const [preview, setPreview] = useState<AudiencePreview | null>(null);
  const seg = segmentOf(segment);
  const isLink = kind === "link";
  const audience = (): CampaignView["audience"] => {
    const a: CampaignView["audience"] = { segment };
    if (seg.param === "days") a.days = +digits(param) || Number(seg.def);
    if (seg.param === "amount") a.amount = +digits(param) || Number(seg.def);
    if (seg.param === "service") a.service = param || String(seg.def);
    if (seg.param === "users") a.users = param.split(/[\n,،]+/).map((x) => toEnDigits(x.trim())).filter(Boolean);
    return a;
  };
  const aKey = JSON.stringify(audience()) + kind;
  useEffect(() => {
    if (isLink) return;
    const t = setTimeout(() => { void api.campaigns.preview(JSON.parse(aKey.slice(0, -kind.length)), kind).then(setPreview).catch(() => setPreview(null)); }, 350);
    return () => clearTimeout(t);
  }, [aKey, kind, isLink]);
  const insert = (ph: string) => setBody((b) => b + (b && !b.endsWith(" ") ? " " : "") + ph);
  const save = async () => {
    const id = await api.campaigns.save({
      id: init.id, name: name.trim(), kind, audience: audience(), channels: isLink ? [] : channels, subject: subject.trim(), body: body.trim(), smsText: smsText.trim(),
      slug: slug.trim().toLowerCase(), target: target.trim() || "/", attributionDays: +digits(days) || 7,
      coupon: cMode === "existing" ? { mode: "existing", id: cId } : cMode === "new" ? { mode: "new", code: cp.code, type: cp.type, value: +digits(cp.value), limit: +digits(cp.limit) || 0, days: +digits(cp.days) || 0 } : { mode: "none" },
    });
    onSaved(id);
  };
  return (
    <Modal open onClose={onClose} title={init.id ? "ویرایش " + (isLink ? "لینک" : "کمپین") : isLink ? "لینک اختصاصی جدید" : "کمپین جدید"} icon={kindOf(kind).icon} size="max-w-3xl"
      footer={<><AsyncButton onClick={save}><Icon name="save" size={16} /> {isLink ? "ساخت لینک" : "ذخیره و ادامه"}</AsyncButton><button type="button" onClick={onClose} className={BTN_G + BTN_MD}>انصراف</button></>}>
      <div className="space-y-6">
        {!init.id && <div className="grid sm:grid-cols-2 gap-2">
          {KINDS.map((k) => (
            <button key={k.id} type="button" onClick={() => { setKind(k.id); if (k.id === "offer" && cMode === "none") setCMode("new"); }} aria-pressed={kind === k.id}
              className={"text-start rounded-xl border p-3 transition " + (kind === k.id ? "border-white/40 bg-white/[0.08]" : "border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.05]")}>
              <span className="flex items-center gap-2 text-sm font-bold"><Icon name={k.icon} size={16} />{k.label}</span>
              <span className="block text-xs text-white/55 leading-6 mt-1">{k.hint}</span>
            </button>
          ))}
        </div>}
        <Field label="نام کمپین" hint="فقط برای شما؛ به مشتری نشان داده نمی‌شود."><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={isLink ? "مثلاً: اینستاگرام آذر" : "مثلاً: تخفیف یلدا سرور ابری"} className={INPUT} /></Field>

        {!isLink && <section className="space-y-3">
          <h3 className="text-sm font-black flex items-center gap-2"><Icon name="users" size={16} /> گیرنده‌ها</h3>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="گروه مشتری" hint={seg.hint}><Select value={segment} label="گروه مشتری" onChange={(v) => { setSegment(v); const s = segmentOf(v); setParam(s.def !== undefined ? String(s.def) : ""); }} options={SEGMENTS.map((s) => ({ value: s.id, label: s.label }))} /></Field>
            {seg.param === "days" && <Field label="تعداد روز"><input value={param} inputMode="numeric" dir="ltr" onChange={(e) => setParam(digits(e.target.value))} className={INPUT + " text-start tabular"} /></Field>}
            {seg.param === "amount" && <Field label="کمتر از (تومان)"><input value={param} inputMode="numeric" dir="ltr" onChange={(e) => setParam(digits(e.target.value))} className={INPUT + " text-start tabular"} /></Field>}
            {seg.param === "service" && <Field label="نوع سرویس"><Select value={param || "vps"} label="نوع سرویس" onChange={setParam} options={SERVICE_KINDS.map((k) => ({ value: k.id, label: k.label }))} /></Field>}
          </div>
          {seg.param === "users" && <Field label="کاربران" hint="ایمیل، موبایل یا شناسه؛ هر کدام در یک خط."><textarea value={param} rows={4} dir="ltr" onChange={(e) => setParam(e.target.value)} className={TEXTAREA + " text-start mono"} /></Field>}
          <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3 text-sm" aria-live="polite">
            {preview ? <>
              <div className="font-bold">{fa(preview.total)} مشتری در این گروه</div>
              {preview.sample.length > 0 && <div className="text-xs text-white/50 mt-1">مثل {preview.sample.join("، ")}{preview.total > preview.sample.length ? " و …" : ""}</div>}
            </> : <span className="text-white/50">در حال شمارش…</span>}
          </div>
        </section>}

        {!isLink && <section className="space-y-3">
          <h3 className="text-sm font-black flex items-center gap-2"><Icon name="send" size={16} /> کانال‌های ارسال</h3>
          <div className="grid sm:grid-cols-2 gap-2">
            {CHANNELS.map((c) => {
              const on = channels.includes(c.id);
              return (
                <label key={c.id} className={"flex items-start gap-3 rounded-xl border p-3 cursor-pointer " + (on ? "border-white/30 bg-white/[0.06]" : "border-white/[0.08]")}>
                  <input type="checkbox" checked={on} onChange={(e) => setChannels((x) => (e.target.checked ? [...x, c.id] : x.filter((y) => y !== c.id)))} className="mt-1" />
                  <span className="min-w-0"><span className="text-sm font-bold">{c.label}</span>
                    {preview && <span className="text-xs text-white/60 ms-2">{fa(preview.reach[c.id])} نفر{preview.optedOut[c.id] ? " · " + fa(preview.optedOut[c.id]) + " نفر خاموش کرده‌اند" : ""}</span>}
                    <span className="block text-xs text-white/50 leading-6 mt-0.5">{c.hint}</span></span>
                </label>
              );
            })}
          </div>
          {channels.includes("sms") && db.settings.smsProvider === "OTPy" && <p className="text-xs text-amber-200/80 leading-6">سرویس پیامک روی اوتی‌پای است که فقط کد ورود می‌فرستد؛ پیامک کمپین با کلید کاوه‌نگار (KAVENEGAR_API_KEY) ارسال می‌شود.</p>}
        </section>}

        {!isLink && <section className="space-y-3">
          <h3 className="text-sm font-black flex items-center gap-2"><Icon name="pencil-line" size={16} /> پیام</h3>
          <Field label="عنوان" hint="عنوان ایمیل و متن اعلان پنل."><input value={subject} maxLength={150} onChange={(e) => setSubject(e.target.value)} className={INPUT} /></Field>
          <Field label="متن" hint="متن ایمیل، تلگرام و بله."><textarea value={body} maxLength={4000} rows={6} onChange={(e) => setBody(e.target.value)} className={TEXTAREA} /></Field>
          <div className="flex flex-wrap gap-1.5">{PLACEHOLDERS.map(([p, l]) => <button key={p} type="button" onClick={() => insert(p)} className={BTN_G + BTN_SM}><span dir="ltr" className="mono">{p}</span> {l}</button>)}</div>
          {channels.includes("sms") && <Field label="متن پیامک" hint={fa(smsText.length) + " نویسه · " + fa(smsParts(smsText || subject)) + " پیامک برای هر نفر" + (preview ? " · حدود " + fa(preview.reach.sms * smsParts(smsText || subject)) + " پیامک در کل" : "") + ". خالی بماند، عنوان فرستاده می‌شود."}>
            <textarea value={smsText} maxLength={600} rows={3} onChange={(e) => setSmsText(e.target.value)} placeholder="سلام {name}، ۳۰٪ تخفیف سرور ابری تا جمعه با کد {code}: {link}" className={TEXTAREA} />
          </Field>}
        </section>}

        <section className="space-y-3">
          <h3 className="text-sm font-black flex items-center gap-2"><Icon name="link" size={16} /> لینک و تخفیف</h3>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="مقصد لینک" hint="صفحه‌ای از همین سایت که لینک به آن می‌رود.">
              <Select value={TARGETS.some(([v]) => v === target) ? target : "custom"} label="مقصد لینک" onChange={(v) => setTarget(v === "custom" ? "/" : v)} options={[...TARGETS.map(([value, label]) => ({ value, label })), { value: "custom", label: "مسیر دلخواه…" }]} />
            </Field>
            <Field label="مسیر"><input value={target} dir="ltr" onChange={(e) => setTarget(e.target.value)} className={INPUT + " text-start mono"} /></Field>
            <Field label="نام لینک" hint={isLink ? "لینک: /c/نام — حروف کوچک انگلیسی، عدد و خط تیره." : "اختیاری؛ اگر پیام {link} یا کد تخفیف داشته باشد، خودکار ساخته می‌شود."}>
              <input value={slug} dir="ltr" maxLength={40} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} placeholder="yalda-vps" className={INPUT + " text-start mono"} />
            </Field>
            {!isLink && <Field label="بازه اثر (روز)" hint="خرید گیرنده تا این چند روز بعد از پیام، فروشِ اثرگرفته از کمپین حساب می‌شود."><input value={days} inputMode="numeric" dir="ltr" onChange={(e) => setDays(digits(e.target.value))} className={INPUT + " text-start tabular"} /></Field>}
          </div>
          <Field label="کد تخفیف" hint="با لینک کمپین، کد خودکار در سبد خرید مشتری می‌نشیند؛ در پیام هم {code} و {discount} را بگذارید.">
            <Select value={cMode} label="کد تخفیف" onChange={(v) => setCMode(v as CouponMode)} options={[{ value: "none", label: "بدون کد تخفیف" }, { value: "new", label: "ساخت کد جدید برای این کمپین" }, { value: "existing", label: "یک کد موجود" }]} />
          </Field>
          {cMode === "existing" && <Field label="کد"><Select value={cId} label="کد موجود" onChange={setCId} options={[{ value: "", label: "انتخاب کنید" }, ...db.coupons.map((c) => ({ value: c.id, label: c.code + " · " + (c.type === "percent" ? fa(c.value) + "٪" : toman(c.value)) }))]} /></Field>}
          {cMode === "new" && <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
            <Field className="col-span-2" label="کد"><div className="flex gap-2"><input value={cp.code} dir="ltr" onChange={(e) => setCp({ ...cp, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} placeholder="YALDA30" className={INPUT + " text-start mono"} />
              <button type="button" className={BTN_G + BTN_MD} onClick={() => setCp({ ...cp, code: "GRH" + Array.from(crypto.getRandomValues(new Uint8Array(6)), (x) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[x % 32]).join("") })}>تصادفی</button></div></Field>
            <Field label="نوع"><Select value={cp.type} label="نوع تخفیف" onChange={(v) => setCp({ ...cp, type: v as "percent" })} options={[{ value: "percent", label: "درصدی" }, { value: "fixed", label: "مبلغ ثابت" }]} /></Field>
            <Field label={cp.type === "percent" ? "درصد" : "تومان"}><input value={cp.value} inputMode="numeric" dir="ltr" onChange={(e) => setCp({ ...cp, value: digits(e.target.value) })} className={INPUT + " text-start tabular"} /></Field>
            <Field label="سقف استفاده" hint="خالی: نامحدود"><input value={cp.limit} inputMode="numeric" dir="ltr" onChange={(e) => setCp({ ...cp, limit: digits(e.target.value) })} className={INPUT + " text-start tabular"} /></Field>
            <Field label="اعتبار (روز)" hint="۰: بی‌پایان"><input value={cp.days} inputMode="numeric" dir="ltr" onChange={(e) => setCp({ ...cp, days: digits(e.target.value) })} className={INPUT + " text-start tabular"} /></Field>
          </div>}
        </section>
      </div>
    </Modal>
  );
}

/* ---------- one campaign: sending and results ---------- */
function Detail({ id, list, manage, onClose, onChange, onEdit, onOpen }: { id: string; list: CampaignView[]; manage: boolean; onClose: () => void; onChange: () => Promise<unknown>; onEdit: (c: CampaignView) => void; onOpen: (id: string) => void }) {
  const { notify, confirm } = useApp();
  const c = list.find((x) => x.id === id);
  const [res, setRes] = useState<CampaignResult | null>(null);
  const [who, setWho] = useState<"all" | "clicked" | "failed">("all");
  const [people, setPeople] = useState<Awaited<ReturnType<typeof api.campaigns.recipients>> | null>(null);
  const [at, setAt] = useState<{ date: string; time: string } | null>(null);
  const status = c?.status;
  useEffect(() => { void api.campaigns.result(id).then(setRes).catch(() => setRes(null)); }, [id, status]);
  useEffect(() => { void api.campaigns.recipients(id, who).then(setPeople).catch(() => setPeople([])); }, [id, who, status]);
  // while it sends, the numbers move: reload every few seconds
  useEffect(() => {
    if (status !== "sending" && status !== "scheduled") return;
    const t = setInterval(() => { void onChange(); }, 5000);
    return () => clearInterval(t);
  }, [status, onChange]);
  if (!c) return null;
  const isLink = c.kind === "link";
  const editable = c.status === "draft" || c.status === "scheduled" || isLink;
  return (
    <SideDrawer open onClose={onClose} title={c.name} width="w-[760px]">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={STATUS_TONE[c.status]}>{isLink && c.status === "sent" ? "فعال" : STATUS_LABEL[c.status]}</Badge>
          <span className="text-white/60">{kindOf(c.kind).label}</span>
          {!isLink && <span className="text-white/60">· {audienceLabel(c.audience)}</span>}
          {c.scheduledAt && c.status === "scheduled" && <span className="text-white/60">· ارسال {c.scheduledAt}</span>}
          <span className="text-white/45 text-xs">· {c.createdBy} · {c.createdAt}</span>
        </div>

        {manage && <div className="flex flex-wrap gap-2">
          {editable && <button type="button" className={BTN_G + BTN_SM} onClick={() => onEdit(c)}><Icon name="pencil" size={14} /> ویرایش</button>}
          {!isLink && editable && <AsyncButton size="sm" className={BTN_G + BTN_SM} onClick={async () => { const s = await api.campaigns.test(id); notify("پیام آزمایشی برای خودتان رفت: " + s.map((x) => CHANNELS.find((y) => y.id === x)?.label).join("، "), "flask-conical"); }}><Icon name="flask-conical" size={14} /> ارسال آزمایشی به خودم</AsyncButton>}
          {!isLink && editable && <AsyncButton size="sm" className={BTN_P + BTN_SM} onClick={async () => {
            const p = await api.campaigns.preview(c.audience, c.kind);
            if (!(await confirm("کمپین «" + c.name + "» الان برای " + fa(p.total) + " مشتری ارسال شود؟" + (c.channels.includes("sms") ? " (" + fa(p.reach.sms) + " پیامک)" : ""), { ok: "ارسال" }))) return;
            const r = await api.campaigns.send(id, null); notify("ارسال به " + fa(r.total) + " مشتری شروع شد", "send"); await onChange();
          }}><Icon name="send" size={14} /> ارسال الان</AsyncButton>}
          {!isLink && editable && <button type="button" className={BTN_G + BTN_SM} onClick={() => setAt(at ? null : { date: nowFa(), time: "10:00" })}><Icon name="calendar-clock" size={14} /> زمان‌بندی</button>}
          {(c.status === "sending" || c.status === "scheduled" || (isLink && c.status === "sent")) && <AsyncButton size="sm" danger className={BTN_D + BTN_SM} confirmText={isLink ? "لینک غیرفعال شود؟ بازدیدها دیگر شمرده نمی‌شوند." : "ارسال متوقف شود؟ کسانی که پیام گرفته‌اند همان می‌مانند."} onClick={async () => { await api.campaigns.cancel(id); notify(isLink ? "لینک غیرفعال شد" : "کمپین لغو شد"); await onChange(); }}><Icon name="circle-stop" size={14} /> {isLink ? "غیرفعال کردن" : "لغو"}</AsyncButton>}
          <AsyncButton size="sm" className={BTN_G + BTN_SM} onClick={async () => { const n = await api.campaigns.duplicate(id); await onChange(); onOpen(n); notify("کپی ساخته شد"); }}><Icon name="copy" size={14} /> کپی</AsyncButton>
          {c.status === "draft" && <AsyncButton size="sm" danger className={BTN_D + BTN_SM} confirmText="پیش‌نویس حذف شود؟" onClick={async () => { await api.campaigns.remove(id); await onChange(); onClose(); }}><Icon name="trash-2" size={14} /> حذف</AsyncButton>}
        </div>}
        {at && <div className="flex flex-wrap items-end gap-2 rounded-xl bg-white/[0.03] border border-white/[0.07] p-3">
          <Field label="تاریخ"><input value={at.date} onChange={(e) => setAt({ ...at, date: e.target.value })} className={INPUT + " w-36"} /></Field>
          <Field label="ساعت (تهران)"><input value={at.time} dir="ltr" onChange={(e) => setAt({ ...at, time: e.target.value })} className={INPUT + " w-24 text-start"} /></Field>
          <AsyncButton onClick={async () => { const r = await api.campaigns.send(id, at); setAt(null); notify("برای " + fa(r.total) + " مشتری زمان‌بندی شد", "calendar-clock"); await onChange(); }}>ثبت زمان</AsyncButton>
        </div>}

        {c.link && <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3 text-sm">
          <div className="text-xs text-white/55 mb-1">لینک کمپین {!isLink && "(در پیام هر گیرنده لینک خودش با ?r= می‌رود)"}</div>
          <CopyText text={c.link} className="mono text-sm" />
          <div className="text-xs text-white/50 mt-1">مقصد: <span dir="ltr" className="mono">{c.target}</span>{c.coupon && <> · کد <span className="mono">{c.coupon.code}</span> ({c.coupon.type === "percent" ? fa(c.coupon.value) + "٪" : toman(c.coupon.value)}{c.coupon.expires ? "، تا " + c.coupon.expires : ""})</>}</div>
        </div>}

        {!isLink && c.status !== "draft" && <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <StatCard icon="users" label="گیرنده" value={c.stats.recipients} />
          <StatCard icon="bell" label="اعلان پنل" value={c.stats.inapp} />
          <StatCard icon="mail" label="ایمیل" value={c.stats.email} />
          <StatCard icon="message-square-text" label="پیامک" value={c.stats.sms} sub={c.stats.bot ? "تلگرام/بله " + fa(c.stats.bot) : undefined} />
        </div>}
        {!isLink && (c.stats.optedOut > 0 || c.stats.failed > 0) && <p className="text-xs text-white/55 leading-6">{c.stats.optedOut ? fa(c.stats.optedOut) + " نفر حداقل یک کانال را در تنظیمات اعلانشان خاموش کرده بودند و از آن کانال پیام نگرفتند. " : ""}{c.stats.failed ? fa(c.stats.failed) + " ارسال خطا داشت (فهرست «ناموفق»)." : ""}</p>}

        {res && <Card title="نتیجه و فروش" icon="chart-column" pad="p-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <StatCard icon="mouse-pointer-click" label="کلیک" value={res.clicks} sub={fa(res.visitors) + " بازدیدکننده"} />
            {!isLink && <StatCard icon="user-check" label="گیرنده‌ای که کلیک کرد" value={res.recipientsClicked} sub={c.stats.recipients ? fa(Math.round((res.recipientsClicked / c.stats.recipients) * 1000) / 10) + "٪" : undefined} />}
            <StatCard icon="user-plus" label="ثبت‌نام از لینک" value={res.signups} />
            <StatCard icon="shopping-cart" label="سفارش" value={res.orders} sub={fa(res.paidOrders) + " پرداخت‌شده"} />
            <StatCard icon="wallet" label="فروش مستقیم (تومان)" value={res.revenue} sub="از لینک یا کد کمپین، بدون مالیات" />
            {!isLink && <StatCard icon="trending-up" label="فروش اثرگرفته (تومان)" value={res.influencedRevenue} sub={fa(res.influencedOrders) + " خرید گیرنده‌ها تا " + fa(c.attributionDays) + " روز بعد"} />}
            {c.coupon && <StatCard icon="badge-percent" label="استفاده از کد" value={res.couponUses} sub={c.coupon.limit ? "از " + fa(c.coupon.limit) : undefined} />}
          </div>
          {res.daily.some((d) => d.clicks || d.revenue) && <div className="grid sm:grid-cols-2 gap-4 mt-4">
            <div><div className="text-xs text-white/55 mb-2">کلیک روزانه (۳۰ روز)</div><Bars data={res.daily.map((d) => d.clicks)} labels={res.daily.map((d) => d.day.slice(5))} height={120} /></div>
            <div><div className="text-xs text-white/55 mb-2">فروش روزانه (تومان)</div><Bars data={res.daily.map((d) => d.revenue)} labels={res.daily.map((d) => d.day.slice(5))} height={120} fmt={(v) => fa(Math.round(v / 1000)) + "K"} /></div>
          </div>}
        </Card>}

        {!isLink && c.status !== "draft" && <Card title="گیرنده‌ها" icon="users" pad="p-4" action={<Tabs size="sm" value={who} onChange={(v) => setWho(v as "all")} label="فیلتر گیرنده‌ها" options={[{ id: "all", label: "همه" }, { id: "clicked", label: "کلیک کرده" }, { id: "failed", label: "ناموفق" }]} />}>
          {!people ? null : people.length === 0 ? <Empty icon="users" title="موردی نیست" /> : (
            <ul className="divide-y divide-white/[0.06] text-sm">
              {people.map((p) => (
                <li key={p.userId} className="py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <a href={"/admin/users/" + p.userId} className="font-bold hover:underline">{p.name}</a>
                  {p.contact && <span dir="ltr" className="text-xs text-white/50">{p.contact}</span>}
                  <span className="text-xs text-white/60">{p.channels.map((x) => CHANNELS.find((y) => y.id === x)?.label).join("، ") || "—"}</span>
                  {p.clickedAt && <Badge tone="green">کلیک {p.clickedAt}</Badge>}
                  {p.error && <span className="text-xs text-rose-300">{p.error}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>}

        {!isLink && <Card title="پیام" icon="mail" pad="p-4">
          <div className="font-bold">{c.subject}</div>
          <p className="text-sm text-white/70 leading-7 whitespace-pre-wrap mt-2">{c.body}</p>
          {c.smsText && <p className="text-xs text-white/55 mt-3 border-t border-white/[0.06] pt-3">پیامک: {c.smsText}</p>}
        </Card>}
      </div>
    </SideDrawer>
  );
}

/* ---------- automatic alerts ---------- */
function ChannelPicks({ value, onChange }: { value: Channel[]; onChange: (v: Channel[]) => void }) {
  return (
    <div className="flex flex-wrap gap-3">
      {CHANNELS.map((c) => <label key={c.id} className="flex items-center gap-2 text-sm cursor-pointer"><input type="checkbox" checked={value.includes(c.id)} onChange={(e) => onChange(e.target.checked ? [...value, c.id] : value.filter((x) => x !== c.id))} />{c.label}</label>)}
    </div>
  );
}

function AutoAlertsCard({ manage }: { manage: boolean }) {
  const { notify } = useApp();
  const [v, setV] = useState<AutoAlerts | null>(null);
  const [daysText, setDaysText] = useState("");
  useEffect(() => { void api.campaigns.autoAlerts().then((a) => { setV(a); setDaysText(a.expiring.days.map((d) => fa(d)).join("، ")); }).catch(() => setV(AUTO_DEFAULT)); }, []);
  if (!v) return null;
  return (
    <div className="grid lg:grid-cols-2 gap-4 max-w-5xl">
      <Card title="اتمام سرویس" icon="clock" action={<Switch on={v.expiring.on} disabled={!manage} label="هشدار اتمام سرویس" onChange={(on) => setV({ ...v, expiring: { ...v.expiring, on } })} />}>
        <p className="text-sm text-white/60 leading-7">چند روز مانده به پایان سرور ماهانه، هاست، دامنه یا Geo DNS به صاحبش خبر می‌دهد که تمدید کند. هر مرحله برای هر سرویس یک بار فرستاده می‌شود. یادآوری صورتحساب‌های تمدید (۳ روز مانده و روز سررسید) جدا و مثل قبل ارسال می‌شود.</p>
        <Field className="mt-4" label="چند روز مانده" hint="مثلاً ۷، ۳، ۱"><input value={daysText} disabled={!manage} onChange={(e) => setDaysText(e.target.value)} className={INPUT} /></Field>
        <div className="mt-4"><ChannelPicks value={v.expiring.channels} onChange={(channels) => setV({ ...v, expiring: { ...v.expiring, channels } })} /></div>
      </Card>
      <Card title="کمبود اعتبار کیف پول" icon="wallet" action={<Switch on={v.lowBalance.on} disabled={!manage} label="هشدار کمبود اعتبار" onChange={(on) => setV({ ...v, lowBalance: { ...v.lowBalance, on } })} />}>
        <p className="text-sm text-white/60 leading-7">مشتری‌ای که سرویس فعال دارد و موجودی کیف پولش از این مبلغ کمتر شود یک بار هشدار می‌گیرد؛ بعد از شارژ و افت دوباره، دوباره خبر می‌گیرد. سرورهای ساعتی و سرویس‌های مصرفی با تمام شدن موجودی معلق می‌شوند.</p>
        <Field className="mt-4" label="کمتر از (تومان)"><input value={fa(v.lowBalance.amount)} disabled={!manage} inputMode="numeric" dir="ltr" onChange={(e) => setV({ ...v, lowBalance: { ...v.lowBalance, amount: +digits(e.target.value) } })} className={INPUT + " text-start tabular"} /></Field>
        <div className="mt-4"><ChannelPicks value={v.lowBalance.channels} onChange={(channels) => setV({ ...v, lowBalance: { ...v.lowBalance, channels } })} /></div>
      </Card>
      {manage && <div className="lg:col-span-2 flex justify-end"><AsyncButton onClick={async () => {
        const days = daysText.split(/[,،\s]+/).map((x) => +digits(x)).filter((x) => x > 0 && x <= 60);
        if (!days.length) throw new Error("روزهای هشدار را مثل ۷، ۳، ۱ بنویسید.");
        const saved = await api.campaigns.saveAutoAlerts({ ...v, expiring: { ...v.expiring, days } });
        setV(saved); setDaysText(saved.expiring.days.map((d) => fa(d)).join("، ")); notify("هشدارهای خودکار ذخیره شد", "bell-ring");
      }}><Icon name="save" size={16} /> ذخیره</AsyncButton></div>}
    </div>
  );
}
