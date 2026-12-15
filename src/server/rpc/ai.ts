import "server-only";
import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import { AI_DISCOUNT, AI_KINDS, isPriced, rulePrice } from "@/lib/ai";
import { OR_ID_RE } from "@/lib/openrouter";
import { aiConfig, repriceFromUsd, saveAiConfig, setModelsActive, syncOpenRouter } from "../ai/openrouter";
import { onOpenRouter, upstreamBase, upstreamKey } from "../ai/provider";
import { createKey, resolveModel, runChat, syncUpstreamModels } from "../ai/service";
import { OptCall } from "../ai/optimizer/call";
import { aiUpstream } from "../ai/upstream";
import { actor, method, needStaff, needUser } from "../ctx";
import { aiKeys, aiModels, aiProjects } from "../db/schema";
import { fail, logActivity, logAudit } from "../util";

const modelId = z.string().trim().regex(OR_ID_RE);
const keyFields = z.object({
  name: z.string().trim().min(2).max(40),
  models: z.array(modelId).max(100),
  dailyCap: z.number().int().min(0).max(1_000_000_000),
  monthlyCap: z.number().int().min(0).max(10_000_000_000),
  rpm: z.number().int().min(1).max(600),
  expiresDays: z.number().int().min(0).max(365),
  /** exact IPv4/IPv6 or IPv4 CIDR */
  ips: z.array(z.string().trim().regex(/^(\d{1,3}(\.\d{1,3}){3}(\/([0-9]|[12]\d|3[0-2]))?|[0-9a-fA-F:]{2,39})$/, "IP یا بازه CIDR نامعتبر است.")).max(20).optional(),
  routing: z.enum(["", "price", "throughput", "latency"]).optional(),
  projectId: z.string().max(40).nullable().optional(),
  /** opt in to content optimization of this key's requests (default off: prompt caching only) */
});

async function checkProject(ctx: Parameters<typeof needUser>[0], uid: string, projectId: string | null | undefined) {
  if (!projectId) return;
  const [p] = await ctx.db.select({ id: aiProjects.id }).from(aiProjects).where(and(eq(aiProjects.id, projectId), eq(aiProjects.userId, uid)));
  if (!p) fail("پروژه پیدا نشد.", 404);
}

async function ownKey(ctx: Parameters<typeof needUser>[0], id: string) {
  const a = needUser(ctx);
  const [k] = await ctx.db.select().from(aiKeys).where(and(eq(aiKeys.id, id), eq(aiKeys.userId, a.uid)));
  if (!k) fail("کلید پیدا نشد.", 404);
  return { a, k: k! };
}

