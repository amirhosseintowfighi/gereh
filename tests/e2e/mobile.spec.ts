import { expect, test } from "@playwright/test";
import { stubThirdParty } from "./third-party";

stubThirdParty();

test.describe("at 360 px", () => {
  test.use({ viewport: { width: 360, height: 780 } });
  test("the domain field on /hosting is a full-size target (UX-01)", async ({ page }) => {
    await page.goto("/hosting");
    expect((await page.locator("#bundle-domain").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
  test("amounts on the dashboard stay on one line (UX-02)", async ({ page, baseURL }) => {
    await page.request.post("/api/test");
    expect((await page.request.post("/api/rpc/auth.login", { data: { args: ["demo@gereh.net", "Demo1234!"] }, headers: { origin: baseURL! } })).ok()).toBe(true);
    await page.goto("/panel");
    const amounts = page.locator(".spot .silver.tabular");
    await expect(amounts.first()).toBeVisible();
    const lines = await amounts.evaluateAll((els) => els.map((e) => { const r = document.createRange(); r.selectNodeContents(e); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size; }));
    expect(lines.length).toBeGreaterThan(0);
    expect(Math.max(...lines)).toBe(1);
  });
});

test("mobile menu opens, navigates and closes on route change", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile only");
  await page.goto("/");
  const toggle = page.getByRole("button", { name: "منو" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.locator("#mobile-nav").getByRole("link", { name: "سرور ابری" }).click();
  await expect(page).toHaveURL(/\/vps$/);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});
