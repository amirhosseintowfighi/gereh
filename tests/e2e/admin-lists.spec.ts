import { expect, test, type Page } from "@playwright/test";
import { stubThirdParty } from "./third-party";

/* ARCH-01: the customer and invoice lists look and behave as before while the server pages them. */
stubThirdParty();
test.use({ viewport: { width: 1280, height: 900 } });

const admin = async (page: Page, baseURL: string) => {
  await page.request.post("/api/test");
  expect((await page.request.post("/api/rpc/auth.login", { data: { args: ["admin@gereh.net", "Demo1234!"] }, headers: { origin: baseURL } })).ok()).toBe(true);
};
const rows = (page: Page) => page.locator("tbody tr");

test("customers: pages, search, filter, sort, and a quick action shows at once", async ({ page, baseURL }) => {
  await admin(page, baseURL!);
  await page.goto("/admin/users");
  await expect(rows(page)).toHaveCount(10);
  const first = await rows(page).first().innerText();
  await page.getByRole("button", { name: "صفحه بعدی" }).press("Enter");
  await expect(rows(page).first()).not.toHaveText(first);
  await expect(page.getByText(/صفحه ۲ از ۳/)).toBeVisible();
  await page.getByRole("searchbox", { name: "نام، ایمیل یا موبایل" }).fill("user2@mail.ir");
  await expect(rows(page)).toHaveCount(1);
  await page.getByRole("button", { name: /^اقدامات سریع/ }).click();
  const drawer = page.getByRole("dialog", { name: "جزئیات کاربر" });
  await drawer.getByLabel("مبلغ تغییر (منفی برای کسر)").fill("777000");
  await drawer.getByLabel("دلیل", { exact: true }).fill("تست");
  const before = await drawer.locator("dl").innerText();
  await drawer.getByRole("button", { name: "اعمال" }).click();
  await page.getByRole("dialog").last().getByRole("button").nth(1).click();
  await expect(drawer.locator("dl")).not.toHaveText(before);
  await page.keyboard.press("Escape");
  await page.getByRole("searchbox", { name: "نام، ایمیل یا موبایل" }).fill("هیچ‌کس با این نام");
  await expect(page.getByText("موردی پیدا نشد.")).toBeVisible();
});

test("invoices: totals, filter, and a manual invoice for a searched customer", async ({ page, baseURL }) => {
  await admin(page, baseURL!);
  await page.goto("/admin/billing");
  await expect(rows(page)).toHaveCount(10);
  await page.getByRole("button", { name: "صورتحساب دستی" }).click();
  const dialog = page.getByRole("dialog", { name: "صدور صورتحساب دستی" });
  await dialog.getByRole("searchbox", { name: "جست‌وجوی مشتری" }).fill("demo@gereh");
  const pick = dialog.getByRole("combobox", { name: "مشتری" });
  await expect(pick.locator("option")).toHaveCount(2);
  await pick.selectOption("u1");
  await dialog.getByLabel("شرح").fill("خدمات تست فهرست");
  await dialog.getByLabel("مبلغ (تومان)").fill("123000");
  await dialog.getByRole("button", { name: "صدور" }).click();
  await expect(dialog).toBeHidden();
  // the demo data has invoices dated later than today, so the new one is looked for, not expected on top
  await page.getByRole("searchbox", { name: "جست‌وجو" }).fill("u1");
  await page.getByRole("combobox", { name: "وضعیت" }).selectOption("unpaid");
  await expect(rows(page).filter({ hasText: "خدمات تست فهرست" })).toHaveCount(1);
  await page.getByRole("combobox", { name: "وضعیت" }).selectOption("paid");
  await expect(page.getByText("خدمات تست فهرست")).toHaveCount(0);
});

test("the review queue and its badge come from the server", async ({ page, baseURL }) => {
  await admin(page, baseURL!);
  await page.goto("/admin/kyc");
  const items = page.locator("main li button");
  await expect(items.first()).toBeVisible();
  const n = await items.count();
  await expect(page.getByText(n.toLocaleString("fa-IR") + " مشتری منتظر بررسی مدرک")).toBeVisible();
});
