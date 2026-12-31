/* Files customers upload (project ZIPs, site backups, database dumps): streamed to disk under a quota per account,
   and removed when nothing uses them. */
import "server-only";
import { createWriteStream } from "node:fs";
import { readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import busboy from "busboy";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { DB } from "./db/client";
import { paasDbImports, paasDeployments, paasJobs } from "./db/schema";
import { uploadRoot } from "./paas/service";
import { AppError } from "./util";

/** everything an account may keep here (UPLOAD_QUOTA_MB): the sources of its releases and the files waiting to be used */
const quota = () => Math.max(1, Number(process.env.UPLOAD_QUOTA_MB) || 20 * 1024) * 1024 * 1024;
/** what uploads still running may grow to, per account (one process serves the app) */
const reserved = new Map<string, number>();

/** bytes in finished files (one still being written ends in .part and is counted by its reservation) */
async function usedBytes(dir: string) {
  let n = 0;
  for (const f of await readdir(dir).catch(() => [] as string[])) if (!f.endsWith(".part")) n += (await stat(path.join(dir, f)).catch(() => null))?.size ?? 0;
  return n;
}

/** writes a stream to `file`, at most `max` bytes and within the account's quota; false when `file` was not written
    because the stream was empty. `declared` is the request's content-length (a request without one reserves `max`). */
export async function receive(uid: string, file: string, src: Readable, o: { max: number; declared?: number; tooLarge: string; onHead?: (b: Buffer) => void }) {
  const cap = o.declared ? Math.min(o.declared, o.max) : o.max;
  if (o.declared && o.declared > o.max) throw new AppError(o.tooLarge, 413);
  // reserved before the first await, so uploads that start together see each other
  reserved.set(uid, (reserved.get(uid) ?? 0) + cap);
  const part = file + ".part";
  try {
    const others = (reserved.get(uid) ?? 0) - cap, left = quota() - (await usedBytes(path.dirname(file))) - others;
    // without a declared size the limit is whatever is left, enforced while writing
    if (left <= 0 || (o.declared && cap > left)) throw new AppError("سهمیه فضای بارگذاری حساب شما پر است؛ فایل‌های بلااستفاده پس از ۲۴ ساعت پاک می‌شوند. برای افزایش سهمیه تیکت بزنید.", 413);
    let size = 0;
    const guard = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        if (!size) o.onHead?.(chunk);
        size += chunk.length;
        cb(size > Math.min(cap, left) ? new AppError(size > o.max ? o.tooLarge : "سهمیه فضای بارگذاری حساب شما پر است.", 413) : null, chunk);
      },
    });
    await pipeline(src, guard, createWriteStream(part, { mode: 0o600 }));
    if (size) await rename(part, file);
    else await rm(part, { force: true });
    return size;
  } catch (e) {
    await rm(part, { force: true });
    throw e;
  } finally {
    const rest = (reserved.get(uid) ?? 0) - cap;
    if (rest > 0) reserved.set(uid, rest); else reserved.delete(uid);
  }
}

/** a multipart form with one file ("file"), handed to `save` as a stream, and its text fields */
export async function readForm(req: Request, save: (file: Readable) => Promise<number>) {
  const type = req.headers.get("content-type") || "";
  if (!req.body || !/^multipart\/form-data\s*;.*boundary=/i.test(type)) return { size: 0, fields: {} as Record<string, string> };
  const bb = busboy({ headers: { "content-type": type }, limits: { files: 1, fields: 10, fieldSize: 4096 } });
  const fields: Record<string, string> = {};
  let saved: Promise<number> | null = null;
  bb.on("field", (k, v) => { fields[k] = v; });
  bb.on("file", (name, file) => {
    if (name !== "file" || saved) { file.resume(); return; }
    // when saving fails the parser is stopped with that error, so the rest of the body is not read
    saved = save(file).catch((e) => { bb.destroy(e); throw e; });
    saved.catch(() => {});
  });
  try { await pipeline(Readable.fromWeb(req.body as never), bb); }
  catch (e) {
    if (saved) await saved; // the reason it was refused, when that is why the form stopped
    throw e instanceof AppError ? e : new AppError("بارگذاری کامل نشد؛ دوباره تلاش کنید.");
  }
  return { size: saved ? await saved : 0, fields };
}

/** once a day: files older than 24 hours that no release, running import or queued import refers to. Compared by file
    name (a random id), since the stored path may name an older app directory. */
export async function sweepUploads(db: DB, now = Date.now()) {
  const keep = new Set([
    ...(await db.selectDistinct({ p: paasDeployments.uploadPath }).from(paasDeployments).where(isNotNull(paasDeployments.uploadPath))),
    ...(await db.select({ p: paasJobs.sourcePath }).from(paasJobs).where(and(isNotNull(paasJobs.sourcePath), eq(paasJobs.status, "running")))),
    ...(await db.select({ p: paasDbImports.filePath }).from(paasDbImports).where(inArray(paasDbImports.status, ["queued", "running"]))),
  ].map((r) => path.basename(r.p!)));
  let removed = 0;
  for (const uid of await readdir(uploadRoot()).catch(() => [] as string[])) {
    if (uid === "disk-backups") continue; // the disk backup job's own temporary files
    const dir = path.join(uploadRoot(), uid);
    for (const f of await readdir(dir).catch(() => [] as string[])) {
      if (!/\.(zip|backup|dbdump)(\.part)?$/.test(f) || keep.has(f)) continue;
      const st = await stat(path.join(dir, f)).catch(() => null);
      if (!st?.isFile() || now - st.mtimeMs < 24 * 3600_000) continue;
      await rm(path.join(dir, f), { force: true });
      removed++;
    }
  }
  if (removed) console.log("[uploads] removed " + removed + " unused files");
  return removed;
}
