import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { transactions, users } from "@/server/db/schema";
import { outbox } from "@/server/messaging";
import { asAdmin, call, db, fails, fresh, jar } from "./helpers";

type Ob = { hidden: boolean; steps: { id: string; done: boolean }[]; welcomeCredit: number; welcomeGranted: boolean; phone: string };
const step = (o: Ob, id: string) => o.steps.find((s) => s.id === id)!.done;
const lastCode = () => /(\d{6})/.exec(outbox[outbox.length - 1].text)![1];

async function signUp(email: string, phone: string) {
  jar.clear();
  await call("auth.register", { name: "مشتری تازه", email, phone, password: "Newbie1234!" });
  const [u] = await (await db()).select().from(users).where(eq(users.email, email));
  return u;
}
async function verifyPhone() {
  outbox.length = 0;
  await call("account.phoneCode");
  return call<{ credit: number }>("account.phoneVerify", lastCode());
}
const balance = async (id: string) => Number((await (await db()).select().from(users).where(eq(users.id, id)))[0].balance);

/** the settings page's way to change the mobile: password, then the code sent to the new number */
async function changePhone(phone: string) {
  outbox.length = 0;
  await call("account.contactStart", "phone", phone, { password: "Newbie1234!" });
  await call("account.contactFinish", "phone", phone, lastCode());
}

describe("new-customer onboarding", () => {
  beforeEach(async () => {
    await fresh();
    outbox.length = 0;
    await asAdmin();
    await call("admin.saveSettings", { welcomeCredit: 50_000 });
  });

  it("a new account starts with every step open", async () => {
    await signUp("new1@example.com", "09351110001");
    const o = await call<Ob>("account.onboarding");
    expect(o.steps.map((s) => s.id)).toEqual(["phone", "topup", "service", "apikey"]);
    expect(o.steps.every((s) => !s.done)).toBe(true);
    expect(o).toMatchObject({ hidden: false, welcomeCredit: 50_000, welcomeGranted: false, phone: "09351110001" });
  });

  it("verifying the mobile credits the welcome gift once, and the gift is not counted as a top-up", async () => {
    const u = await signUp("new2@example.com", "09351110002");
    expect(await fails("account.phoneVerify", "123456")).toBeTruthy(); // no code sent yet
    expect(await verifyPhone()).toEqual({ credit: 50_000 });
    expect(await balance(u.id)).toBe(Number(u.balance) + 50_000);
    const o = await call<Ob>("account.onboarding");
    expect(step(o, "phone")).toBe(true);
    expect(step(o, "topup")).toBe(false);
    expect(o.welcomeGranted).toBe(true);
    expect(await fails("account.phoneCode")).toContain("قبلاً تأیید");

    // a new number is proven while changing it, and that does not pay a second time
    await changePhone("09351110003");
    expect(step(await call<Ob>("account.onboarding"), "phone")).toBe(true);
    expect(await balance(u.id)).toBe(Number(u.balance) + 50_000);
    const gifts = await (await db()).select().from(transactions).where(and(eq(transactions.userId, u.id), eq(transactions.type, "topup")));
    expect(gifts).toHaveLength(1);
  });

  it("a mobile number earns the gift only once, even on another account", async () => {
    await signUp("new4@example.com", "09351110004");
    expect((await verifyPhone()).credit).toBe(50_000);
    await changePhone("09351110005");
    const b = await signUp("new6@example.com", "09351110006");
    await changePhone("09351110004");
    expect(await fails("account.phoneCode")).toContain("قبلاً تأیید"); // proven by the change itself, without the gift
    expect(await balance(b.id)).toBe(Number(b.balance));
  });

  it("signing in with an SMS code proves the number", async () => {
    const u = await signUp("new7@example.com", "09351110007");
    jar.clear();
    outbox.length = 0;
    await call("auth.sendOtp", "09351110007");
    await call("auth.verifyOtp", "09351110007", lastCode());
    expect(step(await call<Ob>("account.onboarding"), "phone")).toBe(true);
    expect(await balance(u.id)).toBe(Number(u.balance) + 50_000);
  });

  it("no gift while the setting is 0; the card can be hidden", async () => {
    await call("admin.saveSettings", { welcomeCredit: 0 });
    const u = await signUp("new8@example.com", "09351110008");
    expect(await verifyPhone()).toEqual({ credit: 0 });
    expect(await balance(u.id)).toBe(Number(u.balance));
    await call("account.hideOnboarding", true);
    expect((await call<Ob>("account.onboarding")).hidden).toBe(true);
  });

  it("an account without a mobile is asked to add one", async () => {
    await signUp("new9@example.com", "09351110009");
    await (await db()).update(users).set({ phone: "" }).where(eq(users.email, "new9@example.com"));
    expect(await fails("account.phoneCode")).toContain("موبایل");
  });
});
