/* Helpers for sensitive staff operations: one audit call that fills in who, from where and which request,
   a required reason, and idempotency keys so a double click or a retried request never applies twice. */
import "server-only";
import { z } from "zod";
import { actor, type Ctx } from "./ctx";
import type { DB, Tx } from "./db/client";
import { adminOps } from "./db/schema";
import { fail, logAudit, type AuditExtra } from "./util";

/** client-generated per form submission (crypto.randomUUID()); the same key twice means the same operation */
export const opKey = z.string().regex(/^[\w-]{16,64}$/, "شناسهٔ درخواست نامعتبر است.");
/** why a staff member did something sensitive; required, shown in the audit log */
export const reasonArg = z.string().max(300);
export function needReason(r: string | undefined) {
  const v = (r ?? "").trim();
  if (v.length < 3) fail("دلیل این کار را بنویسید (دست‌کم ۳ حرف).");
  return v;
}

/** an audit row for a staff action, with the staff member's id, IP and request id */
export function staffAudit(db: DB | Tx, ctx: Ctx, action: string, target: string, x: Omit<AuditExtra, "actorId" | "requestId"> = {}) {
  return logAudit(db, actor(ctx), action, target, ctx.ip, { ...x, actorId: ctx.auth?.user.id ?? "", requestId: ctx.reqId ?? "" });
}

/** claims an idempotency key inside the operation's transaction; false when the operation already ran
    (the caller then returns without changing anything). A failed transaction releases the key with it. */
export async function claimOp(tx: Tx, ctx: Ctx, key: string, method: string): Promise<boolean> {
  const r = await tx.insert(adminOps).values({ key: method + ":" + key, actorId: ctx.auth?.user.id ?? "", method }).onConflictDoNothing().returning({ key: adminOps.key });
  return r.length > 0;
}
