import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrModel } from "@/lib/openrouter";
import { gateway } from "@/server/ai/gateway";
import { aiConfig, syncOpenRouter } from "@/server/ai/openrouter";
import { createKey } from "@/server/ai/service";
import { setAiUpstream, type Upstream } from "@/server/ai/upstream";
import { aiModels, aiUsage, users } from "@/server/db/schema";
import { asAdmin, call as rpc, db, fresh } from "./helpers";

const ENV = { OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY, AI_UPSTREAM_URL: process.env.AI_UPSTREAM_URL };
beforeEach(async () => { await fresh(); setAiUpstream(null); });
afterEach(() => {
  setAiUpstream(null);
  vi.unstubAllGlobals();
  for (const [k, v] of Object.entries(ENV)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

const model = async (id: string) => (await (await db()).select().from(aiModels).where(eq(aiModels.id, id)))[0];
const balance = async () => (await (await db()).select().from(users).where(eq(users.id, "u1")))[0].balance;
const newKey = async (over: Partial<{ routing: string }> = {}) => (await createKey(await db(), "u1", { name: "t", models: [], dailyCap: 0, monthlyCap: 0, rpm: 120, expiresDays: 0, ...over })).key;
const post = async (path: string, key: string, body: unknown) =>
  gateway(await db(), new Request("https://api.gereh.dev/" + path, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key }, body: JSON.stringify(body) }), path);

const m = (id: string, prompt: string, completion: string, extra: Partial<OrModel> = {}): OrModel =>
  ({ id, name: "X: " + id, context_length: 128000, architecture: { input_modalities: ["text"], output_modalities: ["text"] }, pricing: { prompt, completion }, endpoints: ["/api/v1/chat/completions"], supported_parameters: ["tools"], ...extra });

describe("AI API on OpenRouter", () => {
  it("boots with the whole OpenRouter catalog priced at 310,000 Toman per USD; older ids serve the same model", async () => {
    const d = await db();
    const all = await d.select().from(aiModels);
    expect(all.filter((r) => r.source === "openrouter").length).toBeGreaterThan(400);
    const opus = await model("anthropic/claude-opus-5.5");
    expect(opus).toMatchObject({ active: true, kind: "chat", inPrice: Math.round(opus.usd!.in * 1e6 * 310_000), outPrice: Math.round(opus.usd!.out * 1e6 * 310_000) });
    // the older short id is an alias with the same price
    expect(await model("claude-opus-5.5")).toMatchObject({ upstream: "anthropic/claude-opus-5.5", inPrice: opus.inPrice, outPrice: opus.outPrice, active: true });
    // other kinds come in too
    for (const kind of ["embedding", "image", "tts", "stt", "rerank"] as const) expect(all.some((r) => r.kind === kind && r.active)).toBe(true);
    // free models and variable-price routers are imported but not sold
    expect(all.filter((r) => r.id.endsWith(":free")).every((r) => !r.active)).toBe(true);
    expect((await model("openrouter/auto"))?.active ?? false).toBe(false);
    expect(all.some((r) => r.id.endsWith(":batch"))).toBe(false);

    // /v1/models lists the OpenRouter id once, not the alias
    const key = await newKey();
    const list = await (await gateway(d, new Request("https://api.gereh.dev/v1/models", { headers: { authorization: "Bearer " + key } }), "v1/models")).json() as { data: { id: string }[] };
    const ids = list.data.map((x) => x.id);
    expect(ids).toContain("anthropic/claude-opus-5.5");
    expect(ids).not.toContain("claude-opus-5.5");
    // …but the alias still answers
    const r = await post("v1/chat/completions", key, { model: "claude-opus-5.5", messages: [{ role: "user", content: "hi" }], max_tokens: 20 });
    expect(r.status).toBe(200);
  });

  it("sync adds new models, refreshes prices, switches off what OpenRouter dropped, and keeps the admin's switch", async () => {
    const d = await db();
    await d.update(aiModels).set({ active: false }).where(eq(aiModels.id, "openai/gpt-5.5"));
    const r = await syncOpenRouter(d, [
      m("openai/gpt-5.5", "0.00001", "0.00004"),
      m("anthropic/claude-opus-5.5", "0.000004", "0.00002"),
      m("newco/brand-new", "0.000001", "0.000002"),
      m("newco/gratis:free", "0", "0"),
      m("newco/video", "0", "0", { architecture: { output_modalities: ["video"] }, endpoints: ["/api/v1/videos"] }),
    ]);
    expect(r).toMatchObject({ total: 5, added: 2, updated: 2, skipped: 1 });
    expect(r.removed).toBeGreaterThan(300);
    expect(await model("newco/brand-new")).toMatchObject({ active: true, source: "openrouter", inPrice: 310_000, outPrice: 620_000 });
    expect(await model("newco/gratis:free")).toMatchObject({ active: false });
    expect(await model("openai/gpt-5.5")).toMatchObject({ active: false, inPrice: 3_100_000, outPrice: 12_400_000 });
    expect((await model("google/gemini-3.7-flash")).active).toBe(false);
    // the alias of a dropped model goes off with it; one whose model stayed keeps working
    expect((await model("gemini-3.7-flash")).active).toBe(false);
    expect(await model("claude-opus-5.5")).toMatchObject({ upstream: "anthropic/claude-opus-5.5", active: true });
    expect((await aiConfig(d)).lastSync).toMatchObject({ added: 2 });
  });

  it("the admin's dollar rate and markup reprice every OpenRouter model at once", async () => {
    await asAdmin();
    const before = await model("anthropic/claude-opus-5.5");
    const n = await rpc<number>("ai.adminSaveConfig", { usdRate: 400_000, markup: 10, autoSync: true });
    expect(n).toBeGreaterThan(400);
    const after = await model("anthropic/claude-opus-5.5");
    expect(after.inPrice).toBe(Math.ceil(before.usd!.in * 1e6 * 400_000 * 1.1 - 1e-9));
    expect(after.costIn).toBe(Math.ceil(before.usd!.in * 1e6 * 400_000 - 1e-9));
    expect(await rpc("ai.adminConfig")).toMatchObject({ usdRate: 400_000, markup: 10, openRouter: true, keySet: false });
  });

  it("bills OpenRouter's reported cost when it is above the list price, and never shows it to the customer", async () => {
    const seen: Record<string, unknown>[] = [];
    const up: Upstream = {
      name: "http", models: async () => [],
      chat: async (req) => { seen.push(req as Record<string, unknown>); return Response.json({ id: "x", choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.05 } }); },
    };
    setAiUpstream(up);
    const key = await newKey();
    const before = await balance();
    const r = await post("v1/chat/completions", key, { model: "openai/gpt-5.6-luna", messages: [{ role: "user", content: "hi" }], max_tokens: 50, models: ["openai/gpt-5.5-pro"], route: "fallback" });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(JSON.stringify(j)).not.toContain("cost");
    expect(Number(r.headers.get("x-gereh-charged-toman"))).toBe(Math.ceil(0.05 * 310_000));
    expect(await balance()).toBe(before - Math.ceil(0.05 * 310_000));
    // the fallback list that would reach another model never goes upstream
    expect(seen[0]).not.toHaveProperty("models");
    expect(seen[0]).not.toHaveProperty("route");
    expect(seen[0].model).toBe("openai/gpt-5.6-luna");
  });

  it("embeddings are billed from usage.cost and the cost is stripped from the answer", async () => {
    const up: Upstream = {
      name: "http", models: async () => [], chat: async () => new Response(null, { status: 500 }),
      post: async (_path, body) => Response.json({ object: "list", model: body.model, data: [{ object: "embedding", index: 0, embedding: [0.1, 0.2] }], usage: { prompt_tokens: 4, total_tokens: 4, cost: 0.001 } }),
      form: async () => new Response(null, { status: 500 }),
    };
    setAiUpstream(up);
    const key = await newKey();
    const r = await post("v1/embeddings", key, { model: "openai/text-embedding-3-small", input: "سلام" });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.usage).toEqual({ prompt_tokens: 4, total_tokens: 4 });
    expect(Number(r.headers.get("x-gereh-charged-toman"))).toBe(310);
    const [u] = await (await db()).select().from(aiUsage).where(eq(aiUsage.id, r.headers.get("x-gereh-request-id")!));
    expect(u.charged).toBe(310);
  });

  it("talks to OpenRouter with the server key, attribution headers, provider.sort and its /images path", async () => {
    process.env.OPENROUTER_API_KEY = "sk-or-test";
    delete process.env.AI_UPSTREAM_URL;
    setAiUpstream(null);
    const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      if (url.endsWith("/images")) return Response.json({ data: [{ b64_json: "AA==" }], usage: { cost: 0.04 } });
      return Response.json({ id: "x", choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 1 } });
    });
    const key = await newKey({ routing: "price" });
    expect((await post("v1/chat/completions", key, { model: "anthropic/claude-sonnet-5.5", messages: [{ role: "user", content: "hi" }], max_tokens: 10 })).status).toBe(200);
    const c = calls[0];
    expect(c.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(c.headers.authorization).toBe("Bearer sk-or-test");
    expect(c.headers["http-referer"]).toMatch(/^https?:\/\//);
    expect(c.headers["x-openrouter-title"]).toBe("Gereh");
    expect(c.headers).not.toHaveProperty("x-route-preference");
    expect(c.body).toMatchObject({ model: "anthropic/claude-sonnet-5.5", provider: { sort: "price" } });

    const img = await post("v1/images/generations", key, { model: "openai/gpt-image-2", prompt: "a cat" });
    expect(img.status).toBe(200);
    expect(calls[1].url).toBe("https://openrouter.ai/api/v1/images");
    expect(Number(img.headers.get("x-gereh-charged-toman"))).toBe(Math.ceil(0.04 * 310_000));
    expect(JSON.stringify(await img.json())).not.toContain("cost");
  });

  it("Gemini clients can call OpenRouter ids that hold a slash", async () => {
    const key = await newKey();
    const d = await db();
    const r = await gateway(d, new Request("https://api.gereh.dev/v1beta/models/google/gemini-3.7-flash:generateContent", { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key }, body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "سلام" }] }] }) }), "v1beta/models/google/gemini-3.7-flash:generateContent");
    expect(r.status).toBe(200);
    expect((await r.json()).candidates[0].content.parts[0].text).toContain("سلام");
  });
});
