/* Passkeys with a software authenticator (P-256, "none" attestation) and «ورود با گوگل» with Google's token
   endpoint stubbed: what the browser and Google would send, checked the way the server checks real ones. */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { totp } from "@/lib/totp";
import { passkeys, users } from "@/server/db/schema";
import { finishGoogle, setGoogleExchange, startGoogle } from "@/server/google";
import { asUser, call, db, fails, fresh, jar } from "./helpers";

beforeEach(fresh);

/* ---- a tiny CBOR encoder: unsigned/negative ints, byte and text strings, maps ---- */
const head = (major: number, n: number) => n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
function cbor(v: unknown): Buffer {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]); }
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  const entries = v instanceof Map ? [...v.entries()] : Object.entries(v as object);
  return Buffer.concat([head(5, entries.length), ...entries.flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}

const ORIGIN = "https://gereh.net", RP = "gereh.net";
const rpHash = () => createHash("sha256").update(RP).digest();

class SoftKey {
  id = randomBytes(16);
  keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  counter = 0;
  cose() {
    const jwk = (this.keys.publicKey as KeyObject).export({ format: "jwk" }) as { x: string; y: string };
    return cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]));
  }
  create(challenge: string, origin = ORIGIN) {
    const cd = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge, origin }));
    const auth = Buffer.concat([rpHash(), Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, this.cose()]);
    const att = cbor({ fmt: "none", attStmt: new Map(), authData: auth });
    const id = this.id.toString("base64url");
    return { id, rawId: id, type: "public-key" as const, clientExtensionResults: {}, response: { clientDataJSON: cd.toString("base64url"), attestationObject: att.toString("base64url"), transports: ["internal"] } };
  }
  get(challenge: string, flags = 0x05) {
    this.counter++;
    const cd = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: ORIGIN }));
    const c = Buffer.alloc(4); c.writeUInt32BE(this.counter);
    const auth = Buffer.concat([rpHash(), Buffer.from([flags]), c]);
    const sig = sign("sha256", Buffer.concat([auth, createHash("sha256").update(cd).digest()]), this.keys.privateKey);
    const id = this.id.toString("base64url");
    return { id, rawId: id, type: "public-key" as const, clientExtensionResults: {}, response: { clientDataJSON: cd.toString("base64url"), authenticatorData: auth.toString("base64url"), signature: sig.toString("base64url") } };
  }
}

async function enrol() {
  await asUser();
  const key = new SoftKey();
  const opts = await call<{ challenge: string; rp: { id: string } }>("account.passkeyOptions");
  expect(opts.rp.id).toBe(RP);
  await call("account.passkeyAdd", key.create(opts.challenge), "آیفون");
  jar.clear();
  return key;
}

describe("passkeys", () => {
  it("registers a passkey and signs in with it, without the password or a code", async () => {
    const key = await enrol();
    expect(await call<{ name: string }[]>("account.passkeys").catch(() => [])).toEqual([]); // signed out
    const { id, options } = await call<{ id: string; options: { challenge: string } }>("auth.passkeyOptions");
    expect(await call("auth.passkeyLogin", id, key.get(options.challenge))).toMatchObject({ userId: "u1" });
    expect(jar.has("gereh_sid")).toBe(true);
    expect((await call<{ name: string; lastUsedAt: number | null }[]>("account.passkeys"))[0]).toMatchObject({ name: "آیفون" });
    // the challenge is single use
    expect(await fails("auth.passkeyLogin", id, key.get(options.challenge))).toContain("زمان تأیید");
  });

  it("a passkey also stands for 2FA, but must be unlocked on the device (user verification)", async () => {
    await asUser();
    const secret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
    await call("account.setTwofa", true, secret, await totp(secret));
    const key = new SoftKey();
    const o = await call<{ challenge: string }>("account.passkeyOptions");
    await call("account.passkeyAdd", key.create(o.challenge), "لپ‌تاپ");
    jar.clear();
    const a = await call<{ id: string; options: { challenge: string } }>("auth.passkeyOptions");
    expect(await fails("auth.passkeyLogin", a.id, key.get(a.options.challenge, 0x01))).toContain("تأیید نشد"); // presence only
    const b = await call<{ id: string; options: { challenge: string } }>("auth.passkeyOptions");
    expect(await call("auth.passkeyLogin", b.id, key.get(b.options.challenge))).toMatchObject({ userId: "u1" });
  });

  it("rejects another site's origin, a forged signature and an unknown or deleted key", async () => {
    await asUser();
    const key = new SoftKey();
    const o = await call<{ challenge: string }>("account.passkeyOptions");
    expect(await fails("account.passkeyAdd", key.create(o.challenge, "https://gereh-login.example"), "x")).toContain("تأیید نشد");
    const o2 = await call<{ challenge: string }>("account.passkeyOptions");
    await call("account.passkeyAdd", key.create(o2.challenge), "x");
    const [row] = await (await db()).select().from(passkeys);
    jar.clear();
    const a = await call<{ id: string; options: { challenge: string } }>("auth.passkeyOptions");
    const forged = key.get(a.options.challenge);
    forged.response.signature = new SoftKey().get(a.options.challenge).response.signature;
    expect(await fails("auth.passkeyLogin", a.id, forged)).toContain("تأیید نشد");
    const b = await call<{ id: string; options: { challenge: string } }>("auth.passkeyOptions");
    expect(await fails("auth.passkeyLogin", b.id, new SoftKey().get(b.options.challenge))).toContain("ثبت نشده");
    await asUser();
    await call("account.passkeyDelete", row.id);
    jar.clear();
    const c = await call<{ id: string; options: { challenge: string } }>("auth.passkeyOptions");
    expect(await fails("auth.passkeyLogin", c.id, key.get(c.options.challenge))).toContain("ثبت نشده");
  });
});

