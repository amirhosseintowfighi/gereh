"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AI_SNIPPETS } from "@/content/ai";
import { AI_FORMAT_LABEL, AI_KIND_LABEL, AI_KIND_PRICE, AI_KINDS, AI_ROUTING, AI_VENDORS, rulePrice, vendorName, type AiKind } from "@/lib/ai";
import { BTN_G, BTN_LG, BTN_MD, BTN_P, BTN_SM, INPUT, INPUT_BASE, TEXTAREA } from "@/lib/cls";
import { fa, toman } from "@/lib/format";
import { api, useDB, useMyId, type AiKeyInput } from "@/lib/store";
import type { AiAdminConfig, AiKeyRow, AiModelRow } from "@/lib/types";
import { useApp } from "../app-context";
import { Icon } from "../icon";
import { Badge, Card, Empty, Field } from "../ui";
import { AsyncButton, Bars, CodeBlock, CopyText, Modal, PageTitle, Select, StatCard, Switch, Tabs } from "../ui-client";
import { AiSettingsCard, EmbedPlayground, KnowledgeBases, Projects, RequestLogs, UsageReport, WebChat } from "./ai-plus";
import { UserLink } from "./admin-order-detail";
import { AdminOptimizer } from "./ai-optimizer";
import { AssistantModelCard } from "./assistant";
import { ModelCatalog } from "../ai-models";

const USAGE_STATUS: Record<string, [string, "green" | "blue" | "amber" | "red" | "gray"]> = {
  success: ["موفق", "green"], error: ["خطا", "red"], denied: ["رد شده", "amber"], cancelled: ["لغو شده", "gray"],
};
const perM = (n: number) => fa(n) + " ت";
const num = (s: string) => Number(s.replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))).replace(/[^\d]/g, "")) || 0;

/* ================= customer ================= */

export function UserAi() {
  const db = useDB(); const myId = useMyId();
  const me = db.users.find((u) => u.id === myId);
  const a = db.ai;
  const asked = useSearchParams().get("tab");
  const [tab, setTab] = useState(asked === "keys" || asked === "chat" ? asked : "start");
  return (
    <div>
      <div className="relative overflow-hidden rounded-[1.4rem] p-5 sm:p-8 mb-4 text-white" style={{ background: "linear-gradient(120deg, #3b1a78 0%, #6d28d9 50%, #0ea5e9 100%)" }}>
        <div aria-hidden="true" className="absolute -end-16 -top-24 w-72 h-72 rounded-full bg-white/10" />
        <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="min-w-0">
            <p className="text-xs text-white/75">همه مدل‌های OpenRouter (Claude، GPT، Gemini، DeepSeek و…) با یک کلید و پرداخت تومانی</p>
            <h1 className="text-2xl sm:text-3xl font-black mt-1">API هوش مصنوعی</h1>
            <div className="mt-3 inline-flex items-center gap-2 rounded-xl bg-black/25 px-3 py-2 max-w-full"><span className="text-[11px] text-white/70 shrink-0">آدرس API</span><CopyText text={a.endpoint} className="font-mono text-sm truncate" /></div>
          </div>
          <div className="sm:text-end">
            <p className="text-xs text-white/75">موجودی کیف پول</p>
            <p className="text-2xl sm:text-3xl font-black tabular mt-1">{me?.balanceHidden ? "—" : fa(me?.balance ?? 0)} <span className="text-sm font-normal">تومان</span></p>
            <p className="text-[11px] text-white/70 mt-1">مصرف امروز: {toman(a.stats.todaySpend)} · {fa(a.stats.todayCount)} درخواست</p>
            <Link href="/panel/billing" className="inline-flex items-center gap-1 text-xs mt-2 text-white/90 underline underline-offset-4"><Icon name="wallet" size={13} />افزایش موجودی</Link>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-4">
        <StatCard icon="activity" label="درخواست امروز" value={a.stats.todayCount} />
        <StatCard icon="wallet" label="هزینه امروز" value={a.stats.todaySpend} suffix="تومان" />
        <StatCard icon="chart-column" label="درخواست این ماه" value={a.stats.monthCount} />
        <StatCard icon="receipt" label="هزینه این ماه" value={a.stats.monthSpend} suffix="تومان" />
      </div>

      <div className="mb-5"><Tabs size="sm" value={tab} onChange={setTab} label="بخش‌های API هوش مصنوعی" options={[
        { id: "start", label: "شروع سریع", icon: "rocket" }, { id: "chat", label: "چت", icon: "bot" }, { id: "keys", label: "کلیدها", icon: "key-round" }, { id: "projects", label: "پروژه‌ها", icon: "folder-open" },
        { id: "models", label: "مدل‌ها و قیمت", icon: "tag" }, { id: "usage", label: "مصرف", icon: "chart-column" }, { id: "logs", label: "گزارش درخواست‌ها", icon: "scroll-text" },
        { id: "embed", label: "Embedding", icon: "sparkles" }, { id: "kb", label: "پایگاه دانش", icon: "book-open" }, { id: "settings", label: "تنظیمات", icon: "settings-2" },
      ]} /></div>
      <div key={tab} className="fade-in" role="tabpanel">
        {tab === "start" && <QuickStart onKeys={() => setTab("keys")} />}
        {tab === "chat" && <WebChat />}
        {tab === "keys" && <Keys />}
        {tab === "projects" && <Projects />}
        {tab === "models" && <ModelList models={a.models} />}
        {tab === "usage" && <UsageReport />}
        {tab === "logs" && <RequestLogs />}
        {tab === "embed" && <EmbedPlayground />}
        {tab === "kb" && <KnowledgeBases />}
        {tab === "settings" && <AiSettingsCard />}
      </div>
    </div>
  );
}

