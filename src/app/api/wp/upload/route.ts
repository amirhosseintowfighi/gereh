import { rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { WP_MAX_IMPORT } from "@/lib/wordpress";
import { needMember } from "@/server/account-extras";
import { rateLimit } from "@/server/auth";
import { context, needUser } from "@/server/ctx";
import { errorResponse, sameOrigin } from "@/server/http";
import { backupPathFor, newUploadId } from "@/server/paas/service";
import { receive } from "@/server/uploads";
import { fail } from "@/server/util";

export const maxDuration = 3600;

/** PUT /api/wp/upload — the raw body is a site backup (cPanel full backup .tar.gz, or .zip with the
    site files and an .sql dump), streamed to disk; up to 4 GB. */
export async function PUT(req: Request) {
  let path: string | null = null;
  try {
    if (!sameOrigin(req)) return NextResponse.json({ error: "درخواست نامعتبر است." }, { status: 403 });
    const ctx = await context();
    const uid = needUser(ctx).uid;
    await needMember(ctx, "wp.import");
    await rateLimit(ctx.db, "wp-upload:" + uid, 10, 3600);
    if (!req.body) fail("فایل پشتیبان را انتخاب کنید.");
    const id = newUploadId();
    path = (await backupPathFor(uid, id))!;
    let magic = "";
    const size = await receive(uid, path, Readable.fromWeb(req.body as never), { max: WP_MAX_IMPORT, declared: Number(req.headers.get("content-length")) || undefined, tooLarge: "حجم فایل پشتیبان باید کمتر از ۴ گیگابایت باشد.", onHead: (b) => { magic = b.subarray(0, 2).toString("hex"); } });
    if (magic !== "504b" && magic !== "1f8b") fail("فقط پشتیبان کامل cPanel ‏(‎.tar.gz) یا فایل ‎.zip پذیرفته می‌شود.");
    return NextResponse.json({ result: { uploadId: id, bytes: size } });
  } catch (e) {
    if (path) await rm(path, { force: true });
    return errorResponse(e);
  }
}
