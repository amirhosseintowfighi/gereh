/* Identity documents customers upload (POST /api/kyc). They live outside the web root (KYC_DIR, default .data/kyc),
   one folder per customer, and are shown only to staff who may see customers' personal details (users:pii), through
   GET /api/admin/kyc/<uid>/<file>; every view is written to the audit log. */
import "server-only";
import { readdir, readFile, stat, unlink } from "node:fs/promises";
import path from "node:path";

export const kycRoot = () => process.env.KYC_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), ".data", "kyc");
const UID_RE = /^[\w-]{1,40}$/;
/** the names the upload route writes: <ms>-<12 hex>.<ext> */
export const KYC_FILE_RE = /^(\d{10,16})-[0-9a-f]{12}\.(jpg|png|webp|pdf)$/;
export const KYC_MIME: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf" };
export const kycDir = (uid: string) => {
  if (!UID_RE.test(uid)) throw new Error("bad uid");
  return path.join(kycRoot(), uid);
};

export type KycFile = { name: string; type: "image" | "pdf"; size: number; uploadedAt: Date };

/** newest first; a customer who never uploaded has none */
export async function listKycFiles(uid: string): Promise<KycFile[]> {
  let names: string[];
  try { names = await readdir(kycDir(uid)); } catch { return []; }
  const out: KycFile[] = [];
  for (const name of names) {
    const m = KYC_FILE_RE.exec(name);
    if (!m) continue;
    const s = await stat(path.join(kycDir(uid), name)).catch(() => null);
    if (!s?.isFile()) continue;
    out.push({ name, type: m[2] === "pdf" ? "pdf" : "image", size: s.size, uploadedAt: new Date(Number(m[1])) });
  }
  return out.sort((a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime());
}

/** the file's bytes and type, or null; only names the upload route could have written (no path tricks) */
export async function readKycFile(uid: string, name: string): Promise<{ body: Buffer; type: string } | null> {
  const m = KYC_FILE_RE.exec(name);
  if (!m || !UID_RE.test(uid)) return null;
  try { return { body: await readFile(path.join(kycDir(uid), name)), type: KYC_MIME[m[2]] }; } catch { return null; }
}

/** the customers with a documents folder */
export const kycOwners = async () => (await readdir(kycRoot(), { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory() && UID_RE.test(d.name)).map((d) => d.name);

/** deletes a customer's documents uploaded before `before`; returns how many went */
export async function deleteKycFiles(uid: string, before: Date): Promise<number> {
  let n = 0;
  for (const f of await listKycFiles(uid)) {
    if (f.uploadedAt >= before) continue;
    try { await unlink(path.join(kycDir(uid), f.name)); n++; } catch (e) { console.error("[kyc] could not delete a document of " + uid, e); }
  }
  return n;
}