function QuickStart({ onKeys }: { onKeys: () => void }) {
  const a = useDB().ai;
  const [sid, setSid] = useState(AI_SNIPPETS[0].id);
  const s = AI_SNIPPETS.find((x) => x.id === sid)!;
  const active = a.keys.filter((k) => k.status === "active");
  const code = s.code(a.endpoint, active.length ? "gk-…(کلید خود را جایگزین کنید)" : "gk-YOUR-KEY");
  return (
    <div className="grid lg:grid-cols-[1fr_1.6fr] gap-4 items-start">
      <Card title="سه قدم تا اولین درخواست" icon="list-checks">
        <ol className="space-y-4 text-sm leading-7">
          <li className="flex gap-3"><span className="w-7 h-7 rounded-full bg-white/10 grid place-items-center shrink-0 text-xs font-bold">۱</span><span>کیف پول را شارژ کنید؛ هزینه فقط به اندازه مصرف و به قیمت OpenRouter (تبدیل‌شده به تومان) کم می‌شود.</span></li>
          <li className="flex gap-3"><span className="w-7 h-7 rounded-full bg-white/10 grid place-items-center shrink-0 text-xs font-bold">۲</span><span>یک کلید بسازید و برای امنیت، سقف هزینه روزانه بگذارید.<button type="button" onClick={onKeys} className="block acc text-xs mt-1">{active.length ? fa(active.length) + " کلید فعال دارید ←" : "ساخت اولین کلید ←"}</button></span></li>
          <li className="flex gap-3"><span className="w-7 h-7 rounded-full bg-white/10 grid place-items-center shrink-0 text-xs font-bold">۳</span><span>آدرس <code dir="ltr" className="text-xs">{a.endpoint}</code> را به‌جای آدرس OpenAI، Anthropic، Gemini یا OpenRouter در برنامه‌تان بگذارید و شناسه مدل را از «مدل‌ها و قیمت» بردارید (مثل <code dir="ltr" className="text-xs">anthropic/claude-sonnet-5.5</code>).</span></li>
        </ol>
        <Link href={"/docs/ai-api" as never} className={BTN_G + BTN_MD + " w-full mt-5"}><Icon name="book-open" size={16} />مستندات کامل</Link>
      </Card>
      <Card pad="p-3 sm:p-4" title="اتصال ابزارها" icon="plug">
        <div className="flex flex-wrap gap-1.5 mb-3">
          {AI_SNIPPETS.map((x) => <button key={x.id} type="button" aria-pressed={sid === x.id} onClick={() => setSid(x.id)} className={"h-8 px-3 rounded-lg text-xs inline-flex items-center gap-1.5 transition " + (sid === x.id ? "bg-white text-black font-bold" : "bg-white/[0.05] text-white/65 hover:text-white")}><Icon name={x.icon} size={13} />{x.label}</button>)}
        </div>
        <p className="text-xs text-white/60 leading-6 mb-2">{s.note}</p>
        <CodeBlock code={code} label={"نمونه " + s.label} title={s.label} />
      </Card>
    </div>
  );
}

const EMPTY_KEY: AiKeyInput = { name: "", models: [], dailyCap: 0, monthlyCap: 0, rpm: 120, expiresDays: 0, ips: [], routing: "", projectId: null };
const KEY_STATUS: Record<AiKeyRow["status"], [string, "green" | "amber" | "red"]> = { active: ["فعال", "green"], disabled: ["غیرفعال", "amber"], revoked: ["باطل شده", "red"] };

