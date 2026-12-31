import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { stubThirdParty } from "./third-party";

const PAGES = ["/", "/vps", "/hosting", "/domains", "/about", "/contact", "/terms", "/privacy", "/sla", "/status", "/kb", "/kb/connect-to-server-ssh", "/docs/api", "/blog", "/blog/nvme-vs-ssd", "/domains/ir", "/domains/com", "/compare", "/devops", "/devops/kubernetes", "/devops/managed-devops", "/paas", "/paas/databases", "/paas/nextjs", "/paas/django", "/docs/paas", "/inquiry", "/docs/inquiry", "/geo-dns", "/docs/geo-dns", "/ai-api", "/docs/ai-api", "/docs/mcp", "/mirror", "/wordpress", "/paas/rust"];

stubThirdParty();

/** fail the test on uncaught errors and console errors (hydration mismatches included) */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  return errors;
}

for (const path of PAGES) {
  test.describe(`page ${path}`, () => {
    test("renders with SEO essentials and no runtime errors", async ({ page }) => {
      const errors = watchErrors(page);
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      await expect(page.locator("html")).toHaveAttribute("lang", "fa");
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.locator("h1")).toHaveCount(1);
      await expect(page).toHaveTitle(/گره/);

      const desc = await page.locator('meta[name="description"]').getAttribute("content");
      expect(desc?.length).toBeGreaterThan(50);
      // longer ones are cut in search results (SEO-02); a post's title belongs to its author
      expect(desc!.length).toBeLessThanOrEqual(160);
      if (!path.startsWith("/blog/")) expect((await page.title()).length).toBeLessThanOrEqual(65);
      const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
      expect(new URL(canonical!).pathname).toBe(path);
      await expect(page.locator('meta[property="og:image"]')).toHaveCount(1);
      await expect(page.locator('meta[name="robots"]')).not.toHaveAttribute("content", /noindex/);

      // every JSON-LD block must be valid JSON with a schema.org context
      for (const raw of await page.locator('script[type="application/ld+json"]').allTextContents()) {
        expect(JSON.parse(raw)["@context"]).toBe("https://schema.org");
      }

      await page.waitForLoadState("networkidle");
      expect(errors).toEqual([]);
    });

    test("has no horizontal overflow", async ({ page }) => {
      await page.goto(path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test("passes axe accessibility checks (serious/critical)", async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
    });
  });
}

test("unknown routes return a real 404 with noindex", async ({ page }) => {
  const res = await page.goto("/this-page-does-not-exist");
  expect(res?.status()).toBe(404);
  await expect(page.locator("h1")).toContainText("پیدا نشد");
  const robots = await page.locator('meta[name="robots"]').evaluateAll((m) => m.map((x) => x.getAttribute("content")));
  expect(robots.length).toBeGreaterThan(0);
  for (const c of robots) expect(c).toContain("noindex");
});

test("an unknown address under /en is an English 404", async ({ page }) => {
  const res = await page.goto("/en/this-page-does-not-exist");
  expect(res?.status()).toBe(404);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("h1")).toHaveText("Page not found");
  await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute("content", /noindex/);
});

test("text in the address is never shown as our own message", async ({ page }) => {
  await page.goto("/auth?error=" + encodeURIComponent("با evil.example تماس بگیرید"));
  await expect(page.getByRole("alert").filter({ hasText: "گوگل" })).toBeVisible();
  await expect(page.getByText("evil.example")).toHaveCount(0);
});

test("the security headers, with the CSP in report-only mode", async ({ request }) => {
  const h = (await request.get("/")).headers();
  expect(h["cross-origin-opener-policy"]).toBe("same-origin-allow-popups");
  expect(h["content-security-policy-report-only"]).toContain("object-src 'none'");
  expect(h["content-security-policy"]).toBeUndefined();
});

test("the sign-in page has its heading in the HTML, and the model catalog travels compactly", async ({ request }) => {
  expect(await (await request.get("/auth")).text()).toMatch(/<h1[^>]*>ورود به گره/);
  expect(await (await request.get("/ai-api")).text()).not.toContain("inPrice");
});

test("robots.txt, sitemap.xml and manifest are served", async ({ request }) => {
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Disallow: /panel");
  expect(robots).toContain("Disallow: /admin");
  expect(robots).toMatch(/Sitemap: https?:\/\/.+\/sitemap\.xml/);

  const sitemap = await (await request.get("/sitemap.xml")).text();
  for (const p of ["/vps", "/hosting", "/domains"]) expect(sitemap).toContain(p + "</loc>");
  expect(sitemap).not.toContain("/panel");
  // no page claims to have changed just now (SEO-01)
  for (const [, at] of sitemap.matchAll(/<lastmod>([^<]+)/g)) expect(Date.now() - Date.parse(at)).toBeGreaterThan(60_000);

  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({ lang: "fa", dir: "rtl" });
  for (const icon of manifest.icons) expect((await request.get(icon.src)).ok()).toBe(true);
});

test("static brand assets exist with correct types", async ({ request }) => {
  for (const [path, type] of [["/icon.svg", "image/svg+xml"], ["/og.png", "image/png"], ["/apple-icon.png", "image/png"], ["/icon-192.png", "image/png"]]) {
    const res = await request.get(path);
    expect(res.ok(), path).toBe(true);
    expect(res.headers()["content-type"]).toContain(type);
  }
});

test("security headers are set", async ({ request }) => {
  const h = (await request.get("/")).headers();
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-frame-options"]).toBe("SAMEORIGIN");
  expect(h["strict-transport-security"]).toContain("max-age=");
  expect(h["x-powered-by"]).toBeUndefined();
});

for (const path of ["/en", "/en/vps", "/en/hosting", "/en/domains", "/en/about", "/en/devops", "/en/paas", "/en/terms", "/en/privacy", "/en/sla"]) {
  test(`English page ${path}: LTR, hreflang pair, no errors, accessible`, async ({ page }) => {
    const errors = watchErrors(page);
    expect((await page.goto(path))?.status()).toBe(200);
    // the document itself is English (I18N-01), not a Persian page with an English part
    const root = page.locator('html[lang="en"][dir="ltr"]');
    await expect(root).toHaveCount(1);
    await expect(root.locator("h1")).toHaveCount(1);
    await expect(page).toHaveTitle(/Gereh Cloud$/);
    expect(new URL((await page.locator('link[rel="canonical"]').getAttribute("href"))!).pathname).toBe(path);
    const fa = await page.locator('link[rel="alternate"][hreflang="fa-IR"]').getAttribute("href");
    expect(fa).toBeTruthy();
    // the Persian page links back
    await page.goto(new URL(fa!).pathname);
    expect(new URL((await page.locator('link[rel="alternate"][hreflang="en"]').getAttribute("href"))!).pathname).toBe(path);
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
    expect(errors).toEqual([]);
  });
}
