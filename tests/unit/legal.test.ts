import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LEGAL, LEGAL_DOCS } from "@/content/legal";
import { fa } from "@/lib/format";
import { RETENTION } from "@/lib/retention";

const text = (lang: "fa" | "en", doc: (typeof LEGAL_DOCS)[number]) => LEGAL[lang][doc].sections.flatMap(([h, b]) => [h, ...(typeof b === "string" ? [b] : b)]).join("\n");

describe("legal texts (src/content/legal.ts)", () => {
  it("both languages have the same documents with the same sections", () => {
    for (const d of LEGAL_DOCS) {
      expect(LEGAL.en[d].sections.map(([, b]) => typeof b === "string" ? 1 : b.length)).toEqual(LEGAL.fa[d].sections.map(([, b]) => typeof b === "string" ? 1 : b.length));
      expect(text("en", d)).not.toMatch(/[؀-ۿ]/);
    }
  });
  it("SLA compensation is on request, by ticket, never promised as automatic (LEG-01)", () => {
    expect(text("fa", "sla")).toMatch(/تیکت/);
    expect(text("en", "sla")).toMatch(/ticket/i);
    expect(text("fa", "sla") + text("en", "sla")).not.toMatch(/خودکار|automatic/i);
  });
  it("the privacy policy names every outside service that gets customer data, and the cookies (PRIV-01)", () => {
    for (const s of ["OpenRouter", "Google"]) for (const l of ["fa", "en"] as const) expect(text(l, "privacy")).toContain(s);
    for (const s of ["زرین‌پال", "IDPay", "آی‌سانی‌مانی", "کاوه‌نگار", "اوتی‌پای", "کوکی", "بله", "تلگرام"]) expect(text("fa", "privacy")).toContain(s);
    for (const s of ["Zarinpal", "IDPay", "iSunnyMoney", "Kavenegar", "OTPy", "cookie", "Bale", "Telegram"]) expect(text("en", "privacy")).toContain(s);
  });
  it("the periods in the policy are the ones the cleanup job uses", () => {
    for (const n of [RETENTION.activityDays, RETENTION.notificationDays, RETENTION.chatDays]) {
      expect(text("fa", "privacy")).toContain(fa(n) + " روز");
      expect(text("en", "privacy")).toContain(n + " days");
    }
    const ops = readFileSync(join(__dirname, "../../src/server/worker/ops.ts"), "utf8");
    for (const k of ["activityDays", "notificationDays", "chatDays", "devopsLeadMonths"]) expect(ops).toContain("RETENTION." + k);
  });
});
