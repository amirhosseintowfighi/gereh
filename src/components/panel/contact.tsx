"use client";
import { useState } from "react";
import { BTN_G, BTN_MD, BTN_SM, INPUT } from "@/lib/cls";
import { EMAIL_RE, PHONE_RE, toEnDigits } from "@/lib/format";
import { api, useDB } from "@/lib/store";
import { useApp } from "../app-context";
import { Badge, Field } from "../ui";
import { AsyncButton, Modal, OtpInput } from "../ui-client";

type Kind = "email" | "phone";
const NAME: Record<Kind, string> = { email: "ایمیل", phone: "موبایل" };

/** the account's email and mobile: shown, verified, and changed only with the password and a code (account.contactStart) */
export function ContactFields({ email, phone, verified }: { email: string; phone: string; verified: boolean }) {
  const { notify } = useApp();
  const [change, setChange] = useState<{ kind: Kind; password: boolean; twofa: boolean } | null>(null);
  const [verify, setVerify] = useState<{ password: boolean } | null>(null);
  const row = (kind: Kind, value: string, badge?: React.ReactNode, extra?: React.ReactNode) => (
    <div className="flex flex-wrap items-center gap-3 py-3.5">
      <div className="min-w-0 flex-1 basis-48">
        <div className="text-xs text-white/55 flex items-center gap-2">{NAME[kind]} {badge}</div>
        <div className="mt-1 text-sm font-bold break-all"><bdi dir="ltr" className="tabular">{value || "ثبت نشده"}</bdi></div>
      </div>
      <div className="flex gap-2">{extra}<AsyncButton className={BTN_G + BTN_SM} label={(value ? "تغییر " : "افزودن ") + NAME[kind]} onClick={async () => setChange({ kind, ...(await api.account.reauth()) })}>{value ? "تغییر" : "افزودن"}</AsyncButton></div>
    </div>
  );
  return (
    <div className="mt-6 max-w-3xl border-t border-white/[0.08] pt-2 divide-y divide-white/[0.06]">
      {row("email", email, <Badge tone={verified ? "green" : "amber"}>{verified ? "تأییدشده" : "تأییدنشده"}</Badge>,
        !verified && <AsyncButton className={BTN_G + BTN_SM} label="تأیید ایمیل" onClick={async () => { const r = await api.account.reauth(); await api.account.emailCode(); setVerify(r); notify("کد تأیید به ایمیل شما فرستاده شد", "circle-check"); }}>تأیید</AsyncButton>)}
      {row("phone", phone)}
      {change && <ChangeModal {...change} onClose={() => setChange(null)} />}
      {verify && <VerifyModal needPassword={verify.password} onClose={() => setVerify(null)} />}
    </div>
  );
}

const Password = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <Field label="رمز فعلی حساب"><input type="password" autoComplete="current-password" value={value} onChange={(e) => onChange(e.target.value)} dir="ltr" className={INPUT + " text-start"} /></Field>
);

