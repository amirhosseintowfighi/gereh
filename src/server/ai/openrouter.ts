/* The AI catalog kept in step with OpenRouter: every model OpenRouter offers that Gereh's endpoints can
   serve (chat, embeddings, images, speech, transcription, rerank) is imported, and prices follow
   OpenRouter's at the admin's dollar rate (default 310,000 Toman) plus an optional markup.

   - new models start active when they are priced (free and variable-price routers stay off),
   - known ones keep the admin's on/off switch and get fresh names, specs and prices,
   - models OpenRouter dropped are switched off,
   - older catalog ids (e.g. claude-opus-5.5) keep working as aliases of the OpenRouter model of the same
     name (anthropic/claude-opus-5.5) and take its price.
   Runs from the admin panel and every few hours from the worker (job ai.sync). The model list is public,
   so the sync needs no key; serving requests does (OPENROUTER_API_KEY). */
import "server-only";
import { priceChangeNotices, snapPrices } from "./price-notices";
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { isPriced } from "@/lib/ai";
import { DEFAULT_PRICING, OPENROUTER_API, orRow, priceFromUsd, usdToToman, type AiPricing, type OrModel } from "@/lib/openrouter";
import type { DB } from "../db/client";
import { aiModels, kv } from "../db/schema";

const KEY = "ai:pricing";

export type AiSyncReport = { at: string; total: number; added: number; updated: number; removed: number; aliases: number; skipped: number; error?: string;
  /** customers told that a model they use changed price */
  notified?: number };
export type AiConfig = AiPricing & {
  /** the worker refreshes the catalog every few hours */
  autoSync: boolean;
  lastSync?: AiSyncReport;
};
export const DEFAULT_AI_CONFIG: AiConfig = { ...DEFAULT_PRICING, autoSync: true };

const cache = new WeakMap<object, { at: number; v: AiConfig }>();
export async function aiConfig(db: DB): Promise<AiConfig> {
  const hit = cache.get(db);
  if (hit && Date.now() - hit.at < 30_000) return hit.v;
  const [row] = await db.select().from(kv).where(eq(kv.key, KEY));
  const v = { ...DEFAULT_AI_CONFIG, ...((row?.value as Partial<AiConfig>) ?? {}) };
  cache.set(db, { at: Date.now(), v });
  return v;
}
export async function saveAiConfig(db: DB, patch: Partial<AiConfig>): Promise<AiConfig> {
  const next = { ...(await aiConfig(db)), ...patch };
  await db.insert(kv).values({ key: KEY, value: next }).onConflictDoUpdate({ target: kv.key, set: { value: next } });
  cache.set(db, { at: Date.now(), v: next });
  return next;
}

/** Toman for an upstream charge in USD (usage.cost), at the current rate and markup */
export async function chargeOfUsd(db: DB, usd: number | undefined) {
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd <= 0) return 0;
  return usdToToman(usd, await aiConfig(db));
}

