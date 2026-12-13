import { staffAudit } from "@/server/admin-ops";
import { context, needPerm } from "@/server/ctx";
import { errorResponse } from "@/server/http";
import { readKycFile } from "@/server/kyc";

/** an identity document, for staff who may see customers' personal details; each view is audited */
export async function GET(_req: Request, { params }: RouteContext<"/api/admin/kyc/[uid]/[file]">) {
  try {
    const ctx = await context();
    needPerm(ctx, "users:pii");
    const { uid, file } = await params;
    const f = await readKycFile(uid, file);
    if (!f) return new Response("پیدا نشد", { status: 404 });
    await staffAudit(ctx.db, ctx, "مشاهده مدرک احراز هویت", uid, { entity: "user" });
    return new Response(new Uint8Array(f.body), {
      headers: {
        "content-type": f.type,
        "content-disposition": "inline; filename=\"" + file + "\"",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "x-robots-tag": "noindex",
        "referrer-policy": "no-referrer",
        ...(f.type.startsWith("image/") ? { "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" } : {}),
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
