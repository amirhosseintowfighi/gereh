import type { AiKind } from "./ai";

export type CatalogModel = { id: string; name: string; vendor: string; kind: AiKind; inPrice: number; outPrice: number; unitPrice: number; context: number; vision: boolean; tools: boolean };

type Row = [string, string, string, AiKind, number, number, number, number, 0 | 1, 0 | 1];
/** the catalog as one string of rows without field names: as props, hundreds of models were a third of /ai-api's HTML */
export const packModels = (models: CatalogModel[]) =>
  JSON.stringify(models.map((m): Row => [m.id, m.name, m.vendor, m.kind, m.inPrice, m.outPrice, m.unitPrice, m.context, m.vision ? 1 : 0, m.tools ? 1 : 0]));
export const unpackModels = (packed: string) =>
  (JSON.parse(packed) as Row[]).map(([id, name, vendor, kind, inPrice, outPrice, unitPrice, context, vision, tools]): CatalogModel => ({ id, name, vendor, kind, inPrice, outPrice, unitPrice, context, vision: !!vision, tools: !!tools }));
