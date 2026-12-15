/* AI API core: model catalog, keys, budgets and the metered request path.
   Billing per request: a reserve (estimated input + max output) is taken from the wallet before the
   upstream call; when the answer is complete the real cost (from the upstream's usage, or an estimate
   when it reports none) is settled and the rest refunded. Failed upstream calls cost nothing.
   Every few minutes charged requests are summed into one "usage" transaction per customer. */
import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { AI_KIND_LABEL, AI_KIND_PATH, AI_MODELS, costOf, estimateTokens, rulePrice, type AiKind } from "@/lib/ai";
import { fa } from "@/lib/format";
import type { DB, Tx } from "../db/client";
import { aiBodies, aiKeys, aiModels, aiProjects, aiSettings, aiUsage, platformAiUsage, teamMembers, transactions, users } from "../db/schema";
import { rid, sha256 } from "../util";
import { OptCall } from "./optimizer/call";
import { recordOptEvent } from "./optimizer/record";
import type { Feature } from "./optimizer/types";
import { genId, readChat, readSSE, readUsage, type ChatRequest, type ChatResult, type ChatUsage } from "./translate";
import { chargeOfUsd } from "./openrouter";
import { aiUpstream, routeHeaders } from "./upstream";

export const seedAiModels = (db: DB | Tx) =>
  db.insert(aiModels).values(AI_MODELS.map((m, i) => ({
    id: m.id, name: m.name, vendor: m.vendor, context: m.context, vision: !!m.vision, upstream: m.upstream ?? "",
    inPrice: rulePrice(m.ref[0]), outPrice: rulePrice(m.ref[1]), refIn: m.ref[0], refOut: m.ref[1], position: i,
  }))).onConflictDoNothing();

const ALNUM = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const token = (n: number) => [...randomBytes(n)].map((b) => ALNUM[b % ALNUM.length]).join("");

export type KeyInput = { name: string; models: string[]; dailyCap: number; monthlyCap: number; rpm: number; expiresDays: number; ips?: string[]; routing?: string; projectId?: string | null };
/** creates a key; the full key is returned once and only its hash is stored */
export async function createKey(db: DB | Tx, userId: string, k: KeyInput, createdBy: string | null = null) {
  const key = "gk-" + token(40), id = rid("AK");
  await db.insert(aiKeys).values({
    id, userId, name: k.name, hash: sha256(key), prefix: key.slice(0, 7) + "…" + key.slice(-4), models: k.models,
    dailyCap: k.dailyCap, monthlyCap: k.monthlyCap, rpm: k.rpm, expiresAt: k.expiresDays ? new Date(Date.now() + k.expiresDays * 86400_000) : null,
    ips: k.ips ?? [], routing: k.routing ?? "", projectId: k.projectId ?? null, createdBy,
  });
  return { id, key };
}

export async function authenticateKey(db: DB, raw: string) {
  if (!/^gk-[A-Za-z0-9]{40}$/.test(raw)) return null;
  const [row] = await db.select({ k: aiKeys, userStatus: users.status }).from(aiKeys).innerJoin(users, eq(users.id, aiKeys.userId)).where(eq(aiKeys.hash, sha256(raw)));
  return row ? { ...row.k, userStatus: row.userStatus } : null;
}
export type AuthedKey = NonNullable<Awaited<ReturnType<typeof authenticateKey>>>;

/** start of today / this month in Tehran time (UTC+3:30, no DST) */
export function tehranStarts(now = Date.now()) {
  const off = 3.5 * 3600_000, t = new Date(now + off);
  const day = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) - off;
  const month = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1) - off;
  return { day: new Date(day), month: new Date(month) };
}
/** a member's AI spend in this account since `since` (their keys and their panel use) */
export async function memberSpent(db: DB, ownerId: string, memberId: string, since: Date) {
  const [r] = await db.select({ s: sql<number>`coalesce(sum(${aiUsage.charged}), 0)::bigint` }).from(aiUsage).where(and(eq(aiUsage.userId, ownerId), eq(aiUsage.memberId, memberId), gte(aiUsage.createdAt, since)));
  return Number(r?.s ?? 0);
}
async function spent(db: DB, col: typeof aiUsage.keyId | typeof aiUsage.projectId, id: string, since: Date) {
  const [r] = await db.select({ s: sql<number>`coalesce(sum(${aiUsage.charged}), 0)::bigint` }).from(aiUsage).where(and(eq(col, id), gte(aiUsage.createdAt, since)));
  return Number(r?.s ?? 0);
}