/** OpenRouter's full catalog (all output kinds); the list is public */
export async function fetchOpenRouterModels(): Promise<OrModel[]> {
  const res = await fetch(OPENROUTER_API + "/models?output_modalities=all", { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error("openrouter /models " + res.status);
  const j = (await res.json()) as { data?: OrModel[] };
  if (!Array.isArray(j.data) || !j.data.length) throw new Error("openrouter /models: empty list");
  return j.data;
}

/** what a sync would write, without the network: tests and the seed pass the list in */
export async function syncOpenRouter(db: DB, list?: OrModel[]): Promise<AiSyncReport> {
  const cfg = await aiConfig(db);
  const at = new Date();
  let models: OrModel[];
  try { models = list ?? (await fetchOpenRouterModels()); } catch (e) {
    const report: AiSyncReport = { at: at.toISOString(), total: 0, added: 0, updated: 0, removed: 0, aliases: 0, skipped: 0, error: (e as Error).message.slice(0, 200) };
    await saveAiConfig(db, { lastSync: report });
    throw e;
  }
  const before = await snapPrices(db);
  const rows = models.map((m) => orRow(m, cfg));
  const fresh = rows.filter((r): r is NonNullable<typeof r> => !!r);
  // one row per id (OpenRouter lists each once, but stay safe)
  const byId = new Map(fresh.map((r) => [r.id, r]));
  const have = new Map((await db.select().from(aiModels)).map((m) => [m.id, m]));
  let added = 0, updated = 0, aliases = 0;
  // the models the older catalog listed first stay first (their alias's position); the rest follow OpenRouter's order
  const lead = new Map<string, number>();
  for (const m of have.values()) if (m.source === "manual" && m.upstream && m.upstream !== m.id && !lead.has(m.upstream)) lead.set(m.upstream, m.position);
  const inserts: (typeof aiModels.$inferInsert)[] = [];
  let pos = 1000;
  for (const r of byId.values()) {
    pos++;
    const { sellable, ...v } = r;
    const cur = have.get(r.id);
    const fields = { position: lead.get(r.id) ?? pos, name: v.name, vendor: v.vendor, upstream: v.upstream, kind: v.kind, context: v.context || cur?.context || 0, vision: v.vision, tools: v.tools, description: v.description, usd: v.usd, inPrice: v.inPrice, outPrice: v.outPrice, unitPrice: v.unitPrice, costIn: v.costIn, costOut: v.costOut, source: "openrouter" as const, syncedAt: at };
    if (!cur) { inserts.push({ id: r.id, ...fields, active: sellable }); added++; continue; }
    // an admin's manual row with the same id becomes the OpenRouter one; its on/off switch is kept unless it can no longer be sold
    await db.update(aiModels).set({ ...fields, ...(sellable ? {} : { active: false }) }).where(eq(aiModels.id, r.id));
    updated++;
  }
  for (let i = 0; i < inserts.length; i += 200) await db.insert(aiModels).values(inserts.slice(i, i + 200)).onConflictDoNothing();

  // older ids → the OpenRouter model of the same name (claude-opus-5.5 → anthropic/claude-opus-5.5)
  const bySlug = new Map<string, NonNullable<(typeof fresh)[number]>>();
  for (const r of byId.values()) { const slug = r.id.split("/").slice(1).join("/"); if (slug && !bySlug.has(slug)) bySlug.set(slug, r); }
  let retired = 0;
  for (const m of have.values()) {
    if (m.source !== "manual" || byId.has(m.id)) continue;
    const direct = !m.upstream || m.upstream === m.id;
    const target = m.upstream && byId.has(m.upstream) ? byId.get(m.upstream)! : direct ? bySlug.get(m.id) : undefined;
    if (!target || target.kind !== m.kind) {
      // an older id whose model OpenRouter no longer lists cannot be served; one pointing at another provider's id is the admin's business
      const orphan = direct || have.get(m.upstream)?.source === "openrouter" || /^[\w.~-]+\/[\w.:@~-]+$/.test(m.upstream);
      if (orphan && m.active) { await db.update(aiModels).set({ active: false }).where(eq(aiModels.id, m.id)); retired++; }
      continue;
    }
    await db.update(aiModels).set({ upstream: target.id, usd: target.usd, inPrice: target.inPrice, outPrice: target.outPrice, unitPrice: target.unitPrice, costIn: target.costIn, costOut: target.costOut, context: target.context || m.context, vision: target.vision, tools: target.tools, syncedAt: at, ...(target.sellable ? {} : { active: false }) }).where(eq(aiModels.id, m.id));
    if (!lead.has(target.id)) { await db.update(aiModels).set({ position: m.position }).where(eq(aiModels.id, target.id)); lead.set(target.id, m.position); }
    aliases++;
  }

  // gone from OpenRouter: switched off (rows stay, so usage history keeps its names)
  const ids = [...byId.keys()];
  const gone = await db.update(aiModels).set({ active: false }).where(and(eq(aiModels.source, "openrouter"), eq(aiModels.active, true), ids.length ? notInArray(aiModels.id, ids) : undefined)).returning({ id: aiModels.id });
  const notified = await priceChangeNotices(db, before).catch((e) => { console.warn("[ai] price notices", e); return 0; });
  const report: AiSyncReport = { at: at.toISOString(), total: models.length, added, updated, removed: gone.length + retired, aliases, skipped: models.length - byId.size, notified };
  await saveAiConfig(db, { lastSync: report });
  return report;
}

/** a new rate or markup: every row with OpenRouter prices is repriced from its stored USD prices (no network) */
export async function repriceFromUsd(db: DB, p: AiPricing) {
  const before = await snapPrices(db);
  const rows = (await db.select({ id: aiModels.id, usd: aiModels.usd }).from(aiModels)).filter((r) => r.usd);
  for (const r of rows) await db.update(aiModels).set(priceFromUsd(r.usd!, p)).where(eq(aiModels.id, r.id));
  await priceChangeNotices(db, before).catch((e) => console.warn("[ai] price notices", e));
  return rows.length;
}

/** switches many models on or off at once (e.g. a whole vendor); a model with no price stays off */
export async function setModelsActive(db: DB, ids: string[], on: boolean) {
  if (!ids.length) return 0;
  const rows = await db.select().from(aiModels).where(inArray(aiModels.id, ids));
  const ok = on ? rows.filter((m) => isPriced(m.kind, m)) : rows;
  if (ok.length) await db.update(aiModels).set({ active: on }).where(inArray(aiModels.id, ok.map((m) => m.id)));
  return ok.length;
}
