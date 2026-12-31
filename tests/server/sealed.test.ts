/* SEC-10 and SEC-11: secrets are ciphertext in the database, and a 2FA code works once */
import { beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { resetBoot } from "@/server/ctx";
import { builderProjects, domains, domainTransfers, geoZones, paasApps, servers, users } from "@/server/db/schema";
import { saveVersion } from "@/server/builder/engine";
import { createProject } from "@/server/builder/service";
import { totp } from "@/lib/totp";
import { sealSecrets } from "@/server/db/sealed";
import { asUser, call, db, fails, fresh, jar } from "./helpers";

const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const raw = async (table: string, col: string, id: string) =>
  ((await (await db()).execute(sql.raw(`select ${col} as v from ${table} where id = '${id}'`))) as unknown as { rows: { v: string }[] }).rows[0].v;

beforeEach(fresh);

describe("a TOTP code is used once", () => {
  const PW = "Demo1234!";
  it("signing in with the same code twice is refused; the next code works", async () => {
    await asUser();
    await call("account.setTwofa", true, SECRET, await totp(SECRET));
    jar.clear();
    const code = await totp(SECRET);
    expect(await call("auth.login", "demo@gereh.net", PW, code)).toMatchObject({ userId: "u1" });
    jar.clear();
    expect(await fails("auth.login", "demo@gereh.net", PW, code)).toContain("دومرحله‌ای");
    // an older code of the accepted window is refused as well, a newer one is not
    expect(await fails("auth.login", "demo@gereh.net", PW, await totp(SECRET, Date.now() - 30_000))).toContain("دومرحله‌ای");
    expect(await call("auth.login", "demo@gereh.net", PW, await totp(SECRET, Date.now() + 30_000))).toMatchObject({ userId: "u1" });
  });
  it("two sign-ins racing with one code: only one gets in", async () => {
    await asUser();
    await call("account.setTwofa", true, SECRET, await totp(SECRET));
    jar.clear();
    const code = await totp(SECRET);
    const r = await Promise.allSettled([call("auth.login", "demo@gereh.net", PW, code), call("auth.login", "demo@gereh.net", PW, code)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });
});

describe("secrets at rest", () => {
  it("the 2FA secret is ciphertext in the table and readable through the schema", async () => {
    await asUser();
    await call("account.setTwofa", true, SECRET, await totp(SECRET));
    expect(await raw("users", "twofa_secret", "u1")).toMatch(/^v1\./);
    expect((await (await db()).select().from(users).where(eq(users.id, "u1")))[0].twofaSecret).toBe(SECRET);
  });

  it("values from before the change are sealed by the daily job, once, and keep working", async () => {
    const d = await db();
    await d.insert(domainTransfers).values({ id: "dtr-1", userId: "u1", domain: "old.com", direction: "in", status: "pending", authCode: "x", price: 0 });
    const plain = [["users", "twofa_secret", "u1", SECRET], ["servers", "vnc_password", "srv-1042", "old-vnc-1"], ["domains", "auth_code", "dom-501", "EPP-old-1"], ["domain_transfers", "auth_code", "dtr-1", "EPP-old-2"],
      ["paas_apps", "hook_token", "app-demo1", "old-hook-token"], ["geo_zones", "sync_token", "geo-demo1", "old-sync-token"]] as const;
    for (const [t, c, id, v] of plain) await d.execute(sql.raw(`update ${t} set ${c} = '${v}' where id = '${id}'`));
    const p = { id: await createProject(d, "u1", { prompt: "سایت کافه", stack: "static" }) };
    await saveVersion(d, p.id, { "index.html": "<!doctype html><p>hi</p>" }, "v1");
    await d.execute(sql.raw(`update builder_projects set preview_token = 'oldPreviewToken000000000', preview_hash = null where id = '${p.id}'`));

    // still readable before that (a row an older version wrote)
    expect((await d.select().from(servers).where(eq(servers.id, "srv-1042")))[0].vncPassword).toBe("old-vnc-1");
    resetBoot(); await db();
    expect(await raw("servers", "vnc_password", "srv-1042")).toBe("old-vnc-1"); // a start alone changes nothing (rollback)
    await sealSecrets(d);
    const once: string[] = [];
    for (const [t, c, id, v] of plain) { const s = await raw(t, c, id); expect(s, t + "." + c).toMatch(/^v1\./); expect(s).not.toContain(v); once.push(s); }
    await sealSecrets(d);
    for (const [i, [t, c, id]] of plain.entries()) expect(await raw(t, c, id)).toBe(once[i]);
    expect((await d.select().from(users).where(eq(users.id, "u1")))[0].twofaSecret).toBe(SECRET);
    expect((await d.select().from(domains).where(eq(domains.id, "dom-501")))[0].authCode).toBe("EPP-old-1");
    expect((await d.select().from(domainTransfers).where(eq(domainTransfers.id, "dtr-1")))[0].authCode).toBe("EPP-old-2");
    expect((await d.select().from(paasApps).where(eq(paasApps.id, "app-demo1")))[0].hookToken).toBe("old-hook-token");
    expect((await d.select().from(geoZones).where(eq(geoZones.id, "geo-demo1")))[0].syncToken).toBe("old-sync-token");

    // the preview link of an existing project still opens (looked up by hash)
    const { GET } = await import("@/app/api/build/preview/[token]/[[...path]]/route");
    const open = async (tok: string) => (await GET(new Request("http://x/api/build/preview/" + tok + "/"), { params: Promise.resolve({ token: tok, path: [] }) } as never)).status;
    expect(await open("oldPreviewToken000000000")).toBe(200);
    expect(await open("wrongPreviewToken00000000")).toBe(404);
  });

  it("an empty value stays empty, and one that cannot be opened never reads as «no 2FA»", async () => {
    const d = await db();
    await d.update(servers).set({ vncPassword: "" }).where(eq(servers.id, "srv-1042"));
    expect(await raw("servers", "vnc_password", "srv-1042")).toBe("");
    await d.execute(sql.raw("update users set twofa_secret = 'v1.AAAA.AAAA.AAAA' where id = 'u1'"));
    expect(await fails("auth.login", "demo@gereh.net", "Demo1234!")).toBe("TWOFA_REQUIRED");
    expect(await fails("auth.login", "demo@gereh.net", "Demo1234!", "123456")).toContain("دومرحله‌ای");
  });
});