function Keys() {
  const a = useDB().ai; const { notify } = useApp();
  const [form, setForm] = useState<{ edit: AiKeyRow | null } | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  return (
    <Card pad="p-3 sm:p-4" title={<span className="flex items-center gap-2">کلیدهای API <Badge>{fa(a.keys.filter((k) => k.status === "active").length)} فعال</Badge></span>}
      action={<button type="button" onClick={() => setForm({ edit: null })} className={BTN_P + BTN_SM}><Icon name="plus" size={14} />کلید جدید</button>}>
      {a.keys.length === 0 ? <Empty icon="key-round" title="هنوز کلیدی نساخته‌اید" text="برای استفاده از API یک کلید بسازید؛ کلید فقط یک بار نمایش داده می‌شود." /> : (
        <ul className="divide-y divide-white/[0.06]">
          {a.keys.map((k) => (
            <li key={k.id} className={"p-3 grid sm:grid-cols-[1fr_auto] gap-3 " + (k.status !== "active" ? "opacity-60" : "")}>
              <div className="min-w-0">
                <span className="flex flex-wrap items-center gap-2"><b className="text-sm">{k.name}</b><code dir="ltr" className="text-[11px] text-white/60">{k.prefix}…</code><Badge tone={KEY_STATUS[k.status][1]} dot={k.status === "active"}>{KEY_STATUS[k.status][0]}</Badge>{k.models.length > 0 && <Badge tone="blue">{fa(k.models.length)} مدل مجاز</Badge>}{k.ips.length > 0 && <Badge tone="blue">{fa(k.ips.length)} IP مجاز</Badge>}{k.routing && <Badge>{AI_ROUTING.find((r) => r.value === k.routing)?.label}</Badge>}{k.projectId && <Badge>{a.projects.find((p) => p.id === k.projectId)?.name ?? "پروژه"}</Badge>}</span>
                <span className="block text-[11px] text-white/55 mt-1.5 leading-6">
                  امروز {toman(k.spentToday)}{k.dailyCap ? " از سقف " + toman(k.dailyCap) : ""} · این ماه {toman(k.spentMonth)}{k.monthlyCap ? " از سقف " + toman(k.monthlyCap) : ""} · {fa(k.requestsMonth)} درخواست این ماه · {fa(k.rpm)} درخواست در دقیقه
                </span>
                <span className="block text-[11px] text-white/50">ساخته {k.created}{k.lastUsed ? " · آخرین استفاده " + k.lastUsed : " · بدون استفاده"}{k.expires ? " · انقضا " + k.expires : ""}</span>
              </div>
              {k.status !== "revoked" && <div className="flex items-center gap-2 sm:self-center">
                <Switch on={k.status === "active"} onChange={async (v) => { await api.ai.setKeyEnabled(k.id, v); notify(v ? "کلید فعال شد" : "کلید غیرفعال شد", "key-round"); }} label={"فعال بودن کلید " + k.name} />
                <button type="button" onClick={() => setForm({ edit: k })} className={BTN_G + BTN_SM}><Icon name="settings-2" size={14} />محدودیت‌ها</button>
                <AsyncButton danger size="sm" confirmText={"کلید «" + k.name + "» بلافاصله از کار می‌افتد. ادامه؟"} onClick={async () => { await api.ai.revokeKey(k.id); notify("کلید باطل شد", "key-round"); }}>ابطال</AsyncButton>
              </div>}
            </li>
          ))}
        </ul>
      )}
      {form && <KeyForm edit={form.edit} models={a.models} onClose={() => setForm(null)} onCreated={(key) => { setForm(null); setShown(key); }} />}
      <Modal open={!!shown} onClose={() => setShown(null)} title="کلید ساخته شد" icon="key-round">
        <p className="text-sm text-amber-200/90 leading-7">این کلید فقط همین یک بار نمایش داده می‌شود. همین حالا کپی کنید و جای امنی نگه دارید؛ هرگز در کد سمت مرورگر یا مخزن عمومی قرار ندهید.</p>
        <div className="mt-4 rounded-xl bg-black/40 p-4"><CopyText text={shown ?? ""} className="font-mono text-sm break-all" /></div>
        <button type="button" onClick={() => setShown(null)} className={BTN_P + BTN_LG + " w-full mt-4"}>کپی کردم</button>
      </Modal>
    </Card>
  );
}

