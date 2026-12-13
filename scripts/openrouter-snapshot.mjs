#!/usr/bin/env node
/* Refreshes src/server/ai/openrouter-snapshot.json from OpenRouter's public model list. The snapshot fills
   the AI catalog on a fresh install (and in demos) before the first live sync; production then follows
   OpenRouter itself every few hours (job ai.sync). Run: node scripts/openrouter-snapshot.mjs */
import { writeFileSync } from "node:fs";

const res = await fetch("https://openrouter.ai/api/v1/models?output_modalities=all", { headers: { accept: "application/json" } });
if (!res.ok) throw new Error("openrouter /models " + res.status);
const { data } = await res.json();
const keep = (p) => Object.fromEntries(Object.entries(p ?? {}).filter(([k, v]) => typeof v === "string" && Number(v) !== 0 && ["prompt", "completion", "image", "image_output", "request"].includes(k)));
const models = data.map((m) => ({
  id: m.id,
  name: m.name,
  description: (m.description ?? "").replace(/\s+/g, " ").trim().slice(0, 240),
  context_length: m.context_length ?? m.top_provider?.context_length ?? 0,
  architecture: { input_modalities: m.architecture?.input_modalities ?? [], output_modalities: m.architecture?.output_modalities ?? [] },
  pricing: keep(m.pricing),
  ...(m.endpoints ? { endpoints: m.endpoints.filter((e) => e === "/api/v1/chat/completions") } : {}),
  ...(m.supported_parameters ? { supported_parameters: m.supported_parameters.filter((p) => p === "tools") } : {}),
}));
const out = new URL("../src/server/ai/openrouter-snapshot.json", import.meta.url);
writeFileSync(out, JSON.stringify({ fetchedAt: new Date().toISOString(), data: models }) + "\n");
console.log(models.length + " models → " + out.pathname);
