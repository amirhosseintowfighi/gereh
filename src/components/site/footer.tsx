import Link from "next/link";
import { BUILDER } from "@/lib/builder";
import { GLASS } from "@/lib/cls";
import { ADDRESS_FA, COMPANY, TEL } from "@/content/company";
import { EMAIL } from "@/lib/seo";
import { VIRGULE_URL, VirguleLink, VirguleMark, Wordmark } from "../brand";
import { Icon } from "../icon";

const COLS: [string, [string, string, string][]][] = [
  ["زیرساخت", [["server", "سرور ابری", "/vps"], ["server-cog", "سرور اختصاصی", "/vps#dedicated"], ["layers", "هاست وب", "/hosting"], ["layers", "وردپرس مدیریت‌شده", "/wordpress"], ["globe", "ثبت دامنه", "/domains"], ["radar", "Geo DNS", "/geo-dns"], ["hard-drive", "فضای ذخیره‌سازی ابری", "/storage"], ["mail", "سرویس ایمیل", "/mail"], ["download", "میرور مخازن", "/mirror"]]],
  ["پلتفرم و API", [["sparkles", BUILDER.name + " (ساخت اپ با AI)", "/build"], ["rocket", "گره اپ (PaaS)", "/paas"], ["database", "پایگاه داده مدیریت‌شده", "/paas/databases"], ["bot", "API هوش مصنوعی", "/ai-api"], ["fingerprint", "API استعلام", "/inquiry"], ["workflow", "خدمات دواپس", "/devops"], ["scale", "مقایسه با دیگران", "/compare"]]],
  ["منابع", [["book-open", "مستندات", "/docs"], ["life-buoy", "پرسش‌های رایج", "/kb"], ["code-xml", "API و توسعه‌دهندگان", "/docs/api"], ["newspaper", "بلاگ", "/blog"], ["activity", "وضعیت سرویس‌ها", "/status"], ["languages", "English", "/en"]]],
  ["گره", [["building-2", "درباره ما", "/about"], ["message-circle", "تماس با ما", "/contact"], ["file-text", "قوانین استفاده", "/terms"], ["shield-check", "حریم خصوصی", "/privacy"], ["gauge", "توافق سطح خدمات", "/sla"]]],
];

/* اینماد (Enamad trust seal): the exact link and image the registry issued; it checks the referrer, so both keep
   referrerPolicy="origin" and the image loads from trustseal.enamad.ir as is */
const ENAMAD = { id: "8614680", code: "rjPwZ3HGFtYWrV6kSJ75wVY1zNzR64Ps" };
function Enamad() {
  const q = "?id=" + ENAMAD.id + "&Code=" + ENAMAD.code;
  return (
    <a referrerPolicy="origin" target="_blank" rel="noopener" href={"https://trustseal.enamad.ir/" + q} aria-label="نماد اعتماد الکترونیکی (اینماد)"
      className="mt-4 inline-flex items-center justify-center rounded-2xl bg-white p-1.5 w-[92px] h-[92px] hover:opacity-90 transition">
      {/* eslint-disable-next-line @next/next/no-img-element -- the seal must load from Enamad's own server */}
      <img referrerPolicy="origin" src={"https://trustseal.enamad.ir/logo.aspx" + q} alt="نماد اعتماد الکترونیکی" width={80} height={80} style={{ cursor: "pointer" }} {...{ code: ENAMAD.code }} />
    </a>
  );
}

/** the current Jalali year in Persian digits (rendered per request or at build; never a hard-coded year) */
const jalaliYear = () => new Intl.DateTimeFormat("fa-IR-u-ca-persian", { timeZone: "Asia/Tehran", year: "numeric" }).format(new Date());

export function Footer() {
  return (
    <footer className="px-3 sm:px-6 pb-6">
      <div className={GLASS + " max-w-6xl mx-auto rounded-[1.75rem] p-6 sm:p-10"}>
        <div className="grid grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr_1fr_1fr] gap-x-6 gap-y-10">
          <div className="col-span-2 lg:col-span-1">
            <Wordmark size={36} />
            <p className="text-white/55 text-sm leading-7 mt-4 max-w-xs">سرور، هاست، پلتفرم ابری و API برای کسب‌وکارهایی که نباید کند شوند یا از دسترس خارج شوند؛ با یک حساب و یک کیف پول.</p>
            <address className="not-italic mt-5">
              <ul className="space-y-2.5 text-sm text-white/55">
                <li><a href={"mailto:" + EMAIL} className="inline-flex items-center gap-2 hover:text-white"><Icon name="mail" size={15} /><span className="ltr">{EMAIL}</span></a></li>
                {COMPANY.phone && <li><a href={TEL} className="inline-flex items-center gap-2 hover:text-white"><Icon name="phone" size={15} /><span className="ltr">{COMPANY.phone}</span></a></li>}
                <li className="flex items-start gap-2"><Icon name="map-pin" size={15} className="shrink-0 mt-0.5" />{ADDRESS_FA}</li>
                <li className="flex items-center gap-2"><Icon name="clock" size={15} />پشتیبانی ۲۴ ساعته</li>
              </ul>
            </address>
            <a href={VIRGULE_URL} target="_blank" rel="noopener" className="mt-5 inline-flex items-center gap-3 rounded-2xl px-3.5 py-2.5 bg-white/[0.04] border border-white/[0.1] hover:bg-white/[0.08] hover:border-white/20 transition group">
              <VirguleMark size={26} />
              <span className="text-start leading-5"><span className="block text-[11px] text-white/55">گره، عضوی از خانواده</span><span className="block text-sm font-bold">ویرگول</span></span>
              <Icon name="arrow-up-right" size={15} className="text-white/50 group-hover:text-white transition ms-1" />
            </a>
            <Enamad />
          </div>
          {COLS.map(([h, items]) => (
            <nav key={h} aria-label={h}>
              <h2 className="font-extrabold mb-4 text-base">{h}</h2>
              <ul className="space-y-2.5 text-sm text-white/55">
                {items.map(([ic, l, href]) => <li key={l}><Link href={href as never} className="hover:text-white inline-flex items-start gap-2 transition"><Icon name={ic} size={15} className="shrink-0 mt-0.5" />{l}</Link></li>)}
              </ul>
            </nav>
          ))}
        </div>
        <div className="hairline mt-10" />
        <div className="pt-6 text-xs text-white/55 flex flex-col sm:flex-row justify-between items-center gap-3">
          <span>© {jalaliYear()} گره. تمام حقوق محفوظ است. قدرت‌گرفته از ویرگول.</span>
          <span className="flex items-center gap-1.5">طراحی و توسعه با <span aria-label="عشق" role="img">❤️</span> توسط <VirguleLink /></span>
        </div>
      </div>
    </footer>
  );
}
