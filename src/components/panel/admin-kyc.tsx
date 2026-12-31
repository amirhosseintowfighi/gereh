"use client";
/* admin › احراز هویت: the queue of customers waiting for review, and each one's documents with approve / reject.
   Documents are served by /api/admin/kyc/<uid>/<file> to staff with users:pii; each view is audited. */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BTN_D, BTN_G, BTN_MD, BTN_SM } from "@/lib/cls";
import { fa } from "@/lib/format";
import { adminDetailApi } from "@/lib/admin-detail-api";
import { api, useDB } from "@/lib/store";
import { useApp } from "../app-context";
import { Icon } from "../icon";
import { Badge, Card, Empty, StatusBadge } from "../ui";
import { AsyncButton, Modal, PageTitle } from "../ui-client";
import { useCan } from "./admin-access";
import { useLive } from "./server-table";
import { Loading } from "./vps-extras";

type Docs = Awaited<ReturnType<typeof api.admin.kycDocs>>;
const kb = (n: number) => (n >= 1024 * 1024 ? fa(n / 1024 / 1024, 1) + " مگابایت" : fa(Math.max(1, Math.round(n / 1024))) + " کیلوبایت");

/** one customer's documents: thumbnails, a full-size viewer (zoom, rotate), approve / reject */
export function KycReview({ uid, name, onDone }: { uid: string; name: string; onDone?: () => void }) {
  const can = useCan();
  const { notify, prompt } = useApp();
  const [docs, setDocs] = useState<Docs | null>(null);
  const [err, setErr] = useState("");
  const [view, setView] = useState<Docs["files"][number] | null>(null);
  const [rot, setRot] = useState(0);
  const [zoom, setZoom] = useState(false);
  const load = useCallback(() => api.admin.kycDocs(uid).then((d) => { setDocs(d); setErr(""); }).catch((e: Error) => setErr(e.message)), [uid]);
  useEffect(() => { void load(); }, [load]);
  if (!can("users:pii")) return <p className="text-sm text-white/55">نقش شما مدارک هویتی مشتری را نمی‌بیند.</p>;
  if (err) return <p role="alert" className="text-sm text-rose-300">{err}</p>;
  if (!docs) return <div className="py-8 grid place-items-center"><Icon name="loader-circle" size={22} className="animate-spin text-white/50" /></div>;
  const decide = can("users:manage") && docs.kyc !== "verified";
  return (
    <div>
      {docs.files.length === 0 ? <Empty icon="file" title="مدرکی بارگذاری نشده" text="مشتری هنوز مدرکی نفرستاده، مدت نگهداری آن تمام شده، یا فایل‌ها در این سرور نیستند (KYC_DIR)." /> : (
        <ul className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {docs.files.map((f, i) => (
            <li key={f.name}>
              <button type="button" onClick={() => { setView(f); setRot(0); setZoom(false); }} className="group w-full text-start rounded-xl overflow-hidden border border-white/[0.1] bg-white/[0.03] hover:border-white/30 transition" aria-label={"نمایش مدرک " + fa(i + 1) + " از " + name}>
                <span className="block aspect-[4/3] bg-black/40 grid place-items-center overflow-hidden">
                  {f.type === "image"
                    // eslint-disable-next-line @next/next/no-img-element -- a private, per-request file; next/image would cache it
                    ? <img src={f.url} alt="" loading="lazy" className="w-full h-full object-contain group-hover:scale-[1.02] transition" />
                    : <span className="flex flex-col items-center gap-2 text-white/60"><Icon name="file-text" size={34} />PDF</span>}
                </span>
                <span className="block px-3 py-2 text-[11px] text-white/55">{f.at} · {kb(f.size)}{i === 0 && docs.files.length > 1 && <Badge tone="blue">جدیدترین</Badge>}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="text-sm text-white/60 me-auto flex items-center gap-2">وضعیت: <StatusBadge s={docs.kyc} /></span>
        {decide && docs.files.length > 0 && <AsyncButton className={BTN_G + BTN_MD} confirmText={"هویت " + name + " تأیید شود؟"} onClick={async () => { await api.admin.kycDecision(uid, "approve"); notify("احراز هویت " + name + " تأیید شد", "fingerprint"); await load(); onDone?.(); }}><Icon name="circle-check" size={16} /> تأیید هویت</AsyncButton>}
        {decide && docs.files.length > 0 && <AsyncButton danger className={BTN_D + BTN_MD} onClick={async () => {
          const why = await prompt("چرا مدرک " + name + " پذیرفته نشد؟", { title: "رد احراز هویت", ok: "رد کردن", hint: "همین دلیل با اعلان و ایمیل به مشتری گفته می‌شود تا مدرک درست را دوباره بفرستد. مثل: تصویر ناخوانا است، نام با نام حساب یکی نیست." });
          if (!why) return;
          await api.admin.kycDecision(uid, "reject", why); notify("احراز هویت رد شد و به مشتری خبر داده شد"); await load(); onDone?.();
        }}><Icon name="circle-x" size={16} /> رد با دلیل</AsyncButton>}
      </div>
      <Modal open={!!view} onClose={() => setView(null)} title={"مدرک " + name} icon="fingerprint" size="max-w-5xl"
        footer={view && <>
          {view.type === "image" && <><button type="button" className={BTN_G + BTN_SM} onClick={() => setRot((r) => (r + 90) % 360)}><Icon name="rotate-ccw" size={14} /> چرخش</button>
            <button type="button" className={BTN_G + BTN_SM} onClick={() => setZoom((z) => !z)}><Icon name="search" size={14} /> {zoom ? "اندازه صفحه" : "اندازه واقعی"}</button></>}
          <a href={view.url} target="_blank" rel="noopener noreferrer" className={BTN_G + BTN_SM}><Icon name="external-link" size={14} /> باز کردن در زبانه جدید</a>
        </>}>
        {view && (view.type === "image"
          ? <div className={"rounded-xl bg-black/50 " + (zoom ? "overflow-auto max-h-[75vh]" : "grid place-items-center")}>
              {/* eslint-disable-next-line @next/next/no-img-element -- private file */}
              <img src={view.url} alt={"مدرک هویتی " + name} style={{ transform: "rotate(" + rot + "deg)" }} className={zoom ? "max-w-none" : "max-h-[70vh] max-w-full object-contain transition-transform"} />
            </div>
          : <iframe src={view.url} title={"مدرک PDF " + name} className="w-full h-[70vh] rounded-xl bg-white" />)}
        <p className="text-[11px] text-white/45 mt-3">هر بار مشاهده مدرک با نام شما در گزارش فعالیت ثبت می‌شود.</p>
      </Modal>
    </div>
  );
}

/** the queue: customers whose documents wait for review */
export function AdminKyc() {
  const db = useDB();
  const can = useCan();
  const pii = can("users:pii");
  const queue = useLive("kyc", () => (pii ? adminDetailApi.kycQueue() : Promise.resolve([])));
  const pending = queue.data ?? [];
  const [sel, setSel] = useState<string | null>(null);
  const current = pending.find((u) => u.id === sel) ?? pending[0];
  return (
    <div>
      <PageTitle title="احراز هویت" sub={db.totals.pendingKyc ? fa(db.totals.pendingKyc) + " مشتری منتظر بررسی مدرک" : "مدرکی منتظر بررسی نیست."} />
      {!pii ? <Empty icon="lock" title="نقش شما مدارک هویتی را نمی‌بیند" text="دیدن مدارک به دسترسی «دیدن ایمیل و شماره تماس مشتری» نیاز دارد." />
        : queue.error ? <Empty icon="circle-alert" title="بارگذاری نشد" text={queue.error} />
        : !queue.data ? <Loading />
        : pending.length === 0 ? <Empty icon="badge-check" title="همه بررسی شده‌اند" text="وقتی مشتری‌ای مدرک بفرستد، اینجا و در منو با عدد نشان داده می‌شود." />
        : (
          <div className="grid lg:grid-cols-[300px_1fr] gap-4 items-start">
            <Card pad="p-2" className="lg:sticky lg:top-20">
              <ul>
                {pending.map((u) => (
                  <li key={u.id}>
                    <button type="button" onClick={() => setSel(u.id)} aria-current={current?.id === u.id}
                      className={"w-full text-start flex items-center gap-3 rounded-xl p-3 transition " + (current?.id === u.id ? "bg-white/[0.08]" : "hover:bg-white/[0.04]")}>
                      <span className="w-9 h-9 shrink-0 rounded-xl tile grid place-items-center font-black text-sm" aria-hidden="true">{u.name[0]}</span>
                      <span className="min-w-0"><span className="block font-bold text-sm truncate">{u.name}</span><span className="block text-[11px] text-white/50 truncate" dir="ltr">{u.email}</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
            {current && <Card key={current.id} title={current.name} icon="fingerprint" action={<Link href={("/admin/users/" + encodeURIComponent(current.id)) as never} className={BTN_G + BTN_SM}>پرونده مشتری</Link>}>
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm mb-5">
                {[["ایمیل", <span key="e" dir="ltr">{current.email}</span>], ["موبایل", <span key="p" dir="ltr">{current.phone || "—"}</span>], ["شرکت", current.company || "—"], ["عضویت", current.joined]].map(([k, v]) => (
                  <div key={String(k)} className="min-w-0"><dt className="text-[11px] text-white/50">{k}</dt><dd className="mt-0.5 [overflow-wrap:anywhere]">{v}</dd></div>
                ))}
              </dl>
              <p className="text-xs text-white/55 leading-6 mb-4">نام و تصویر مدرک را با نام حساب مقایسه کنید. پس از تأیید، مشتری اعلان می‌گیرد؛ اگر رد کنید، دلیل برایش فرستاده می‌شود تا دوباره بارگذاری کند.</p>
              <KycReview uid={current.id} name={current.name} onDone={() => setSel(null)} />
            </Card>}
          </div>
        )}
    </div>
  );
}
