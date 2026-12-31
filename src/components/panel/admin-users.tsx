"use client";
/* Admin › کاربران: the customer list, quick actions and account creation. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BTN_G, BTN_MD, BTN_P, BTN_SM, INPUT } from "@/lib/cls";
import { EMAIL_RE, PHONE_RE, fa, toEnDigits, toman } from "@/lib/format";
import { api, opKey, useDB, type User } from "@/lib/store";
import { adminDetailApi } from "@/lib/admin-detail-api";
import { useServerTable } from "./server-table";
import { useCan } from "./admin-access";
import { useApp } from "../app-context";
import { Icon } from "../icon";
import { Badge, Field, StatusBadge } from "../ui";
import { AsyncButton, DataTable, ICON_BTN, Modal, PageTitle, SideDrawer } from "../ui-client";

export function AdminUsers() {
  const db = useDB(); const router = useRouter();
  const { notify, prompt } = useApp();
  const canDo = useCan();
  const [sel, setSel] = useState<User | null>(null);
  const list = useServerTable(10, adminDetailApi.users);
  const [adj, setAdj] = useState(() => ({ amount: "", reason: "", key: opKey() }));
  const [newU, setNewU] = useState<{ name: string; email: string; phone: string } | null>(null);
  const u = sel ? list.rows.find((x) => x.id === sel.id) ?? sel : undefined;
  return (
    <div>
      <PageTitle title="کاربران" sub={fa(db.totals.customers) + " کاربر"} action={<button type="button" onClick={() => setNewU({ name: "", email: "", phone: "" })} className={BTN_P + BTN_MD}><Icon name="user-plus" size={16} /> کاربر جدید</button>} />
      <DataTable {...list} searchKeys={["name", "email", "phone"]} searchPlaceholder="نام، ایمیل یا موبایل" filters={[{ key: "status", label: "وضعیت", options: ["active", "pending", "suspended"] }, { key: "kyc", label: "احراز", options: ["verified", "pending", "none"] }]}
        onRowClick={(r) => router.push(("/admin/users/" + encodeURIComponent(r.id)) as never)} pageSize={10}
        columns={[
          { key: "name", label: "کاربر", sortable: true, render: (r) => <div className="flex items-center gap-3"><span className="w-9 h-9 rounded-xl tile grid place-items-center font-black text-sm" aria-hidden="true">{r.name[0]}</span><div><div className="font-bold">{r.name}</div><div className="text-[11px] text-white/55 ltr text-end">{r.email}</div></div></div> },
          { key: "phone", label: "موبایل", render: (r) => <span className="mono text-xs text-white/60">{r.phone}</span> },
          { key: "services", label: "سرویس", sortable: true, render: (r) => fa(r.services) },
          { key: "balance", label: "موجودی", sortable: true, render: (r) => <span className="tabular">{toman(r.balance)}</span> },
          { key: "kyc", label: "احراز", render: (r) => <StatusBadge s={r.kyc} /> },
          { key: "status", label: "وضعیت", render: (r) => <StatusBadge s={r.status} /> },
          { key: "joined", label: "عضویت", sortable: true },
          { key: "a", label: "", className: "text-end", render: (r) => <button type="button" onClick={(e) => { e.stopPropagation(); setSel(r); setAdj({ amount: "", reason: "", key: opKey() }); }} className={ICON_BTN} aria-label={"اقدامات سریع " + r.name}><Icon name="settings-2" size={17} /></button> },
        ]} />
      <SideDrawer open={!!u} onClose={() => setSel(null)} title="جزئیات کاربر">
        {u && <>
          <div className="flex items-center gap-4"><span className="w-14 h-14 rounded-2xl tile grid place-items-center text-xl font-black" aria-hidden="true">{u.name[0]}</span><div className="flex-1 min-w-0"><div className="font-black text-lg">{u.name}</div><div className="text-xs text-white/55 ltr text-end">{u.email}</div></div><Link href={("/admin/users/" + encodeURIComponent(u.id)) as never} className={BTN_G + BTN_SM + " shrink-0"}><Icon name="external-link" size={14} /> نمای کامل</Link></div>
          <div className="flex flex-wrap gap-2 mt-4"><StatusBadge s={u.status} /><StatusBadge s={u.kyc} />{u.company && <Badge>{u.company}</Badge>}</div>
          <dl className="grid grid-cols-2 gap-4 mt-6 text-sm">{[["موبایل", u.phone], ["عضویت", u.joined], ["سرویس‌ها", fa(u.services)], ["موجودی", toman(u.balance)]].map(([k, v]) => <div key={k} className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3"><dt className="text-[11px] text-white/55">{k}</dt><dd className="mt-1 font-bold tabular">{v}</dd></div>)}</dl>
          <div className="mt-6 space-y-2">
            <div className="text-xs text-white/55 mb-2">اقدامات</div>
            <div className="grid grid-cols-2 gap-2">
              {canDo("users:manage") && (u.status === "suspended"
                ? <AsyncButton className={BTN_G + BTN_MD} onClick={async () => { await api.admin.updateUser(u.id, { status: "active" }); notify("حساب فعال شد"); }}><Icon name="circle-check" size={16} /> فعال‌سازی</AsyncButton>
                : <AsyncButton danger onClick={async () => { const why = await prompt("دلیل تعلیق حساب " + u.name, { title: "تعلیق حساب", ok: "تعلیق", hint: "ورود مشتری مسدود و نشست‌هایش بسته می‌شود. سرویس‌ها خودکار متوقف نمی‌شوند؛ برای آن هر سرویس را جدا معلق کنید." }); if (why === null) return; await api.admin.updateUser(u.id, { status: "suspended" }, why); notify("حساب معلق شد"); }}><Icon name="ban" size={16} /> تعلیق حساب</AsyncButton>)}
              {canDo("users:pii") && u.kyc !== "verified" && <Link href={("/admin/users/" + encodeURIComponent(u.id)) as never} className={BTN_G + BTN_MD}><Icon name="fingerprint" size={16} /> {u.kyc === "pending" ? "بررسی مدارک هویت" : "مدارک هویت"}</Link>}
              {canDo("users:impersonate") && <AsyncButton className={BTN_G + BTN_MD} confirmText={"با حساب " + u.name + " وارد پنل کاربری شوید؟ این کار در گزارش فعالیت ثبت می‌شود."} onClick={async () => { await api.admin.impersonate(u.id); notify("اکنون پنل " + u.name + " را می‌بینید", "user-round"); router.push("/panel"); }}><Icon name="eye" size={16} /> ورود به‌جای کاربر</AsyncButton>}
              {canDo("users:manage") && <AsyncButton className={BTN_G + BTN_MD} onClick={async () => { await api.auth.forgot(u.email); notify("ایمیل بازیابی رمز ارسال شد", "mail"); }}><Icon name="mail" size={16} /> ارسال بازیابی رمز</AsyncButton>}
            </div>
          </div>
          {canDo("billing:adjust") && <form className="mt-6 rounded-2xl bg-white/[0.03] border border-white/[0.08] p-4" onSubmit={(e) => e.preventDefault()}>
            <div className="text-sm font-bold mb-3 flex items-center gap-2"><Icon name="wallet" size={16} className="acc" />تغییر موجودی</div>
            <div className="grid grid-cols-2 gap-2">
              <input value={adj.amount} onChange={(e) => setAdj((s) => ({ ...s, amount: e.target.value }))} dir="ltr" inputMode="numeric" aria-label="مبلغ تغییر (منفی برای کسر)" placeholder="+500000 / -200000" className={INPUT + " text-start tabular"} />
              <input value={adj.reason} onChange={(e) => setAdj((s) => ({ ...s, reason: e.target.value }))} aria-label="دلیل" placeholder="دلیل" className={INPUT} />
            </div>
            <div className="mt-3 flex justify-end"><AsyncButton confirmText={"موجودی " + u.name + " تغییر کند؟"} onClick={async () => {
              const n = parseInt(toEnDigits(adj.amount).replace(/[^\d-]/g, ""), 10);
              if (!n) throw new Error("مبلغ معتبر وارد کنید.");
              if (!adj.reason.trim()) throw new Error("دلیل را بنویسید.");
              if (u.balance + n < 0) throw new Error("موجودی نمی‌تواند منفی شود.");
              const x = await api.admin.adjustBalance(u.id, n, adj.reason.trim(), adj.key); setAdj({ amount: "", reason: "", key: opKey() }); notify(x.duplicate ? "این تغییر قبلاً ثبت شده بود" : "موجودی به‌روز شد", "wallet");
            }}>اعمال</AsyncButton></div>
          </form>}
          <div className="mt-6">
            <div className="text-xs text-white/55 mb-2">سرویس‌های کاربر</div>
            {(() => {
              const list = [...db.servers.filter((s) => s.userId === u.id).map((s) => ["server", s.name, s.status]), ...db.hosting.filter((h) => h.userId === u.id).map((h) => ["layers", h.domain, h.status]), ...db.domains.filter((d) => d.userId === u.id).map((d) => ["globe", d.name, d.status])];
              return list.length === 0 ? <div className="text-sm text-white/55 p-2.5">سرویسی ندارد.</div> : list.map(([ic, n, st], i) => (
                <div key={i} className="flex items-center justify-between p-2.5 text-sm"><span className="flex items-center gap-2"><Icon name={ic} size={15} className="text-white/55" /><span className="ltr">{n}</span></span><StatusBadge s={st} /></div>
              ));
            })()}
          </div>
        </>}
      </SideDrawer>
      <Modal open={!!newU} onClose={() => setNewU(null)} title="کاربر جدید" icon="user-plus"
        footer={<><AsyncButton onClick={async () => {
          if (!newU) return;
          const v = { name: newU.name.trim(), email: newU.email.trim().toLowerCase(), phone: toEnDigits(newU.phone.trim()) };
          if (v.name.length < 2 || !EMAIL_RE.test(v.email)) throw new Error("نام و ایمیل معتبر لازم است.");
          if (v.phone && !PHONE_RE.test(v.phone)) throw new Error("شماره موبایل معتبر نیست.");
          await api.admin.createUser(v); setNewU(null); notify("کاربر ساخته شد", "user-plus");
        }}>ساخت کاربر</AsyncButton><button type="button" onClick={() => setNewU(null)} className={BTN_G + BTN_MD}>انصراف</button></>}>
        {newU && <div className="space-y-4">
          <Field label="نام"><input value={newU.name} onChange={(e) => setNewU((s) => s && { ...s, name: e.target.value })} className={INPUT} /></Field>
          <Field label="ایمیل"><input type="email" value={newU.email} onChange={(e) => setNewU((s) => s && { ...s, email: e.target.value })} dir="ltr" className={INPUT + " text-start"} /></Field>
          <Field label="موبایل (اختیاری)"><input type="tel" value={newU.phone} onChange={(e) => setNewU((s) => s && { ...s, phone: e.target.value })} dir="ltr" className={INPUT + " text-start"} /></Field>
        </div>}
      </Modal>
    </div>
  );
}
