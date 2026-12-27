import { NextResponse } from "next/server";
import { needMember } from "@/server/account-extras";
import { context } from "@/server/ctx";
import { errorResponse, noStore, sameOrigin } from "@/server/http";
import { withErrorRef } from "@/server/ai/explain";
import { registry } from "@/server/rpc";

export async function POST(req: Request, { params }: RouteContext<"/api/rpc/[method]">) {
  const { method } = await params;
  if (!sameOrigin(req)) return NextResponse.json({ error: "درخواست نامعتبر است." }, { status: 403 });
  const m = Object.hasOwn(registry, method) ? registry[method] : undefined;
  if (!m) return NextResponse.json({ error: "Not found" }, { status: 404 });
  let uid = "";
  try {
    const body = (await req.json().catch(() => ({}))) as { args?: unknown };
    const args = m.args.parse(body.args ?? []);
    const ctx = await context();
    uid = ctx.auth?.uid ?? "";
    await needMember(ctx, method);
    const result = await m.run(ctx, args);
    return NextResponse.json({ result: result ?? null }, { headers: noStore });
  } catch (e) {
    // a signed-in customer's error carries a sealed ref the «توضیح» link of the toast can explain
    return withErrorRef(errorResponse(e), uid, method);
  }
}
