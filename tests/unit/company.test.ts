import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COMPANY } from "@/content/company";
import { EMAIL, orgLd } from "@/lib/seo";

describe("company contact details (src/content/company.ts, CNT-01)", () => {
  it("one public email address everywhere", () => {
    expect(EMAIL).toBe(COMPANY.email);
    expect(orgLd.email).toBe(COMPANY.email);
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) ? [p] : []; });
    const root = join(__dirname, "../../src");
    const typed = walk(root).filter((f) => !f.endsWith("content/company.ts") && /\b(hello|support|info|sales)@gereh\.net/.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length + 1));
    expect(typed).toEqual([]);
  });
  it("details nobody has supplied are left out, not invented", () => {
    if (!COMPANY.phone) expect(orgLd).not.toHaveProperty("telephone");
    if (!COMPANY.postalCode) expect(orgLd.address).not.toHaveProperty("postalCode");
  });
});