function KeyForm({ edit, models, onClose, onCreated }: { edit: AiKeyRow | null; models: AiModelRow[]; onClose: () => void; onCreated: (key: string) => void }) {
  const { notify } = useApp();
  const projects = useDB().ai.projects;
  const [f, setF] = useState<AiKeyInput>(edit ? { name: edit.name, models: edit.models, dailyCap: edit.dailyCap, monthlyCap: edit.monthlyCap, rpm: edit.rpm, expiresDays: -1, ips: edit.ips, routing: edit.routing, projectId: edit.projectId } : EMPTY_KEY);
  const [ips, setIps] = useState(f.ips.join("\n"));
  const [limit, setLimit] = useState(!!edit?.models.length);
  const toggle = (id: string) => setF({ ...f, models: f.models.includes(id) ? f.models.filter((m) => m !== id) : [...f.models, id] });
  const [mq, setMq] = useState("");
  const picked = models.filter((m) => f.models.includes(m.id));
  const found = models.filter((m) => !f.models.includes(m.id) && (!mq.trim() || (m.id + " " + m.name).toLowerCase().includes(mq.trim().toLowerCase()))).slice(0, 60);
  return (
    <Modal open onClose={onClose} title={edit ? "محدودیت‌های کلید «" + edit.name + "»" : "ساخت کلید جدید"} icon="key-round" size="max-w-xl">
      <div className="space-y-4">
        <Field label="نام کلید" hint="مثلاً «سرور تولید» یا «Claude Code لپ‌تاپ»"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={40} className={INPUT} /></Field>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="سقف هزینه روزانه (تومان)" hint="۰ یعنی بدون سقف؛ در ۸۰٪ و ۱۰۰٪ سقف اعلان می‌گیرید"><input inputMode="numeric" value={f.dailyCap ? fa(f.dailyCap) : ""} placeholder="۰" onChange={(e) => setF({ ...f, dailyCap: num(e.target.value) })} className={INPUT + " tabular"} /></Field>
          <Field label="سقف هزینه ماهانه (تومان)" hint="۰ یعنی بدون سقف؛ در ۸۰٪ و ۱۰۰٪ سقف اعلان می‌گیرید"><input inputMode="numeric" value={f.monthlyCap ? fa(f.monthlyCap) : ""} placeholder="۰" onChange={(e) => setF({ ...f, monthlyCap: num(e.target.value) })} className={INPUT + " tabular"} /></Field>
          <Field label="درخواست در دقیقه"><input inputMode="numeric" value={fa(f.rpm)} onChange={(e) => setF({ ...f, rpm: Math.min(600, Math.max(1, num(e.target.value))) })} className={INPUT + " tabular"} /></Field>
          <Field label="انقضا"><Select label="انقضا" value={String(f.expiresDays)} onChange={(v) => setF({ ...f, expiresDays: Number(v) })} options={[...(edit ? [{ value: "-1", label: edit.expires ? "بدون تغییر (" + edit.expires + ")" : "بدون تغییر (بدون انقضا)" }] : []), { value: "0", label: "بدون انقضا" }, { value: "7", label: "۷ روز از امروز" }, { value: "30", label: "۳۰ روز از امروز" }, { value: "90", label: "۹۰ روز از امروز" }, { value: "365", label: "یک سال از امروز" }]} /></Field>
          <Field label="اولویت مسیریابی" hint="OpenRouter از میان ارائه‌دهندگان همان مدل انتخاب می‌کند"><Select label="مسیریابی" value={f.routing} onChange={(v) => setF({ ...f, routing: v as AiKeyInput["routing"] })} options={AI_ROUTING.map((r) => ({ value: r.value, label: r.label }))} /></Field>
          <Field label="پروژه"><Select label="پروژه" value={f.projectId ?? ""} onChange={(v) => setF({ ...f, projectId: v || null })} options={[{ value: "", label: "بدون پروژه" }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} /></Field>
        </div>
        <Field label="IPهای مجاز" hint="هر خط یک IP یا بازه CIDR (مثل 185.1.2.0/24)؛ خالی یعنی همه"><textarea dir="ltr" rows={2} value={ips} onChange={(e) => setIps(e.target.value)} className={TEXTAREA + " text-start font-mono text-xs"} /></Field>
        <div className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.03] px-4 py-3 text-sm">
          <span>محدود به مدل‌های خاص<span className="block text-[11px] text-white/50">خاموش یعنی همه مدل‌های فعال</span></span>
          <Switch on={limit} onChange={(v) => { setLimit(v); if (!v) setF({ ...f, models: [] }); }} label="محدود به مدل‌های خاص" />
        </div>
        {limit && <div className="rounded-xl border border-white/[0.08] p-2 space-y-2">
          <input value={mq} onChange={(e) => setMq(e.target.value)} placeholder="جست‌وجوی مدل (نام یا شناسه)" aria-label="جست‌وجوی مدل" className={INPUT_BASE + " h-9 w-full text-xs"} />
          {picked.length > 0 && <div className="flex flex-wrap gap-1.5">{picked.map((m) => <button key={m.id} type="button" onClick={() => toggle(m.id)} className="h-7 px-2 rounded-lg bg-white/10 text-[11px] inline-flex items-center gap-1" aria-label={"حذف " + m.id}><span dir="ltr">{m.id}</span><Icon name="x" size={12} /></button>)}</div>}
          <div className="max-h-48 overflow-y-auto grid sm:grid-cols-2 gap-1">
            {found.map((m) => <label key={m.id} className="flex items-center gap-2 text-xs px-2 py-1.5 rounded-lg hover:bg-white/[0.04] cursor-pointer min-w-0"><input type="checkbox" checked={false} onChange={() => toggle(m.id)} /><span className="truncate">{m.name}<span dir="ltr" className="block text-[10px] text-white/45 truncate">{m.id}</span></span></label>)}
          </div>
        </div>}
        <AsyncButton disabled={f.name.trim().length < 2 || (limit && !f.models.length)} className={BTN_P + BTN_LG + " w-full"} onClick={async () => {
          const ipList = ips.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
          if (edit) { await api.ai.updateKey(edit.id, { name: f.name.trim(), models: f.models, dailyCap: f.dailyCap, monthlyCap: f.monthlyCap, rpm: f.rpm, ips: ipList, routing: f.routing, projectId: f.projectId, ...(f.expiresDays >= 0 ? { expiresDays: f.expiresDays } : {}) }); notify("محدودیت‌ها ذخیره شد", "circle-check"); onClose(); }
          else onCreated(await api.ai.createKey({ ...f, name: f.name.trim(), ips: ipList }));
        }}>{edit ? "ذخیره" : "ساخت کلید"}</AsyncButton>
      </div>
    </Modal>
  );
}

export function ModelList({ models }: { models: AiModelRow[] }) {
  const list = models.filter((m) => m.active);
  return (
    <Card pad="p-3 sm:p-4" title={<span className="flex items-center gap-2">مدل‌ها و قیمت <Badge>{fa(list.length)}</Badge></span>}>
      <ModelCatalog models={list} idPrefix="panel-models" />
    </Card>
  );
}

function UsageList({ admin = false }: { admin?: boolean }) {
  const a = useDB().ai;
  const [model, setModel] = useState("all");
  const rows = a.usage.filter((u) => model === "all" || u.model === model);
  const models = [...new Set(a.usage.map((u) => u.model))];
  return (
    <Card pad="p-3 sm:p-4" title="آخرین درخواست‌ها" icon="scroll-text" action={models.length > 1 ? <div className="w-44"><Select label="مدل" value={model} onChange={setModel} options={[{ value: "all", label: "همه مدل‌ها" }, ...models.map((m) => ({ value: m, label: m }))]} /></div> : undefined}>
      {rows.length === 0 ? <Empty icon="activity" title="درخواستی ثبت نشده است" text="پس از اولین فراخوانی، جزئیات هر درخواست اینجا دیده می‌شود." /> : (
        <ul className="divide-y divide-white/[0.06]">
          {rows.map((u) => { const [label, tone] = USAGE_STATUS[u.status] ?? [u.status, "gray"]; return (
            <li key={u.id} className="py-3 px-1 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
              <span className="text-sm font-bold truncate" dir="ltr" style={{ textAlign: "right" }}>{u.model}</span>
              <span className="text-sm tabular text-end">{u.charged ? toman(u.charged) : "رایگان"}</span>
              <span className="flex flex-wrap items-center gap-2 text-[11px] text-white/55"><Badge tone={tone}>{label}</Badge><Badge>{AI_FORMAT_LABEL[u.format] ?? u.format}</Badge>{u.stream && <Badge tone="blue">stream</Badge>}{u.keyName && <span>{u.keyName}</span>}{admin && <UserLink id={u.userId} className="ltr" />}</span>
              <span className="text-[11px] text-white/50 text-end whitespace-nowrap">{u.at}</span>
              <span className="col-span-2 text-[11px] text-white/50">حجم ورودی درخواست {fa(u.inTokens)} توکن · {fa(u.outTokens)} خروجی{u.estimated ? " (تخمینی)" : ""} · {fa(u.latencyMs)}ms{u.error ? " · " + u.error : ""}</span>
            </li>
          ); })}
        </ul>
      )}
    </Card>
  );
}

