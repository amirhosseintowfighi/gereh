/* Payment gateway credentials. Staff enter them in admin › تنظیمات › «مالی و درگاه» (kv "pay_gateways", sealed
   with APP_SECRET); a gateway with nothing saved there falls back to the server environment (ZARINPAL_MERCHANT,
   IDPAY_API_KEY, ISUNNYMONEY_MERCHANT). Secrets never leave the server: the panel only learns whether one is set
   and where it comes from. */
import "server-only";
import { eq } from "drizzle-orm";
import type { DB, Tx } from "../db/client";
import { kv } from "../db/schema";
import { open, seal } from "../secrets";

export type PayGatewayId = "zarinpal" | "idpay" | "isunnymoney";
export const PAY_GATEWAYS: PayGatewayId[] = ["zarinpal", "idpay", "isunnymoney"];
export type Cred = { secret: string; sandbox: boolean; source: "panel" | "env" | "" };
export type PayCreds = Record<PayGatewayId, Cred>;
type Stored = Partial<Record<PayGatewayId, { secretEnc?: string; sandbox?: boolean }>>;

const KV_KEY = "pay_gateways";
const ENV: Record<PayGatewayId, { secret: string; sandbox?: string }> = {
  zarinpal: { secret: "ZARINPAL_MERCHANT", sandbox: "ZARINPAL_SANDBOX" },
  idpay: { secret: "IDPAY_API_KEY", sandbox: "IDPAY_SANDBOX" },
  isunnymoney: { secret: "ISUNNYMONEY_MERCHANT" },
};

async function stored(db: DB | Tx): Promise<Stored> {
  const [row] = await db.select().from(kv).where(eq(kv.key, KV_KEY));
  return (row?.value as Stored | undefined) ?? {};
}

export async function loadPayCreds(db: DB | Tx): Promise<PayCreds> {
  const s = await stored(db);
  const out = {} as PayCreds;
  for (const id of PAY_GATEWAYS) {
    const panel = s[id]?.secretEnc ? open(s[id]!.secretEnc!) ?? "" : "";
    const env = (process.env[ENV[id].secret] || "").trim();
    const envSandbox = ENV[id].sandbox ? process.env[ENV[id].sandbox!] === "1" : false;
    out[id] = panel ? { secret: panel, sandbox: !!s[id]?.sandbox, source: "panel" } : env ? { secret: env, sandbox: envSandbox, source: "env" } : { secret: "", sandbox: false, source: "" };
  }
  return out;
}

/** secret: a new value, "" to remove the panel's value (the environment's then applies), undefined to keep it */
export async function savePayCred(db: DB | Tx, id: PayGatewayId, p: { secret?: string; sandbox?: boolean }) {
  const s = await stored(db);
  const cur = s[id] ?? {};
  const next = { ...cur, ...(p.secret !== undefined ? { secretEnc: p.secret ? seal(p.secret) : "" } : {}), ...(p.sandbox !== undefined ? { sandbox: p.sandbox } : {}) };
  const value: Stored = { ...s, [id]: next };
  await db.insert(kv).values({ key: KV_KEY, value }).onConflictDoUpdate({ target: kv.key, set: { value } });
}

/** what the panel may see: whether each gateway has a credential, its source, a hint of its tail and the sandbox flag */
export function credsView(c: PayCreds) {
  return PAY_GATEWAYS.map((id) => ({ id, set: !!c[id].secret, source: c[id].source, tail: c[id].secret ? "…" + c[id].secret.slice(-4) : "", sandbox: c[id].sandbox }));
}