function ChangeModal({ kind, password: hasPassword, twofa, onClose }: { kind: Kind; password: boolean; twofa: boolean; onClose: () => void }) {
  const { notify } = useApp();
  const mine = useDB();
  const [f, setF] = useState({ value: "", password: "", tfa: "", mailCode: "" });
  const [code, setCode] = useState<string | null>(null); // null: still step 1
  const value = kind === "email" ? f.value.trim() : toEnDigits(f.value.trim());
  const start = async () => {
    if (!(kind === "email" ? EMAIL_RE : PHONE_RE).test(value)) throw new Error(kind === "email" ? "ایمیل معتبر نیست." : "شماره موبایل معتبر نیست؛ ۱۱ رقم و با ۰۹ شروع می‌شود.");
    const r = await api.account.contactStart(kind, value, { ...(hasPassword ? { password: f.password } : { mailCode: f.mailCode }), ...(twofa ? { tfa: f.tfa.trim() } : {}) });
    setCode("");
    if (r.notice) notify(r.notice);
  };
  return (
    <Modal open onClose={onClose} title={"تغییر " + NAME[kind]} icon={kind === "email" ? "mail" : "smartphone"}
      footer={<><button type="button" onClick={onClose} className={BTN_G + BTN_MD}>انصراف</button>
        {code === null ? <AsyncButton onClick={start}>ارسال کد</AsyncButton>
          : <AsyncButton disabled={code.length !== 6} onClick={async () => { await api.account.contactFinish(kind, value, code); onClose(); notify(NAME[kind] + " حساب تغییر کرد", "circle-check"); }}>تأیید و ذخیره</AsyncButton>}</>}>
      {code === null ? (
        <div className="space-y-4">
          <Field label={NAME[kind] + " جدید"} hint="یک کد به همین مقصد می‌فرستیم و به مقصد قبلی هم خبر می‌دهیم.">
            <input type={kind === "email" ? "email" : "tel"} autoComplete={kind === "email" ? "email" : "tel"} value={f.value} onChange={(e) => setF((s) => ({ ...s, value: e.target.value }))} dir="ltr" className={INPUT + " text-start"} />
          </Field>
          {hasPassword ? <Password value={f.password} onChange={(password) => setF((s) => ({ ...s, password }))} /> : (
            <div>
              <Field label="کد ایمیل فعلی" hint="حساب شما رمز ندارد؛ برای اطمینان، کدی به ایمیل فعلی شما می‌فرستیم."><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={f.mailCode} onChange={(e) => setF((s) => ({ ...s, mailCode: e.target.value }))} dir="ltr" className={INPUT + " text-start tabular"} /></Field>
              <AsyncButton className={BTN_G + BTN_SM + " mt-2"} onClick={async () => { await api.account.reauthCode(); notify("کد به " + (mine.users[0]?.email ?? "ایمیل فعلی") + " فرستاده شد", "circle-check"); }}>ارسال کد به ایمیل فعلی</AsyncButton>
            </div>
          )}
          {twofa && <Field label="کد ورود دومرحله‌ای" hint="کد شش‌رقمی اپلیکیشن یا یک کد بازیابی"><input autoComplete="one-time-code" maxLength={10} value={f.tfa} onChange={(e) => setF((s) => ({ ...s, tfa: e.target.value }))} dir="ltr" className={INPUT + " text-start tabular"} /></Field>}
        </div>
      ) : (
        <div>
          <p className="text-sm text-white/60 leading-7 mb-4">کد ۶ رقمی را که به <bdi dir="ltr" className="font-bold text-white/85 break-all">{value}</bdi> فرستاده شد وارد کنید.</p>
          <OtpInput value={code} onChange={setCode} label={"کد تأیید " + NAME[kind]} />
        </div>
      )}
    </Modal>
  );
}

function VerifyModal({ needPassword, onClose }: { needPassword: boolean; onClose: () => void }) {
  const { notify } = useApp();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  return (
    <Modal open onClose={onClose} title="تأیید ایمیل" icon="mail"
      footer={<><button type="button" onClick={onClose} className={BTN_G + BTN_MD}>انصراف</button><AsyncButton disabled={code.length !== 6 || (needPassword && !password)} onClick={async () => { await api.account.emailVerify(code, password); onClose(); notify("ایمیل شما تأیید شد", "circle-check"); }}>تأیید ایمیل</AsyncButton></>}>
      <p className="text-sm text-white/60 leading-7 mb-4">کد ۶ رقمی را که به ایمیل شما فرستاده شد وارد کنید. رمز هم لازم است تا مطمئن شویم این حساب را خود شما ساخته‌اید.</p>
      <div className="space-y-4"><OtpInput value={code} onChange={setCode} label="کد تأیید ایمیل" />{needPassword && <Password value={password} onChange={setPassword} />}</div>
    </Modal>
  );
}
