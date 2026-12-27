/* What a team member gets beyond the RPC route: /api/state (SEC-03), API tokens (SEC-04) and the REST routes (SEC-07).
   All three follow the same rules as /api/rpc: the fixed role first, then the owner's custom role. */
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PermLevel } from "@/lib/vps-billing";
import type { ClientDB } from "@/lib/types";
import { POST as rpcRoute } from "@/app/api/rpc/[method]/route";
import { GET as stateRoute } from "@/app/api/state/route";
import * as t from "@/server/db/schema";
import { tokenAuth } from "@/server/publicApi";
import { asUser, call, db, fails, fresh, jar } from "./helpers";

beforeEach(fresh);
let dir = "";
afterEach(() => { vi.unstubAllEnvs(); if (dir) rmSync(dir, { recursive: true, force: true }); dir = ""; });

const req = (url: string, init: RequestInit & { duplex?: string } = {}) =>
  new Request("http://localhost" + url, { ...init, headers: { origin: "http://localhost", host: "localhost", ...(init.headers as Record<string, string>) } });
const rpcStatus = async (method: string, ...args: unknown[]) =>
  (await rpcRoute(req("/api/rpc/" + method, { method: "POST", body: JSON.stringify({ args }) }), { params: Promise.resolve({ method }) } as never)).status;
const state = async () => ((await (await stateRoute(req("/api/state?scope=customer") as never)).json()) as { db: ClientDB }).db;

/** signs up a member of u1's team, with a custom role when `perms` is given, working in u1's account */
async function member(role: "admin" | "tech" | "billing", perms?: Record<string, PermLevel>) {
  await db();
  jar.clear();
  const r = await call<{ userId: string }>("auth.register", { name: "عضو تیم", email: "member@example.com", phone: "09120000888", password: "Member-Pass-1" });
  const d = await db();
  await d.insert(t.teamMembers).values({ id: "tm1", ownerId: "u1", memberId: r.userId, role });
  if (perms) {
    await d.insert(t.teamRoles).values({ id: "tr1", ownerId: "u1", name: "سفارشی", perms });
    await d.insert(t.teamMemberRoles).values({ memberRowId: "tm1", roleId: "tr1" });
  }
  await call("team.switch", "u1");
  return r.userId;
}
const appId = async () => (await (await db()).select().from(t.paasApps).where(eq(t.paasApps.userId, "u1")))[0].id;

describe("SEC-03: /api/state follows the member's role", () => {
  it("the owner still gets everything, console password and deploy hook included", async () => {
    await asUser();
    const s = await state();
    expect(s.servers.length).toBeGreaterThan(0);
    expect(s.servers.some((x) => x.vnc.password)).toBe(true);
    expect(s.paasApps[0].hookUrl).toContain("token=");
    expect(s.invoices.length).toBeGreaterThan(0);
    expect(s.users[0].balance).toBeGreaterThan(0);
  });

  it("a billing member gets invoices, but no servers, domains, apps or databases", async () => {
    await member("billing");
    const s = await state();
    expect(s.invoices.length).toBeGreaterThan(0);
    expect(s.transactions.length).toBeGreaterThan(0);
    expect(s.users[0].balance).toBeGreaterThan(0);
    for (const k of ["servers", "hosting", "domains", "paasApps", "paasDbs", "sshKeys", "apiTokens", "channels", "activity", "devopsProjects"] as const) expect(s[k], k).toEqual([]);
    expect(s.storage.buckets).toEqual([]); expect(s.geo.zones).toEqual([]); expect(s.ai.keys).toEqual([]); expect(s.inquiry.account).toBeNull();
  });

  it("a technical member gets the services and their console, but no invoices, transactions or balance", async () => {
    await member("tech");
    const s = await state();
    expect(s.servers.some((x) => x.vnc.password)).toBe(true);
    expect(s.paasApps.length).toBeGreaterThan(0);
    expect(s.invoices).toEqual([]); expect(s.transactions).toEqual([]);
    expect(s.users[0]).toMatchObject({ id: "u1", balance: 0, balanceHidden: true });
    expect(s.affiliate).toMatchObject({ code: "", earned: 0 });
  });

  it("a custom role gets only its services", async () => {
    await member("tech", { domains: "view" });
    const s = await state();
    expect(s.domains.length).toBeGreaterThan(0);
    for (const k of ["servers", "hosting", "invoices", "transactions", "tickets", "paasApps", "paasDbs"] as const) expect(s[k], k).toEqual([]);
  });

  it("view-only levels never carry a secret: no VNC password, EPP code or deploy hook token", async () => {
    await (await db()).update(t.domains).set({ locked: false, authCode: "EPP-SECRET-1" }).where(eq(t.domains.userId, "u1"));
    await member("tech", { servers: "view", domains: "view", paas: "view" });
    const s = await state();
    expect(s.servers.length).toBeGreaterThan(0); expect(s.paasApps.length).toBeGreaterThan(0);
    expect(s.servers.every((x) => x.vnc.password === "")).toBe(true);
    expect(s.domains.every((x) => x.authCode === "")).toBe(true);
    expect(s.paasApps.every((x) => x.hookUrl === "")).toBe(true);
  });

  it("levels that may use them do: console at operate, deploy hook at deploy", async () => {
    await member("tech", { servers: "operate", paas: "deploy" });
    const s = await state();
    expect(s.servers.some((x) => x.vnc.password)).toBe(true);
    expect(s.paasApps[0].hookUrl).toContain("token=");
  });
});

