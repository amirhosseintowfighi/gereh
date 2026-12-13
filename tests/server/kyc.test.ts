import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { audit, notifications, users } from "@/server/db/schema";
import { hashPassword } from "@/server/password";
import { asAdmin, asUser, call, db, fails, fresh, login } from "./helpers";

let dir = "";
beforeEach(async () => { await fresh(); dir = await mkdtemp(path.join(tmpdir(), "kyc-")); vi.stubEnv("KYC_DIR", dir); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
async function upload(bytes: Buffer, type: string) {
  const { POST } = await import("@/app/api/kyc/route");
  const form = new FormData();
  form.set("file", new File([new Uint8Array(bytes)], "id." + type.split("/")[1], { type }));
  return POST(new Request("http://localhost/api/kyc", { method: "POST", body: form }));
}
async function fetchDoc(url: string) {
  const { GET } = await import("@/app/api/admin/kyc/[uid]/[file]/route");
  const [, , , , uid, file] = url.split("/");
  return GET(new Request("http://localhost" + url), { params: Promise.resolve({ uid: decodeURIComponent(uid), file }) } as never);
}
type Docs = { kyc: string; files: { name: string; type: string; url: string }[] };

describe("identity documents", () => {
  it("staff see what the customer uploaded, each view is audited, and approve it", async () => {
    await asUser();
    expect((await upload(PNG, "image/png")).status).toBe(200);
    // a renamed file whose bytes are not an image is refused
    expect((await upload(Buffer.from("MZ not an image"), "image/png")).status).toBe(400);
    await asAdmin();
    const d = await call<Docs>("admin.kycDocs", "u1");
    expect(d.kyc).toBe("pending");
    expect(d.files).toHaveLength(1);
    expect(d.files[0]).toMatchObject({ type: "image" });
    expect(d.files[0].url).toMatch(/^\/api\/admin\/kyc\/u1\/\d+-[0-9a-f]{12}\.png$/);

    const res = await fetchDoc(d.files[0].url);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG);
    const seen = await (await db()).select().from(audit).where(and(eq(audit.action, "مشاهده مدرک احراز هویت"), eq(audit.target, "u1")));
    expect(seen).toHaveLength(1);

    // only names the upload route writes; nothing outside the customer's folder
    expect((await fetchDoc("/api/admin/kyc/u1/..%2F..%2Fetc%2Fpasswd")).status).toBe(404);
    expect((await fetchDoc("/api/admin/kyc/..%2Fu2/" + d.files[0].name)).status).toBe(404);

    await call("admin.kycDecision", "u1", "approve");
    const [u] = await (await db()).select().from(users).where(eq(users.id, "u1"));
    expect(u.kyc).toBe("verified");
    expect(await fails("admin.kycDecision", "u1", "approve")).toBeTruthy(); // nothing changed twice silently
  });

  it("reject needs a reason and tells the customer", async () => {
    await asUser();
    await upload(PNG, "image/png");
    await asAdmin();
    await fails("admin.kycDecision", "u1", "reject");
    await call("admin.kycDecision", "u1", "reject", "تصویر کارت ملی ناخواناست");
    const d = await db();
    const [u] = await d.select().from(users).where(eq(users.id, "u1"));
    expect(u.kyc).toBe("none");
    const n = await d.select().from(notifications).where(eq(notifications.userId, "u1"));
    expect(n.some((x) => x.text.includes("تصویر کارت ملی ناخواناست"))).toBe(true);
  });

  it("customers and staff without personal-data access cannot see documents", async () => {
    await asUser();
    await upload(PNG, "image/png");
    await asAdmin();
    const { files } = await call<Docs>("admin.kycDocs", "u1");
    await asUser();
    await fails("admin.kycDocs", "u1");
    expect((await fetchDoc(files[0].url)).status).toBe(403);
    await (await db()).insert(users).values({ id: "st-sales", name: "فروش", email: "sales@gereh.net", passwordHash: await hashPassword("Demo1234!"), role: "admin", staffRole: "sales", referralCode: "SAL1" });
    await login("sales@gereh.net");
    await fails("admin.kycDocs", "u1");
    expect((await fetchDoc(files[0].url)).status).toBe(403);
    await fails("admin.kycDecision", "u1", "approve");
  });
});
