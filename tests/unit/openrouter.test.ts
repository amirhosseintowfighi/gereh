import { describe, expect, it } from "vitest";
import { DEFAULT_PRICING, orKind, orRow, priceFromUsd, usdToToman, withoutAliases, type OrModel } from "@/lib/openrouter";

const chat: OrModel = { id: "anthropic/claude-opus-5.5", name: "Anthropic: Claude Opus 5.5", context_length: 1_000_000, architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] }, pricing: { prompt: "0.000004", completion: "0.00002" }, endpoints: ["/api/v1/chat/completions"], supported_parameters: ["tools"] };

describe("OpenRouter catalog mapping", () => {
  it("prices at 310,000 Toman per USD, per 1M tokens, exactly OpenRouter's price", () => {
    const r = orRow(chat, DEFAULT_PRICING)!;
    expect(r).toMatchObject({ id: "anthropic/claude-opus-5.5", upstream: "anthropic/claude-opus-5.5", name: "Claude Opus 5.5", vendor: "anthropic", kind: "chat", vision: true, tools: true, context: 1_000_000, sellable: true });
    expect(r.inPrice).toBe(4 * 310_000);
    expect(r.outPrice).toBe(20 * 310_000);
    expect([r.costIn, r.costOut]).toEqual([r.inPrice, r.outPrice]);
  });

  it("adds the markup to the price but not to Gereh's cost, and follows a new rate", () => {
    const r = orRow(chat, { usdRate: 310_000, markup: 10 })!;
    expect(r.inPrice).toBe(1_364_000);
    expect(r.costIn).toBe(1_240_000);
    expect(priceFromUsd(r.usd, { usdRate: 400_000, markup: 0 }).outPrice).toBe(8_000_000);
    expect(usdToToman(0.0123, DEFAULT_PRICING)).toBe(3813);
    expect(usdToToman(0, DEFAULT_PRICING)).toBe(0);
    expect(usdToToman(1e-9, DEFAULT_PRICING)).toBe(1);
  });

  it("maps each output kind to its endpoint and unit", () => {
    expect(orKind({ id: "a/emb", architecture: { output_modalities: ["embeddings"] } })).toBe("embedding");
    expect(orKind({ id: "a/tts", architecture: { output_modalities: ["speech"] } })).toBe("tts");
    expect(orKind({ id: "a/stt", architecture: { output_modalities: ["transcription"] } })).toBe("stt");
    expect(orKind({ id: "a/rr", architecture: { output_modalities: ["rerank"] } })).toBe("rerank");
    expect(orKind({ id: "a/img", architecture: { output_modalities: ["image"] } })).toBe("image");
    expect(orKind({ id: "a/vid", architecture: { output_modalities: ["video"] } })).toBeNull();
    // an image model that also chats is a chat model
    expect(orKind({ id: "g/banana", architecture: { output_modalities: ["image", "text"] }, endpoints: ["/api/v1/chat/completions"] })).toBe("chat");
    const stt = orRow({ id: "openai/whisper-1", architecture: { output_modalities: ["transcription"] }, pricing: { prompt: "0.0001" } }, DEFAULT_PRICING)!;
    expect(stt).toMatchObject({ kind: "stt", unitPrice: Math.ceil(0.006 * 310_000) });
    const rr = orRow({ id: "cohere/rerank-v3.5", architecture: { output_modalities: ["rerank"] }, pricing: { request: "0.002" } }, DEFAULT_PRICING)!;
    expect(rr.unitPrice).toBe(2 * 310_000); // per 1000 searches
    const tts = orRow({ id: "elevenlabs/eleven-v4-turbo", architecture: { output_modalities: ["speech"] }, pricing: { prompt: "0.00004" } }, DEFAULT_PRICING)!;
    expect(tts.inPrice).toBe(40 * 310_000); // per 1M characters
    const emb = orRow({ id: "openai/text-embedding-3-small", architecture: { output_modalities: ["embeddings"] }, pricing: { prompt: "0.00000002" } }, DEFAULT_PRICING)!;
    expect(emb).toMatchObject({ kind: "embedding", inPrice: 6200, sellable: true });
  });

  it("free models, variable-price routers, batch variants and odd ids are not sold", () => {
    expect(orRow({ ...chat, id: "x/model:free", pricing: { prompt: "0", completion: "0" } }, DEFAULT_PRICING)).toMatchObject({ sellable: false, usd: { free: true } });
    expect(orRow({ ...chat, id: "openrouter/auto", pricing: { prompt: "-1", completion: "-1" } }, DEFAULT_PRICING)).toMatchObject({ sellable: false, usd: { variable: true } });
    expect(orRow({ ...chat, id: "anthropic/claude-opus-5.5:batch" }, DEFAULT_PRICING)).toBeNull();
    expect(orRow({ ...chat, id: "bad id; drop" }, DEFAULT_PRICING)).toBeNull();
    expect(orRow({ ...chat, id: "~anthropic/claude-latest" }, DEFAULT_PRICING)).toMatchObject({ vendor: "anthropic" });
  });

  it("does not list an older id twice next to the OpenRouter model it serves", () => {
    const rows = [
      { id: "claude-opus-5.5", upstream: "anthropic/claude-opus-5.5", active: true },
      { id: "anthropic/claude-opus-5.5", upstream: "anthropic/claude-opus-5.5", active: true },
      { id: "gemma-2-2b", upstream: "", active: true },
      { id: "kimi-k3", upstream: "moonshotai/kimi-k3", active: true },
    ];
    expect(withoutAliases(rows).map((r) => r.id)).toEqual(["anthropic/claude-opus-5.5", "gemma-2-2b", "kimi-k3"]);
  });
});