/* ================= admin ================= */

export function AdminAi() {
  const a = useDB().ai;
  const [tab, setTab] = useState("models");
  const errors = a.usage.filter((u) => u.status === "error").length;
  return (
    <div>
      <PageTitle title="API هوش مصنوعی" sub={"مدل‌ها و قیمت‌ها از OpenRouter، همگام‌سازی و گزارش مصرف. اتصال: " + (a.upstream === "http" ? "برقرار" : "کلید OPENROUTER_API_KEY تنظیم نشده (فقط در حالت نمایشی: شبیه‌ساز)")} />
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4 mb-4">
        <StatCard icon="activity" label="درخواست امروز" value={a.stats.todayCount} />
        <StatCard icon="wallet" label="درآمد امروز" value={a.stats.todaySpend} suffix="تومان" />
        <StatCard icon="chart-column" label="درآمد این ماه" value={Math.round(a.stats.monthSpend / 1e5) / 10} suffix="میلیون" />
        <StatCard icon="triangle-alert" label="خطا در آخرین درخواست‌ها" value={errors} tone={errors ? "down" : ""} sub={"از " + fa(a.usage.length) + " درخواست اخیر"} />
      </div>
      <div className="mb-5"><Tabs size="sm" value={tab} onChange={setTab} label="بخش" options={[
        { id: "models", label: "مدل‌ها و قیمت", icon: "tag" }, { id: "usage", label: "آخرین درخواست‌ها", icon: "activity" }, { id: "optimizer", label: "بهینه‌ساز توکن", icon: "zap" },
      ]} /></div>
      {tab === "optimizer" && <AdminOptimizer />}
      {tab === "models" && <AdminModels />}
      {tab === "usage" && <div className="space-y-4">
        {a.stats.daily.length > 1 && <Card title="درآمد روزانه" icon="chart-column"><Bars data={a.stats.daily.map((d) => d.spend)} labels={a.stats.daily.map((d) => d.day.split("/").slice(-2).join("/"))} height={140} fmt={(v) => toman(v)} /></Card>}
        <UsageList admin />
      </div>}
    </div>
  );
}

const ADMIN_PAGE = 30;
const usd = (n: number) => "$" + (n >= 1 ? n.toFixed(2) : n >= 0.01 ? n.toFixed(3) : n.toPrecision(2));