export const aiMethods = {
  /** returns the full key once; only its hash is kept */
  "ai.createKey": method(z.tuple([keyFields]), async (ctx, [k]) => {
    const a = needUser(ctx);
    const [{ n }] = await ctx.db.select({ n: count() }).from(aiKeys).where(and(eq(aiKeys.userId, a.uid), eq(aiKeys.status, "active")));
    if (n >= 20) fail("حداکثر ۲۰ کلید فعال؛ کلیدهای بی‌استفاده را باطل کنید.");
    await checkProject(ctx, a.uid, k.projectId);
    const r = await createKey(ctx.db, a.uid, k, a.uid !== a.user.id ? a.user.id : null);
    await logActivity(ctx.db, a.uid, "key-round", "ساخت کلید API هوش مصنوعی «" + k.name + "»", ctx.ip);
    return r.key;
  }),

  /** expiresDays, when sent, restarts the expiry from today (0 = never expires) */
  "ai.updateKey": method(z.tuple([z.string().max(40), keyFields.partial()]), async (ctx, [id, patch]) => {
    const { a, k } = await ownKey(ctx, id);
    if (k.status === "revoked") fail("کلید باطل‌شده قابل ویرایش نیست.");
    await checkProject(ctx, a.uid, patch.projectId);
    const { expiresDays, ...rest } = patch;
    await ctx.db.update(aiKeys).set({ ...rest, ...(expiresDays !== undefined ? { expiresAt: expiresDays ? new Date(Date.now() + expiresDays * 86400_000) : null } : {}) }).where(eq(aiKeys.id, id));
  }),

  /** pause or resume a key without revoking it */
  "ai.setKeyEnabled": method(z.tuple([z.string().max(40), z.boolean()]), async (ctx, [id, on]) => {
    const { a, k } = await ownKey(ctx, id);
    if (k.status === "revoked") fail("کلید باطل‌شده قابل فعال‌سازی نیست.");
    await ctx.db.update(aiKeys).set({ status: on ? "active" : "disabled" }).where(eq(aiKeys.id, id));
    await logActivity(ctx.db, a.uid, "key-round", (on ? "فعال‌سازی" : "غیرفعال‌سازی") + " کلید API هوش مصنوعی «" + k.name + "»", ctx.ip);
  }),

  "ai.revokeKey": method(z.tuple([z.string().max(40)]), async (ctx, [id]) => {
    const { a, k } = await ownKey(ctx, id);
    await ctx.db.update(aiKeys).set({ status: "revoked" }).where(eq(aiKeys.id, id));
    await logActivity(ctx.db, a.uid, "key-round", "ابطال کلید API هوش مصنوعی «" + k.name + "»", ctx.ip);
  }),

  /** the panel playground: same metered path as the API (billed from the wallet) */
  "ai.playground": method(z.tuple([modelId, z.array(z.object({ role: z.enum(["system", "user", "assistant"]), content: z.string().max(20_000) })).min(1).max(40), z.number().int().min(16).max(4096)]), async (ctx, [model, messages, maxTokens]) => {
    const a = needUser(ctx);
    const m = await resolveModel(ctx.db, model, []);
    if ("http" in m) fail(m.message, m.http);
    const res = await runChat({
      db: ctx.db, caller: { userId: a.uid, keyId: null, dailyCap: 0, monthlyCap: 0 }, model: m as Exclude<typeof m, { http: number }>, format: "panel",
      chat: { model, messages, max_tokens: maxTokens }, render: { json: (r) => r, stream: () => { throw new Error("no stream"); } },
    });
    if (res.kind === "error") fail(res.error.message, res.error.http);
    const r = res as Extract<typeof res, { kind: "json" }>;
    const out = r.body as { text: string; usage: { prompt_tokens: number; completion_tokens: number } | null };
    return { text: out.text, charged: r.charged, inTokens: out.usage?.prompt_tokens ?? 0, outTokens: out.usage?.completion_tokens ?? 0 };
  }),

  /* ---------- staff ---------- */
  "ai.adminModel": method(z.tuple([modelId, z.object({
    name: z.string().trim().min(2).max(60).optional(), vendor: z.string().trim().min(2).max(30).optional(), upstream: z.string().trim().max(120).regex(/^[\w.:/@-]*$/).optional(),
    inPrice: z.number().int().min(0).max(1_000_000_000).optional(), outPrice: z.number().int().min(0).max(1_000_000_000).optional(),
    refIn: z.number().int().min(0).max(1_000_000_000).optional(), refOut: z.number().int().min(0).max(1_000_000_000).optional(),
    context: z.number().int().min(1024).max(10_000_000).optional(), active: z.boolean().optional(),
    kind: z.enum(AI_KINDS as [string, ...string[]]).optional(), unitPrice: z.number().int().min(0).max(1_000_000_000).optional(), vision: z.boolean().optional(),
    /** Gereh's own upstream cost (Toman per 1M), for the optimizer's margin analytics */
    costIn: z.number().int().min(0).max(1_000_000_000).optional(), costOut: z.number().int().min(0).max(1_000_000_000).optional(),
  })]), async (ctx, [id, patch]) => {
    needStaff(ctx, "ai");
    const [m] = await ctx.db.select().from(aiModels).where(eq(aiModels.id, id));
    if (!m) fail("مدل پیدا نشد.", 404);
    const next = { ...m!, ...patch } as typeof m & { kind: (typeof AI_KINDS)[number] };
    if (next.active && !isPriced(next.kind, next)) fail("پیش از فعال‌سازی، قیمت مدل را تعیین کنید.");
    await ctx.db.update(aiModels).set(patch as Partial<typeof aiModels.$inferInsert>).where(eq(aiModels.id, id));
    await logAudit(ctx.db, actor(ctx), "ویرایش مدل هوش مصنوعی", id + " " + JSON.stringify(patch), ctx.ip);
  }),

  "ai.adminAddModel": method(z.tuple([z.object({ id: modelId, name: z.string().trim().min(2).max(60), vendor: z.string().trim().min(2).max(30), upstream: z.string().trim().max(120).regex(/^[\w.:/@-]*$/), inPrice: z.number().int().min(0).max(1_000_000_000), outPrice: z.number().int().min(0).max(1_000_000_000), context: z.number().int().min(1024).max(10_000_000), kind: z.enum(AI_KINDS as [string, ...string[]]).default("chat"), unitPrice: z.number().int().min(0).max(1_000_000_000).default(0) })]), async (ctx, [m]) => {
    needStaff(ctx, "ai");
    if (!isPriced(m.kind as (typeof AI_KINDS)[number], m)) fail("قیمت متناسب با نوع مدل را وارد کنید.");
    const r = await ctx.db.insert(aiModels).values({ ...m, kind: m.kind as (typeof AI_KINDS)[number], active: false, position: 900 }).onConflictDoNothing().returning({ id: aiModels.id });
    if (!r.length) fail("مدلی با این شناسه وجود دارد.");
    await logAudit(ctx.db, actor(ctx), "افزودن مدل هوش مصنوعی", m.id, ctx.ip);
  }),

  /** OpenRouter: imports every model and refreshes prices (see src/server/ai/openrouter.ts). Another upstream:
      adds the models it lists that the catalog lacks (inactive until priced). */
  "ai.adminSync": method(z.tuple([]), async (ctx) => {
    needStaff(ctx, "ai");
    try {
      if (onOpenRouter()) {
        const r = await syncOpenRouter(ctx.db);
        await logAudit(ctx.db, actor(ctx), "همگام‌سازی مدل‌ها با OpenRouter", r.total + " مدل، " + r.added + " جدید، " + r.removed + " حذف‌شده", ctx.ip);
        return { total: r.total, added: r.added, updated: r.updated, removed: r.removed };
      }
      return { ...(await syncUpstreamModels(ctx.db)), updated: 0, removed: 0 };
    } catch (e) { fail("دریافت فهرست مدل‌ها از سرویس‌دهنده ناموفق بود: " + (e as Error).message, 502); }
  }),

  /** dollar rate and markup; changing either reprices every OpenRouter model from its stored USD price */
  "ai.adminConfig": method(z.tuple([]), async (ctx) => {
    needStaff(ctx, "ai");
    return { ...(await aiConfig(ctx.db)), openRouter: onOpenRouter(), keySet: !!upstreamKey(), base: upstreamBase() };
  }),
  "ai.adminSaveConfig": method(z.tuple([z.object({ usdRate: z.number().int().min(10_000).max(100_000_000), markup: z.number().min(0).max(300), autoSync: z.boolean() })]), async (ctx, [c]) => {
    needStaff(ctx, "ai");
    const before = await aiConfig(ctx.db);
    const next = await saveAiConfig(ctx.db, c);
    const repriced = before.usdRate !== next.usdRate || before.markup !== next.markup ? await repriceFromUsd(ctx.db, next) : 0;
    await logAudit(ctx.db, actor(ctx), "تنظیم قیمت‌گذاری هوش مصنوعی", "دلار " + next.usdRate + " تومان، سود " + next.markup + "٪، همگام‌سازی خودکار " + (next.autoSync ? "روشن" : "خاموش") + (repriced ? "، " + repriced + " مدل بازقیمت‌گذاری شد" : ""), ctx.ip);
    return repriced;
  }),

  /** switches many models on or off (search results, a vendor); models without a price stay off */
  "ai.adminBulkActive": method(z.tuple([z.array(modelId).min(1).max(2000), z.boolean()]), async (ctx, [ids, on]) => {
    needStaff(ctx, "ai");
    const n = await setModelsActive(ctx.db, ids, on);
    await logAudit(ctx.db, actor(ctx), (on ? "فعال‌سازی" : "غیرفعال‌سازی") + " گروهی مدل‌های هوش مصنوعی", n + " مدل", ctx.ip);
    return n;
  }),

  /** reprices every model that has a competitor reference: reference (or market average) minus the discount */
  "ai.adminApplyRule": method(z.tuple([z.number().min(0).max(0.5)]), async (ctx, [discount]) => {
    needStaff(ctx, "ai");
    const rows = await ctx.db.select().from(aiModels);
    let n = 0;
    for (const m of rows) {
      if (!m.refIn && !m.refOut) continue;
      await ctx.db.update(aiModels).set({ inPrice: rulePrice(m.refIn, 0, discount), outPrice: rulePrice(m.refOut, 0, discount) }).where(eq(aiModels.id, m.id));
      n++;
    }
    await logAudit(ctx.db, actor(ctx), "اعمال قاعده قیمت هوش مصنوعی", Math.round(discount * 100) + "% زیر مرجع، " + n + " مدل", ctx.ip);
    return n;
  }),

  "ai.adminTest": method(z.tuple([modelId]), async (ctx, [id]) => {
    needStaff(ctx, "ai");
    const [m] = await ctx.db.select().from(aiModels).where(eq(aiModels.id, id));
    if (!m) fail("مدل پیدا نشد.", 404);
    const t0 = Date.now();
    try {
      const res = await aiUpstream().chat({ model: m!.upstream || m!.id, messages: [{ role: "user", content: "Reply with: OK" }], max_tokens: 8 }, AbortSignal.timeout(60_000), undefined, new OptCall("model-test"));
      const body = await res.text();
      if (!res.ok) return { ok: false, ms: Date.now() - t0, detail: "HTTP " + res.status + " " + body.slice(0, 200) };
      const j = JSON.parse(body) as { model?: string; usage?: unknown; choices?: { message?: { content?: string } }[] };
      return { ok: true, ms: Date.now() - t0, detail: "پاسخ: " + (j.choices?.[0]?.message?.content ?? "").slice(0, 80) + " | مدل برگشتی: " + (j.model ?? "—") + " | usage: " + (j.usage ? "دارد" : "ندارد") };
    } catch (e) { return { ok: false, ms: Date.now() - t0, detail: (e as Error).message }; }
  }),

  "ai.adminDefaults": method(z.tuple([]), async (ctx) => { needStaff(ctx, "ai"); return { discount: AI_DISCOUNT, upstream: aiUpstream().name, openRouter: onOpenRouter() }; }),
};