describe("SEC-04: API tokens belong to the account owner", () => {
  const tok = { name: "ci", scope: "read-write", expires: "بدون انقضا" };

  it.each(["admin", "tech", "billing"] as const)("a %s member cannot create or revoke one", async (role) => {
    await member(role);
    expect(await rpcStatus("account.createToken", tok)).toBe(403);
    expect(await rpcStatus("account.revokeToken", "x")).toBe(403);
  });

  it("the method itself refuses anyone acting for the account (bots and the assistant reach it without the route)", async () => {
    await member("admin");
    expect(await fails("account.createToken", tok)).toContain("صاحب حساب");
    expect(await fails("account.revokeToken", "x")).toContain("صاحب حساب");
    expect(await (await db()).select().from(t.apiTokens).where(and(eq(t.apiTokens.userId, "u1"), eq(t.apiTokens.name, "ci")))).toEqual([]);
  });

  it("the owner's own tokens keep working", async () => {
    await asUser();
    const secret = await call<string>("account.createToken", tok);
    expect((await tokenAuth({ db: await db(), ip: "", device: "" }, "Bearer " + secret)).auth.uid).toBe("u1");
  });

  it("a custom role adds or removes SSH keys only when it manages servers", async () => {
    await member("tech", { servers: "view" });
    expect(await rpcStatus("account.addKey", { name: "k", pub: "x" })).toBe(403);
    expect(await rpcStatus("account.removeKey", "k")).toBe(403);
    await (await db()).update(t.teamRoles).set({ perms: { servers: "manage" } });
    expect(await rpcStatus("account.addKey", { name: "k", pub: "x" })).toBe(400); // allowed; the key itself is refused
  });

  it.each(["remove", "leave"] as const)("on %s, an account that has tokens is told to review them", async (how) => {
    await asUser();
    await call("account.createToken", tok);
    const id = await member("admin");
    if (how === "leave") await call("team.leave", "u1");
    else { await asUser(); await call("team.remove", id); }
    const n = await (await db()).select().from(t.notifications).where(eq(t.notifications.userId, "u1"));
    expect(n.filter((x) => x.text.includes("توکن‌های API"))).toHaveLength(1);
  });
});

describe("SEC-07: REST routes apply the same guard as RPC", () => {
  /** each route as the panel calls it */
  const routes = async (): Promise<Record<string, () => Promise<Response>>> => {
    const id = await appId();
    const p = (o: object) => ({ params: Promise.resolve(o) }) as never;
    const m = {
      logs: await import("@/app/api/paas/logs/[app]/route"), files: await import("@/app/api/paas/files/[disk]/route"), release: await import("@/app/api/paas/release/[dep]/route"),
      console: await import("@/app/api/paas/console/[session]/route"), chat: await import("@/app/api/ai-chat/route"),
      db: await import("@/app/api/dbaas/upload/route"), wp: await import("@/app/api/wp/upload/route"), zip: await import("@/app/api/paas/upload/route"),
    };
    return {
      logs: () => m.logs.GET(req("/api/paas/logs/" + id), p({ app: id })),
      filesGet: () => m.files.GET(req("/api/paas/files/d1?path=a"), p({ disk: "d1" })),
      filesPut: () => m.files.PUT(req("/api/paas/files/d1?path=a", { method: "PUT", body: "x" }), p({ disk: "d1" })),
      release: () => m.release.GET(req("/api/paas/release/x"), p({ dep: "x" })),
      console: () => m.console.GET(req("/api/paas/console/x"), p({ session: "x" })),
      aiChat: () => m.chat.POST(req("/api/ai-chat", { method: "POST", body: "{}" })),
      dbUpload: () => m.db.PUT(req("/api/dbaas/upload", { method: "PUT", body: "-- dump" })),
      wpUpload: () => m.wp.PUT(req("/api/wp/upload", { method: "PUT", body: "PK\x03\x04rest" })),
      zipUpload: () => m.zip.POST(req("/api/paas/upload", { method: "POST", body: new FormData() })),
    };
  };
  const statuses = async () => {
    const out: Record<string, number> = {};
    for (const [k, f] of Object.entries(await routes())) out[k] = (await f()).status;
    return out;
  };
  beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), "up-")); vi.stubEnv("PAAS_UPLOAD_DIR", dir); });

  it("a custom role without these services is refused everywhere, and nothing is written to disk", async () => {
    await member("tech", { domains: "view" });
    const s = await statuses();
    expect([...new Set(Object.values(s))], JSON.stringify(s)).toEqual([403]);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("a billing member is refused everywhere too", async () => {
    await member("billing");
    const s = await statuses();
    expect([...new Set(Object.values(s))], JSON.stringify(s)).toEqual([403]);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("a view level reads but does not write", async () => {
    await member("tech", { paas: "view", dbaas: "view" });
    const s = await statuses();
    expect(s).toMatchObject({ logs: 200, filesPut: 403, console: 403, dbUpload: 403, wpUpload: 403, zipUpload: 403, aiChat: 403 });
    expect(s.release).toBe(404); // allowed; there is no such release
  });

  it("the owner passes the guard on every route", async () => {
    await asUser();
    const s = await statuses();
    expect(Object.values(s), JSON.stringify(s)).not.toContain(403);
    expect(s).toMatchObject({ logs: 200, dbUpload: 200, wpUpload: 200 });
  });
});