function OpenRouterCard() {
  const { notify } = useApp();
  const [cfg, setCfg] = useState<AiAdminConfig | null>(null);
  const [f, setF] = useState({ usdRate: "", markup: "", autoSync: true });
  const apply = (c: AiAdminConfig) => { setCfg(c); setF({ usdRate: String(c.usdRate), markup: String(c.markup), autoSync: c.autoSync }); };
  const load = () => api.ai.adminConfig().then(apply);
  useEffect(() => { api.ai.adminConfig().then(apply).catch(() => {}); }, []);
  if (!cfg) return <Card title="OpenRouter" icon="plug"><p className="text-sm text-white/55">در حال بارگذاری…</p></Card>;
  const dirty = num(f.usdRate) !== cfg.usdRate || Number(f.markup || 0) !== cfg.markup || f.autoSync !== cfg.autoSync;
  const last = cfg.lastSync;
  return (
    <Card title="اتصال و قیمت‌گذاری OpenRouter" icon="plug">
      <div className="flex flex-wrap gap-2 mb-3">
        {cfg.openRouter ? <Badge tone="green" dot>سرویس‌دهنده: OpenRouter</Badge> : <Badge tone="amber">سرویس‌دهنده دیگر: <span dir="ltr">{cfg.base}</span></Badge>}
        {cfg.keySet ? <Badge tone="green">کلید OPENROUTER_API_KEY تنظیم شده</Badge> : <Badge tone="red">کلید تنظیم نشده؛ درخواست‌ها {a11yDemo()}</Badge>}
      </div>
      {!cfg.keySet && <p className="text-xs text-amber-200/90 leading-6 mb-3">کلید را از openrouter.ai › Keys بسازید و روی سرور با <code dir="ltr">sudo gereh ai-key</code> (یا متغیر OPENROUTER_API_KEY در ‎.env) ذخیره کنید. کلید فقط روی سرور می‌ماند و هرگز در مرورگر یا پایگاه داده قرار نمی‌گیرد.</p>}
      <p className="text-sm text-white/65 leading-7">قیمت هر مدل = قیمت OpenRouter به دلار × نرخ دلار × (۱ + درصد سود). با تغییر نرخ یا سود، قیمت همه مدل‌های OpenRouter بی‌درنگ بازمحاسبه می‌شود. درخواست‌هایی که OpenRouter هزینه واقعی‌شان را اعلام می‌کند (کانتکست طولانی، جست‌وجوی وب، تصویر، صوت) با همان هزینه واقعی حساب می‌شوند.</p>
      <div className="grid sm:grid-cols-3 gap-3 mt-3">
        <Field label="نرخ دلار (تومان)"><input inputMode="numeric" value={f.usdRate ? fa(num(f.usdRate)) : ""} onChange={(e) => setF({ ...f, usdRate: String(num(e.target.value)) })} className={INPUT + " tabular"} /></Field>
        <Field label="درصد سود روی قیمت OpenRouter" hint="۰ = دقیقاً قیمت OpenRouter"><input inputMode="decimal" value={f.markup} onChange={(e) => setF({ ...f, markup: e.target.value.replace(/[^\d.]/g, "") })} className={INPUT + " tabular"} /></Field>
        <div className="flex items-end gap-2 pb-2"><Switch on={f.autoSync} onChange={(v) => setF({ ...f, autoSync: v })} label="همگام‌سازی خودکار" /><span className="text-xs text-white/65">همگام‌سازی خودکار هر ۶ ساعت</span></div>
      </div>
      <div className="flex flex-wrap gap-2 mt-3">
        <AsyncButton disabled={!dirty || num(f.usdRate) < 10_000} className={BTN_P + BTN_MD} onClick={async () => { const n = await api.ai.adminSaveConfig({ usdRate: num(f.usdRate), markup: Math.min(300, Number(f.markup) || 0), autoSync: f.autoSync }); notify(n ? fa(n) + " مدل بازقیمت‌گذاری شد" : "ذخیره شد", "circle-check"); await load(); }}>ذخیره</AsyncButton>
        <AsyncButton className={BTN_G + BTN_MD} onClick={async () => { const r = await api.ai.adminSync(); notify(fa(r.total) + " مدل در OpenRouter؛ " + fa(r.added) + " جدید، " + fa(r.updated) + " به‌روز، " + fa(r.removed) + " غیرفعال", "refresh-cw"); await load(); }}><Icon name="refresh-cw" size={16} />همگام‌سازی همین حالا</AsyncButton>
      </div>
      {last && <p className={"text-[11px] mt-3 leading-6 " + (last.error ? "text-rose-300" : "text-white/55")}>آخرین همگام‌سازی: <span dir="ltr">{new Date(last.at).toLocaleString("fa-IR")}</span>{last.error ? " · ناموفق: " + last.error : " · " + fa(last.total) + " مدل، " + fa(last.added) + " جدید، " + fa(last.updated) + " به‌روز، " + fa(last.removed) + " غیرفعال، " + fa(last.aliases) + " شناسه قدیمی، " + fa(last.skipped) + " نوع پشتیبانی‌نشده (ویدیو و…)" + (last.notified ? "، " + fa(last.notified) + " مشتری از تغییر قیمت باخبر شدند" : "")}</p>}
    </Card>
  );
}
const a11yDemo = () => "به شبیه‌ساز می‌رود (فقط حالت نمایشی)";

function AdminModels() {
  const a = useDB().ai; const { notify } = useApp();
  const [add, setAdd] = useState(false);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [state, setState] = useState("");
  const [vendor, setVendor] = useState("");
  const [shown, setShown] = useState(ADMIN_PAGE);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = a.models.filter((m) => (!kind || m.kind === kind) && (!vendor || m.vendor === vendor) && (state === "" || (state === "on" ? m.active : !m.active)) && words.every((w) => (m.id + " " + m.name).toLowerCase().includes(w)));
  const vendors = [...new Set(a.models.map((m) => m.vendor))].sort();
  const bulk = async (on: boolean) => { const n = await api.ai.adminBulkActive(list.map((m) => m.id), on); notify(fa(n) + " مدل " + (on ? "فعال" : "غیرفعال") + " شد", "circle-check"); };
  return (
    <div className="space-y-4">
      <OpenRouterCard />
      <AssistantModelCard />
      <Card pad="p-3 sm:p-4" title={<span className="flex items-center gap-2">مدل‌ها <Badge>{fa(a.models.filter((m) => m.active).length)} فعال از {fa(a.models.length)}</Badge></span>}
        action={<button type="button" onClick={() => setAdd(true)} className={BTN_G + BTN_SM}><Icon name="plus" size={14} />افزودن دستی</button>}>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 mb-3">
          <input value={q} onChange={(e) => { setQ(e.target.value); setShown(ADMIN_PAGE); }} placeholder="جست‌وجو (نام یا شناسه)" aria-label="جست‌وجوی مدل" className={INPUT_BASE + " h-10"} />
          <Select label="نوع" value={kind} onChange={(v) => { setKind(v); setShown(ADMIN_PAGE); }} options={[{ value: "", label: "همه انواع" }, ...AI_KINDS.map((k) => ({ value: k, label: AI_KIND_LABEL[k] }))]} />
          <Select label="سازنده" value={vendor} onChange={(v) => { setVendor(v); setShown(ADMIN_PAGE); }} options={[{ value: "", label: "همه سازنده‌ها" }, ...vendors.map((v) => ({ value: v, label: vendorName(v) }))]} />
          <Select label="وضعیت" value={state} onChange={(v) => { setState(v); setShown(ADMIN_PAGE); }} options={[{ value: "", label: "فعال و غیرفعال" }, { value: "on", label: "فقط فعال" }, { value: "off", label: "فقط غیرفعال" }]} />
        </div>
        <div className="flex flex-wrap items-center gap-2 mb-3 text-xs text-white/60">
          <span>{fa(list.length)} مدل در نتیجه</span>
          {list.length > 0 && <>
            <AsyncButton className={BTN_G + BTN_SM} confirmText={"همه " + fa(list.length) + " مدل این نتیجه فعال شوند؟ (مدل‌های بدون قیمت غیرفعال می‌مانند)"} onClick={() => bulk(true)}>فعال‌سازی همه</AsyncButton>
            <AsyncButton className={BTN_G + BTN_SM} confirmText={"همه " + fa(list.length) + " مدل این نتیجه غیرفعال شوند؟"} onClick={() => bulk(false)}>غیرفعال‌سازی همه</AsyncButton>
          </>}
        </div>
        <div className="space-y-2">{list.slice(0, shown).map((m) => <AdminModelRow key={m.id + m.inPrice + m.outPrice + m.unitPrice + m.active} m={m} />)}</div>
        {list.length > shown && <button type="button" onClick={() => setShown(shown + ADMIN_PAGE * 2)} className="mt-3 w-full h-10 rounded-xl bg-white/[0.05] hover:bg-white/[0.08] text-sm">نمایش {fa(Math.min(ADMIN_PAGE * 2, list.length - shown))} مدل دیگر از {fa(list.length - shown)}</button>}
      </Card>
      <AddModel open={add} onClose={() => setAdd(false)} />
    </div>
  );
}

