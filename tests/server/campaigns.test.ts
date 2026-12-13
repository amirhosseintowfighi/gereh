import { and, eq, like } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { AudiencePreview, CampaignResult, CampaignView } from "@/lib/campaigns";
import { autoAlerts, openLink, unsubscribe } from "@/server/campaigns";
import { campaignRecipients, campaigns, hosting, invoices, notifications, users } from "@/server/db/schema";
import { outbox } from "@/server/messaging";
import { hashPassword } from "@/server/password";
import { drain } from "@/server/worker";
import { asAdmin, asUser, call, db, fails, fresh, jar, login } from "./helpers";

beforeEach(fresh);

const PW = "Demo1234!";
/** a customer who signed up just now: no services, no purchases */
async function newcomer(id = "u-new", phone = "09350000001") {
  await (await db()).insert(users).values({ id, name: "نیلوفر تازه", email: id + "@mail.ir", phone, passwordHash: await hashPassword(PW), referralCode: "NEW" + id.slice(-3).toUpperCase(), notifPrefs: {} });
}
const preview = (audience: Record<string, unknown>, kind = "news") => call<AudiencePreview>("campaigns.preview", audience, kind);
const idsOf = async (cid: string) => (await (await db()).select().from(campaignRecipients).where(eq(campaignRecipients.campaignId, cid))).map((r) => r.userId).sort();
const sendJobs = async () => drain(await db(), 50, { only: ["campaign.send"] });

describe("audiences", () => {
  it("segments: staff and suspended accounts are never included", async () => {
    await asAdmin();
    const recent = (await preview({ segment: "new", days: 1 })).total;
    await newcomer();
    const all = await preview({ segment: "all" });
    const d = await db();
    const customers = (await d.select().from(users).where(eq(users.role, "user"))).filter((u) => u.status !== "suspended");
    expect(all.total).toBe(customers.length);
    expect((await preview({ segment: "new", days: 1 })).total).toBe(recent + 1);
    const inactive = await preview({ segment: "inactive" });
    const active = await preview({ segment: "active" });
    expect(inactive.total + active.total).toBe(all.total);
    expect((await preview({ segment: "users", users: ["demo@gereh.net", "09350000001", "admin@gereh.net"] })).total).toBe(2); // the admin is staff
    // u1 has servers; with a small balance it is in "low balance", the newcomer (no service) is not
    await d.update(users).set({ balance: 500 }).where(eq(users.id, "u1"));
    const low = await preview({ segment: "users", users: ["demo@gereh.net"] });
    expect(low.total).toBe(1);
    expect((await preview({ segment: "lowBalance", amount: 1000 })).sample).toContain("امیر رضایی");
    // reach respects the customer's own switches: u1 turned news emails off in the demo data
    expect(low.optedOut.email).toBe(1);
    expect((await preview({ segment: "users", users: ["demo@gereh.net"] }, "alert")).optedOut.email).toBe(0);
  });

  it("only staff with the announcements permission", async () => {
    await asUser();
    await fails("campaigns.list");
    await login("kaveh@gereh.net"); // support
    await fails("campaigns.list");
    await asAdmin();
    expect(await call("campaigns.list")).toEqual([]);
  });
});

