/* PRIV-02: identity documents are deleted on schedule once the owner sets a period; until then nothing is. */
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activity, users } from "@/server/db/schema";
import { purgeOld } from "@/server/worker/ops";
import { asAdmin, asUser, call, db, fails, fresh } from "./helpers";

let dir = "";
beforeEach(async () => { await fresh(); dir = await mkdtemp(path.join(tmpdir(), "kyc-")); vi.stubEnv("KYC_DIR", dir); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });

const months = (n: number) => { const d = new Date(); d.setMonth(d.getMonth() - n); return d.getTime() - 86400_000; };
const put = async (uid: string, at: number, name = at + "-0123456789ab.png") => { await mkdir(path.join(dir, uid), { recursive: true }); await writeFile(path.join(dir, uid, name), "x"); return name; };
const files = (uid: string) => readdir(path.join(dir, uid)).catch(() => [] as string[]);
const kyc = async (uid: string, v: string) => (await db()).update(users).set({ kyc: v }).where(eq(users.id, uid));

describe("scheduled deletion of identity documents", () => {
  it("is off until the owner sets a period", async () => {
    await kyc("u1", "verified"); await put("u1", months(120));
    await purgeOld(await db());
    expect(await files("u1")).toHaveLength(1);
  });

  it("deletes reviewed documents past the period, keeps newer ones, those waiting for review and unknown files", async () => {
    await asAdmin();
    await call("admin.saveSettings", { kycRetentionMonths: 6 });
    await kyc("u1", "verified"); await kyc("u2", "pending"); await kyc("u3", "none");
    await put("u1", months(6)); const fresh1 = await put("u1", months(5)); await put("u1", 0, "note.txt");
    await put("u2", months(9)); await put("u3", months(9));
    await put("gone-user", months(9));
    await purgeOld(await db());
    expect((await files("u1")).sort()).toEqual([fresh1, "note.txt"].sort());
    expect(await files("u2")).toHaveLength(1);
    expect(await files("u3")).toHaveLength(0);
    expect(await files("gone-user")).toHaveLength(0);
    const d = await db();
    expect((await d.select().from(users).where(eq(users.id, "u1")))[0].kyc).toBe("verified");
    expect((await d.select().from(activity).where(eq(activity.userId, "u1"))).filter((a) => a.text.includes("مدرک هویتی"))).toHaveLength(1);
    await purgeOld(d); // a second run finds nothing
    expect((await d.select().from(activity).where(eq(activity.userId, "u1"))).filter((a) => a.text.includes("مدرک هویتی"))).toHaveLength(1);
  });

  it("only staff with settings may set it, within sane bounds", async () => {
    await asUser();
    expect(await fails("admin.saveSettings", { kycRetentionMonths: 1 })).toBeTruthy();
    await asAdmin();
    await expect(call("admin.saveSettings", { kycRetentionMonths: -1 })).rejects.toThrow();
    await expect(call("admin.saveSettings", { kycRetentionMonths: 1.5 })).rejects.toThrow();
  });
});
