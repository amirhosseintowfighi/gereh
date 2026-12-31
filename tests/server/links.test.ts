/* SEC-14, SEC-15, SEC-16: no message text in addresses, no change on a GET, and signed pushes without a token in the URL */
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { campaignRecipients, paasApps, users } from "@/server/db/schema";
import { asAdmin, call, db, fresh } from "./helpers";
import { drain } from "@/server/worker";

beforeEach(fresh);
const flash = (r: Response) => decodeURIComponent(/gereh_flash=([^;]*)/.exec(r.headers.get("set-cookie") ?? "")?.[1] ?? "");

describe("SEC-14: messages after a redirect", () => {
  it("the bank callback keeps its message out of the address", async () => {
    const { GET } = await import("@/app/api/pay/callback/[gateway]/route");
    const r = await GET(new Request("http://localhost/api/pay/callback/zarinpal?Authority=nope&Status=OK"), { params: Promise.resolve({ gateway: "zarinpal" }) } as never);
    const to = new URL(r.headers.get("location")!);
    expect([to.pathname, to.search]).toEqual(["/panel/billing", "?failed=1"]);
    expect(flash(r)).toBe("تراکنش پیدا نشد.");
    expect(r.headers.get("set-cookie")).toMatch(/Max-Age=60/i);
  });
  it("so does a Google sign-in that failed", async () => {
    const { GET } = await import("@/app/api/auth/google/callback/route");
    const r = await GET(new Request("http://localhost/api/auth/google/callback?error=access_denied"));
    expect(new URL(r.headers.get("location")!).search).toBe("?error=google");
    expect(flash(r)).toContain("لغو شد");
  });
});

describe("SEC-15: the unsubscribe link", () => {
  it("changes nothing when it is only opened (mail scanners do that); the button on the page does", async () => {
    await asAdmin();
    const id = await call<string>("campaigns.save", { name: "خبر", kind: "news", audience: { segment: "users", users: ["demo@gereh.net"] }, channels: ["inapp"], subject: "جدید", body: "متن", target: "/paas" });
    await call("campaigns.send", id, null);
    const d = await db(); await drain(d, 50, { only: ["campaign.send"] });
    const [rc] = await d.select().from(campaignRecipients).where(eq(campaignRecipients.campaignId, id));
    const prefs = async () => (await d.select().from(users).where(eq(users.id, "u1")))[0].notifPrefs;
    const before = await prefs();
    const route = await import("@/app/unsub/[token]/route");
    const ctx = (token: string) => ({ params: Promise.resolve({ token }) }) as never;
    const page = await route.GET(new Request("http://localhost/unsub/" + rc.token), ctx(rc.token));
    expect(await page.text()).toMatch(/<form method="post"/);
    expect(await prefs()).toEqual(before);
    const done = await route.POST(new Request("http://localhost/unsub/" + rc.token, { method: "POST" }), ctx(rc.token));
    expect(await done.text()).toContain("لغو شد");
    expect(await prefs()).toMatchObject({ news_email: false, news_sms: false });
    expect(await (await route.POST(new Request("http://localhost/unsub/x", { method: "POST" }), ctx("not-a-token-1"))).text()).toContain("معتبر نیست");
  });
});

describe("SEC-16: git pushes", () => {
  const push = async (headers: Record<string, string>, body = JSON.stringify({ ref: "refs/heads/dev" })) => {
    const { POST } = await import("@/app/api/paas/hook/[app]/route");
    return POST(new Request("http://localhost/api/paas/hook/app-demo1", { method: "POST", body, headers: { "x-github-event": "push", ...headers } }), { params: Promise.resolve({ app: "app-demo1" }) } as never);
  };
  it("a body signed with the secret is accepted without a token in the address; a changed body or another secret is not", async () => {
    const [app] = await (await db()).select().from(paasApps).where(eq(paasApps.id, "app-demo1"));
    const body = JSON.stringify({ ref: "refs/heads/dev" });
    const sig = (secret: string) => ({ "x-hub-signature-256": "sha256=" + createHmac("sha256", secret).update(body).digest("hex") });
    expect((await push(sig(app.hookToken), body)).status).toBe(200);
    expect((await push(sig(app.hookToken), body + " ")).status).toBe(403);
    expect((await push(sig("another"), body)).status).toBe(403);
    expect((await push({ "x-hub-signature-256": "sha256=" })).status).toBe(403);
    expect((await push({})).status).toBe(403);
    expect((await push({ "x-gitlab-token": app.hookToken })).status).toBe(200); // GitLab's way, as before
  });
});
