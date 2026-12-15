"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { BTN_G, BTN_P, BTN_SM } from "@/lib/cls";
import { toman } from "@/lib/format";
import { api, useDB, useSession } from "@/lib/store";
import { useApp } from "../app-context";
import { Icon } from "../icon";
import { Card } from "../ui";
import { AsyncButton, OtpInput } from "../ui-client";

type Data = Awaited<ReturnType<typeof api.account.onboarding>>;
const STEPS: Record<Data["steps"][number]["id"], { icon: string; title: string; text: string; href: string; cta: string }> = {
  phone: { icon: "smartphone", title: "تأیید شماره موبایل", text: "با یک کد پیامکی؛ برای بازیابی حساب و ورود با کد لازم است.", href: "", cta: "ارسال کد" },
  topup: { icon: "wallet", title: "شارژ کیف پول", text: "سرویس‌های ساعتی و API از موجودی کیف پول برداشت می‌شوند.", href: "/panel/billing?tab=wallet", cta: "شارژ" },
  service: { icon: "server", title: "اولین سرویس", text: "سرور ابری، هاست، دامنه، اپ یا دیتابیس؛ هرکدام در چند دقیقه آماده است.", href: "/vps", cta: "انتخاب سرویس" },
  apikey: { icon: "key-round", title: "اولین کلید API هوش مصنوعی", text: "با یک کلید به همه مدل‌ها وصل شوید؛ سازگار با OpenAI SDK.", href: "/panel/ai?tab=keys", cta: "ساخت کلید" },
};

/** the new-customer checklist on the dashboard; gone once every step is done or the customer hides it */
export function OnboardingCard() {
  const { notify } = useApp();
  const session = useSession();
  const db = useDB();
  const [d, setD] = useState<Data | null>(null);
  const [code, setCode] = useState<string | null>(null); // null: no code sent yet
  // re-read when the panel data changes (a top-up, a new service or key elsewhere)
  useEffect(() => { api.account.onboarding().then(setD, () => {}); }, [db]);
  if (!d || d.hidden || !session || session.actorId) return null;
  const done = d.steps.filter((s) => s.done).length;
  if (done === d.steps.length) return null;
  const gift = d.welcomeCredit > 0 && !d.welcomeGranted;

  const hide = async () => { await api.account.hideOnboarding(true); setD({ ...d, hidden: true }); };
  const send = async () => {
    const r = await api.account.phoneCode();
    setCode("");
    notify(r.notice || "کد تأیید به " + d.phone + " پیامک شد.", "circle-check");
  };
  const verify = async () => {
    const r = await api.account.phoneVerify(code || "");
    setCode(null);
    notify(r.credit ? "موبایل تأیید شد و " + toman(r.credit) + " اعتبار هدیه به کیف پول اضافه شد." : "شماره موبایل تأیید شد.", "circle-check");
    setD(await api.account.onboarding());
  };

  return (
    <Card title="شروع کار با گره" icon="rocket" className="mb-4"
      action={<button type="button" onClick={hide} className="text-xs text-white/50 hover:text-white">پنهان کردن</button>}>
      <div className="flex items-center gap-3 mb-4">
        <div className="flex-1 h-1.5 rounded-full bg-white/[0.07] overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={d.steps.length} aria-valuenow={done} aria-label="پیشرفت شروع کار">
          <div className="h-full bg-emerald-400/80 rounded-full transition-all" style={{ width: (done / d.steps.length) * 100 + "%" }} />
        </div>
        <span className="text-xs text-white/60 tabular shrink-0">{done.toLocaleString("fa-IR")} از {d.steps.length.toLocaleString("fa-IR")}</span>
      </div>
      {gift && (
        <p className="mb-4 rounded-xl border border-emerald-300/20 bg-emerald-400/[0.07] p-3 text-sm text-emerald-100 flex gap-2 leading-7">
          <Icon name="gift" size={18} className="mt-1 shrink-0" />
          <span>با تأیید شماره موبایل، {toman(d.welcomeCredit)} اعتبار هدیه برای امتحان سرویس‌ها می‌گیرید.</span>
        </p>
      )}
      <ol className="grid sm:grid-cols-2 gap-2.5">
        {d.steps.map((s, i) => {
          const m = STEPS[s.id];
          return (
            <li key={s.id} className={"rounded-2xl border p-4 flex gap-3 min-w-0 " + (s.done ? "border-emerald-300/15 bg-emerald-400/[0.04]" : "border-white/[0.08] bg-white/[0.03]")}>
              <span className={"w-9 h-9 rounded-xl grid place-items-center shrink-0 " + (s.done ? "bg-emerald-400/15 text-emerald-200" : "bg-white/[0.06] text-white/70")}>
                <Icon name={s.done ? "circle-check" : m.icon} size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold"><span className="sr-only">گام {i + 1}: </span>{m.title}{s.done && <span className="sr-only"> (انجام شد)</span>}</div>
                <p className="text-xs text-white/55 leading-6 mt-0.5">{m.text}</p>
                {!s.done && s.id === "phone" && (
                  !d.phone ? <Link href="/panel/account" className={BTN_G + BTN_SM + " mt-2.5"}>افزودن موبایل در پروفایل</Link>
                  : code === null ? <AsyncButton className={BTN_P + BTN_SM + " mt-2.5"} onClick={send}>{m.cta} به <span className="ltr tabular">{d.phone}</span></AsyncButton>
                  : (
                    <div className="mt-2.5 space-y-2.5">
                      <OtpInput value={code} onChange={setCode} label="کد تأیید پیامکی" />
                      <div className="flex flex-wrap gap-2">
                        <AsyncButton className={BTN_P + BTN_SM} disabled={code.length !== 6} onClick={verify}>تأیید</AsyncButton>
                        <AsyncButton className={BTN_G + BTN_SM} onClick={send}>ارسال دوباره</AsyncButton>
                      </div>
                    </div>
                  )
                )}
                {!s.done && m.href && <Link href={m.href as never} className={BTN_G + BTN_SM + " mt-2.5"}>{m.cta}</Link>}
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
