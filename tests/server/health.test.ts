/* OPS-03: /api/health says whether the database, the worker and the queue are fine, and staff hear about dead jobs */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb } from "@/server/db/client";
import { jobs, notifications, users } from "@/server/db/schema";
import { drain, workerTicked } from "@/server/worker";
import { db, fresh } from "./helpers";

const get = async () => { const { GET } = await import("@/app/api/health/route"); const r = await GET(); return { status: r.status, body: await r.json(), cache: r.headers.get("cache-control") }; };
beforeEach(fresh);

describe("GET /api/health", () => {
  it("is 200 with a live worker, and says nothing beyond yes and no", async () => {
    await db(); workerTicked();
    expect(await get()).toEqual({ status: 200, body: { ok: true, db: true, worker: true, queue: true }, cache: "no-store" });
  });
  it("is 503 when the worker stopped ticking", async () => {
    await db(); workerTicked(Date.now() - 5 * 60_000);
    expect(await get()).toMatchObject({ status: 503, body: { ok: false, db: true, worker: false } });
  });
  it("a queue nobody empties is reported, but the app itself is up (an update must not roll back for it)", async () => {
    const d = await db(); workerTicked();
    await d.insert(jobs).values({ type: "notify.send", payload: {}, runAt: new Date(Date.now() - 45 * 60_000) });
    expect(await get()).toMatchObject({ status: 200, body: { ok: true, queue: false } });
  });
  it("is 503 when the database does not answer", async () => {
    await closeDb(); vi.stubEnv("DATABASE_URL", "postgres://x:y@127.0.0.1:1/none"); workerTicked();
    const { resetBoot } = await import("@/server/ctx"); resetBoot();
    try { expect(await get()).toMatchObject({ status: 503, body: { ok: false, db: false } }); } finally { vi.unstubAllEnvs(); await closeDb(); resetBoot(); }
  });
});

describe("a job that failed for good", () => {
  it("is told to the owner once an hour per kind of job, without its error text", async () => {
    const d = await db();
    const fail = () => d.insert(jobs).values({ type: "provision.server", payload: { serverId: "none", rootpass: "Secret-123" }, attempts: 5, runAt: new Date(0) });
    await d.delete(jobs);
    await fail(); await fail();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await drain(d, 10);
    const dead = await d.select().from(jobs).where(eq(jobs.status, "failed"));
    if (dead.length !== 2) throw new Error("the two jobs should have failed: " + JSON.stringify(await d.select().from(jobs)));
    const owners = (await d.select().from(users).where(eq(users.staffRole, "owner"))).map((u) => u.id);
    const told = (await d.select().from(notifications)).filter((n) => n.text.includes("provision.server"));
    expect(told.map((n) => n.userId).sort()).toEqual(owners.sort());
    expect(JSON.stringify(told)).not.toContain("Secret-123");
  });
});
