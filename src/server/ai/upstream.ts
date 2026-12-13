/* The upstream model provider: OpenRouter (https://openrouter.ai/api/v1) by default, or any other
   OpenAI-compatible service through AI_UPSTREAM_URL. The key is OPENROUTER_API_KEY (or the older
   AI_UPSTREAM_KEY) in the server's environment only; it never reaches a browser or the database.
   Without a key a deterministic simulator answers (tests, demos, development), streaming included. */
import "server-only";
import { SITE_URL } from "@/lib/seo";
import { demoMode, unconfigured } from "../demo";
import type { OptCall } from "./optimizer/call";
import { withOptimizer } from "./optimizer/gateway";
import type { ChatRequest } from "./translate";
import { contentText } from "./translate";
import { onOpenRouter, upstreamBase, upstreamKey } from "./provider";

export type Upstream = {
  name: "http" | "sim";
  /** returns the raw fetch Response (JSON, or SSE when req.stream). Through aiUpstream() the request is
      first optimized with the policy of `call`'s feature (src/server/ai/optimizer); without one only
      prompt caching applies. `call.report` says what was done. */
  chat(req: ChatRequest, signal?: AbortSignal, headers?: Record<string, string>, call?: OptCall): Promise<Response>;
  models(): Promise<{ id: string }[]>;
  /** JSON POST to another OpenAI-compatible path: embeddings, images/generations, audio/speech, rerank */
  post?(path: string, body: Record<string, unknown>, signal?: AbortSignal, headers?: Record<string, string>): Promise<Response>;
  /** multipart POST: images/edits, audio/transcriptions */
  form?(path: string, body: FormData, signal?: AbortSignal, headers?: Record<string, string>): Promise<Response>;
};

const ROUTE_HEADER = () => (process.env.AI_ROUTE_HEADER || "x-route-preference").toLowerCase();
/** routing preference (price | throughput | latency) travels upstream in this header; on OpenRouter the
    HTTP upstream moves it into the body as provider.sort */
export const routeHeaders = (routing: string | null | undefined): Record<string, string> =>
  routing ? { [ROUTE_HEADER()]: routing } : {};

export { isOpenRouter, upstreamBase, upstreamKey } from "./provider";

