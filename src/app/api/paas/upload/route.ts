import { readFile, rm } from "node:fs/promises";
import { NextResponse } from "next/server";
import { DETECT_READ, detectStack } from "@/lib/paas";
import { needMember } from "@/server/account-extras";
import { rateLimit } from "@/server/auth";
import { context, needUser } from "@/server/ctx";
import { errorResponse, sameOrigin } from "@/server/http";
import { newUploadId, uploadPathFor } from "@/server/paas/service";
import { projectFiles, ZipError } from "@/server/unzip";
import { readForm, receive } from "@/server/uploads";
import { fail } from "@/server/util";

const MAX_UPLOAD = 200 * 1024 * 1024;
/** reading the archive's contents takes it into memory: one archive at a time */
let last: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(fn: () => Promise<T>): Promise<T> { const p = last.then(fn); last = p.catch(() => {}); return p; }

/** POST /api/paas/upload (multipart "file", optional "rootDir") — stores a project ZIP for a later
    deploy and reports the detected stack. Also used by the CLI with a bearer token. */
export async function POST(req: Request) {
  let path: string | null = null;
  try {
    const bearer = req.headers.get("authorization");
    let uid: string;
    if (bearer) {
      const { tokenAuth } = await import("@/server/publicApi");
      const { db } = await import("@/server/ctx");
      const t = await tokenAuth({ db: await db(), ip: "", device: "" }, bearer);
      if (t.scope !== "read-write") fail("این توکن فقط خواندنی است.", 403);
      uid = t.auth.uid;
    } else {
      if (!sameOrigin(req)) return NextResponse.json({ error: "درخواست نامعتبر است." }, { status: 403 });
      const ctx = await context();
      uid = needUser(ctx).uid;
      await needMember(ctx, "paas.deploy");
      await rateLimit(ctx.db, "paas-upload:" + uid, 30, 3600);
    }
    if (Number(req.headers.get("content-length") || 0) > MAX_UPLOAD + 1024 * 1024) fail("حجم فایل باید کمتر از ۲۰۰ مگابایت باشد.", 413);
    const id = newUploadId();
    path = (await uploadPathFor(uid, id))!;
    const { size, fields } = await readForm(req, (file) => receive(uid, path!, file, { max: MAX_UPLOAD, tooLarge: "حجم فایل باید کمتر از ۲۰۰ مگابایت باشد." }));
    if (!size) fail("فایل ZIP پروژه را انتخاب کنید.");
    const detected = await oneAtATime(async () => {
      const buf = await readFile(/*turbopackIgnore: true*/ path!);
      if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) fail("فقط فایل ZIP پذیرفته می‌شود.");
      try { return projectFiles(buf, DETECT_READ, fields.rootDir || ""); } catch (e) { if (e instanceof ZipError) fail(e.message); throw e; }
    });
    if (!detected.count) fail("فایل ZIP خالی است.");
    return NextResponse.json({ result: { uploadId: id, stack: detectStack(detected.files), files: detected.count, bytes: detected.bytes } });
  } catch (e) {
    if (path) await rm(path, { force: true });
    return errorResponse(e);
  }
}
