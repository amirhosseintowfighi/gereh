import Link from "next/link";
import { LEGAL, LEGAL_DOCS, LEGAL_UPDATED, type LegalDoc, type LegalLang } from "@/content/legal";
import { GLASS } from "@/lib/cls";
import { breadcrumbLd } from "@/lib/seo";
import { JsonLd } from "../json-ld";
import { EnHeader, EnHero } from "./en-chrome";
import { PageHeader } from "./page-header";

/** /terms, /privacy, /sla and their English pages; the texts are in src/content/legal.ts */
export function LegalPage({ doc, lang = "fa" }: { doc: LegalDoc; lang?: LegalLang }) {
  const docs = LEGAL[lang], d = docs[doc], en = lang === "en";
  return (
    <div className="fade-page pb-10">
      {en ? <><EnHeader /><EnHero kicker="Terms and commitments" title={d.title} sub={"Last updated: " + LEGAL_UPDATED.en} /></> : <>
        <JsonLd data={breadcrumbLd([[d.title, d.path]])} />
        <PageHeader icon="file-text" crumb={d.title} title="قوانین و تعهدات" sub={"آخرین به‌روزرسانی: " + LEGAL_UPDATED.fa} />
      </>}
      <div className="max-w-3xl mx-auto px-4 sm:px-6">
        <nav aria-label={en ? "Legal documents" : "اسناد حقوقی"} className="flex justify-center mb-8">
          <div className="max-w-full overflow-x-auto no-scrollbar"><div className="inline-flex p-1 rounded-2xl bg-white/[0.07] border border-white/15">
            {LEGAL_DOCS.map((k) => (
              <Link key={k} href={docs[k].path as never} aria-current={k === doc ? "page" : undefined}
                className={"px-4 py-2 text-sm rounded-xl whitespace-nowrap transition-colors " + (k === doc ? "bg-[#f5f7fb] text-slate-900 font-bold" : "text-white/70 hover:text-white")}>{docs[k].title}</Link>
            ))}
          </div></div>
        </nav>
        <article className={GLASS + " fade-in rounded-[1.6rem] p-6 sm:p-10 space-y-8"}>
          <h2 className="text-2xl font-black">{d.title}</h2>
          {d.sections.map(([h, body], i) => (
            <section key={h}>
              <h3 className="font-extrabold text-lg flex items-center gap-3"><span className="mono text-xs text-white/50">{String(i + 1).padStart(2, "0")}</span>{h}</h3>
              {typeof body === "string" ? <p className="text-white/65 leading-8 mt-2">{body}</p>
                : <ul className="list-disc ps-5 mt-2 space-y-1.5 text-white/65 leading-8 marker:text-white/35">{body.map((b) => <li key={b}>{b}</li>)}</ul>}
            </section>
          ))}
        </article>
      </div>
    </div>
  );
}