class HttpUpstream implements Upstream {
  readonly name = "http" as const;
  /** auth plus, on OpenRouter, app attribution (https://openrouter.ai/docs/app-attribution) */
  private head(extra: Record<string, string>, json: boolean) {
    const h: Record<string, string> = { ...extra, authorization: "Bearer " + upstreamKey() };
    if (json) h["content-type"] = "application/json";
    if (onOpenRouter()) { h["http-referer"] = SITE_URL; h["x-openrouter-title"] = "Gereh"; delete h[ROUTE_HEADER()]; }
    return h;
  }
  /** OpenRouter sorts providers from the body (provider.sort), not from a header */
  private body<T extends Record<string, unknown>>(b: T, headers: Record<string, string>): T {
    const sort = headers[ROUTE_HEADER()];
    if (!sort || !onOpenRouter()) return b;
    const provider = b.provider && typeof b.provider === "object" ? (b.provider as Record<string, unknown>) : {};
    return { ...b, provider: { sort, ...provider } };
  }
  chat(req: ChatRequest, signal?: AbortSignal, headers: Record<string, string> = {}) {
    return fetch(upstreamBase() + "/chat/completions", {
      method: "POST", signal,
      headers: { ...this.head(headers, true), accept: req.stream ? "text/event-stream" : "application/json" },
      body: JSON.stringify(this.body(req as Record<string, unknown>, headers)),
    });
  }
  post(path: string, body: Record<string, unknown>, signal?: AbortSignal, headers: Record<string, string> = {}) {
    // OpenRouter generates (and edits) images at /images
    const at = onOpenRouter() && path === "images/generations" ? "images" : path;
    return fetch(upstreamBase() + "/" + at, { method: "POST", signal, headers: this.head(headers, true), body: JSON.stringify(this.body(body, headers)) });
  }
  async form(path: string, body: FormData, signal?: AbortSignal, headers: Record<string, string> = {}) {
    if (onOpenRouter() && path === "images/edits") return this.post("images", await editsAsJson(body), signal, headers);
    return fetch(upstreamBase() + "/" + path, { method: "POST", signal, headers: this.head(headers, false), body });
  }
  async models() {
    const res = await fetch(upstreamBase() + "/models", { headers: this.head({}, false), signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error("upstream /models " + res.status);
    const j = (await res.json()) as { data?: { id: string }[] };
    return (j.data ?? []).filter((m) => typeof m.id === "string");
  }
}

/** an OpenAI images/edits form → OpenRouter's JSON: the images become input_references (data URLs) */
export async function editsAsJson(form: FormData): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const refs: { type: "image_url"; image_url: { url: string } }[] = [];
  for (const [k, v] of form) {
    if (v instanceof Blob) {
      if (k === "image" || k === "image[]") refs.push({ type: "image_url", image_url: { url: "data:" + (v.type || "image/png") + ";base64," + Buffer.from(await v.arrayBuffer()).toString("base64") } });
      continue; // a mask has no OpenRouter equivalent
    }
    out[k] = k === "n" ? Number(v) : v;
  }
  return { ...out, input_references: refs };
}

/** simulator: echoes the last user message; calls the first tool when the message asks for a tool */
class SimUpstream implements Upstream {
  readonly name = "sim" as const;
  async chat(req: ChatRequest) {
    const last = [...req.messages].reverse().find((m) => m.role === "user" || m.role === "tool");
    const said = contentText(last?.content).slice(0, 200);
    const promptTokens = Math.ceil(req.messages.map((m) => contentText(m.content)).join(" ").length / 3.5) + 3;
    const tools = Array.isArray(req.tools) ? req.tools : [];
    const wantsTool = last?.role === "user" && tools.length > 0 && /\btool\b|ابزار/i.test(said);
    const fn = wantsTool ? ((tools[0] as { function?: { name?: string } }).function?.name ?? "tool") : "";
    const text = wantsTool ? "" : last?.role === "tool" ? "نتیجه ابزار دریافت شد: " + said : "پاسخ آزمایشی گره: " + said;
    const usage = { prompt_tokens: promptTokens, completion_tokens: Math.ceil(text.length / 3.5) + (wantsTool ? 8 : 1) };
    const id = "chatcmpl-sim" + Date.now().toString(36);
    const call = wantsTool ? [{ id: "call_sim1", type: "function", function: { name: fn, arguments: JSON.stringify({ q: said }) } }] : undefined;
    if (!req.stream) {
      return Response.json({ id, object: "chat.completion", created: Math.floor(Date.now() / 1000), model: req.model, choices: [{ index: 0, message: { role: "assistant", content: text || null, ...(call ? { tool_calls: call } : {}) }, finish_reason: call ? "tool_calls" : "stop" }], usage });
    }
    const chunks: unknown[] = [];
    const base = { id, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: req.model };
    chunks.push({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] });
    if (call) {
      const args = call[0].function.arguments;
      chunks.push({ ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: call[0].id, type: "function", function: { name: fn, arguments: "" } }] }, finish_reason: null }] });
      chunks.push({ ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(0, 5) } }] }, finish_reason: null }] });
      chunks.push({ ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(5) } }] }, finish_reason: null }] });
    } else {
      for (let i = 0; i < text.length; i += 12) chunks.push({ ...base, choices: [{ index: 0, delta: { content: text.slice(i, i + 12) }, finish_reason: null }] });
    }
    chunks.push({ ...base, choices: [{ index: 0, delta: {}, finish_reason: call ? "tool_calls" : "stop" }] });
    if ((req.stream_options as { include_usage?: boolean } | undefined)?.include_usage) chunks.push({ ...base, choices: [], usage });
    const body = chunks.map((c) => "data: " + JSON.stringify(c) + "\n\n").join("") + "data: [DONE]\n\n";
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  }
  async models() { return [{ id: "sim-model" }]; }

  async post(path: string, body: Record<string, unknown>) {
    if (path === "embeddings") {
      const input = Array.isArray(body.input) ? body.input : [body.input];
      const texts = input.map((x) => (typeof x === "string" ? x : JSON.stringify(x)));
      const tokens = texts.reduce((n, t) => n + Math.ceil(t.length / 3.5), 0);
      return Response.json({ object: "list", model: body.model, data: texts.map((t, index) => ({ object: "embedding", index, embedding: simEmbed(t) })), usage: { prompt_tokens: tokens, total_tokens: tokens } });
    }
    if (path === "images/generations" || path === "images") return Response.json(simImages(Number(body.n) || 1));
    if (path === "audio/speech") return new Response(simWav(String(body.input ?? "").length), { headers: { "content-type": "audio/wav" } });
    if (path === "rerank") {
      const q = simEmbed(String(body.query ?? ""));
      const docs = (Array.isArray(body.documents) ? body.documents : []).map((d) => (typeof d === "string" ? d : String((d as { text?: string }).text ?? "")));
      const results = docs.map((d, index) => ({ index, relevance_score: Math.round(dot(q, simEmbed(d)) * 1e4) / 1e4, ...(body.return_documents ? { document: { text: d } } : {}) }))
        .sort((a, b) => b.relevance_score - a.relevance_score).slice(0, Number(body.top_n) || docs.length);
      return Response.json({ id: "rerank-sim", results, usage: { search_units: 1 } });
    }
    return Response.json({ error: { message: "not found" } }, { status: 404 });
  }

  async form(path: string, body: FormData) {
    if (path === "images/edits") return Response.json(simImages(Number(body.get("n")) || 1));
    if (path === "audio/transcriptions") {
      const f = body.get("file");
      const seconds = Math.max(1, Math.round((f instanceof Blob ? f.size : 0) / 16000));
      const text = "متن آزمایشی گره";
      if (body.get("response_format") === "verbose_json") return Response.json({ task: "transcribe", language: "fa", duration: seconds, text, segments: [] });
      if (body.get("response_format") === "text") return new Response(text, { headers: { "content-type": "text/plain; charset=utf-8" } });
      return Response.json({ text });
    }
    return Response.json({ error: { message: "not found" } }, { status: 404 });
  }
}

