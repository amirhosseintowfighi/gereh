"use client";
import Link from "next/link";
import { useFlash } from "@/components/use-flash";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { BTN_G, BTN_P, INPUT } from "@/lib/cls";
import { EMAIL_RE, PHONE_RE, fa, strength, toEnDigits } from "@/lib/format";
import { api, useSession, type Session } from "@/lib/store";
import { safeNext } from "@/lib/url";
import { useApp } from "../app-context";
import { Icon } from "../icon";
import { Field } from "../ui";
import { AsyncButton, OtpInput, StrengthBar, Tabs } from "../ui-client";
import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
import { NO_SUPPORT, passkeyError } from "../panel/passkeys";


export function AuthForm() {
  const { notify } = useApp();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const session = useSession();
  const [mode, setMode] = useState(params.get("ref") || params.get("mode") === "register" ? "register" : params.get("mode") === "otp" ? "otp" : "login");
  const [f, setF] = useState({ id: "", password: "", name: "", email: "", phone: "", who: "", agree: false });
  const [show, setShow] = useState(false);
  const [otpStep, setOtpStep] = useState(0);
  const [code, setCode] = useState("");
  const [timer, setTimer] = useState(0);
  const [error, setError] = useState<string | null>(null); // null until the form itself has said something
  // why a Google sign-in came back without signing in: the server's message, never text from the address
  const flash = useFlash();
  const shown = error ?? (flash || (params.get("error") ? "ورود با گوگل ممکن نشد؛ دوباره تلاش کنید." : ""));
  const [sentForgot, setSentForgot] = useState(false);
  // the page is static: whether Google sign-in is configured on this server is asked once
  const [google, setGoogle] = useState(false);
  useEffect(() => { api.auth.providers().then((p) => setGoogle(p.google), () => {}); }, []);
  const [tfa, setTfa] = useState<string | null>(null); // null = no 2FA step yet
  const ref = params.get("ref") || "";
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((s) => ({ ...s, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  useEffect(() => { if (!timer) return; const t = setTimeout(() => setTimer((x) => x - 1), 1000); return () => clearTimeout(t); }, [timer]);
  const dest = (s: Session) => next || (s.role === "admin" ? "/admin" : "/panel");
  // already signed in → go straight to the panel
  useEffect(() => { if (session) router.replace(dest(session) as never); }, [session]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = (s: Session) => { notify("خوش آمدید، " + s.name, "user-round"); router.replace(dest(s) as never); };
  const wrap = (fn: () => Promise<void>) => async () => { setError(""); try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : "خطایی رخ داد"); } };
  const switchMode = (m: string) => { setMode(m); setOtpStep(0); setError(""); setTfa(null); };
  const phone = toEnDigits(f.phone.trim());
  // «ورود با کد»: an email address gets the code by email, a mobile number by SMS
  const who = toEnDigits(f.who.trim());
  const byMail = who.includes("@");
  const errorLine = shown ? <div role="alert" className="text-xs text-rose-300 flex gap-1.5"><Icon name="circle-alert" size={14} />{shown}</div> : null;

  const others = (
    <div className="mt-6">
      <div className="flex items-center gap-3 text-[11px] text-white/45"><span className="h-px flex-1 bg-white/10" />یا<span className="h-px flex-1 bg-white/10" /></div>
      <div className={"grid gap-2 mt-4 " + (google ? "min-[420px]:grid-cols-2" : "")}>
        <AsyncButton className={BTN_G + " h-11 text-sm"} onClick={wrap(async () => {
          if (!browserSupportsWebAuthn()) throw new Error(NO_SUPPORT);
          const { id, options } = await api.auth.passkeyOptions();
          let r;
          try { r = await startAuthentication({ optionsJSON: options }); } catch (e) { throw passkeyError(e); }
          done(await api.auth.passkeyLogin(id, r));
        })}><Icon name="fingerprint" size={17} /> ورود با کلید عبور</AsyncButton>
        {google && <a href={"/api/auth/google" + (next ? "?next=" + encodeURIComponent(next) : "")} className={BTN_G + " h-11 text-sm inline-flex items-center justify-center gap-2"}><GoogleMark /> {mode === "register" ? "ثبت‌نام با گوگل" : "ورود با گوگل"}</a>}
      </div>
    </div>
  );

  if (params.get("step") === "google-2fa") return (
    <div className="fade-in">
      <h1 className="text-3xl font-black">ورود دومرحله‌ای</h1>
      <p className="text-white/50 text-sm mt-2 leading-7">حساب گوگل تأیید شد. کد شش‌رقمی اپلیکیشن Authenticator (یا یک کد بازیابی) را وارد کنید.</p>
      <form className="mt-8 space-y-4" onSubmit={(e) => e.preventDefault()}>
        <OtpInput value={code} onChange={setCode} label="کد ورود دومرحله‌ای" />
        {errorLine}
        <AsyncButton onClick={wrap(async () => { const s = await api.auth.googleTwofa(code); notify("خوش آمدید، " + s.name, "user-round"); router.replace((safeNext(s.next) || dest(s)) as never); })} className={BTN_P + " w-full h-12"}>تأیید و ورود</AsyncButton>
        <button type="button" onClick={() => router.replace("/auth" as never)} className="w-full text-xs text-white/50 hover:text-white">بازگشت</button>
      </form>
    </div>
  );

  if (mode === "forgot") return (
    <div className="fade-in">
      <button type="button" onClick={() => { switchMode("login"); setSentForgot(false); }} className="text-xs text-white/50 hover:text-white flex items-center gap-1 mb-6"><Icon name="chevron-right" size={14} />بازگشت به ورود</button>
      <h1 className="text-3xl font-black">بازیابی رمز عبور</h1>
      <p className="text-white/50 text-sm mt-2 leading-7">ایمیل حساب را وارد کنید تا یک رمز موقت برایتان بفرستیم. رمز فعلی تا وقتی با رمز موقت وارد نشده‌اید معتبر می‌ماند.</p>
      {sentForgot ? <div role="status" className="mt-8 rounded-2xl bg-emerald-400/10 border border-emerald-300/25 p-5 text-sm text-emerald-100 leading-7 flex gap-3"><Icon name="circle-check" size={20} className="shrink-0 mt-1" /><span>اگر حسابی با <span className="ltr">{f.email}</span> وجود داشته باشد، رمز موقت به آن ارسال شد و تا ۳۰ دقیقه معتبر است. پوشه اسپم را هم بررسی کنید.</span></div> : (
        <form className="mt-8 space-y-4" onSubmit={(e) => e.preventDefault()}>
          <Field label="ایمیل"><input type="email" autoComplete="email" value={f.email} onChange={set("email")} dir="ltr" className={INPUT + " text-start h-12"} placeholder="name@example.com" /></Field>
          {errorLine}
          <AsyncButton onClick={wrap(async () => { await api.auth.forgot(f.email.trim()); setSentForgot(true); })} className={BTN_P + " w-full h-12"}>ارسال رمز موقت</AsyncButton>
        </form>
      )}
    </div>
  );

  return (
    <div>
      <h1 className="text-3xl font-black">{mode === "register" ? "ساخت حساب گره" : "ورود به گره"}</h1>
      <p className="text-white/50 text-sm mt-2">{mode === "register" ? "ثبت‌نام رایگان است و کمتر از یک دقیقه طول می‌کشد." : "خوش برگشتید."}</p>
      <div className="mt-7"><Tabs full value={mode} onChange={switchMode} label="روش ورود" options={[{ id: "login", label: "ورود" }, { id: "otp", label: "ورود با کد" }, { id: "register", label: "ثبت‌نام" }]} /></div>
      <form key={mode + otpStep} className="fade-in mt-7 space-y-4" onSubmit={(e) => e.preventDefault()} noValidate>
        {mode === "login" && <>
          <Field label="ایمیل یا موبایل"><input name="username" value={f.id} onChange={set("id")} dir="ltr" autoComplete="username" className={INPUT + " text-start h-12"} placeholder="name@example.com" /></Field>
          <Field label="رمز عبور">
            <div className="relative">
              <input name="password" type={show ? "text" : "password"} value={f.password} onChange={set("password")} dir="ltr" autoComplete="current-password" className={INPUT + " text-start h-12 ps-11"} />
              <button type="button" onClick={() => setShow((s) => !s)} className="absolute end-2 top-1/2 -translate-y-1/2 w-8 h-8 grid place-items-center text-white/55 hover:text-white" aria-label={show ? "پنهان کردن رمز" : "نمایش رمز"} aria-pressed={show}><Icon name={show ? "eye-off" : "eye"} size={17} /></button>
            </div>
          </Field>
          <div className="flex items-center justify-end text-xs">
            <button type="button" onClick={() => switchMode("forgot")} className="text-white/60 hover:text-white">فراموشی رمز</button>
          </div>
          {errorLine}
          {tfa !== null && (
            <div className="fade-in space-y-2">
              <div className="text-sm text-white/70 text-center">کد شش‌رقمی اپلیکیشن Authenticator را وارد کنید.</div>
              <OtpInput value={tfa} onChange={setTfa} label="کد ورود دومرحله‌ای" />
            </div>
          )}
          <AsyncButton onClick={wrap(async () => {
            if (tfa !== null && tfa.length !== 6) throw new Error("کد ۶ رقمی را کامل وارد کنید.");
            try { done(await api.auth.login(toEnDigits(f.id.trim()), f.password, tfa ?? undefined)); }
            catch (e) { if (e instanceof Error && e.message === "TWOFA_REQUIRED") { setTfa(""); return; } throw e; }
          })} className={BTN_P + " w-full h-12"}><Icon name="log-in" size={17} /> ورود</AsyncButton>
        </>}
        {mode === "otp" && (otpStep === 0 ? <>
          <Field label="ایمیل یا شماره موبایل" hint="کد یک‌بارمصرف به ایمیل‌تان فرستاده یا به موبایل‌تان پیامک می‌شود."><input name="username" value={f.who} onChange={set("who")} dir="ltr" autoComplete="username" className={INPUT + " text-start h-12 tabular"} placeholder="09121234567 / name@example.com" /></Field>
          {errorLine}
          <AsyncButton onClick={wrap(async () => {
            if (!who) throw new Error("ایمیل یا شماره موبایل را وارد کنید.");
            if (byMail ? !EMAIL_RE.test(who.toLowerCase()) : !PHONE_RE.test(who)) throw new Error(byMail ? "ایمیل معتبر نیست." : "شماره موبایل باید ۱۱ رقم و با ۰۹ شروع شود.");
            const r = await api.auth.sendOtp(who); setOtpStep(1); setTimer(r?.retryIn ?? 90); setCode(""); if (r?.notice) notify(r.notice, "clock");
          })} className={BTN_P + " w-full h-12"}><Icon name={byMail ? "mail" : "smartphone"} size={17} /> دریافت کد</AsyncButton>
        </> : <>
          <p className="text-sm text-white/60 text-center leading-7">کد ارسال‌شده به <span className="ltr tabular text-white break-all">{who}</span> را وارد کنید.{byMail && <span className="block text-xs text-white/50">اگر ایمیل نرسید، پوشه اسپم را هم ببینید. کد ۱۰ دقیقه معتبر است.</span>}</p>
          <OtpInput value={code} onChange={setCode} label={byMail ? "کد ایمیل‌شده" : "کد پیامکی"} />
          <div className="text-center text-xs text-white/55" aria-live="polite">{timer > 0 ? "ارسال دوباره تا " + fa(timer) + " ثانیه دیگر" : (
            <AsyncButton className="text-white/80 hover:text-white" onClick={wrap(async () => { const r = await api.auth.sendOtp(who); setTimer(r?.retryIn ?? 90); notify(r?.notice ?? "کد دوباره ارسال شد", r?.notice ? "clock" : byMail ? "mail" : "smartphone"); })}>ارسال دوباره کد</AsyncButton>
          )}</div>
          {errorLine}
          {tfa !== null && (
            <div className="fade-in space-y-2">
              <div className="text-sm text-white/70 text-center">کد شش‌رقمی اپلیکیشن Authenticator را هم وارد کنید.</div>
              <OtpInput value={tfa} onChange={setTfa} label="کد ورود دومرحله‌ای" />
            </div>
          )}
          <AsyncButton onClick={wrap(async () => {
            if (tfa !== null && tfa.length !== 6) throw new Error("کد ۶ رقمی اپلیکیشن را کامل وارد کنید.");
            try { done(await api.auth.verifyOtp(who, code, tfa ?? undefined)); }
            catch (e) { if (e instanceof Error && e.message === "TWOFA_REQUIRED") { setTfa(""); return; } throw e; }
          })} className={BTN_P + " w-full h-12"}>تأیید و ورود</AsyncButton>
          <button type="button" onClick={() => { setOtpStep(0); setTfa(null); }} className="w-full text-xs text-white/50 hover:text-white">{byMail ? "تغییر ایمیل" : "تغییر شماره"}</button>
        </>)}
        {mode === "register" && <>
          <Field label="نام و نام خانوادگی"><input name="name" autoComplete="name" value={f.name} onChange={set("name")} className={INPUT + " h-12"} /></Field>
          <div className="grid min-[420px]:grid-cols-2 gap-4 min-[420px]:gap-3">
            <Field label="ایمیل"><input name="email" type="email" autoComplete="email" value={f.email} onChange={set("email")} dir="ltr" className={INPUT + " text-start h-12"} /></Field>
            <Field label="موبایل"><input name="tel" type="tel" autoComplete="tel" value={f.phone} onChange={set("phone")} dir="ltr" inputMode="tel" className={INPUT + " text-start h-12 tabular"} placeholder="0912…" /></Field>
          </div>
          <Field label="رمز عبور"><input name="new-password" type="password" autoComplete="new-password" value={f.password} onChange={set("password")} dir="ltr" className={INPUT + " text-start h-12"} /><StrengthBar value={f.password} /></Field>
          <label className="flex items-start gap-2.5 text-xs text-white/60 cursor-pointer leading-6"><input type="checkbox" checked={f.agree} onChange={set("agree")} className="accent-white mt-1" /><span><Link href="/terms" target="_blank" className="underline underline-offset-4 hover:text-white">قوانین و حریم خصوصی</Link> گره را خوانده‌ام و می‌پذیرم.</span></label>
          {errorLine}
          <AsyncButton onClick={wrap(async () => {
            if (f.name.trim().length < 2) throw new Error("نام را وارد کنید.");
            if (!EMAIL_RE.test(f.email.trim())) throw new Error("ایمیل معتبر نیست.");
            if (!PHONE_RE.test(phone)) throw new Error("شماره موبایل معتبر نیست.");
            if (strength(f.password) < 2) throw new Error("رمز ضعیف است؛ حداقل ۸ کاراکتر با عدد یا حروف بزرگ.");
            if (!f.agree) throw new Error("برای ثبت‌نام، قوانین را بپذیرید.");
            done(await api.auth.register({ name: f.name.trim(), email: f.email.trim(), phone, password: f.password, ...(ref ? { ref } : {}) }));
          })} className={BTN_P + " w-full h-12"}><Icon name="user-plus" size={17} /> ساخت حساب</AsyncButton>
        </>}
      </form>
      {(mode === "login" || mode === "register" || (mode === "otp" && otpStep === 0)) && others}
      {process.env.NEXT_PUBLIC_DEMO === "1" && (
        <div className="mt-8 rounded-2xl border border-dashed border-white/15 p-4">
          <div className="text-[11px] text-white/55 mb-3 text-center">نسخه نمایشی: ورود با حساب‌های آزمایشی</div>
          <div className="grid grid-cols-2 gap-2">
            <AsyncButton className={BTN_G + " h-10 text-xs"} onClick={wrap(async () => done(await api.auth.login("demo@gereh.net", "Demo1234!")))}><Icon name="user-round" size={15} /> پنل کاربر</AsyncButton>
            <AsyncButton className={BTN_G + " h-10 text-xs"} onClick={wrap(async () => done(await api.auth.login("admin@gereh.net", "Demo1234!")))}><Icon name="shield-half" size={15} /> پنل مدیریت</AsyncButton>
          </div>
        </div>
      )}
    </div>
  );
}

/** Google's "G", in its own colours (sign-in buttons keep the brand mark per Google's guidelines) */
function GoogleMark() {
  return (
    <svg width="17" height="17" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
