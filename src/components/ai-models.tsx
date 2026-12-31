"use client";
/* The AI model catalog (hundreds of OpenRouter models): search, kind and vendor filters, sorting and a page
   at a time. Shared by the public page (/ai-api#pricing) and the customer panel. */
import { useMemo, useState } from "react";
import { AI_KIND_LABEL, AI_KIND_PATH, AI_KIND_PRICE, AI_KINDS, vendorName, type AiKind } from "@/lib/ai";
import { unpackModels, type CatalogModel } from "@/lib/ai-catalog";
import { INPUT_BASE } from "@/lib/cls";
import { fa } from "@/lib/format";
import { Icon } from "./icon";
import { CopyText, Select } from "./ui-client";

const PAGE = 40;
const ctxLabel = (n: number) => (!n ? "—" : n >= 1_000_000 ? fa(Math.round(n / 100_000) / 10) + "M" : fa(Math.round(n / 1000)) + "K");
const priceOf = (m: CatalogModel) => (m.kind === "chat" ? m.inPrice + m.outPrice * 3 : m.inPrice || m.unitPrice);
const SORTS: Record<string, [string, (a: CatalogModel, b: CatalogModel) => number]> = {
  "": ["پیشنهادی", () => 0],
  cheap: ["ارزان‌ترین", (a, b) => priceOf(a) - priceOf(b)],
  dear: ["گران‌ترین", (a, b) => priceOf(b) - priceOf(a)],
  ctx: ["بیشترین کانتکست", (a, b) => b.context - a.context],
  name: ["نام", (a, b) => a.name.localeCompare(b.name)],
};

/** the catalog on a server-rendered page: see packModels */
export function PackedModelCatalog({ packed, idPrefix }: { packed: string; idPrefix?: string }) {
  const models = useMemo(() => unpackModels(packed), [packed]);
  return <ModelCatalog models={models} idPrefix={idPrefix} />;
}

