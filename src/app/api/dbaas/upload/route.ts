import { rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { MAX_IMPORT } from "@/lib/dbaas";
import { needMember } from "@/server/account-extras";
import { rateLimit } from "@/server/auth";
import { context, needUser } from "@/server/ctx";
import { errorResponse, sameOrigin } from "@/server/http";
import { dumpPathFor } from "@/server/paas/dbaas-service";
import { newUploadId } from "@/server/paas/service";
import { receive } from "@/server/uploads";
import { fail } from "@/server/util";

export const maxDuration = 3600;

/** PUT /api/dbaas/upload — the raw body is a database dump (.sql, .sql.gz, pg_dump, SQL Server .bak,
    mongodump archive), streamed to disk; up to 2 GB. Loaded with dbaas.importDump. */
export async function PUT(req: Request) {
  let path: string | null = null;
  try {
    if (!sameOrigin(req)) return NextResponse.json({ error: "درخواست نامعتبر است." }, { status: 403 });
    const ctx = await context();
    const uid = needUser(ctx).uid;
    await needMember(ctx, "dbaas.importDump");
    await rateLimit(ctx.db, "dbaas-upload:" + uid, 10, 3600);
    if (!req.body) fail("فایل را انتخاب کنید.");
    const id = newUploadId();
    path = (await dumpPathFor(uid, id))!;
    const size = await receive(uid, path, Readable.fromWeb(req.body as never), { max: MAX_IMPORT, declared: Number(req.headers.get("content-length")) || undefined, tooLarge: "حجم فایل باید کمتر از ۲ گیگابایت باشد." });
    if (!size) fail("فایل خالی است.");
    return NextResponse.json({ result: { uploadId: id, bytes: size } });
  } catch (e) {
    if (path) await rm(path, { force: true });
    return errorResponse(e);
  }
}
