"use client";
import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import { useEffect, useState } from "react";
import { BTN_P, BTN_MD, INPUT } from "@/lib/cls";
import { fa } from "@/lib/format";
import { api } from "@/lib/store";
import { useApp } from "../app-context";
import { Icon } from "../icon";
import { Badge, Card, Field } from "../ui";
import { AsyncButton, Modal } from "../ui-client";

export const NO_SUPPORT = "این مرورگر از کلید عبور پشتیبانی نمی‌کند؛ از نسخه جدید Chrome، Safari، Edge یا Firefox استفاده کنید.";
type Pk = Awaited<ReturnType<typeof api.account.passkeys>>[number];
const when = (t: number | null) => (t ? new Date(t).toLocaleDateString("fa-IR") : "—");

/** a browser's cancel / timeout reads as a plain sentence, not a DOMException */
export function passkeyError(e: unknown) {
  const n = (e as { name?: string })?.name;
  if (n === "NotAllowedError" || n === "AbortError") return new Error("درخواست کلید عبور لغو شد یا زمانش تمام شد.");
  if (n === "InvalidStateError") return new Error("این دستگاه قبلاً به‌عنوان کلید عبور ثبت شده است.");
  return e instanceof Error ? e : new Error("کلید عبور کار نکرد.");
}

/** account › security: sign in with a fingerprint, face or device PIN instead of the password and the 2FA code */
export function PasskeysCard() {
  const { notify } = useApp();
  const [list, setList] = useState<Pk[] | null>(null);
  const [add, setAdd] = useState(false);
  const [name, setName] = useState("");
  const load = () => api.account.passkeys().then(setList).catch(() => setList([]));
  useEffect(() => { api.account.passkeys().then(setList).catch(() => setList([])); }, []);
  return (
    <Card title="کلید عبور (Passkey)" icon="fingerprint" action={<Badge tone={list?.length ? "green" : "gray"}>{list?.length ? fa(list.length) + " کلید" : "ثبت نشده"}</Badge>}>
      <p className="text-sm text-white/55 leading-7">با کلید عبور، بدون رمز و بدون کد، فقط با اثر انگشت، تشخیص چهره یا قفل گوشی و لپ‌تاپ وارد می‌شوید. کلید روی دستگاه شما می‌ماند و قابل فیشینگ نیست، برای همین جای ورود دومرحله‌ای را هم می‌گیرد.</p>
      {list && list.length > 0 && (
        <ul className="mt-4 divide-y divide-white/[0.06]">{list.map((p) => (
          <li key={p.id} className="py-2.5 flex items-center justify-between gap-3">
            <span className="min-w-0"><b className="text-sm block truncate">{p.name}</b><span className="text-[11px] text-white/50">ثبت {when(p.createdAt)} · آخرین ورود {when(p.lastUsedAt)}{p.backedUp ? " · همگام در حساب ابری" : ""}</span></span>
            <AsyncButton danger size="sm" confirmText={"کلید عبور «" + p.name + "» حذف شود؟ دیگر نمی‌توانید با آن وارد شوید."} onClick={async () => { await api.account.passkeyDelete(p.id); await load(); notify("کلید عبور حذف شد", "fingerprint"); }}>حذف</AsyncButton>
          </li>
        ))}</ul>
      )}
      <div className="mt-5">
        <button type="button" onClick={() => { setName(""); setAdd(true); }} className={BTN_P + BTN_MD}><Icon name="plus" size={16} /> افزودن کلید عبور</button>
      </div>
      <Modal open={add} onClose={() => setAdd(false)} title="افزودن کلید عبور" icon="fingerprint"
        footer={<AsyncButton onClick={async () => {
          if (!browserSupportsWebAuthn()) throw new Error(NO_SUPPORT);
          try {
            const options = await api.account.passkeyOptions();
            const r = await startRegistration({ optionsJSON: options });
            await api.account.passkeyAdd(r, name.trim() || guessName());
          } catch (e) { throw passkeyError(e); }
          setAdd(false); await load(); notify("کلید عبور ثبت شد؛ از این به بعد می‌توانید با آن وارد شوید.", "fingerprint");
        }}><Icon name="fingerprint" size={16} /> ساخت کلید عبور</AsyncButton>}>
        <p className="text-sm text-white/60 leading-7 mb-4">پس از زدن دکمه، مرورگر یا گوشی از شما اثر انگشت، چهره یا رمز دستگاه را می‌خواهد. برای هر دستگاه یک کلید جدا بسازید.</p>
        <Field label="نام کلید" hint="برای شناختن در این فهرست؛ مثلاً «آیفون» یا «لپ‌تاپ کار»"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder={guessName()} className={INPUT} /></Field>
      </Modal>
    </Card>
  );
}

function guessName() {
  if (typeof navigator === "undefined") return "کلید عبور";
  const ua = navigator.userAgent;
  return /iPhone/.test(ua) ? "آیفون" : /iPad/.test(ua) ? "آیپد" : /Android/.test(ua) ? "گوشی اندروید" : /Mac OS X/.test(ua) ? "مک" : /Windows/.test(ua) ? "ویندوز" : "کلید عبور";
}

/** account › security: connect or disconnect «ورود با گوگل» (shown only when the server has Google configured) */
export function GoogleCard() {
  const { notify } = useApp();
  const [g, setG] = useState<{ linked: boolean; enabled: boolean } | null>(null);
  useEffect(() => { api.account.google().then(setG).catch(() => {}); }, []);
  if (!g || (!g.enabled && !g.linked)) return null;
  return (
    <Card title="حساب گوگل" icon="link" action={<Badge tone={g.linked ? "green" : "gray"}>{g.linked ? "متصل" : "متصل نیست"}</Badge>}>
      <p className="text-sm text-white/55 leading-7">{g.linked ? "می‌توانید با «ورود با گوگل» وارد شوید. اگر ورود دومرحله‌ای روشن باشد، کد اپلیکیشن هم پرسیده می‌شود." : "حساب گوگل را وصل کنید تا با یک کلیک وارد شوید."}</p>
      <div className="mt-5">{g.linked
        ? <AsyncButton danger size="sm" confirmText="اتصال حساب گوگل قطع شود؟ ورود با رمز، کد یا کلید عبور همچنان کار می‌کند." onClick={async () => { await api.account.googleUnlink(); setG({ ...g, linked: false }); notify("اتصال گوگل قطع شد", "link"); }}>قطع اتصال</AsyncButton>
        : <a href="/api/auth/google?link=1&next=%2Fpanel%2Faccount" className={BTN_P + BTN_MD + " inline-flex items-center gap-2"}><Icon name="link" size={16} /> اتصال به گوگل</a>}</div>
    </Card>
  );
}