export function ModelCatalog({ models, idPrefix = "cat" }: { models: CatalogModel[]; idPrefix?: string }) {
  const kinds = AI_KINDS.filter((k) => models.some((m) => m.kind === k));
  const [kind, setKind] = useState<AiKind>(kinds[0] ?? "chat");
  const [vendor, setVendor] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("");
  const [vision, setVision] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const ofKind = models.filter((m) => m.kind === kind);
  const vendors = [...ofKind.reduce((map, m) => map.set(m.vendor, (map.get(m.vendor) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = ofKind
    .filter((m) => (!vendor || m.vendor === vendor) && (!vision || m.vision) && words.every((w) => (m.id + " " + m.name).toLowerCase().includes(w)))
    .sort(SORTS[sort][1]);
  const unit = AI_KIND_PRICE[kind];
  const reset = () => setShown(PAGE);
  return (
    <div>
      {kinds.length > 1 && <div className="flex flex-wrap gap-1.5 mb-3" role="group" aria-label="نوع مدل">
        {kinds.map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => { setKind(k); setVendor(""); reset(); }} className={"h-8 px-3 rounded-lg text-xs transition " + (kind === k ? "acc-bg text-white font-bold" : "bg-white/[0.05] text-white/65 hover:text-white")}>{AI_KIND_LABEL[k]} <span className="tabular opacity-70">{fa(models.filter((m) => m.kind === k).length)}</span></button>)}
      </div>}
      <div className="grid sm:grid-cols-[1fr_12rem_10rem] gap-2 mb-3">
        <label className="relative block">
          <span className="sr-only">جست‌وجوی مدل</span>
          <Icon name="search" size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-white/45 pointer-events-none" />
          <input id={idPrefix + "-q"} value={q} onChange={(e) => { setQ(e.target.value); reset(); }} placeholder="جست‌وجو: claude، gpt-5، deepseek…" className={INPUT_BASE + " h-10 ps-9 w-full"} />
        </label>
        <Select label="سازنده" value={vendor} onChange={(v) => { setVendor(v); reset(); }} options={[{ value: "", label: "همه سازنده‌ها (" + fa(ofKind.length) + ")" }, ...vendors.map(([v, n]) => ({ value: v, label: vendorName(v) + " (" + fa(n) + ")" }))]} />
        <Select label="مرتب‌سازی" value={sort} onChange={setSort} options={Object.entries(SORTS).map(([value, [label]]) => ({ value, label }))} />
      </div>
      {kind === "chat" && <label className="inline-flex items-center gap-2 text-xs text-white/65 mb-3 cursor-pointer"><input type="checkbox" checked={vision} onChange={(e) => { setVision(e.target.checked); reset(); }} />فقط مدل‌های دارای ورودی تصویر</label>}
      <p className="text-[11px] text-white/50 mb-2" aria-live="polite">{fa(list.length)} مدل</p>
      <ul className="sm:hidden divide-y divide-white/[0.06]" aria-label="قیمت مدل‌ها">{list.slice(0, shown).map((m) => (
        <li key={m.id} className="py-3">
          <div className="flex items-start justify-between gap-2"><span className="font-bold text-sm">{m.name}</span>{(kind === "chat" || kind === "embedding") && m.context ? <span className="text-[11px] text-white/50 tabular shrink-0" dir="ltr">{ctxLabel(m.context)}</span> : null}</div>
          <span className="block text-[11px] text-white/50 mt-0.5">{vendorName(m.vendor)}{m.vision ? " · ورودی تصویر" : ""}{m.kind === "chat" && m.tools ? " · ابزار" : ""}</span>
          <CopyText text={m.id} className="font-mono text-[11px] break-all mt-1.5" />
          <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {unit.in && <div><dt className="inline text-white/50">{unit.in}: </dt><dd className="inline tabular">{fa(m.inPrice)}</dd></div>}
            {unit.out && <div><dt className="inline text-white/50">{unit.out}: </dt><dd className="inline tabular text-emerald-300">{fa(m.outPrice)}</dd></div>}
            {unit.unit && <div><dt className="inline text-white/50">{unit.unit}: </dt><dd className="inline tabular">{fa(m.unitPrice)}</dd></div>}
          </dl>
        </li>
      ))}</ul>
      <div className="hidden sm:block overflow-x-auto" tabIndex={0} role="region" aria-label="قیمت مدل‌ها">
        <table className="w-full text-sm min-w-[600px]">
          <thead><tr className="text-white/55 text-xs"><th scope="col" className="text-start font-medium p-3">مدل</th><th scope="col" className="text-start font-medium p-3">شناسه</th>{unit.in && <th scope="col" className="text-start font-medium p-3">{unit.in}</th>}{unit.out && <th scope="col" className="text-start font-medium p-3">{unit.out}</th>}{unit.unit && <th scope="col" className="text-start font-medium p-3">{unit.unit}</th>}{(kind === "chat" || kind === "embedding") && <th scope="col" className="text-start font-medium p-3">کانتکست</th>}</tr></thead>
          <tbody>{list.slice(0, shown).map((m) => (
            <tr key={m.id} className="border-t border-white/[0.06] align-top">
              <td className="p-3 font-bold">{m.name}<span className="block text-[11px] font-normal text-white/50 mt-0.5">{vendorName(m.vendor)}{m.vision ? " · ورودی تصویر" : ""}{m.kind === "chat" && m.tools ? " · ابزار" : ""}</span></td>
              <td className="p-3 max-w-[16rem]"><CopyText text={m.id} className="font-mono text-xs break-all" /></td>
              {unit.in && <td className="p-3 tabular whitespace-nowrap">{fa(m.inPrice)}</td>}
              {unit.out && <td className="p-3 tabular whitespace-nowrap text-emerald-300">{fa(m.outPrice)}</td>}
              {unit.unit && <td className="p-3 tabular whitespace-nowrap">{fa(m.unitPrice)}</td>}
              {(kind === "chat" || kind === "embedding") && <td className="p-3 tabular" dir="ltr">{ctxLabel(m.context)}</td>}
            </tr>
          ))}</tbody>
        </table>
      </div>
      {list.length === 0 && <p className="text-sm text-white/55 text-center py-8">مدلی با این مشخصات پیدا نشد.</p>}
      {list.length > shown && <button type="button" onClick={() => setShown(shown + PAGE * 2)} className="mt-3 w-full h-10 rounded-xl bg-white/[0.05] hover:bg-white/[0.08] text-sm">نمایش {fa(Math.min(PAGE * 2, list.length - shown))} مدل دیگر از {fa(list.length - shown)}</button>}
      <p className="text-[11px] text-white/50 mt-3 leading-6">قیمت‌ها به تومان است. مسیر این نوع مدل‌ها <code dir="ltr">{AI_KIND_PATH[kind]}</code> است و شناسه را همان‌طور که در ستون «شناسه» آمده در فیلد <code dir="ltr">model</code> بفرستید.</p>
    </div>
  );
}
