/* SEC-01: someone can sign up with an address that is not theirs. When the real owner of the mailbox later uses
   «ورود با گوگل», whoever made the account must be locked out of it. */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { totp } from "@/lib/totp";
import { readAuth } from "@/server/auth";
import { apiTokens, notifyChannels, passkeys, sessions, users } from "@/server/db/schema";
import { finishGoogle, setGoogleExchange, startGoogle } from "@/server/google";
import { outbox } from "@/server/messaging";
import { call, db, fails, fresh, jar } from "./helpers";

beforeEach(fresh);
afterEach(() => { delete process.env.GOOGLE_CLIENT_ID; delete process.env.GOOGLE_CLIENT_SECRET; });
const MAIL = "victim@example.com", PW = "Attacker-Pass-1";
const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";

async function google(sub: string, email: string) {
  process.env.GOOGLE_CLIENT_ID = "cid"; process.env.GOOGLE_CLIENT_SECRET = "s";
  const url = new URL(await startGoogle(await db(), "/panel", null));
  const c = { iss: "https://accounts.google.com", aud: "cid", exp: Math.floor(Date.now() / 1000) + 300, nonce: url.searchParams.get("nonce"), email_verified: true, sub, email };
  setGoogleExchange(async () => "h." + Buffer.from(JSON.stringify(c)).toString("base64url") + ".s");
  return finishGoogle(await db(), url.searchParams.get("state")!, "code");
}
const signUp = async () => { await db(); return (await call<{ userId: string }>("auth.register", { name: "ناشناس", email: MAIL, phone: "09120000999", password: PW })).userId; };
const user = async (id: string) => (await (await db()).select().from(users).where(eq(users.id, id)))[0];
const mailed = () => /(\d{6})/.exec(outbox.find((m) => m.to === MAIL && m.subject?.includes("تأیید ایمیل"))!.text)![1];
async function verifyEmail() { await call("account.emailCode"); await call("account.emailVerify", mailed(), PW); }

describe("Google sign-in on an account whose email was never verified", () => {
  it("connects it and drops the password, sessions, passkeys and notification channels made before", async () => {
    const id = await signUp();
    const d = await db();
    await d.insert(passkeys).values({ id: "pk", userId: id, publicKey: "x" });
    await d.insert(notifyChannels).values({ id: "ch", userId: id, kind: "webhook", target: "https://evil.example/h" });
    const r = await google("victim-sub", MAIL);
    expect(r).toMatchObject({ linked: true, user: { id, googleSub: "victim-sub", passwordHash: null } });
    expect(r.user.emailVerifiedAt).toBeInstanceOf(Date);
    for (const tb of [sessions, passkeys, notifyChannels]) expect(await d.select().from(tb).where(eq(tb.userId, id))).toEqual([]);
    jar.clear();
    expect(await fails("auth.login", MAIL, PW)).toContain("درست نیست");
    expect(outbox.some((m) => m.to === MAIL && m.text.includes("رمز قبلی"))).toBe(true);
  });

  it("the callback route signs the person in with a new session, even when they came in through the old one", async () => {
    const id = await signUp();
    const before = jar.get("gereh_sid");
    process.env.GOOGLE_CLIENT_ID = "cid"; process.env.GOOGLE_CLIENT_SECRET = "s";
    const url = new URL(await startGoogle(await db(), "/panel", null));
    const c = { iss: "https://accounts.google.com", aud: "cid", exp: Math.floor(Date.now() / 1000) + 300, nonce: url.searchParams.get("nonce"), email_verified: true, sub: "v2", email: MAIL };
    setGoogleExchange(async () => "h." + Buffer.from(JSON.stringify(c)).toString("base64url") + ".s");
    const { GET } = await import("@/app/api/auth/google/callback/route");
    await GET(new Request("http://localhost/api/auth/google/callback?code=x&state=" + url.searchParams.get("state")));
    expect(jar.get("gereh_sid")).not.toBe(before);
    expect((await readAuth(await db()))?.uid).toBe(id);
    expect(await (await db()).select().from(sessions).where(eq(sessions.userId, id))).toHaveLength(1);
  });

  it("does not guess when the account holds 2FA or API keys: it is left alone and the person is told what to do", async () => {
    const id = await signUp();
    await call("account.createToken", { name: "ci", scope: "read-write", expires: "بدون انقضا" });
    await expect(google("victim-sub", MAIL)).rejects.toThrow("تأیید نشده");
    expect((await user(id)).googleSub).toBeNull();
    await (await db()).delete(apiTokens).where(eq(apiTokens.userId, id));
    await call("account.setTwofa", true, SECRET, await totp(SECRET));
    await expect(google("victim-sub", MAIL)).rejects.toThrow("تأیید نشده");
    expect(await user(id)).toMatchObject({ googleSub: null, twofaSecret: SECRET });
  });

  it("a verified account is connected as before: password and sessions stay", async () => {
    const id = await signUp();
    await verifyEmail();
    const r = await google("own-sub", MAIL);
    expect(r).toMatchObject({ linked: true, user: { id } });
    jar.clear();
    expect(await call("auth.login", MAIL, PW)).toMatchObject({ userId: id });
  });

  it("an account Google creates is verified from the start", async () => {
    expect((await google("g-9", "fresh@example.com")).user.emailVerifiedAt).toBeInstanceOf(Date);
  });
});

describe("verifying the email", () => {
  it("takes the mailed code and the account's password together", async () => {
    const id = await signUp();
    expect((await user(id)).emailVerifiedAt).toBeNull();
    outbox.length = 0;
    await call("account.emailCode");
    // the mailbox owner who does not know the password must not approve a stranger's password
    expect(await fails("account.emailVerify", mailed(), "wrong-Pass-1")).toContain("رمز");
    expect(await fails("account.emailVerify", mailed() === "000000" ? "111111" : "000000", PW)).toContain("درست نیست");
    expect((await user(id)).emailVerifiedAt).toBeNull();
    await call("account.emailVerify", mailed(), PW);
    expect((await user(id)).emailVerifiedAt).toBeInstanceOf(Date);
    expect(await fails("account.emailCode")).toContain("قبلاً تأیید");
  });

  it("signing in with an emailed code alone does not count: the password could be someone else's", async () => {
    const id = await signUp();
    jar.clear(); outbox.length = 0;
    await call("auth.sendOtp", MAIL);
    await call("auth.verifyOtp", MAIL, /(\d{6})/.exec(outbox.find((m) => m.to === MAIL)!.text)![1]);
    expect((await user(id)).emailVerifiedAt).toBeNull();
  });
});
