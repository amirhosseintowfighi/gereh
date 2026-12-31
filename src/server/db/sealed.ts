/* Text columns that hold secrets: AES-256-GCM ciphertext in the table (../secrets.ts), plain text in the code.
   A value written before the column was sealed is read as it is; sealSecrets() below seals those once a day. Not at
   start-up: a new release that has to be rolled back in its first minutes must leave the rows as the old one knew them.
   Rows cannot be looked up by a sealed value (every write has its own IV): keep a hash beside it for that. */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { customType } from "drizzle-orm/pg-core";
import { open, seal } from "../secrets";
import type { DB } from "./client";

export const sealedText = customType<{ data: string; driverData: string }>({
  dataType: () => "text",
  toDriver: (v) => (v ? seal(v) : v),
  // a value that cannot be opened (APP_SECRET changed) stays as stored: an account must never look as if it had no 2FA
  fromDriver: (v) => open(v) ?? v,
});

const SEALED = [["users", "twofa_secret"], ["servers", "vnc_password"], ["domains", "auth_code"], ["domain_transfers", "auth_code"], ["paas_apps", "hook_token"], ["geo_zones", "sync_token"], ["builder_projects", "preview_token"]] as const;

/** seals what an older version stored in plain text; safe to repeat */
export async function sealSecrets(db: DB) {
  let n = 0;
  for (const [table, col] of SEALED) {
    const t = sql.identifier(table), c = sql.identifier(col);
    const r = await db.execute(sql`select id, ${c} as v from ${t} where ${c} <> '' and ${c} not like 'v1.%.%.%'`);
    const rows = (Array.isArray(r) ? r : (r as unknown as { rows: unknown[] }).rows) as { id: string; v: string }[];
    for (const x of rows) {
      await db.execute(sql`update ${t} set ${c} = ${seal(x.v)} where id = ${x.id} and ${c} = ${x.v}`);
      n++;
    }
  }
  if (n) console.log("[db] sealed " + n + " stored secrets");
  return n;
}

/** the lookup hash of preview links made before the column existed */
export async function hashPreviews(db: DB) {
  const p = await db.execute(sql`select id, preview_token as v from builder_projects where preview_hash is null`);
  for (const x of (Array.isArray(p) ? p : (p as unknown as { rows: unknown[] }).rows) as { id: string; v: string }[]) await db.execute(sql`update builder_projects set preview_hash = ${createHash("sha256").update(open(x.v) ?? x.v).digest("hex")} where id = ${x.id}`);
}