export type AiError = { http: number; code: string; message: string };
export const aiErr = (http: number, code: string, message: string): AiError => ({ http, code, message });

export type ResolvedModel = typeof aiModels.$inferSelect;
const ONLINE = ":online";
/** a catalog model by public id; "<id>:online" resolves to <id> (same price) and keeps the suffix upstream */
export async function resolveModel(db: DB, id: string, allowed: string[], kind: AiKind = "chat"): Promise<ResolvedModel | AiError> {
  let [m] = await db.select().from(aiModels).where(eq(aiModels.id, id));
  let online = false;
  if (!m && id.endsWith(ONLINE) && kind === "chat") { [m] = await db.select().from(aiModels).where(eq(aiModels.id, id.slice(0, -ONLINE.length))); online = !!m; }
  if (!m || !m.active) return aiErr(404, "model_not_found", "مدل «" + id + "» وجود ندارد یا غیرفعال است. فهرست مدل‌ها: GET /v1/models");
  if (allowed.length && !allowed.includes(m.id) && !allowed.includes(id) && !(m.upstream && allowed.includes(m.upstream))) return aiErr(403, "model_not_allowed", "این کلید اجازه استفاده از مدل «" + id + "» را ندارد.");
  if (m.kind !== kind) return aiErr(400, "wrong_model_kind", "مدل «" + id + "» از نوع «" + AI_KIND_LABEL[m.kind] + "» است؛ مسیر آن " + AI_KIND_PATH[m.kind] + " است.");
  return online ? { ...m, id, upstream: (m.upstream || m.id) + ONLINE } : m;
}

export type Caller = { userId: string; keyId: string | null; dailyCap: number; monthlyCap: number; projectId?: string | null; routing?: string; logBodies?: boolean;
  /** a team member working in the account (their key or their panel session) and the owner's monthly limit for them */
  memberId?: string | null; memberLimit?: number;
  /** the platform pays (platformCaller): no wallet, no customer usage row; spend goes to platform_ai_usage */
  platform?: { purpose: string; ref: string } };
export type Format = "openai" | "responses" | "anthropic" | "gemini" | "panel" | "embeddings" | "images" | "speech" | "transcription" | "rerank" | "kb";

/** the caller for an API key: its caps, project, routing and the owner's body-logging choice */
export async function keyCaller(db: DB, key: AuthedKey): Promise<Caller> {
  const [s] = await db.select({ logBodies: aiSettings.logBodies }).from(aiSettings).where(eq(aiSettings.userId, key.userId));
  return { userId: key.userId, keyId: key.id, dailyCap: key.dailyCap, monthlyCap: key.monthlyCap, projectId: key.projectId, routing: key.routing, logBodies: !!s?.logBodies, ...(await memberOf(db, key.userId, key.createdBy)) };
}
/** a member still on the team, with their limit; a key made by someone who has left counts as the owner's */
async function memberOf(db: DB, ownerId: string, memberId: string | null | undefined) {
  if (!memberId || memberId === ownerId) return {};
  const [m] = await db.select({ limit: teamMembers.aiMonthlyLimit }).from(teamMembers).where(and(eq(teamMembers.ownerId, ownerId), eq(teamMembers.memberId, memberId)));
  return m ? { memberId, memberLimit: m.limit } : {};
}
/** the caller for the panel (web chat, playgrounds, knowledge base): wallet only */
export async function panelCaller(db: DB, userId: string, actorId?: string): Promise<Caller> {
  const [s] = await db.select({ logBodies: aiSettings.logBodies }).from(aiSettings).where(eq(aiSettings.userId, userId));
  return { userId, keyId: null, dailyCap: 0, monthlyCap: 0, logBodies: !!s?.logBodies, ...(await memberOf(db, userId, actorId)) };
}

/** AI the platform runs for itself (e.g. «پشتیبانی AI»): metered like any request, but nobody's wallet is touched.
    `dailyCap` (Toman per Tehran day, 0 = none) bounds the purpose's spend. */
