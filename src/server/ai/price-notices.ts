/* When a model's price changes (an OpenRouter sync, or a new dollar rate or markup), customers who used that model in
   the last 30 days get one notice listing what changed, so a bill is never a surprise. */
import "server-only";
import { and, gte, inArray, sql } from "drizzle-orm";
import { fa } from "@/lib/format";
import type { DB } from "../db/client";
import { aiModels, aiUsage } from "../db/schema";
import { notify } from "../util";

type Price = { name: string; inPrice: number; outPrice: number; unitPrice: number };
export type PriceSnap = Map<string, Price>;

export async function snapPrices(db: DB): Promise<PriceSnap> {
  const rows = await db.select({ id: aiModels.id, name: aiModels.name, inPrice: aiModels.inPrice, outPrice: aiModels.outPrice, unitPrice: aiModels.unitPrice }).from(aiModels);
  return new Map(rows.map(({ id, ...p }) => [id, p]));
}

const same = (a: Price, b: Price) => a.inPrice === b.inPrice && a.outPrice === b.outPrice && a.unitPrice === b.unitPrice;
/** the % change of the price that matters most for the model (output, else unit, else input); null when unknown */
export function priceShift(a: Price, b: Price) {
  const pick = (p: Price) => (p.outPrice || p.unitPrice || p.inPrice);
  const was = pick(a), now = pick(b);
  return was > 0 ? Math.round(((now - was) / was) * 100) : null;
}

/** compares with `before` and tells each recent user of a changed model; returns how many customers were told */
export async function priceChangeNotices(db: DB, before: PriceSnap) {
  const after = await snapPrices(db);
  const changed = new Map<string, { name: string; pct: number | null }>();
  for (const [id, now] of after) {
    const was = before.get(id);
    if (!was || same(was, now)) continue;
    changed.set(id, { name: now.name || id, pct: priceShift(was, now) });
  }
  if (!changed.size) return 0;
  const used = await db.selectDistinct({ userId: aiUsage.userId, model: aiUsage.model }).from(aiUsage)
    .where(and(inArray(aiUsage.model, [...changed.keys()]), gte(aiUsage.createdAt, sql`now() - interval '30 days'`)));
  const byUser = new Map<string, string[]>();
  for (const u of used) byUser.set(u.userId, [...(byUser.get(u.userId) ?? []), u.model]);
  for (const [userId, models] of byUser) {
    const parts = models.slice(0, 4).map((m) => { const c = changed.get(m)!; return c.name + (c.pct ? " (" + (c.pct > 0 ? "+" : "−") + fa(Math.abs(c.pct)) + "٪)" : ""); });
    const more = models.length > 4 ? " و " + fa(models.length - 4) + " مدل دیگر" : "";
    await notify(db, userId, "tag", "قیمت مدل‌هایی که در API هوش مصنوعی استفاده می‌کنید تغییر کرد: " + parts.join("، ") + more + ". قیمت جدید از همین حالا اعمال می‌شود؛ جزئیات در «API هوش مصنوعی › مدل‌ها و قیمت».");
  }
  return byUser.size;
}
