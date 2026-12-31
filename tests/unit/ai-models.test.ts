/* PERF-02: the public catalog of hundreds of models travels to the browser as one compact string */
import { expect, it } from "vitest";
import { packModels, unpackModels, type CatalogModel } from "@/lib/ai-catalog";

const model = (i: number, o: Partial<CatalogModel> = {}): CatalogModel => ({ id: "vendor/model-" + i, name: "Vendor: Model " + i, vendor: "vendor", kind: "chat", inPrice: 1000 + i, outPrice: 5000.5, unitPrice: 0, context: 200000, vision: i % 2 === 0, tools: true, ...o });

it("comes back exactly as it was sent, at less than half the size", () => {
  const list = [...Array.from({ length: 300 }, (_, i) => model(i)), model(1, { id: "x|\"y", kind: "embedding", tools: false })];
  const packed = packModels(list.map((m) => ({ ...m, extra: "never sent" })));
  expect(unpackModels(packed)).toEqual(list);
  expect(packed).not.toContain("never sent");
  expect(packed.length).toBeLessThan(JSON.stringify(list).length * 0.5);
});