export const platformCaller = (purpose: string, ref: string, dailyCap = 0): Caller => ({ userId: "", keyId: null, dailyCap, monthlyCap: 0, platform: { purpose, ref } });
/** Toman the platform spent on `purpose` since `since` */
export async function platformSpend(db: DB, purpose: string, since: Date) {
  const [r] = await db.select({ s: sql<number>`coalesce(sum(${platformAiUsage.cost}), 0)::bigint` }).from(platformAiUsage).where(and(eq(platformAiUsage.purpose, purpose), gte(platformAiUsage.createdAt, since)));
  return Number(r?.s ?? 0);
}

async function openPlatformMeter(db: DB, o: { caller: Caller; model: ResolvedModel; reserve: number; format: Format }): Promise<Meter | AiError> {
  const { purpose, ref } = o.caller.platform!;
  if (o.caller.dailyCap && (await platformSpend(db, purpose, tehranStarts().day)) + o.reserve > o.caller.dailyCap) return aiErr(402, "platform_budget_exceeded", "سقف هزینه روزانه هوش مصنوعی این بخش پر شده است.");
  const requestId = genId("req_");
  let settled = false;
  return {
    requestId, reserve: o.reserve,
    async close(status, r = {}) {
      if (settled) return 0;
      settled = true;
      const cost = status === "error" ? 0 : r.charged ?? 0;
      await db.insert(platformAiUsage).values({ id: requestId, purpose, ref: ref.slice(0, 80), model: o.model.id, status, inTokens: r.inTokens ?? 0, outTokens: r.outTokens ?? 0, estimated: !!r.estimated, cost, error: (r.error ?? "").slice(0, 300), sentTokens: r.usage?.prompt_tokens ?? 0, cachedTokens: r.usage?.cached_tokens ?? 0 });
      if (r.opt) await recordOptEvent(db, { requestId, status, format: o.format, model: o.model, call: r.opt, usage: r.usage, billedIn: r.inTokens ?? 0, outTokens: r.outTokens ?? 0, charged: cost, answer: typeof r.response === "string" ? r.response : undefined });
      return cost;
    },
  };
}

/** key caps and the project's monthly limit, against the spend so far plus this request's reserve */
async function checkBudgets(db: DB, caller: Caller, reserve: number): Promise<AiError | null> {
  const { day, month } = tehranStarts();
  if (caller.keyId && caller.dailyCap && (await spent(db, aiUsage.keyId, caller.keyId, day)) + reserve > caller.dailyCap) return aiErr(402, "key_budget_exceeded", "سقف هزینه روزانه این کلید پر شده است.");
  if (caller.keyId && caller.monthlyCap && (await spent(db, aiUsage.keyId, caller.keyId, month)) + reserve > caller.monthlyCap) return aiErr(402, "key_budget_exceeded", "سقف هزینه ماهانه این کلید پر شده است.");
  if (caller.projectId) {
    const [p] = await db.select().from(aiProjects).where(and(eq(aiProjects.id, caller.projectId), eq(aiProjects.userId, caller.userId)));
    if (p?.monthlyLimit && (await spent(db, aiUsage.projectId, p.id, month)) + reserve > p.monthlyLimit) return aiErr(402, "project_budget_exceeded", "سقف هزینه ماهانه پروژه «" + p.name + "» پر شده است.");
  }
  if (caller.memberId && caller.memberLimit && (await memberSpent(db, caller.userId, caller.memberId, month)) + reserve > caller.memberLimit)
    return aiErr(402, "member_budget_exceeded", "سقف هزینه ماهانه هوش مصنوعی که صاحب حساب برای شما گذاشته پر شده است.");
  return null;
}

export type Close = { inTokens?: number; outTokens?: number; units?: number; charged?: number; estimated?: boolean; error?: string; finish?: string; request?: unknown; response?: unknown;
  /** the upstream's usage as reported (cached tokens, provider cost); inTokens is what was billed */
  usage?: ChatUsage | null;
  /** the optimizer call: its report goes to ai_opt_events with Gereh's actual cost */
  opt?: OptCall };
export type Meter = {
  requestId: string; reserve: number;
  /** settles once: refund of the reserve on error, otherwise the real cost (capped at what the wallet holds), then the log row */
  close(status: "success" | "error" | "cancelled", r?: Close): Promise<number>;
};

const TOKEN_FORMATS = new Set<Format>(["openai", "responses", "anthropic", "gemini", "panel"]);