/* deterministic 64-dimensional "embedding": hashed character trigrams, L2-normalized, so similar texts score close */
function simEmbed(text: string) {
  const v = new Array<number>(64).fill(0);
  const t = " " + text.toLowerCase().replace(/\s+/g, " ").trim() + " ";
  for (let i = 0; i + 3 <= t.length; i++) {
    let h = 2166136261;
    for (let j = i; j < i + 3; j++) h = Math.imul(h ^ t.charCodeAt(j), 16777619);
    v[(h >>> 0) % 64] += 1;
  }
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => Math.round((x / n) * 1e6) / 1e6);
}
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
// 1×1 transparent PNG
const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const simImages = (n: number) => ({ created: Math.floor(Date.now() / 1000), data: Array.from({ length: Math.min(10, Math.max(1, n)) }, () => ({ b64_json: PNG_1PX })) });
/** a silent 8 kHz mono WAV, ~60 ms per character */
function simWav(chars: number) {
  const samples = Math.min(8000 * 60, Math.max(800, chars * 480));
  const b = new Uint8Array(44 + samples);
  const dv = new DataView(b.buffer);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i); };
  w(0, "RIFF"); dv.setUint32(4, 36 + samples, true); w(8, "WAVEfmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, 8000, true); dv.setUint32(28, 8000, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true); w(36, "data"); dv.setUint32(40, samples, true);
  b.fill(128, 44);
  return b;
}

let cached: Upstream | null = null, wrapped: Upstream | null = null;
/** the provider as it is, without the optimizer (the live benchmark sends originals through it) */
export const rawUpstream = (): Upstream => (cached ??= upstreamKey() ? new HttpUpstream() : demoMode() ? new SimUpstream() : unconfigured<Upstream>("سرویس مدل‌های AI"));
/** the provider behind the token optimizer: what every call site uses */
export const aiUpstream = (): Upstream => (wrapped ??= withOptimizer(rawUpstream()));
/** tests swap the upstream (e.g. a failing or slow one); it is wrapped like the real one */
export const setAiUpstream = (u: Upstream | null) => { cached = u; wrapped = null; };