function AdminModelRow({ m }: { m: AiModelRow }) {
  const { notify } = useApp();
  const [f, setF] = useState({ name: m.name, upstream: m.upstream, inPrice: String(m.inPrice), outPrice: String(m.outPrice), refIn: String(m.refIn), refOut: String(m.refOut), unitPrice: String(m.unitPrice), costIn: String(m.costIn), costOut: String(m.costOut) });
  const [test, setTest] = useState<{ ok: boolean; ms: number; detail: string } | null>(null);
  const dirty = f.name !== m.name || f.upstream !== m.upstream || num(f.inPrice) !== m.inPrice || num(f.outPrice) !== m.outPrice || num(f.refIn) !== m.refIn || num(f.refOut) !== m.refOut || num(f.unitPrice) !== m.unitPrice || num(f.costIn) !== m.costIn || num(f.costOut) !== m.costOut;
  const inp = (k: keyof typeof f, label: string, ltr = true) => <Field label={label}><input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} dir={ltr ? "ltr" : "rtl"} aria-label={label + " " + m.id} className={INPUT_BASE + " h-9 text-xs" + (ltr ? " text-start font-mono" : "")} /></Field>;
  return (
    <details className="rounded-2xl bg-white/[0.03] border border-white/[0.07] group">
      <summary className="p-3 flex flex-wrap items-center justify-between gap-2 cursor-pointer list-none">
        <span className="flex flex-wrap items-center gap-2 min-w-0"><b className="text-sm">{m.name}</b><code dir="ltr" className="text-[11px] text-white/55 break-all">{m.id}</code>{m.kind !== "chat" && <Badge tone="blue">{AI_KIND_LABEL[m.kind]}</Badge>}{m.source === "openrouter" ? <Badge>OpenRouter</Badge> : m.upstream && m.upstream !== m.id ? <Badge tone="gray">شناسه قدیمی ← <span dir="ltr">{m.upstream}</span></Badge> : null}{!m.active && <Badge tone="gray">غیرفعال</Badge>}</span>
        <span className="text-xs tabular text-white/70">{AI_KIND_PRICE[m.kind].unit ? perM(m.unitPrice) : perM(m.inPrice) + (AI_KIND_PRICE[m.kind].out ? " / " + perM(m.outPrice) : "")}{m.usd ? <span className="text-white/50" dir="ltr"> ({m.usd.variable ? "variable" : m.usd.free ? "free" : AI_KIND_PRICE[m.kind].unit ? usd(m.usd.unit) : usd(m.usd.in * 1e6) + (AI_KIND_PRICE[m.kind].out ? " / " + usd(m.usd.out * 1e6) : "") + " per 1M"})</span> : null}</span>
      </summary>
      <div className="px-3 pb-3 space-y-3">
        {m.description && <p dir="ltr" className="text-[11px] text-white/55 leading-5 text-start">{m.description}</p>}
        {m.source === "openrouter" && <p className="text-[11px] text-white/50 leading-5">قیمت این مدل با هر همگام‌سازی از OpenRouter بازنویسی می‌شود؛ برای قیمت متفاوت، نرخ دلار یا درصد سود را تغییر دهید.</p>}
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          {inp("name", "نام نمایشی", false)}
          {inp("upstream", "شناسه نزد سرویس‌دهنده")}
          <div className="flex items-end gap-2 pb-1"><Switch on={m.active} onChange={async (v) => { try { await api.ai.adminModel(m.id, { active: v }); } catch (e) { notify((e as Error).message, "circle-alert"); } }} label={"فعال بودن " + m.id} /><span className="text-xs text-white/60">فعال</span></div>
          {inp("inPrice", "قیمت ورودی (ت/1M)")}
          {inp("outPrice", "قیمت خروجی (ت/1M)")}
          <div className="text-[11px] text-white/50 self-end pb-2">پیشنهاد قاعده: {m.refIn ? perM(rulePrice(num(f.refIn))) + " / " + perM(rulePrice(num(f.refOut))) : "—"}</div>
          {inp("refIn", "مرجع ورودی")}
          {inp("refOut", "مرجع خروجی")}
          {inp("unitPrice", "قیمت واحد (تصویر/دقیقه/۱۰۰۰ جست‌وجو)")}
          {inp("costIn", "هزینه واقعی ورودی نزد سرویس‌دهنده (ت/1M)")}
          {inp("costOut", "هزینه واقعی خروجی نزد سرویس‌دهنده (ت/1M)")}
          <Field label="نوع مدل"><Select label={"نوع " + m.id} value={m.kind} onChange={async (v) => { try { await api.ai.adminModel(m.id, { kind: v as AiKind }); } catch (e) { notify((e as Error).message, "circle-alert"); } }} options={AI_KINDS.map((k) => ({ value: k, label: AI_KIND_LABEL[k] }))} /></Field>
          <div className="flex items-end gap-2 pb-1"><Switch on={m.vision} onChange={async (v) => { await api.ai.adminModel(m.id, { vision: v }); }} label={"ورودی تصویر " + m.id} /><span className="text-xs text-white/60">ورودی تصویر</span></div>
        </div>
        <div className="flex flex-wrap gap-2">
          <AsyncButton disabled={!dirty} className={BTN_P + BTN_SM} onClick={async () => { await api.ai.adminModel(m.id, { name: f.name.trim(), upstream: f.upstream.trim(), inPrice: num(f.inPrice), outPrice: num(f.outPrice), refIn: num(f.refIn), refOut: num(f.refOut), unitPrice: num(f.unitPrice), costIn: num(f.costIn), costOut: num(f.costOut) }); notify("مدل ذخیره شد", "circle-check"); }}>ذخیره</AsyncButton>
          <AsyncButton className={BTN_G + BTN_SM} onClick={async () => setTest(await api.ai.adminTest(m.id))}><Icon name="zap" size={14} />تست اتصال</AsyncButton>
        </div>
        {test && <p className={"text-xs leading-6 " + (test.ok ? "text-emerald-300" : "text-rose-300")} dir="auto">{test.ok ? "موفق" : "ناموفق"} · {fa(test.ms)}ms · {test.detail}</p>}
      </div>
    </details>
  );
}

