"use client";
/* Lists the server searches and pages (src/server/admin-lists.ts), and the customer picker built on them. */
import { useCallback, useEffect, useState } from "react";
import { INPUT } from "@/lib/cls";
import { adminDetailApi } from "@/lib/admin-detail-api";
import { useDB, type User } from "@/lib/store";
import { Select, type TableQuery } from "../ui-client";

/** loads when `key` changes and again after every refresh of the shared state (each staff action ends with one) */
export function useLive<T>(key: string, load: () => Promise<T>) {
  const db = useDB();
  const [state, setState] = useState<{ data: T | null; error: string }>({ data: null, error: "" });
  useEffect(() => {
    let live = true;
    load().then((data) => { if (live) setState({ data, error: "" }); }, (e: Error) => { if (live) setState((s) => ({ ...s, error: e.message })); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, db]);
  return state;
}

/** rows and the `server` prop for a DataTable whose search, filters, sorting and pages run on the server */
export function useServerTable<T>(pageSize: number, load: (q: TableQuery) => Promise<{ total: number; rows: T[] }>) {
  const [query, setQuery] = useState<TableQuery>({ q: "", offset: 0, limit: pageSize });
  const key = JSON.stringify(query);
  const { data, error } = useLive(key, () => load(query));
  const onQuery = useCallback((n: TableQuery) => setQuery((o) => (JSON.stringify(o) === JSON.stringify(n) ? o : n)), []);
  return { rows: data?.rows ?? [], server: { total: data?.total ?? 0, loading: !data && !error, error, onQuery } };
}

/** a customer picked from the first matches of a search, so the page never loads every customer */
export function CustomerSelect({ value, onChange, text = (u) => u.name + " (" + u.email + ")" }: { value: string; onChange: (id: string) => void; text?: (u: User) => string }) {
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { const id = setTimeout(() => setQ(typed.trim()), 250); return () => clearTimeout(id); }, [typed]);
  const { data, error } = useLive(q + "|" + value, () => adminDetailApi.customerOptions({ ...(q ? { q } : {}), ...(value ? { id: value } : {}) }));
  return (
    <div className="space-y-2">
      <input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="جست‌وجوی مشتری" aria-label="جست‌وجوی مشتری" className={INPUT} />
      <Select label="مشتری" value={value} onChange={onChange} options={[{ value: "", label: !data && !error ? "در حال بارگذاری…" : data?.length === 0 ? "مشتری‌ای پیدا نشد" : "انتخاب کنید" }, ...(data ?? []).map((u) => ({ value: u.id, label: text(u) }))]} />
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </div>
  );
}
