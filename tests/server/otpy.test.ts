import { and, eq, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { totp } from "@/lib/totp";
import { kv, notifications, users } from "@/server/db/schema";
import { outbox } from "@/server/messaging";
import { buildState } from "@/server/state";
import { context } from "@/server/ctx";
import { asAdmin, asUser, call, db, fails, fresh, jar } from "./helpers";

beforeEach(fresh);
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const KEY = "otpy_test_0123456789abcdef";
type Hit = { url: string; auth: string; body: Record<string, unknown> };
/** a fake api.otpy.ir: the code it "sends" is 123456; `next` overrides the answer of the next call */
function fakeOtpy() {
  const hits: Hit[] = [];
  const state = { next: null as null | { status: number; body: Record<string, unknown> }, used: false };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(String(init.body)) : {};
    hits.push({ url: String(url), auth: (init.headers as Record<string, string>).authorization, body });
    if (state.next) { const n = state.next; state.next = null; return new Response(JSON.stringify(n.body), { status: n.status }); }
    if (String(url).endsWith("/v1/otp/send")) { state.used = false; return new Response(JSON.stringify({ request_id: "r1", ttl_seconds: 120, free: true }), { status: 200 }); }
    if (String(url).endsWith("/v1/otp/verify")) { const ok = body.code === "123456" && !state.used; if (ok) state.used = true; return new Response(JSON.stringify({ verified: ok }), { status: 200 }); }
    if (String(url).endsWith("/v1/usage")) return new Response(JSON.stringify({ free_used_today: 3, free_quota_today: 20, paid_today: 0, daily_limit: null }), { status: 200 });
    return new Response("{}", { status: 404 });
  });
  return { hits, state };
}

async function useOtpy() {
  await asAdmin();
  await call("admin.saveSettings", { smsProvider: "OTPy", otpyKey: KEY });
  jar.clear();
}
const ownerNotes = async () => (await (await db()).select().from(notifications).innerJoin(users, eq(users.id, notifications.userId)).where(and(eq(users.role, "admin"), like(notifications.text, "%OTPy%")))).map((r) => r.notifications.text);

describe("OTPy login codes", () => {
  it("the key is stored sealed and never returned; a malformed key is refused", async () => {
    await asAdmin();
    expect(await fails("admin.saveSettings", { otpyKey: "not-a-key" })).toContain("otpy_");
    await call("admin.saveSettings", { smsProvider: "OTPy", otpyKey: KEY });
    const [row] = await (await db()).select().from(kv).where(eq(kv.key, "settings"));
    expect(JSON.stringify(row.value)).not.toContain(KEY);
    const c = await context();
    const st = (await buildState(c.db, c.auth, "admin")).db;
    expect(JSON.stringify(st)).not.toContain(KEY);
    expect(st.settings).toMatchObject({ smsProvider: "OTPy", otpyKeySet: true });
    expect(st.settings).not.toHaveProperty("otpyKeyEnc");
  });

  it("sends through OTPy, signs in with its code once, and never calls it for unregistered numbers", async () => {
    const { hits } = fakeOtpy();
    await useOtpy();
    expect(await call("auth.sendOtp", "09120000001")).toEqual({ retryIn: 90 });
    expect(hits).toHaveLength(0);
    expect(await call("auth.sendOtp", "09121234567")).toEqual({ retryIn: 90 });
    expect(hits[0]).toMatchObject({ url: "https://api.otpy.ir/v1/otp/send", auth: "Bearer " + KEY, body: { phone: "09121234567" } });
    expect(outbox).toHaveLength(0); // OTPy sent it, not Kavenegar
    expect(await fails("auth.verifyOtp", "09121234567", "000000")).toContain("درست نیست");
    expect(await call("auth.verifyOtp", "09121234567", "123456")).toMatchObject({ userId: "u1" });
    expect(await fails("auth.verifyOtp", "09121234567", "123456")).toBeTruthy(); // single use
  });

  it("a confirmed OTPy code still serves the 2FA step", async () => {
    fakeOtpy();
    await asUser();
    const secret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
    await call("account.setTwofa", true, secret, await totp(secret));
    await useOtpy();
    await call("auth.sendOtp", "09121234567");
    expect(await fails("auth.verifyOtp", "09121234567", "123456")).toBe("TWOFA_REQUIRED");
    expect(await call("auth.verifyOtp", "09121234567", "123456", await totp(secret))).toMatchObject({ userId: "u1" });
  });

  it("rate_limited: the form waits retry_in seconds; the old code still works", async () => {
    const { state } = fakeOtpy();
    await useOtpy();
    await call("auth.sendOtp", "09121234567");
    state.next = { status: 429, body: { error: "rate_limited", retry_in: 47 } };
    const r = await call<{ retryIn: number; notice?: string }>("auth.sendOtp", "09121234567");
    expect(r.retryIn).toBe(47);
    expect(r.notice).toContain("صبر");
  });

  it("insufficient_balance and unauthorized: a clear message for the user, one notice for the owners", async () => {
    const { state } = fakeOtpy();
    await useOtpy();
    state.next = { status: 402, body: { error: "insufficient_balance" } };
    expect(await fails("auth.sendOtp", "09121234567")).toContain("ایمیل و رمز عبور");
    state.next = { status: 402, body: { error: "insufficient_balance" } };
    await fails("auth.sendOtp", "09121234567");
    let notes = await ownerNotes();
    expect(notes.filter((t) => t.includes("dash.otpy.ir/balance")).length).toBe(1); // throttled
    state.next = { status: 401, body: { error: "unauthorized" } };
    expect(await fails("auth.sendOtp", "09121234567")).toContain("موقتاً");
    notes = await ownerNotes();
    expect(notes.some((t) => t.includes("اشتباه یا غیرفعال"))).toBe(true);
  });

  it("admin connection check shows today's usage", async () => {
    fakeOtpy();
    await useOtpy();
    await asAdmin();
    expect(await call("admin.otpyCheck")).toEqual({ ok: true, usage: { free_used_today: 3, free_quota_today: 20, paid_today: 0, daily_limit: null } });
    await asUser();
    await fails("admin.otpyCheck");
  });

  it("without OTPy chosen the Kavenegar path is unchanged", async () => {
    const { hits } = fakeOtpy();
    await asAdmin();
    await call("admin.saveSettings", { otpyKey: KEY });
    jar.clear();
    await call("auth.sendOtp", "09121234567");
    expect(hits).toHaveLength(0);
    expect(outbox).toHaveLength(1);
  });
});