describe("sending", () => {
  it("sends to the group on each channel, personal links and code, honours opt-outs, never twice", async () => {
    await newcomer();
    await asAdmin();
    const id = await call<string>("campaigns.save", {
      name: "تخفیف یلدا", kind: "offer", audience: { segment: "users", users: ["demo@gereh.net", "u-new@mail.ir"] }, channels: ["inapp", "email", "sms"],
      subject: "یلدا مبارک {name}", body: "سلام {name}، {discount} تخفیف با کد {code}: {link}", smsText: "گره: {discount} تخفیف با {code} {link}",
      target: "/vps", coupon: { mode: "new", code: "YALDA30", type: "percent", value: 30, days: 10 },
    });
    const [c] = await call<CampaignView[]>("campaigns.list");
    expect(c).toMatchObject({ id, status: "draft", coupon: { code: "YALDA30", value: 30 } });
    expect(c.slug).toMatch(/^c[a-z0-9]+$/);
    outbox.length = 0;
    expect(await call("campaigns.send", id, null)).toEqual({ total: 2 });
    await sendJobs();
    const d = await db();
    const [row] = await d.select().from(campaigns).where(eq(campaigns.id, id));
    expect(row.status).toBe("sent");
    expect(row.stats).toMatchObject({ recipients: 2, inapp: 2, email: 1, sms: 2, optedOut: 1, failed: 0 });
    expect(await idsOf(id)).toEqual(["u-new", "u1"]);
    // the newcomer's email: name, code, their own link and an unsubscribe link
    const mail = outbox.find((m) => m.channel === "email" && m.to === "u-new@mail.ir")!;
    const [r] = await d.select().from(campaignRecipients).where(and(eq(campaignRecipients.campaignId, id), eq(campaignRecipients.userId, "u-new")));
    expect(mail.subject).toBe("یلدا مبارک نیلوفر تازه");
    expect(mail.text).toContain("۳۰٪ تخفیف با کد YALDA30");
    expect(mail.text).toContain("/c/" + c.slug + "?r=" + r.token);
    expect(mail.text).toContain("/unsub/" + r.token);
    expect(outbox.some((m) => m.channel === "email" && m.to === "demo@gereh.net")).toBe(false); // u1 switched news emails off
    expect(outbox.filter((m) => m.channel === "sms").map((m) => m.to).sort()).toEqual(["09121234567", "09350000001"]);
    expect((await d.select().from(notifications).where(eq(notifications.userId, "u-new"))).some((n) => n.text.includes("یلدا مبارک"))).toBe(true);
    // done: sending again is refused, and a stray job sends nothing
    expect(await fails("campaigns.send", id, null)).toContain("قبلا");
    const before = outbox.length;
    await call("campaigns.duplicate", id);
    await sendJobs();
    expect(outbox.length).toBe(before);
  });

  it("goes out in batches past the batch size", async () => {
    const d = await db();
    await asAdmin();
    const recent = (await preview({ segment: "new", days: 1 }, "alert")).total;
    const pw = await hashPassword(PW);
    await d.insert(users).values(Array.from({ length: 130 }, (_, i) => ({ id: "ub-" + String(i).padStart(3, "0"), name: "مشتری " + i, email: "b" + i + "@mail.ir", passwordHash: pw, referralCode: "B" + i, notifPrefs: {} })));
    await asAdmin();
    const id = await call<string>("campaigns.save", { name: "گروهی", kind: "alert", audience: { segment: "new", days: 1 }, channels: ["inapp"], subject: "تعمیرات شبانه", body: "" });
    await call("campaigns.send", id, null);
    await sendJobs();
    const [row] = await d.select().from(campaigns).where(eq(campaigns.id, id));
    expect(row).toMatchObject({ status: "sent", stats: { recipients: recent + 130, inapp: recent + 130 } });
  });

  it("schedules for later and can be cancelled", async () => {
    await asAdmin();
    const id = await call<string>("campaigns.save", { name: "بعدا", kind: "news", audience: { segment: "all" }, channels: ["inapp"], subject: "خبر" });
    expect(await fails("campaigns.send", id, { date: "1400/01/01", time: "10:00" })).toContain("گذشته");
    await call("campaigns.send", id, { date: "۱۴۲۰/۰۱/۰۱", time: "۱۰:۳۰" });
    await sendJobs();
    expect((await (await db()).select().from(campaigns).where(eq(campaigns.id, id)))[0].status).toBe("scheduled");
    await call("campaigns.cancel", id);
    expect((await (await db()).select().from(campaigns).where(eq(campaigns.id, id)))[0].status).toBe("cancelled");
    expect(await idsOf(id)).toEqual([]);
  });

  it("test message goes to the staff member only", async () => {
    await asAdmin();
    const id = await call<string>("campaigns.save", { name: "آزمایش", kind: "news", audience: { segment: "all" }, channels: ["inapp", "email"], subject: "سلام {name}" });
    outbox.length = 0;
    expect(await call("campaigns.test", id)).toEqual(["inapp", "email"]);
    expect(outbox.map((m) => m.to)).toEqual(["admin@gereh.net"]);
    expect(await idsOf(id)).toEqual([]);
  });
});