/* ---- Google ---- */
const env = { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET };
afterEach(() => { process.env.GOOGLE_CLIENT_ID = env.id ?? ""; process.env.GOOGLE_CLIENT_SECRET = env.secret ?? ""; if (!env.id) delete process.env.GOOGLE_CLIENT_ID; if (!env.secret) delete process.env.GOOGLE_CLIENT_SECRET; });

/** run the flow as far as Google's redirect back, with the claims Google would put in the ID token */
async function googleAs(claims: Record<string, unknown>, opts: { link?: string; tamper?: (c: Record<string, unknown>) => void } = {}) {
  process.env.GOOGLE_CLIENT_ID = "cid.apps.googleusercontent.com"; process.env.GOOGLE_CLIENT_SECRET = "test-secret";
  const url = new URL(await startGoogle(await db(), "/panel/ai", opts.link ?? null));
  const nonce = url.searchParams.get("nonce")!;
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  const c = { iss: "https://accounts.google.com", aud: "cid.apps.googleusercontent.com", exp: Math.floor(Date.now() / 1000) + 300, nonce, email_verified: true, ...claims };
  opts.tamper?.(c);
  setGoogleExchange(async () => "h." + Buffer.from(JSON.stringify(c)).toString("base64url") + ".s");
  return finishGoogle(await db(), url.searchParams.get("state")!, "code");
}

describe("sign in with Google", () => {
  it("creates an account for a new verified address, then signs the same Google account into it", async () => {
    const r = await googleAs({ sub: "g-1", email: "New.Person@Gmail.com", name: "نیما" });
    expect(r).toMatchObject({ created: true, next: "/panel/ai" });
    expect(r.user).toMatchObject({ email: "new.person@gmail.com", name: "نیما", googleSub: "g-1", passwordHash: null });
    const again = await googleAs({ sub: "g-1", email: "new.person@gmail.com" });
    expect(again).toMatchObject({ created: false }); expect(again.user.id).toBe(r.user.id);
  });

  it("connects an existing account with the same verified email, and refuses an unverified one", async () => {
    // an account whose email was never proven is handled in email-verified.test.ts
    await (await db()).update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, "u1"));
    const r = await googleAs({ sub: "g-2", email: "demo@gereh.net" });
    expect(r).toMatchObject({ linked: true, created: false }); expect(r.user.id).toBe("u1");
    await expect(googleAs({ sub: "g-3", email: "someone@example.com", email_verified: false })).rejects.toThrow("تأیید نشده");
    // another Google account cannot take over an account already connected to Google
    await expect(googleAs({ sub: "g-4", email: "demo@gereh.net" })).rejects.toThrow("گوگل دیگری");
  });

  it("checks the state cookie, the nonce, the audience and the expiry, and uses each flow once", async () => {
    await expect(googleAs({ sub: "g-5", email: "a@b.co" }, { tamper: (c) => { c.nonce = "other"; } })).rejects.toThrow("معتبر نبود");
    await expect(googleAs({ sub: "g-5", email: "a@b.co" }, { tamper: (c) => { c.aud = "someone-else"; } })).rejects.toThrow("معتبر نبود");
    await expect(googleAs({ sub: "g-5", email: "a@b.co" }, { tamper: (c) => { c.exp = 1; } })).rejects.toThrow("معتبر نبود");
    process.env.GOOGLE_CLIENT_ID = "cid.apps.googleusercontent.com"; process.env.GOOGLE_CLIENT_SECRET = "test-secret";
    const url = new URL(await startGoogle(await db(), null, null));
    jar.clear(); // another browser: no state cookie
    await expect(finishGoogle(await db(), url.searchParams.get("state")!, "code")).rejects.toThrow("منقضی");
  });

  it("an account with 2FA waits for the app code after Google", async () => {
    await asUser();
    const secret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
    await call("account.setTwofa", true, secret, await totp(secret));
    await (await db()).update(users).set({ googleSub: "g-6" }).where(eq(users.id, "u1"));
    jar.clear();
    const { holdForTwofa } = await import("@/server/google");
    await holdForTwofa(await db(), "u1", "/panel/ai");
    expect(jar.has("gereh_sid")).toBe(false);
    const bad = (await totp(secret)) === "000000" ? "111111" : "000000";
    expect(await fails("auth.googleTwofa", bad)).toContain("درست نیست");
    expect(await call("auth.googleTwofa", await totp(secret))).toMatchObject({ userId: "u1", next: "/panel/ai" });
    expect(jar.has("gereh_sid")).toBe(true);
    expect(await fails("auth.googleTwofa", await totp(secret))).toContain("زمان ورود");
  });

  it("is off until the server has Google credentials", async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    await expect(startGoogle(await db(), null, null)).rejects.toThrow("راه‌اندازی نشده");
    await asUser();
    expect(await call("account.google")).toEqual({ linked: false, enabled: false });
  });
});
