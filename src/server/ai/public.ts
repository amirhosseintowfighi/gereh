import "server-only";
import { asc, eq } from "drizzle-orm";
import { AI_MODELS, rulePrice, type AiKind } from "@/lib/ai";
import { db } from "../ctx";
import { aiModels } from "../db/schema";
import { aiConfig } from "./openrouter";
import { withoutAliases } from "@/lib/openrouter";
import { aiEndpoint } from "./state";

export type PublicAiModel = { id: string; name: string; vendor: string; kind: AiKind; inPrice: number; outPrice: number; unitPrice: number; context: number; vision: boolean; tools: boolean };

/** live price list for the public pages (every active model, all kinds); falls back to the defaults if the database is unreachable */
export async function publicAi(): Promise<{ models: PublicAiModel[]; endpoint: string; usdRate: number }> {
  try {
    const d = await db();
    const rows = withoutAliases(await d.select().from(aiModels).where(eq(aiModels.active, true)).orderBy(asc(aiModels.position), asc(aiModels.id)));
    const cfg = await aiConfig(d);
    return { models: rows.map((m) => ({ id: m.id, name: m.name, vendor: m.vendor, kind: m.kind, inPrice: m.inPrice, outPrice: m.outPrice, unitPrice: m.unitPrice, context: m.context, vision: m.vision, tools: m.tools })), endpoint: aiEndpoint(), usdRate: cfg.usdRate };
  } catch {
    return { models: AI_MODELS.map((m) => ({ id: m.id, name: m.name, vendor: m.vendor, kind: "chat" as const, inPrice: rulePrice(m.ref[0]), outPrice: rulePrice(m.ref[1]), unitPrice: 0, context: m.context, vision: !!m.vision, tools: true })), endpoint: aiEndpoint(), usdRate: 310_000 };
  }
}