describe("links and sales", () => {
  it("a link counts clicks, sign-ups and the orders that came from it", async () => {
    await asAdmin();
    expect(await fails("campaigns.save", { name: "بیرونی", kind: "link", audience: { segment: "all" }, channels: [], slug: "insta", target: "https://evil.example" })).toContain("مسیری در همین سایت");
    const id = await call<string>("campaigns.save", { name: "اینستاگرام", kind: "link", audience: { segment: "all" }, channels: [], slug: "insta", target: "/hosting", coupon: { mode: "new", code: "INSTA10", type: "percent", value: 10 } });
    const d = await db();
    const hit = await openLink(d, "insta", "", "visitor-1", null);
    expect(hit).toEqual({ target: "/hosting", campaignId: id, coupon: "INSTA10" });
    await openLink(d, "insta", "", "visitor-1", null);
    await openLink(d, "insta", "", "visitor-2", null);
    expect(await openLink(d, "nope", "", "v", null)).toBeNull();

    // the browser keeps the campaign: sign-up and checkout are credited to it
    jar.clear();
    jar.set("gereh_cmp", id);
    await call("auth.register", { name: "مشتری اینستا", email: "insta@mail.ir", phone: "09350000009", password: "Strong-pass-1" });
    const [u] = await d.select().from(users).where(eq(users.email, "insta@mail.ir"));
    expect(u.campaignId).toBe(id);
    await d.update(users).set({ balance: 50_000_000 }).where(eq(users.id, u.id));
    const inv = await call<{ id: string }>("billing.checkout", [{ t: "hosting", plan: "h1", yearly: false }], "INSTA10");
    await call("billing.pay", inv.id, "wallet");
    // the code alone credits the campaign too, without its cookie
    jar.delete("gereh_cmp");
    const inv2 = await call<{ id: string }>("billing.checkout", [{ t: "hosting", plan: "h1", yearly: false }], "INSTA10");
    const tagged = await d.select().from(invoices).where(eq(invoices.campaignId, id));
    expect(tagged.map((i) => i.id).sort()).toEqual([inv.id, inv2.id].sort());

    await asAdmin();
    const r = await call<CampaignResult>("campaigns.result", id);
    expect(r).toMatchObject({ clicks: 3, visitors: 2, signups: 1, orders: 2, paidOrders: 1, couponUses: 2 });
    expect(r.revenue).toBeGreaterThan(0);
    expect(r.daily.at(-1)).toMatchObject({ clicks: 3 });
    expect(r.daily.at(-1)!.revenue).toBe(r.revenue);
  });

  it("a recipient's click and later purchases are counted; unsubscribe switches news off", async () => {
    await asAdmin();
    const id = await call<string>("campaigns.save", { name: "خبر", kind: "news", audience: { segment: "users", users: ["demo@gereh.net"] }, channels: ["inapp"], subject: "جدید", body: "ببینید: {link}", target: "/paas" });
    await call("campaigns.send", id, null);
    await sendJobs();
    const d = await db();
    const [rc] = await d.select().from(campaignRecipients).where(eq(campaignRecipients.campaignId, id));
    const [c] = await d.select().from(campaigns).where(eq(campaigns.id, id));
    await openLink(d, c.slug!, rc.token, "v-u1", "u1");
    // u1 buys afterwards without the link or a code: "influenced", not "direct"
    await asUser();
    const inv = await call<{ id: string }>("billing.checkout", [{ t: "hosting", plan: "h1", yearly: false }]);
    await call("billing.pay", inv.id, "wallet");
    await asAdmin();
    const r = await call<CampaignResult>("campaigns.result", id);
    expect(r).toMatchObject({ recipientsClicked: 1, orders: 0, influencedOrders: 1 });
    expect(r.influencedRevenue).toBeGreaterThan(0);
    expect(await call<unknown[]>("campaigns.recipients", id, "clicked")).toHaveLength(1);

    expect(await unsubscribe(d, rc.token)).toBe(true);
    expect(await unsubscribe(d, "not-a-token")).toBe(false);
    const [u] = await d.select().from(users).where(eq(users.id, "u1"));
    expect(u.notifPrefs).toMatchObject({ news_email: false, news_sms: false, news_telegram: false, billing_email: true });
  });

  it("the /c/ route redirects to the page and sets the campaign and code cookies", async () => {
    await asAdmin();
    await call<string>("campaigns.save", { name: "لینک", kind: "link", audience: { segment: "all" }, channels: [], slug: "spring", target: "/vps?x=1", coupon: { mode: "new", code: "SPRING5", type: "fixed", value: 50000 } });
    const { GET } = await import("@/app/c/[slug]/route");
    const res = await GET(new Request("http://localhost/c/spring"), { params: Promise.resolve({ slug: "spring" }) } as never);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toMatch(/\/vps\?x=1$/);
    const set = res.headers.getSetCookie().join("\n");
    expect(set).toMatch(/gereh_cmp=cmp-/);
    expect(set).toContain("gereh_coupon=SPRING5");
  });
});

describe("automatic alerts", () => {
  it("low balance once until it recovers; service ending at each step once", async () => {
    await asAdmin();
    await call("campaigns.saveAutoAlerts", { expiring: { on: true, days: [3, 7], channels: ["inapp"] }, lowBalance: { on: true, amount: 1_000_000, channels: ["inapp"] } });
    const d = await db();
    await d.update(users).set({ balance: 100 }).where(eq(users.id, "u1"));
    const [h] = await d.select().from(hosting).where(eq(hosting.userId, "u1")).limit(1);
    await d.update(hosting).set({ status: "active", expiresAt: new Date(Date.now() + 2 * 86400_000) }).where(eq(hosting.id, h.id));
    await autoAlerts(d);
    await autoAlerts(d);
    const mine = async () => (await d.select().from(notifications).where(and(eq(notifications.userId, "u1"), like(notifications.text, "%" + "تمام" + "%")))).map((n) => n.text);
    const texts = await mine();
    expect(texts.filter((t) => t.includes("موجودی کیف پول"))).toHaveLength(1);
    expect(texts.filter((t) => t.includes("هاست " + h.domain))).toHaveLength(1);
    // recharged, then low again: one more alert
    await d.update(users).set({ balance: 5_000_000 }).where(eq(users.id, "u1"));
    await autoAlerts(d);
    await d.update(users).set({ balance: 100 }).where(eq(users.id, "u1"));
    await autoAlerts(d);
    expect((await mine()).filter((t) => t.includes("موجودی کیف پول"))).toHaveLength(2);
  });
});
