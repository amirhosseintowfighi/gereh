/* SEC-09: uploads have a per-account quota, are streamed to disk and do not stay when nothing uses them */
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync } from "node:fs";
import { mkdir, readFile, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { paasDbImports, paasDbs, paasDeployments, paasJobs } from "@/server/db/schema";
import { sweepUploads } from "@/server/uploads";
import { zip } from "@/server/xlsx";
import { asUser, db, fresh } from "./helpers";

let root = "";
beforeEach(async () => { root = mkdtempSync(path.join(tmpdir(), "up-")); vi.stubEnv("PAAS_UPLOAD_DIR", root); await fresh(); await asUser(); });
afterEach(() => vi.unstubAllEnvs());
const files = (uid = "u1") => { try { return readdirSync(path.join(root, uid)); } catch { return []; } };
const head = { origin: "http://x", host: "x" };
const put = async (what: "dbaas" | "wp", body: Buffer) => (await import(what === "wp" ? "@/app/api/wp/upload/route" : "@/app/api/dbaas/upload/route")).PUT(new Request("http://x/api/" + what + "/upload", { method: "PUT", body: new Uint8Array(body), headers: { ...head, "content-length": String(body.length) } })) as Promise<Response>;
const postZip = async (name: string, data: Buffer, extra: Record<string, string> = {}) => {
  const { POST } = await import("@/app/api/paas/upload/route");
  const form = new FormData();
  form.set("file", new File([new Uint8Array(data)], name));
  for (const [k, v] of Object.entries(extra)) form.set(k, v);
  return POST(new Request("http://x/api/paas/upload", { method: "POST", body: form, headers: head }));
};
const site = (dir = "") => zip([[dir + "package.json", Buffer.from('{"dependencies":{"next":"16"}}')], [dir + "a.txt", Buffer.alloc(3000, "x")]]);

describe("quota per account", () => {
  it("a file over what is left is refused before it is written, and nothing stays behind", async () => {
    vi.stubEnv("UPLOAD_QUOTA_MB", "1");
    expect((await put("dbaas", Buffer.alloc(700_000, 1))).status).toBe(200);
    const r = await put("dbaas", Buffer.alloc(700_000, 1));
    expect(r.status).toBe(413);
    expect((await r.json()).error).toContain("سهمیه");
    expect((await put("wp", Buffer.concat([Buffer.from([0x1f, 0x8b]), Buffer.alloc(700_000, 1)]))).status).toBe(413);
    expect((await postZip("s.zip", zip([["big.bin", randomBytes(700_000)]]))).status).toBe(413);
    expect(files()).toHaveLength(1);
  });
  it("uploads running at the same time share the quota", async () => {
    vi.stubEnv("UPLOAD_QUOTA_MB", "1");
    const r = await Promise.all([1, 2, 3].map(() => put("dbaas", Buffer.alloc(600_000, 1))));
    expect(r.map((x) => x.status).sort()).toEqual([200, 413, 413]);
    expect(files()).toHaveLength(1);
  });
});

describe("project ZIP", () => {
  it("goes to disk without the whole form being held in memory", async () => {
    const spy = vi.spyOn(Request.prototype, "formData");
    const z = site("app/"), r = await postZip("s.zip", z), j = await r.json();
    expect(j.result).toMatchObject({ stack: "nextjs", files: 2 });
    expect(spy).not.toHaveBeenCalled();
    expect((await readFile(path.join(root, "u1", j.result.uploadId + ".zip"))).equals(z)).toBe(true);
  });
  it("still understands rootDir, sent after the file, and leaves nothing when refused", async () => {
    const z = zip([["web/package.json", Buffer.from('{"dependencies":{"next":"16"}}')], ["other/x.txt", Buffer.from("1")]]);
    expect((await (await postZip("m.zip", z, { rootDir: "web" })).json()).result.stack).toBe("nextjs");
    const n = files().length;
    expect((await postZip("x.zip", Buffer.from("hello world, not a zip"))).status).toBe(400);
    expect((await postZip("x.zip", Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(100)]))).status).toBe(400);
    expect((await postZip("x.zip", Buffer.alloc(0))).status).toBe(400);
    expect(files()).toHaveLength(n);
  });
  it("a request that is not a form is refused politely", async () => {
    const { POST } = await import("@/app/api/paas/upload/route");
    expect((await POST(new Request("http://x/api/paas/upload", { method: "POST", body: "x", headers: head }))).status).toBe(400);
  });
});

describe("clean-up", () => {
  it("removes files older than a day that nothing uses, and keeps the rest", async () => {
    const d = await db(), dir = path.join(root, "u1");
    await mkdir(dir, { recursive: true });
    const old = new Date(Date.now() - 25 * 3600_000);
    const make = async (n: string, at = old) => { const p = path.join(dir, n); await writeFile(p, "x"); await utimes(p, at, at); return p; };
    await make("abandoned.zip"); await make("abandoned.dbdump"); await make("half.zip.part");
    await make("fresh.zip", new Date());
    const [dbRow] = await d.select().from(paasDbs);
    await d.insert(paasDeployments).values({ id: "dep-up", appId: "app-demo1", trigger: "manual", uploadPath: "/older/release/.data/paas-uploads/u1/release.zip" } as never);
    await make("release.zip"); // same file, although the app directory moved since
    await d.insert(paasJobs).values([{ id: "j-run", appId: "app-demo1", kind: "import", command: "x", status: "running", sourcePath: await make("importing.backup") }, { id: "j-done", appId: "app-demo1", kind: "import", command: "x", status: "succeeded", sourcePath: await make("imported.backup") }]);
    await d.insert(paasDbImports).values({ id: "dbi-1", dbId: dbRow.id, format: "sql", filePath: await make("queued.dbdump"), sizeBytes: 1 });
    await sweepUploads(d);
    expect(files().sort()).toEqual(["fresh.zip", "importing.backup", "queued.dbdump", "release.zip"]);
  });
});