/** budgets and the wallet reserve for one request; the caller must close() the meter */
export async function openMeter(db: DB, o: { caller: Caller; model: ResolvedModel; format: Format; stream?: boolean; reserve: number }): Promise<Meter | AiError> {
  const { caller, model, reserve } = o;
  if (caller.platform) return openPlatformMeter(db, o);
  const requestId = genId("req_"), t0 = Date.now();
  const log = (status: typeof aiUsage.$inferInsert.status, r: Close) =>
    db.insert(aiUsage).values({
      id: requestId, userId: caller.userId, keyId: caller.keyId, projectId: caller.projectId ?? null, memberId: caller.memberId ?? null, model: model.id, format: o.format, stream: !!o.stream, status,
      inTokens: r.inTokens ?? 0, outTokens: r.outTokens ?? 0, units: r.units ?? 0, estimated: !!r.estimated, charged: r.charged ?? 0, billed: !r.charged,
      latencyMs: Date.now() - t0, error: (r.error ?? "").slice(0, 300), finish: (r.finish ?? "").slice(0, 40),
      sentTokens: r.usage?.prompt_tokens ?? 0, cachedTokens: r.usage?.cached_tokens ?? 0,
    });
  const budget = await checkBudgets(db, caller, reserve);
  if (budget) return budget;
  const [held] = await db.update(users).set({ balance: sql`${users.balance} - ${reserve}` }).where(and(eq(users.id, caller.userId), sql`${users.balance} >= ${reserve}`)).returning({ balance: users.balance });
  if (!held) {
    await log("denied", { error: "insufficient_balance" });
    return aiErr(402, "insufficient_balance", "موجودی کیف پول کافی نیست. برای این درخواست حدود " + fa(reserve) + " تومان لازم است" + (TOKEN_FORMATS.has(o.format) ? " (کاهش max_tokens هزینه رزرو را کم می‌کند)." : "."));
  }
  let settled = false;
  return {
    requestId, reserve,
    async close(status, r = {}) {
      if (settled) return 0;
      settled = true;
      if (status === "error") {
        await db.update(users).set({ balance: sql`${users.balance} + ${reserve}` }).where(eq(users.id, caller.userId));
        await log("error", { ...r, charged: 0 });
        return 0;
      }
      let charged = r.charged ?? 0;
      if (charged <= reserve) await db.update(users).set({ balance: sql`${users.balance} + ${reserve - charged}` }).where(eq(users.id, caller.userId));
      else {
        const extra = charged - reserve;
        const [ok] = await db.update(users).set({ balance: sql`${users.balance} - ${extra}` }).where(and(eq(users.id, caller.userId), sql`${users.balance} >= ${extra}`)).returning({ b: users.balance });
        if (!ok) charged = reserve; // the gateway absorbs the overrun rather than overdrawing the wallet
      }
      await log(status, { ...r, charged });
      if (r.opt) await recordOptEvent(db, { requestId, status, format: o.format, model, call: r.opt, usage: r.usage, billedIn: r.inTokens ?? 0, outTokens: r.outTokens ?? 0, charged, answer: typeof r.response === "string" ? r.response : undefined });
      if (caller.logBodies && (r.request !== undefined || r.response !== undefined)) {
        const clip = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v ?? "")).slice(0, 64_000);
        await db.insert(aiBodies).values({ id: requestId, userId: caller.userId, request: clip(r.request), response: clip(r.response) }).onConflictDoNothing();
      }
      if (caller.keyId) await db.update(aiKeys).set({ lastUsedAt: new Date() }).where(eq(aiKeys.id, caller.keyId));
      return charged;
    },
  };
}

/** what a format needs to render the answer (JSON or a stream transformer) */
export type Renderer = {
  json(r: ChatResult, model: string): unknown;
  stream(): { push(chunk: Record<string, unknown>): string; end(): string; result(): ChatResult };
};

type Ctx = { db: DB; caller: Caller; model: ResolvedModel; format: Format; chat: ChatRequest; render: Renderer;
  /** whose request this is (optimizer policy); default: "api" for a key, "playground" for the panel */
  feature?: Feature };
export type RunResult = { kind: "json"; body: unknown; requestId: string; charged: number } | { kind: "stream"; stream: ReadableStream<Uint8Array>; requestId: string } | { kind: "error"; error: AiError };

const inputChars = (chat: ChatRequest) => JSON.stringify(chat.messages).length + (chat.tools ? JSON.stringify(chat.tools).length : 0);