function AddModel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { notify } = useApp();
  const [f, setF] = useState({ id: "", name: "", vendor: "openai", upstream: "", inPrice: "", outPrice: "", unitPrice: "", context: "128000", kind: "chat" as AiKind });
  const unit = AI_KIND_PRICE[f.kind];
  return (
    <Modal open={open} onClose={onClose} title="افزودن مدل" icon="plus">
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="شناسه عمومی"><input dir="ltr" value={f.id} onChange={(e) => setF({ ...f, id: e.target.value.trim() })} placeholder="gpt-5.5" className={INPUT + " text-start font-mono"} /></Field>
        <Field label="نام نمایشی"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={INPUT} /></Field>
        <Field label="سازنده"><Select label="سازنده" value={f.vendor} onChange={(v) => setF({ ...f, vendor: v })} options={Object.entries(AI_VENDORS).map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="شناسه نزد سرویس‌دهنده" hint="خالی = همان شناسه عمومی"><input dir="ltr" value={f.upstream} onChange={(e) => setF({ ...f, upstream: e.target.value.trim() })} className={INPUT + " text-start font-mono"} /></Field>
        <Field label="نوع"><Select label="نوع" value={f.kind} onChange={(v) => setF({ ...f, kind: v as AiKind })} options={AI_KINDS.map((k) => ({ value: k, label: AI_KIND_LABEL[k] }))} /></Field>
        {unit.in && <Field label={"قیمت " + unit.in}><input inputMode="numeric" value={f.inPrice} onChange={(e) => setF({ ...f, inPrice: e.target.value })} className={INPUT + " tabular"} /></Field>}
        {unit.out && <Field label={"قیمت " + unit.out}><input inputMode="numeric" value={f.outPrice} onChange={(e) => setF({ ...f, outPrice: e.target.value })} className={INPUT + " tabular"} /></Field>}
        {unit.unit && <Field label={"قیمت " + unit.unit}><input inputMode="numeric" value={f.unitPrice} onChange={(e) => setF({ ...f, unitPrice: e.target.value })} className={INPUT + " tabular"} /></Field>}
        <Field label="کانتکست (توکن)"><input inputMode="numeric" value={f.context} onChange={(e) => setF({ ...f, context: e.target.value })} className={INPUT + " tabular"} /></Field>
      </div>
      <AsyncButton className={BTN_P + BTN_MD + " mt-4"} disabled={!f.id || f.name.trim().length < 2 || (!!unit.in && !num(f.inPrice)) || (!!unit.out && !num(f.outPrice)) || (!!unit.unit && !num(f.unitPrice))} onClick={async () => {
        await api.ai.adminAddModel({ id: f.id, name: f.name.trim(), vendor: f.vendor, upstream: f.upstream, inPrice: unit.in ? num(f.inPrice) : 0, outPrice: unit.out ? num(f.outPrice) : 0, unitPrice: unit.unit ? num(f.unitPrice) : 0, kind: f.kind, context: num(f.context) || 128000 });
        notify("مدل اضافه شد (غیرفعال؛ پس از تست فعال کنید)", "circle-check"); onClose();
      }}>افزودن</AsyncButton>
    </Modal>
  );
}
