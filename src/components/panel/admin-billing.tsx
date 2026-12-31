"use client";
/* Admin › مالی: invoices, manual payments, refunds and manual invoices. */
import { useState } from "react";
import { BTN_G, BTN_MD, BTN_P, INPUT } from "@/lib/cls";
import { amountInput, fa, nowFa, toman } from "@/lib/format";
import { api, byId, invGross, opKey, useDB, type Invoice } from "@/lib/store";
import { useCan } from "./admin-access";
import { useApp } from "../app-context";
import { Icon } from "../icon";
import { Field, StatusBadge } from "../ui";
import { AsyncButton, DataTable, ICON_BTN, Menu, Modal, PageTitle, Select, StatCard } from "../ui-client";
import { InvoiceModal } from "./user";
import { UserLink } from "./admin-order-detail";

export function AdminBilling() {
  const db = useDB();
  const { notify, prompt } = useApp();
  const [view, setView] = useState<Invoice | null>(null);
  const [create, setCreate] = useState<{ userId: string; desc: string; amount: string; key: string } | null>(null);
  const canDo = useCan();
  const owner = (id: string) => <UserLink id={id} name={byId(db.users, id)?.name || "—"} />;
  const gross = (i: Invoice) => invGross(i, db.settings.tax);
  const sum = (st: string) => db.invoices.filter((i) => i.status === st).reduce((s, i) => s + gross(i), 0);
  return (
    <div>
      <PageTitle title="مالی" sub="صورتحساب‌ها، پرداخت‌ها و بازگشت وجه" action={<button type="button" onClick={() => setCreate({ userId: db.users.find((u) => u.role === "user")?.id || "", desc: "", amount: "", key: opKey() })} className={BTN_P + BTN_MD}><Icon name="plus" size={16} /> صورتحساب دستی</button>} />
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4 mb-4">
        <StatCard icon="circle-check" label="پرداخت‌شده" value={sum("paid")} suffix="تومان" />
        <StatCard icon="clock" label="در انتظار پرداخت" value={sum("unpaid")} suffix="تومان" />
        <StatCard icon="circle-alert" label="سررسید گذشته" value={sum("overdue")} suffix="تومان" tone="down" sub={fa(db.invoices.filter((i) => i.status === "overdue").length) + " صورتحساب"} />
        <StatCard icon="refresh-cw" label="مسترد شده" value={sum("refunded")} suffix="تومان" />
      </div>
      <DataTable rows={db.invoices} searchKeys={["id", "userId"]} filters={[{ key: "status", label: "وضعیت", options: ["paid", "unpaid", "overdue", "refunded", "cancelled"] }]} onRowClick={setView} pageSize={10}
        columns={[
          { key: "id", label: "شماره", render: (r) => <span className="mono text-xs">{r.id}</span> },
          { key: "owner", label: "مشتری", render: (r) => owner(r.userId) },
          { key: "desc", label: "شرح", render: (r) => <span className="text-white/60 text-xs">{r.items[0].desc}</span> },
          { key: "date", label: "تاریخ", sortable: true },
          { key: "amount", label: "مبلغ (با مالیات)", sortable: true, sortValue: gross, render: (r) => <span className="tabular font-bold">{toman(gross(r))}</span> },
          { key: "status", label: "وضعیت", render: (r) => <StatusBadge s={r.status} /> },
          { key: "a", label: "", className: "text-end", render: (r) => (
            <Menu label={"اقدامات " + r.id} triggerClass={ICON_BTN} trigger={<Icon name="settings-2" size={17} />} items={[
              { icon: "file-text", label: "مشاهده", run: () => setView(r) },
              canDo("billing:adjust") && (r.status === "unpaid" || r.status === "overdue") && { icon: "circle-check", label: "ثبت پرداخت دستی (خارج از درگاه)", run: async () => {
                const why = await prompt("شمارهٔ پیگیری یا توضیح پرداخت " + r.id, { title: "ثبت پرداخت دستی", ok: "ثبت پرداخت", hint: "فقط برای پولی که واقعاً خارج از درگاه (مثلاً کارت‌به‌کارت) دریافت شده است. سفارش این صورتحساب تحویل داده می‌شود و ثبت دستی در گزارش فعالیت می‌ماند." });
                if (why === null) return;
                await api.billing.markPaid(r.id, why); notify("پرداخت دستی ثبت شد");
              } },
              canDo("billing:manage") && (r.status === "unpaid" || r.status === "overdue") && { icon: "mail", label: "ارسال یادآوری", run: async () => { await api.billing.remind(r.id); notify("یادآوری پرداخت برای " + (byId(db.users, r.userId)?.name || "مشتری") + " ارسال شد", "mail"); } },
              canDo("billing:refund") && r.status === "paid" && { icon: "refresh-cw", label: "بازگشت وجه به کیف پول", danger: true, run: async () => {
                const why = await prompt("دلیل بازگشت " + toman(invGross(r, db.settings.tax)) + " بابت " + r.id + " به کیف پول " + (byId(db.users, r.userId)?.name || "مشتری"), { title: "بازگشت وجه", ok: "بازگشت وجه", hint: "مبلغ به کیف پول گره برمی‌گردد، نه به کارت بانکی؛ سرویس متوقف نمی‌شود و پورسانت معرف پس گرفته نمی‌شود." });
                if (why === null) return;
                await api.billing.refund(r.id, why); notify("بازگشت وجه انجام شد");
              } },
            ]} />
          ) },
        ]} />
      <InvoiceModal inv={view} onClose={() => setView(null)} />
      <Modal open={!!create} onClose={() => setCreate(null)} title="صدور صورتحساب دستی" icon="receipt"
        footer={<><AsyncButton onClick={async () => {
          if (!create) return;
          const a = +amountInput(create.amount);
          if (!create.desc.trim() || !a) throw new Error("شرح و مبلغ لازم است.");
          await api.billing.createInvoice({ userId: create.userId, due: nowFa(), items: [{ desc: create.desc.trim(), amount: a }] }, create.key); setCreate(null); notify("صورتحساب صادر شد", "receipt");
        }}>صدور</AsyncButton><button type="button" onClick={() => setCreate(null)} className={BTN_G + BTN_MD}>انصراف</button></>}>
        {create && <div className="space-y-4">
          <Field label="مشتری"><Select value={create.userId} label="مشتری" onChange={(v) => setCreate((s) => s && { ...s, userId: v })} options={db.users.filter((u) => u.role === "user").map((u) => ({ value: u.id, label: u.name + " (" + u.email + ")" }))} /></Field>
          <Field label="شرح"><input value={create.desc} onChange={(e) => setCreate((s) => s && { ...s, desc: e.target.value })} className={INPUT} /></Field>
          <Field label="مبلغ (تومان)" hint={create.amount ? toman(+amountInput(create.amount) || 0) : undefined}><input value={create.amount} inputMode="numeric" onChange={(e) => setCreate((s) => s && { ...s, amount: e.target.value })} dir="ltr" className={INPUT + " text-start tabular"} /></Field>
        </div>}
      </Modal>
    </div>
  );
}
