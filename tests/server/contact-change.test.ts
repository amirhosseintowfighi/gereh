/* SEC-02: a signed-in session alone never moves the account's email or mobile. It takes the password (and the 2FA code
   when it is on), a code sent to the new destination, and the old destination is told. */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { totp } from "@/lib/totp";
import { activity, sessions, users } from "@/server/db/schema";
import { outbox } from "@/server/messaging";
import { DEMO_PASSWORD } from "@/server/seed";
import { asAdmin, asUser, call, db, fails, fresh, jar } from "./helpers";

beforeEach(fresh);
const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const NEW = "new-owner@example.com";
const me = async (id = "u1") => (await (await db()).select().from(users).where(eq(users.id, id)))[0];
const codeTo = (to: string) => /(\d{6})/.exec(outbox.find((m) => m.to === to && /\d{6}/.test(m.text))?.text ?? "")?.[1] ?? "";
const pw = { password: DEMO_PASSWORD };

describe("changing the email or mobile", () => {
  it("the profile form no longer changes them, and still saves name and company", async () => {
    await asUser();
    const u = await me();
    expect(await fails("account.updateProfile", { email: NEW })).toContain("تأیید");
    expect(await fails("account.updateProfile", { phone: "09351110003" })).toContain("تأیید");
    await call("account.updateProfile", { name: "نام تازه", company: "شرکت", email: u.email, phone: u.phone }); // unchanged ones are fine
    expect(await me()).toMatchObject({ name: "نام تازه", company: "شرکت", email: u.email, phone: u.phone });
  });

  it("no password or a wrong one: refused, and no code goes out", async () => {
    await asUser(); outbox.length = 0;
    expect(await fails("account.contactStart", "email", NEW, {})).toContain("رمز");
    expect(await fails("account.contactStart", "email", NEW, { password: "wrong" })).toContain("رمز");
    expect(outbox).toEqual([]);
  });

  it("with 2FA on, the password is not enough and neither is the app code alone", async () => {
    await asUser();
    await call("account.setTwofa", true, SECRET, await totp(SECRET));
    outbox.length = 0;
    expect(await fails("account.contactStart", "email", NEW, pw)).toContain("دومرحله‌ای");
    expect(await fails("account.contactStart", "email", NEW, { tfa: await totp(SECRET) })).toContain("رمز");
    expect(outbox).toEqual([]);
    await call("account.contactStart", "email", NEW, { ...pw, tfa: await totp(SECRET) });
    expect(codeTo(NEW)).toHaveLength(6);
  });

  it("email: the code from the new mailbox finishes it; the old address is told and the log has it", async () => {
    await asUser();
    const old = (await me()).email; outbox.length = 0;
    await call("account.contactStart", "email", "New-Owner@Example.com", pw);
    expect((await me()).email).toBe(old);
    expect(await fails("account.contactFinish", "email", NEW, codeTo(NEW) === "000000" ? "111111" : "000000")).toContain("درست نیست");
    await call("account.contactFinish", "email", NEW, codeTo(NEW));
    expect((await me()).email).toBe(NEW);
    expect(outbox.some((m) => m.to === old && m.text.includes("ایمیل"))).toBe(true);
    const log = await (await db()).select().from(activity).where(eq(activity.userId, "u1"));
    expect(log.some((a) => a.text.includes("تغییر ایمیل"))).toBe(true);
    expect(await fails("account.contactFinish", "email", NEW, "123456")).toBeTruthy(); // the code is used up
  });

  it("mobile: the SMS code to the new number finishes it; the old number and the email are told", async () => {
    await asUser();
    const u = await me(); outbox.length = 0;
    await call("account.contactStart", "phone", "09351110003", pw);
    await call("account.contactFinish", "phone", "09351110003", codeTo("09351110003"));
    expect((await me()).phone).toBe("09351110003");
    expect(outbox.some((m) => m.channel === "sms" && m.to === u.phone)).toBe(true);
    expect(outbox.some((m) => m.channel === "email" && m.to === u.email)).toBe(true);
    const o = await call<{ steps: { id: string; done: boolean }[] }>("account.onboarding");
    expect(o.steps.find((s) => s.id === "phone")!.done).toBe(true);
  });

  it("the code works only for the value and the session that asked", async () => {
    await asUser(); outbox.length = 0;
    await call("account.contactStart", "email", NEW, pw);
    const code = codeTo(NEW);
    expect(await fails("account.contactFinish", "email", "someone-else@example.com", code)).toContain("دوباره");
    const first = new Map(jar);
    await asUser(); // another device signed in to the same account
    expect(await fails("account.contactFinish", "email", NEW, code)).toContain("دوباره");
    jar.clear(); first.forEach((v, k) => jar.set(k, v));
    await call("account.contactFinish", "email", NEW, code);
    expect((await me()).email).toBe(NEW);
  });

  it("an address of another account is refused", async () => {
    await asUser();
    expect(await fails("account.contactStart", "email", "admin@gereh.net", pw)).toContain("حساب دیگری");
  });

  it("an account without a password proves its current mailbox first", async () => {
    await asUser();
    const old = (await me()).email;
    await (await db()).update(users).set({ passwordHash: null }).where(eq(users.id, "u1"));
    expect(await call("account.reauth")).toEqual({ password: false, twofa: false });
    outbox.length = 0;
    expect(await fails("account.contactStart", "email", NEW, {})).toContain("ایمیل فعلی");
    await call("account.reauthCode");
    expect(outbox.map((m) => m.to)).toEqual([old]);
    await call("account.contactStart", "email", NEW, { mailCode: codeTo(old) });
    await call("account.contactFinish", "email", NEW, codeTo(NEW));
    expect((await me()).email).toBe(NEW);
  });

  it("staff working in the customer's account cannot do it, nor save them through the profile", async () => {
    await asAdmin();
    await call("admin.impersonate", "u1");
    expect(await fails("account.contactStart", "email", NEW, pw)).toContain("صاحب حساب");
    expect(await fails("account.updateProfile", { email: NEW })).toContain("تأیید");
  });

  it("password guesses are limited", async () => {
    await asUser();
    for (let i = 0; i < 5; i++) await fails("account.contactStart", "email", NEW, { password: "wrong" });
    expect(await fails("account.contactStart", "email", NEW, pw)).toContain("تعداد تلاش");
    expect(await (await db()).select().from(sessions).where(eq(sessions.userId, "u1"))).toHaveLength(1);
  });
});
