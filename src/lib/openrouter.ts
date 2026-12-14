/* OpenRouter (https://openrouter.ai), the provider behind Gereh's AI API: its model catalog mapped onto
   ai_models rows, and its USD prices turned into Toman. Pure functions: the sync (src/server/ai/openrouter.ts),
   the admin panel and the tests share them.

   Prices: OpenRouter's list price in USD × the dollar rate (default 310,000 Toman) × (1 + markup %).
   Units as ai_models stores them (AI_KIND_PRICE): chat and embedding per 1M tokens, tts per 1M characters,
   stt per minute, image per image, rerank per 1000 searches. Requests whose response reports the actual
   cost (usage.cost) are billed from it instead, so long-context tiers, web search and reasoning are covered. */
import type { AiKind } from "./ai";

export const OPENROUTER_API = "https://openrouter.ai/api/v1";
/** Toman per USD unless the admin sets another rate */
export const AI_USD_RATE = 310_000;

export type AiPricing = {
  /** Toman per USD */
  usdRate: number;
  /** percent added on top of OpenRouter's price (0 = exactly OpenRouter's price) */
  markup: number;
};
export const DEFAULT_PRICING: AiPricing = { usdRate: AI_USD_RATE, markup: 0 };

/** a model as GET /api/v1/models?output_modalities=all returns it (only the fields Gereh reads) */
export type OrModel = {
  id: string;
  name?: string;
  description?: string;
  context_length?: number | null;
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
  pricing?: Record<string, unknown>;
  endpoints?: string[];
  supported_parameters?: string[];
  top_provider?: { context_length?: number | null } | null;
};

/** OpenRouter's prices in USD, in Gereh's units: in/out per token (tts: in per character), unit per image,
    per minute (stt) or per 1000 searches (rerank) */
export type OrUsd = { in: number; out: number; unit: number; free?: boolean; variable?: boolean };

const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const has = (xs: string[] | undefined, x: string) => !!xs?.includes(x);

/** which Gereh endpoint serves the model; null = not served (video, decisions…) */
export function orKind(m: OrModel): AiKind | null {
  const out = m.architecture?.output_modalities ?? ["text"];
  const ep = m.endpoints;
  if (ep ? ep.includes("/api/v1/chat/completions") : out.includes("text")) return "chat";
  if (out.includes("embeddings")) return "embedding";
  if (out.includes("speech")) return "tts";
  if (out.includes("transcription")) return "stt";
  if (out.includes("rerank")) return "rerank";
  if (out.includes("image")) return "image";
  return null;
}

/* rough sizes for models priced per token where Gereh prices per unit; the bill uses usage.cost when reported */
const IMAGE_TOKENS = 4096;          // output tokens of one ~1024² image
const RERANK_TOKENS = 20_000;       // tokens of one search (query + ~100 short documents)
const TTS_CHARS_PER_SECOND = 15;    // speech priced per generated second
const STT_TOKENS_PER_MINUTE = 150;  // text tokens out per minute of speech

export function orUsd(m: OrModel, kind: AiKind): OrUsd {
  const p = m.pricing ?? {};
  const prompt = num(p.prompt), completion = num(p.completion);
  const variable = Object.values(p).some((v) => num(v) < 0);
  const base: OrUsd = { in: 0, out: 0, unit: 0 };
  if (variable) return { ...base, variable: true };
  switch (kind) {
    case "chat": return { ...base, in: prompt, out: completion, ...(prompt === 0 && completion === 0 ? { free: true } : {}) };
    case "embedding": return { ...base, in: prompt, ...(prompt === 0 ? { free: true } : {}) };
    case "tts": { const perChar = prompt > 0 ? prompt : completion / TTS_CHARS_PER_SECOND; return { ...base, in: perChar, ...(perChar === 0 ? { free: true } : {}) }; }
    case "stt": { const unit = prompt * 60 + completion * STT_TOKENS_PER_MINUTE; return { ...base, unit, ...(unit === 0 ? { free: true } : {}) }; }
    case "image": { const unit = num(p.image) > 0 ? num(p.image) : num(p.image_output) * IMAGE_TOKENS + completion * 100; return { ...base, unit, ...(unit === 0 ? { free: true } : {}) }; }
    case "rerank": { const unit = (num(p.request) > 0 ? num(p.request) : prompt * RERANK_TOKENS) * 1000; return { ...base, unit, ...(unit === 0 ? { free: true } : {}) }; }
  }
}