/** one model request, end to end */
export async function runChat(c: Ctx): Promise<RunResult> {
  const { db, caller, model } = c;
  const inEst = estimateTokens(inputChars(c.chat));
  const outMax = Math.min(typeof c.chat.max_tokens === "number" && c.chat.max_tokens > 0 ? c.chat.max_tokens : 8192, 64_000);
  const meter = await openMeter(db, { caller, model, format: c.format, stream: !!c.chat.stream, reserve: costOf(inEst, outMax, model) });
  if ("http" in meter) return { kind: "error", error: meter };
  const requestId = meter.requestId;
  // the admin decides whether customers' requests are optimized (policy.ts); either way the customer is billed on, and
  // shown, the size of the request they sent — the optimization is invisible to them
  const opt = new OptCall(c.feature ?? (caller.keyId ? "api" : "playground"));
  const settle = async (status: "success" | "error" | "cancelled", r: ChatResult | null, outChars: number, error = "") => {
    if (status === "error") return meter.close("error", { error });
    const estimated = !r?.usage;
    const inT = opt.billedIn(r?.usage, inEst), outT = r?.usage?.completion_tokens ?? estimateTokens(outChars);
    // the list price on the request as sent, or what the provider actually charged (usage.cost: long-context
    // tiers, web search, server tools), whichever is more
    const charged = Math.max(costOf(inT, outT, model), await chargeOfUsd(db, r?.usage?.cost));
    return meter.close(status, {
      inTokens: inT, outTokens: outT, charged, estimated, error, usage: r?.usage ?? null, opt,
      finish: r ? (r.toolCalls.length ? "tool_calls" : r.finish) : "",
      request: c.chat.messages, response: r ? r.text + (r.toolCalls.length ? "\n" + JSON.stringify(r.toolCalls) : "") : "",
    });
  };

  /** usage as the customer sees it: the billed (original) input size, never the optimized one or cache details */
  const shownUsage = (u: ChatResult["usage"]): ChatResult["usage"] => {
    if (!u) return u;
    const prompt = opt.billedIn(u, inEst);
    return { prompt_tokens: prompt, completion_tokens: u.completion_tokens };
  };

  const upstreamReq: ChatRequest = { ...scrubBody(c.chat), model: model.upstream || model.id, ...(c.chat.stream ? { stream_options: { include_usage: true } } : {}) } as ChatRequest;
  const abort = new AbortController();
  let res: Response;
  try {
    res = await aiUpstream().chat(upstreamReq, abort.signal, routeHeaders(caller.routing), opt);
  } catch (e) {
    await settle("error", null, 0, (e as Error).message);
    return { kind: "error", error: aiErr(502, "upstream_unavailable", "سرویس‌دهنده مدل در دسترس نیست؛ مبلغی کسر نشد. چند لحظه بعد دوباره تلاش کنید.") };
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    await settle("error", null, 0, "upstream " + res.status + " " + detail);
    return { kind: "error", error: upstreamError(res.status, detail) };
  }

  if (!c.chat.stream) {
    const j = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!j || !Array.isArray(j.choices)) { await settle("error", null, 0, "bad upstream body"); return { kind: "error", error: aiErr(502, "upstream_error", "پاسخ نامعتبر از سرویس‌دهنده؛ مبلغی کسر نشد.") }; }
    const r = readChat(j);
    const charged = await settle("success", r, r.text.length + r.toolCalls.reduce((n, t) => n + t.function.arguments.length, 0));
    return { kind: "json", body: c.render.json({ ...r, usage: shownUsage(r.usage) }, model.id), requestId, charged };
  }

  const tx = c.render.stream(), enc = new TextEncoder();
  // the customer's stream carries the usage they are billed on; the meter keeps the upstream's real usage
  let realUsage: ChatResult["usage"] = null;
  const result = (): ChatResult => { const r = tx.result(); return { ...r, usage: realUsage ?? r.usage }; };
  const outChars = () => { const r = tx.result(); return r.text.length + r.toolCalls.reduce((n, t) => n + t.function.arguments.length, 0); };
  const body = res.body!;
  const stream = new ReadableStream<Uint8Array>({
    async start(ctrl) {
      try {
        for await (const chunk of readSSE(body)) {
          const u = chunk.usage ? readUsage(chunk.usage) : null;
          if (u) realUsage = u;
          const shown = shownUsage(u);
          const s = tx.push(shown ? { ...chunk, usage: { ...shown, total_tokens: shown.prompt_tokens + shown.completion_tokens } } : chunk);
          if (s) ctrl.enqueue(enc.encode(s));
        }
        ctrl.enqueue(enc.encode(tx.end()));
        await settle("success", result(), outChars());
        ctrl.close();
      } catch (e) {
        // the customer went away, or the upstream broke mid-answer: bill what was produced
        const r = result();
        await settle(r.text || r.toolCalls.length ? "cancelled" : "error", r, outChars(), (e as Error).message);
        try { ctrl.close(); } catch { /* already closed */ }
      }
    },
    async cancel() { abort.abort(); const r = result(); await settle(r.text || r.toolCalls.length ? "cancelled" : "error", r, outChars(), "client cancelled"); },
  });
  return { kind: "stream", stream, requestId };
}

