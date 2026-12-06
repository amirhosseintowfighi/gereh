"use client";
/* admin › تنظیمات: which services are on sale, and the payment gateways' credentials. */
import { useEffect, useState } from "react";
import { BTN_G, BTN_SM, INPUT } from "@/lib/cls";
import { SERVICES, serviceOn } from "@/lib/services";
import { api, useDB, type PayGatewayView } from "@/lib/store";
import { useApp } from "../app-context";
import { Icon } from "../icon";
import { Badge, Card, Field } from "../ui";
import { AsyncButton, Switch } from "../ui-client";

/** one switch per service: off = no new purchase (server-enforced), hidden from the site's menus */
export function ServicesCard() {
  const db = useDB();
  const { notify } = useApp();
  const [busy, setBusy] = useState("");
  const set = async (id: string, on: boolean) => {
    setBusy(id);
    try { await api.admin.saveSettings({ services: { ...db.settings.services, [id]: on } }); notify(on ? "فروش این سرویس روشن شد" : "فروش این سرویس متوقف شد"); }
    finally { setBusy(""); }
  };
  return (
    <Card title="سرویس‌های قابل فروش" icon="store">
      <p className="text-sm text-white/60 leading-7 max-w-3xl">سرویسی که خاموش کنید دیگر سفارش و ساخت جدید نمی‌پذیرد (در پنل، API و دستیار) و از منوهای سایت برداشته می‌شود؛ صفحه‌اش توضیح می‌دهد که فروش متوقف است. سرویس‌هایی که مشتری‌ها از قبل دارند مثل همیشه کار، تمدید و مدیریت می‌شوند. کارمندان محدود نمی‌شوند.</p>
      <div className="mt-5 grid sm:grid-cols-2 gap-2 max-w-4xl">
        {SERVICES.map((s) => {
          const on = serviceOn(db.settings.services, s.id);
          return (
            <div key={s.id} className={"flex items-center justify-between gap-4 p-4 rounded-xl border " + (on ? "bg-white/[0.03] border-white/[0.07]" : "bg-amber-400/[0.05] border-amber-300/20")}>
              <span className="min-w-0"><span className="text-sm font-bold flex items-center gap-2">{s.label}{!on && <Badge tone="amber">متوقف</Badge>}</span><span className="block text-xs text-white/55 mt-1">{s.hint}</span></span>
              <Switch on={on} disabled={busy === s.id} label={"فروش " + s.label} onChange={(v) => set(s.id, v)} />
            </div>
          );
        })}
      </div>
    </Card>
  );
}

const GATEWAYS: { id: PayGatewayView["id"]; label: string; field: string; hint: string; sandbox: boolean }[] = [
  { id: "zarinpal", label: "زرین‌پال", field: "مرچنت کد", hint: "شناسه ۳۶ نویسه‌ای از پنل زرین‌پال (درگاه پرداخت › تنظیمات).", sandbox: true },
  { id: "idpay", label: "آیدی‌پی", field: "کلید API", hint: "از پنل آیدی‌پی › وب‌سرویس.", sandbox: true },
  { id: "isunnymoney", label: "آی‌سانی‌مانی", field: "کلید مرچنت", hint: "از پنل core.isunnymoney.com. پرداخت‌ها خودکار تأیید یا رد می‌شوند؛ پرداختی که درگاه هنوز «در انتظار» می‌گوید هر ۵ دقیقه دوباره بررسی می‌شود.", sandbox: false },
];
const SOURCE: Record<PayGatewayView["source"], string> = { panel: "از پنل", env: "از تنظیمات سرور (.env)", "": "" };

/** each gateway: on/off for customers, its credential (write-only), sandbox */
export function PayGatewaysCard({ toggles, onToggle }: { toggles: Record<string, boolean>; onToggle: (id: string, on: boolean) => void }) {
  const { notify } = useApp();
  const [view, setView] = useState<PayGatewayView[] | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  useEffect(() => { void api.admin.payGateways().then(setView).catch(() => setView([])); }, []);
  if (!view) return null;
  return (
    <div className="mt-6 space-y-3 max-w-3xl">
      {GATEWAYS.map((g) => {
        const v = view.find((x) => x.id === g.id);
        const value = draft[g.id] ?? "";
        return (
          <div key={g.id} className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-bold flex flex-wrap items-center gap-2"><Icon name="lock" size={15} className="text-white/55" />{g.label}
                {v?.set ? <Badge tone="green" dot>کلید ثبت شده {SOURCE[v.source]}<span dir="ltr" className="font-mono ms-1">{v.tail}</span></Badge> : <Badge tone="gray">کلید ندارد</Badge>}
                {v?.sandbox && <Badge tone="amber">آزمایشی</Badge>}
              </span>
              <Switch on={!!toggles[g.id]} label={"فعال بودن " + g.label + " برای مشتری‌ها"} onChange={(on) => onToggle(g.id, on)} />
            </div>
            <div className="mt-3 flex flex-col sm:flex-row gap-2 sm:items-end">
              <Field className="flex-1" label={g.field} hint={g.hint}>
                <input type="password" autoComplete="new-password" dir="ltr" value={value} onChange={(e) => setDraft({ ...draft, [g.id]: e.target.value.trim() })} placeholder={v?.set ? "ثبت شده؛ برای تغییر کلید جدید را وارد کنید" : "کلید را وارد کنید"} className={INPUT + " font-mono text-start"} />
              </Field>
              <AsyncButton size="md" disabled={!value} onClick={async () => { setView(await api.admin.setPayGateway(g.id, { secret: value })); setDraft({ ...draft, [g.id]: "" }); notify("کلید " + g.label + " ذخیره شد", "lock"); }}>ذخیره کلید</AsyncButton>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {g.sandbox && <AsyncButton className={BTN_G + BTN_SM} onClick={async () => { setView(await api.admin.setPayGateway(g.id, { sandbox: !v?.sandbox })); notify(v?.sandbox ? "حالت آزمایشی خاموش شد" : "حالت آزمایشی روشن شد"); }}>{v?.sandbox ? "خاموش کردن حالت آزمایشی" : "حالت آزمایشی (sandbox)"}</AsyncButton>}
              {v?.source === "panel" && <AsyncButton className={BTN_G + BTN_SM} confirmText={"کلید " + g.label + " از پنل حذف شود؟ اگر در تنظیمات سرور (.env) کلیدی باشد، همان به کار می‌رود."} onClick={async () => { setView(await api.admin.setPayGateway(g.id, { secret: "" })); notify("کلید از پنل حذف شد"); }}>حذف کلید از پنل</AsyncButton>}
            </div>
          </div>
        );
      })}
      <p className="text-xs text-white/50 leading-6">کلیدها رمزنگاری‌شده در پایگاه داده نگه داشته می‌شوند و هیچ‌وقت به مرورگر برگردانده نمی‌شوند. اگر چند درگاه فعال و کلیددار باشد، پرداخت از اولی (به همین ترتیب) انجام می‌شود.</p>
    </div>
  );
}