/** USD → Toman, rounded up to a whole Toman; markup off gives Gereh's own cost */
export const usdToToman = (usd: number, p: AiPricing, markup = true) => (usd > 0 ? Math.max(1, Math.ceil(usd * p.usdRate * (markup ? 1 + p.markup / 100 : 1) - 1e-9)) : 0);
const perMillion = (usdPerUnit: number, p: AiPricing, markup = true) => usdToToman(usdPerUnit * 1_000_000, p, markup);

/** the Toman columns of an ai_models row from its USD prices */
export function priceFromUsd(u: OrUsd, p: AiPricing) {
  return {
    inPrice: perMillion(u.in, p), outPrice: perMillion(u.out, p), unitPrice: usdToToman(u.unit, p),
    costIn: perMillion(u.in, p, false), costOut: perMillion(u.out, p, false),
  };
}

/** "OpenAI: GPT-6.3 Astra" → "GPT-6.3 Astra" */
export const orName = (m: OrModel) => (m.name || m.id).replace(/^[^:]{1,40}:\s+/, "").slice(0, 80);
/** "~anthropic/claude-latest" → "anthropic" */
export const orVendor = (id: string) => id.split("/")[0].replace(/^~/, "").slice(0, 30) || "other";
/** a catalog id customers can send: OpenRouter's own id */
export const OR_ID_RE = /^[\w.:/@~-]{2,100}$/;

export type OrRow = {
  id: string; name: string; vendor: string; upstream: string; kind: AiKind; context: number; vision: boolean; tools: boolean;
  description: string; usd: OrUsd; inPrice: number; outPrice: number; unitPrice: number; costIn: number; costOut: number;
  /** whether a newly imported row starts switched on: priced, not free, not a router with variable prices */
  sellable: boolean;
};

export function orRow(m: OrModel, p: AiPricing): OrRow | null {
  // :batch variants are served only by OpenRouter's asynchronous batch API
  if (typeof m.id !== "string" || !OR_ID_RE.test(m.id) || m.id.endsWith(":batch")) return null;
  const kind = orKind(m);
  if (!kind) return null;
  const usd = orUsd(m, kind);
  const price = priceFromUsd(usd, p);
  const priced = kind === "chat" ? price.inPrice > 0 && price.outPrice > 0 : kind === "embedding" || kind === "tts" ? price.inPrice > 0 : price.unitPrice > 0;
  return {
    id: m.id, name: orName(m), vendor: orVendor(m.id), upstream: m.id, kind,
    context: Math.max(0, Math.round(num(m.context_length) || num(m.top_provider?.context_length))),
    vision: has(m.architecture?.input_modalities, "image"),
    tools: m.supported_parameters ? m.supported_parameters.includes("tools") : kind === "chat",
    description: (m.description ?? "").replace(/\s+/g, " ").trim().slice(0, 400),
    usd, ...price, sellable: priced && !usd.free && !usd.variable,
  };
}

/** older catalog ids that now point at an OpenRouter model listed under its own id (claude-opus-5.5 →
    anthropic/claude-opus-5.5) keep working but are not listed twice */
export function withoutAliases<T extends { id: string; upstream: string; active: boolean }>(rows: T[]): T[] {
  const live = new Set(rows.filter((m) => m.active).map((m) => m.id));
  return rows.filter((m) => !(m.upstream && m.upstream !== m.id && live.has(m.upstream)));
}
