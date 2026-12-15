import "server-only";
import { and, count, eq, ne, sql } from "drizzle-orm";
import type { DB } from "./db/client";
import { aiKeys, domains, hosting, kv, paasApps, paasDbs, servers, storageBuckets, transactions, users } from "./db/schema";
import { getSettings } from "./state";
import { fa, toman } from "@/lib/format";
import { logActivity, notify, rid } from "./util";

/** the welcome credit's transaction method; it is not a top-up the customer made */
export const GIFT_METHOD = "اعتبار هدیه";

export type OnboardStep = { id: "phone" | "topup" | "service" | "apikey"; done: boolean };
export type Onboarding = { hidden: boolean; steps: OnboardStep[]; welcomeCredit: number; welcomeGranted: boolean; phone: string };

const hideKey = (uid: string) => "onboard:hide:" + uid;
/** the mobile number this account proved with an SMS code; a changed number is unverified again */
const phoneKey = (uid: string) => "phone:ok:" + uid;
const giftUserKey = (uid: string) => "welcome:user:" + uid;
const giftPhoneKey = (phone: string) => "welcome:phone:" + phone;

async function kvGet<T>(db: DB, key: string): Promise<T | undefined> {
  const [r] = await db.select().from(kv).where(eq(kv.key, key));
  return r?.value as T | undefined;
}
const kvSet = (db: DB, key: string, value: unknown) =>
  db.insert(kv).values({ key, value }).onConflictDoUpdate({ target: kv.key, set: { value } });

export async function phoneVerified(db: DB, uid: string, phone: string) {
  return !!phone && (await kvGet<string>(db, phoneKey(uid))) === phone;
}

const has = async (db: DB, q: Promise<{ n: number }[]>) => Number((await q)[0]?.n ?? 0) > 0;

export async function onboardingOf(db: DB, uid: string): Promise<Onboarding> {
  const [u] = await db.select({ phone: users.phone }).from(users).where(eq(users.id, uid));
  const phone = u?.phone ?? "";
  const n = { n: count() };
  const [verified, topup, ...svc] = await Promise.all([
    phoneVerified(db, uid, phone),
    has(db, db.select(n).from(transactions).where(and(eq(transactions.userId, uid), eq(transactions.type, "topup"), ne(transactions.method, GIFT_METHOD)))),
    has(db, db.select(n).from(servers).where(eq(servers.userId, uid))),
    has(db, db.select(n).from(hosting).where(eq(hosting.userId, uid))),
    has(db, db.select(n).from(domains).where(eq(domains.userId, uid))),
    has(db, db.select(n).from(paasApps).where(eq(paasApps.userId, uid))),
    has(db, db.select(n).from(paasDbs).where(eq(paasDbs.userId, uid))),
    has(db, db.select(n).from(storageBuckets).where(eq(storageBuckets.userId, uid))),
  ]);
  const apikey = await has(db, db.select(n).from(aiKeys).where(eq(aiKeys.userId, uid)));
  const settings = await getSettings(db);
  return {
    hidden: !!(await kvGet<boolean>(db, hideKey(uid))),
    steps: [
      { id: "phone", done: verified },
      { id: "topup", done: topup },
      { id: "service", done: svc.some(Boolean) },
      { id: "apikey", done: apikey },
    ],
    welcomeCredit: settings.welcomeCredit ?? 0,
    welcomeGranted: !!(await kvGet<boolean>(db, giftUserKey(uid))),
    phone,
  };
}

export const hideOnboarding = (db: DB, uid: string, hidden: boolean) => kvSet(db, hideKey(uid), hidden);

/** the account proved it owns `phone` (an SMS code): mark it and, once per account and once per number, credit the welcome gift */
export async function markPhoneVerified(db: DB, uid: string, phone: string, ip = "") {
  if (!phone) return 0;
  await kvSet(db, phoneKey(uid), phone);
  const amount = (await getSettings(db)).welcomeCredit ?? 0;
  if (amount <= 0) return 0;
  return db.transaction(async (tx) => {
    // claim both markers first; a number or an account that was already credited gets nothing
    const claimed = await tx.insert(kv).values([{ key: giftUserKey(uid), value: true }, { key: giftPhoneKey(phone), value: uid }]).onConflictDoNothing().returning({ key: kv.key });
    if (claimed.length !== 2) {
      // roll back a half claim so the free marker is not burnt by the other one
      throw new GiftTaken();
    }
    await tx.update(users).set({ balance: sql`${users.balance} + ${amount}` }).where(eq(users.id, uid));
    await tx.insert(transactions).values({ id: rid("TX"), userId: uid, type: "topup", amount, method: GIFT_METHOD, desc: "اعتبار هدیه خوش‌آمد (تأیید موبایل)" });
    return amount;
  }).then(async (amt) => {
    await notify(db, uid, "gift", "اعتبار هدیه " + toman(amt) + " به کیف پول شما اضافه شد. با آن سرویس‌ها را امتحان کنید.");
    await logActivity(db, uid, "gift", "دریافت اعتبار هدیه " + fa(amt) + " تومان", ip);
    return amt;
  }, (e) => { if (e instanceof GiftTaken) return 0; throw e; });
}
class GiftTaken extends Error {}
