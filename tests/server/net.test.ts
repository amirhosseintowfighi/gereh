/* SEC-06: the uptime ping reaches the public internet only */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { watchPings, watchPlans } from "@/server/db/schema";
import { isPrivateAddr, publicGet } from "@/server/net";
import { setPinger, watchPing } from "@/server/watch/service";
import { asUser, call, db, fails, fresh } from "./helpers";

let server: Server, port = 0, hits = 0;
beforeAll(async () => {
  server = createServer((_q, s) => { hits++; s.writeHead(418); s.end(); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise((r) => server.close(r)));

describe("isPrivateAddr", () => {
  it.each(["127.0.0.1", "10.0.0.5", "172.20.1.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:a00:1", "64:ff9b::7f00:1", "2002:7f00:1::", "not-an-ip"])("%s is refused", (ip) => expect(isPrivateAddr(ip)).toBe(true));
  it.each(["8.8.8.8", "172.32.0.1", "185.1.2.3", "2606:4700::1111", "::ffff:8.8.8.8"])("%s is public", (ip) => expect(isPrivateAddr(ip)).toBe(false));
});

describe("publicGet", () => {
  it.each([(p: number) => `http://127.0.0.1:${p}/`, (p: number) => `http://localhost:${p}/`, (p: number) => `http://2130706433:${p}/`, (p: number) => `http://[::ffff:127.0.0.1]:${p}/`])("never connects to loopback (%#)", async (u) => {
    hits = 0;
    await expect(publicGet(u(port))).rejects.toThrow();
    expect(hits).toBe(0);
  });
});

describe("the uptime ping", () => {
  beforeEach(async () => { await fresh(); setPinger(null); });
  it("records an internal target as unreachable without contacting it", async () => {
    await asUser();
    const d = await db();
    await call("watch.enable", "app", "app-demo1", "every3h");
    const [p] = await d.select().from(watchPlans).where(eq(watchPlans.resourceId, "app-demo1"));
    await d.update(watchPlans).set({ uptimeUrl: `http://127.0.0.1:${port}/admin` }).where(eq(watchPlans.id, p.id));
    hits = 0;
    vi.stubEnv("DEMO", "0");
    try { await watchPing(d); } finally { vi.unstubAllEnvs(); }
    expect(hits).toBe(0);
    expect((await d.select().from(watchPings).where(eq(watchPings.planId, p.id))).at(-1)).toMatchObject({ ok: false, code: 0 });
  });
  it("an internal address is refused when it is saved", async () => {
    await asUser();
    await call("watch.enable", "app", "app-demo1", "every3h");
    expect(await fails("watch.options", "app", "app-demo1", { uptimeUrl: "http://169.254.169.254/latest/meta-data" })).toContain("داخلی");
  });
});
