import { expect, test, type Page } from "@playwright/test";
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

test.describe("the chat button (UX-03)", () => {
  const button = (page: Page) => page.locator('button[aria-label^="گفتگو با پشتیبانی"], button[aria-label="بستن گفتگو با پشتیبانی"]');
  const scroll = async (page: Page, dy: number) => { for (let i = 0; i < 5; i++) { await page.mouse.wheel(0, dy / 5); await page.waitForTimeout(60); } };
  /** a tap at its centre reaches the button */
  const reachable = (page: Page) => button(page).evaluate((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, Math.min(r.y + r.height / 2, innerHeight - 1))); });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 360, height: 780 } });
    test("steps aside while scrolling down and returns on scrolling up", async ({ page }) => {
      await page.goto("/domains");
      await expect.poll(() => reachable(page)).toBe(true);
      await scroll(page, 700);
      await expect.poll(() => reachable(page)).toBe(false);
      await scroll(page, -150);
      await expect.poll(() => reachable(page)).toBe(true);
    });
    test("keyboard focus brings it back, and it stays while the chat is open", async ({ page }) => {
      await page.goto("/domains");
      await scroll(page, 700);
      await expect.poll(() => reachable(page)).toBe(false);
      await button(page).focus();
      await expect.poll(() => reachable(page)).toBe(true);
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog", { name: "گفتگو با پشتیبانی" })).toBeVisible();
      await scroll(page, 700);
      await page.waitForTimeout(400);
      expect(await reachable(page)).toBe(true);
    });
  });
  test.describe("on a desktop", () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    test("never hides", async ({ page }) => {
      await page.goto("/domains");
      await scroll(page, 900);
      await page.waitForTimeout(400);
      expect(await reachable(page)).toBe(true);
    });
  });
});
