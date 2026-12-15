/* AI spend guards: alerts at 80% and 100% of a key's or project's cap (once per period), a monthly AI limit per team
   member (their keys and panel use), and notices to recent users when a model's price changes. */
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gateway } from "@/server/ai/gateway";
import { aiConfig, repriceFromUsd } from "@/server/ai/openrouter";
import { capAlerts, capLevel } from "@/server/ai/reports";
import { createKey } from "@/server/ai/service";
import { setAiUpstream } from "@/server/ai/upstream";
import { aiKeys, aiModels, aiProjects, aiUsage, notifications, teamMembers, users } from "@/server/db/schema";
import { asUser, call, db, fresh, jar } from "./helpers";

beforeEach(async () => { await fresh(); setAiUpstream(null); });
afterEach(() => setAiUpstream(null));

const notes = async (userId: string) => (await (await db()).select().from(notifications).where(eq(notifications.userId, userId))).map((n) => n.text);
const usage = (o: Partial<typeof aiUsage.$inferInsert> & { charged: number }) => ({ id: "req_" + Math.random().toString(36).slice(2), userId: "u1", model: "gpt-5.6-luna", format: "openai" as const, status: "success" as const, ...o });
const chat = async (key: string) => gateway(await db(), new Request("https://api.gereh.dev/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key }, body: JSON.stringify({ model: "gpt-5.6-luna", messages: [{ role: "user", content: "سلام" }], max_tokens: 50 }) }), "v1/chat/completions");

describe("cap alerts", () => {
  it("levels", () => {
    expect([capLevel(79, 100), capLevel(80, 100), capLevel(100, 100), capLevel(5, 0)]).toEqual([0, 80, 100, 0]);
  });

  it("tells the owner at 80% and again at 100% of a key's daily cap and a project's monthly limit, once each", async () => {
    const d = await db();
    const { id } = await createKey(d, "u1", { name: "prod", models: [], dailyCap: 10_000, monthlyCap: 0, rpm: 60, expiresDays: 0 });
    await d.insert(aiProjects).values({ id: "pj-1", userId: "u1", name: "ربات", monthlyLimit: 50_000 });
    await d.insert(aiUsage).values([usage({ keyId: id, charged: 8_500 }), usage({ projectId: "pj-1", charged: 40_000 })]);
    expect(await capAlerts(d)).toBe(2);
    expect(await capAlerts(d)).toBe(0); // not again in the same period
    let n = await notes("u1");
    expect(n.some((t) => t.includes("۸۵٪") && t.includes("کلید «prod»"))).toBe(true);
    expect(n.some((t) => t.includes("۸۰٪") && t.includes("پروژه «ربات»"))).toBe(true);
    await d.insert(aiUsage).values(usage({ keyId: id, charged: 2_000 }));
    expect(await capAlerts(d)).toBe(1);
    n = await notes("u1");
    expect(n.some((t) => t.includes("سقف هزینه روزانه کلید «prod»") && t.includes("پر شد"))).toBe(true);
    // a revoked key is not watched
    await d.update(aiKeys).set({ status: "revoked" }).where(eq(aiKeys.id, id));
    await d.insert(aiUsage).values(usage({ projectId: "pj-1", charged: 10_000 }));
    expect(await capAlerts(d)).toBe(1); // only the project reaching 100%
  });
});

describe("team member AI limit", () => {
  async function member() {
    await asUser();
    await call("team.invite", "sara@example.com", "tech", "http://localhost:3000");
    const { outbox } = await import("@/server/messaging");
    const token = /token=([\w-]+)/.exec(outbox.find((m) => m.subject?.startsWith("دعوت"))!.text)![1];
    jar.clear();
    await call("auth.register", { name: "سارا", email: "sara@example.com", phone: "09351112233", password: "Abcdefg1" });
    await call("team.accept", token);
    const [u] = await (await db()).select().from(users).where(eq(users.email, "sara@example.com"));
    return u.id;
  }

  it("a key a member makes counts against their monthly limit; the owner's keys do not", async () => {
    const sara = await member();
    const key = await call<string>("ai.createKey", { name: "sara-bot", models: [], dailyCap: 0, monthlyCap: 0, rpm: 60, expiresDays: 0 });
    const d = await db();
    expect((await d.select().from(aiKeys).where(eq(aiKeys.name, "sara-bot")))[0].createdBy).toBe(sara);
    expect((await chat(key)).status).toBe(200);
    expect((await d.select().from(aiUsage).where(eq(aiUsage.memberId, sara))).length).toBe(1);
    // the owner sets a limit below what she has spent
    await asUser();
    await call("team.setAiLimit", sara, 1);
    const r = await chat(key);
    expect(r.status).toBe(402);
    expect((await r.json()).error.code).toBe("member_budget_exceeded");
    const own = await createKey(d, "u1", { name: "owner", models: [], dailyCap: 0, monthlyCap: 0, rpm: 60, expiresDays: 0 });
    expect((await chat(own.key)).status).toBe(200);
    // the team page shows her spend; the alert reaches both
    expect(await capAlerts(d)).toBeGreaterThanOrEqual(1);
    expect((await notes(sara)).some((t) => t.includes("صاحب حساب"))).toBe(true);
    expect((await notes("u1")).some((t) => t.includes("عضو تیم «سارا»"))).toBe(true);
    // removed from the team: her old key counts as the owner's, without her limit
    await call("team.remove", sara);
    expect((await chat(key)).status).toBe(200);
  });

  it("only the owner sets limits, and only for their own members", async () => {
    const sara = await member();
    expect(await call("team.setAiLimit", sara, 5).catch((e: Error) => e.message)).toMatch(/صاحب|مجاز|دسترسی/);
    await asUser();
    await call("team.setAiLimit", sara, 250_000);
    expect((await (await db()).select().from(teamMembers).where(and(eq(teamMembers.ownerId, "u1"), eq(teamMembers.memberId, sara))))[0].aiMonthlyLimit).toBe(250_000);
  });
});

describe("price change notices", () => {
  it("tells customers who used a model in the last 30 days, once, with the change", async () => {
    const d = await db();
    await d.insert(aiUsage).values(usage({ model: "openai/gpt-5.5", charged: 100 }));
    const [m] = await d.select().from(aiModels).where(eq(aiModels.id, "openai/gpt-5.5"));
    expect(m.usd).toBeTruthy();
    const cfg = await aiConfig(d);
    await repriceFromUsd(d, { ...cfg, markup: 25 });
    const n = await notes("u1");
    expect(n.filter((t) => t.includes("قیمت مدل‌هایی که")).length).toBe(1);
    expect(n.find((t) => t.includes("قیمت مدل‌هایی که"))).toContain("+۲۵٪");
    // nobody else used it
    expect((await notes("u2")).some((t) => t.includes("قیمت مدل‌هایی که"))).toBe(false);
    // same prices again: no notice
    await repriceFromUsd(d, { ...cfg, markup: 25 });
    expect((await notes("u1")).filter((t) => t.includes("قیمت مدل‌هایی که")).length).toBe(1);
  });
});