/** fields that would let a request reach a model other than the one it is billed for (OpenRouter's
    fallback list, router presets) never go upstream */
export function scrubBody<T extends Record<string, unknown>>(b: T): T {
  const { models: _m, route: _r, preset: _p, ...rest } = b as Record<string, unknown>;
  return rest as T;
}

/** customer-facing error for a failed upstream call (nothing was charged) */
export function upstreamError(status: number, detail: string): AiError {
  if (status === 400) return aiErr(400, "invalid_request", "درخواست توسط مدل پذیرفته نشد: " + (extractMessage(detail) || "پارامترها را بررسی کنید."));
  if (status === 429) return aiErr(429, "upstream_rate_limited", "ظرفیت مدل لحظه‌ای پر است؛ چند ثانیه بعد دوباره تلاش کنید. مبلغی کسر نشد.");
  return aiErr(502, "upstream_error", "سرویس‌دهنده مدل خطا داد (" + status + ")؛ مبلغی کسر نشد.");
}

function extractMessage(s: string) {
  try { const j = JSON.parse(s) as { error?: { message?: string } | string; message?: string }; return typeof j.error === "string" ? j.error : j.error?.message ?? j.message ?? ""; } catch { return ""; }
}

/** usage rows → one wallet transaction per customer (balances were already debited per request) */
export async function settleAi(db: DB) {
  const rows = await db.select({ userId: aiUsage.userId, total: sql<number>`sum(${aiUsage.charged})::bigint`, n: sql<number>`count(*)::int`, ids: sql<string[]>`array_agg(${aiUsage.id})` })
    .from(aiUsage).where(eq(aiUsage.billed, false)).groupBy(aiUsage.userId);
  for (const r of rows) {
    await db.transaction(async (tx) => {
      await tx.update(aiUsage).set({ billed: true }).where(inArray(aiUsage.id, r.ids));
      if (Number(r.total) > 0) await tx.insert(transactions).values({ id: rid("TX"), userId: r.userId, type: "usage", amount: -Number(r.total), method: "کیف پول", desc: "API هوش مصنوعی: " + fa(r.n) + " درخواست" });
    });
  }
}

/** adds models the upstream offers that the catalog lacks (inactive until an admin prices them) */
export async function syncUpstreamModels(db: DB) {
  const list = await aiUpstream().models();
  const have = new Set((await db.select({ id: aiModels.id, up: aiModels.upstream }).from(aiModels)).flatMap((m) => [m.id, m.up]));
  const fresh = list.filter((m) => !have.has(m.id));
  if (fresh.length) await db.insert(aiModels).values(fresh.map((m, i) => ({ id: m.id, name: m.id, vendor: guessVendor(m.id), kind: guessKind(m.id), inPrice: 0, outPrice: 0, active: false, position: 1000 + i }))).onConflictDoNothing();
  return { total: list.length, added: fresh.length };
}
const guessVendor = (id: string) => /claude/i.test(id) ? "anthropic" : /gpt|^o\d|openai/i.test(id) ? "openai" : /gemini|gemma/i.test(id) ? "google" : /deepseek/i.test(id) ? "deepseek" : /qwen/i.test(id) ? "qwen" : /glm/i.test(id) ? "zai" : /grok/i.test(id) ? "xai" : /kimi|moonshot/i.test(id) ? "moonshot" : "other";
const guessKind = (id: string): AiKind => /embed/i.test(id) ? "embedding" : /rerank/i.test(id) ? "rerank" : /tts|speech/i.test(id) ? "tts" : /transcri|stt/i.test(id) ? "stt" : /image/i.test(id) ? "image" : "chat";
