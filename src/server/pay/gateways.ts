/* Iranian payment gateways: request → redirect → callback → verify.
   Amounts are stored in Toman; Zarinpal and IDPay take Rial (×10), iSunnyMoney takes Toman.
   Credentials come from admin › تنظیمات › «مالی و درگاه», else the environment (./creds.ts):
   - Zarinpal v4:  merchant id (sandbox: sandbox.zarinpal.com)
   - IDPay v1.1:   API key (sandbox: X-SANDBOX)
   - iSunnyMoney:  merchant key (core.isunnymoney.com; the protocol follows GeekVPNBot's gateway)
   - Simulator:    demo installs only, when no real gateway is configured; /pay/sim plays the gateway's part. */
import "server-only";
import { demoMode } from "../demo";
import type { PayCreds } from "./creds";

export type GatewayId = "zarinpal" | "idpay" | "isunnymoney" | "sim";
/** orderNo: a unique integer order number, for gateways that insist on one (iSunnyMoney) */
export type StartReq = { paymentId: string; amount: number; callback: string; description: string; mobile?: string; email?: string; orderNo?: number };
export type Started = { authority: string; redirect: string };
/** pending: the gateway has not decided yet; the payment stays open and is asked again (pay.sweep) */
/** unanswered: no readable answer at all (it may have been paid), as opposed to the gateway saying "not yet" */
export type Verified = { ok: true; refId: string } | { ok: false; reason: string; pending?: boolean; unanswered?: boolean; /** staff must look at it: what to tell them */ review?: string };

export interface Gateway {
  id: GatewayId;
  label: string;
  start(r: StartReq): Promise<Started>;
  /** amount is what we expect (Toman); must be compared by the gateway, never trusted from the callback */
  verify(authority: string, amount: number, callback: URLSearchParams): Promise<Verified>;
}

/** answered: the gateway itself replied (a JSON object, no server error); anything else says nothing about the payment */
async function post<T>(url: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: T; answered: boolean }> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  const json: unknown = await res.json().catch(() => null);
  const isObj = !!json && typeof json === "object";
  return { status: res.status, json: (isObj ? json : {}) as T, answered: isObj && res.status < 500 };
}
/** no answer, or one that is neither yes nor no: the customer may have paid, so the payment stays open (pay.sweep) */
function undecided(gateway: string, authority: string, why: unknown): Verified {
  console.error("[pay] " + gateway + " verify undecided", authority, why);
  return { ok: false, pending: true, unanswered: true, reason: "پاسخ درگاه هنوز نرسیده است؛ پرداخت چند دقیقه دیگر دوباره بررسی می‌شود." };
}
/** Zarinpal's refusals that will not change: amount differs, not paid, another merchant's, unknown authority */
const ZARINPAL_NO = new Set([-50, -51, -53, -54, -55]);
/** IDPay: statuses 1–7 (not paid, failed, error, blocked, returned, reversed, cancelled) and errors 53/54 (cannot be verified, expired) */
const IDPAY_NO = new Set([1, 2, 3, 4, 5, 6, 7]), IDPAY_ERR = new Set([53, 54]);

export class Zarinpal implements Gateway {
  id = "zarinpal" as const;
  label = "درگاه زرین‌پال";
  private base: string;
  constructor(private merchant: string, sandbox = false) { this.base = sandbox ? "https://sandbox.zarinpal.com" : "https://payment.zarinpal.com"; }
  async start(r: StartReq) {
    const { json } = await post<{ data?: { code?: number; authority?: string }; errors?: { message?: string } | unknown[] }>(this.base + "/pg/v4/payment/request.json", {
      merchant_id: this.merchant, amount: r.amount * 10, currency: "IRR", callback_url: r.callback, description: r.description,
      metadata: { mobile: r.mobile, email: r.email, order_id: r.paymentId },
    });
    if (json.data?.code !== 100 || !json.data.authority) throw new Error("Zarinpal request failed: " + JSON.stringify(json.errors ?? json).slice(0, 300));
    return { authority: json.data.authority, redirect: this.base + "/pg/StartPay/" + json.data.authority };
  }
  async verify(authority: string, amount: number, cb: URLSearchParams): Promise<Verified> {
    if (cb.get("Status") !== "OK") return { ok: false, reason: "پرداخت لغو شد." };
    let r;
    try { r = await post<{ data?: { code?: number; ref_id?: number }; errors?: { code?: number } }>(this.base + "/pg/v4/payment/verify.json", { merchant_id: this.merchant, amount: amount * 10, authority }); }
    catch (e) { return undecided(this.id, authority, e); }
    const code = r.json.data?.code ?? r.json.errors?.code;
    if (r.answered && (code === 100 || code === 101) && r.json.data?.ref_id) return { ok: true, refId: String(r.json.data.ref_id) };
    if (r.answered && ZARINPAL_NO.has(Number(code))) return { ok: false, reason: "تأیید پرداخت ناموفق بود (کد " + code + ")." };
    return undecided(this.id, authority, { http: r.status, code });
  }
}

export class IdPay implements Gateway {
  id = "idpay" as const;
  label = "درگاه آیدی‌پی";
  private headers: Record<string, string>;
  constructor(key: string, sandbox = false) { this.headers = { "X-API-KEY": key, ...(sandbox ? { "X-SANDBOX": "1" } : {}) }; }
  async start(r: StartReq) {
    const { status, json } = await post<{ id?: string; link?: string; error_message?: string }>("https://api.idpay.ir/v1.1/payment", {
      order_id: r.paymentId, amount: r.amount * 10, callback: r.callback, desc: r.description, phone: r.mobile, mail: r.email,
    }, this.headers);
    if (status !== 201 || !json.id || !json.link) throw new Error("IDPay request failed: " + (json.error_message || status));
    return { authority: json.id, redirect: json.link };
  }
  async verify(authority: string, amount: number, cb: URLSearchParams): Promise<Verified> {
    // IDPay status 10 = awaiting verification; anything else means the customer did not pay
    if (cb.get("status") !== "10" && cb.get("status") !== "100" && cb.get("status") !== "101") return { ok: false, reason: "پرداخت لغو شد." };
    let r;
    try { r = await post<{ status?: number; error_code?: number; track_id?: string; amount?: string | number; payment?: { track_id?: string } }>("https://api.idpay.ir/v1.1/payment/verify", { id: authority, order_id: cb.get("order_id") }, this.headers); }
    catch (e) { return undecided(this.id, authority, e); }
    const { json } = r, status = Number(json.status), paid = status === 100 || status === 101;
    if (r.answered && paid && Number(json.amount) === amount * 10) return { ok: true, refId: String(json.payment?.track_id ?? json.track_id ?? authority) };
    if (r.answered && (paid || IDPAY_NO.has(status) || IDPAY_ERR.has(Number(json.error_code)))) return { ok: false, reason: "تأیید پرداخت ناموفق بود." };
    return undecided(this.id, authority, { http: r.status, status: json.status, error: json.error_code });
  }
}

/* iSunnyMoney (Nabik): POST /request → authority + payment link; the customer pays and comes back to our callback
   (which carries our payment id, so it does not depend on what the gateway appends); POST /verify with the authority
   says whether it was paid. JSON only, amounts in Toman (IRT). The order id must be an integer, unique and at most
   2147483647: it comes from an atomic counter that starts at 100001 (startPayment). A payment the gateway still calls
   "pending" stays open and pay.sweep asks again until it is paid, refused or out of time. */
export const ISUNNY_BASE = "https://core.isunnymoney.com";
export const ISUNNY_MAX_ORDER_ID = 2_147_483_647;
const ISUNNY_PAID = new Set(["paid", "100", "success", "verified"]);
const ISUNNY_DEAD = new Set(["failed", "fail", "canceled", "cancelled", "expired", "rejected", "unpaid", "error"]);

export class IsunnyMoney implements Gateway {
  id = "isunnymoney" as const;
  label = "درگاه آی‌سانی‌مانی";
  constructor(private merchant: string, private base = ISUNNY_BASE) {}
  private async call(path: string, body: Record<string, unknown>) {
    // their firewall refuses some default client User-Agents with an HTML page before the request reaches the gateway
    const res = await fetch(this.base + path, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", "user-agent": "Gereh/1.0" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    const text = await res.text();
    let json: { success?: boolean; message?: string; data?: unknown };
    try { json = JSON.parse(text); } catch { throw new Error("iSunnyMoney HTTP " + res.status + ": " + text.slice(0, 200)); }
    if (!json || typeof json !== "object") throw new Error("iSunnyMoney answered no object");
    if (res.status >= 500) throw new Error("iSunnyMoney HTTP " + res.status + ": " + (json.message ?? ""));
    return json;
  }
  async start(r: StartReq) {
    const orderId = r.orderNo ?? 0;
    if (!Number.isInteger(orderId) || orderId <= 0 || orderId > ISUNNY_MAX_ORDER_ID) throw new Error("iSunnyMoney order id out of range: " + orderId);
    const json = await this.call("/request", { amount: r.amount, currency: "IRT", merchant: this.merchant, order_id: orderId, callback: r.callback, description: r.description });
    const data = (json.data && typeof json.data === "object" ? json.data : {}) as { authority?: string | number; payment_link?: string };
    if (json.success !== true || !data.authority || !data.payment_link) throw new Error("iSunnyMoney request refused: " + (json.message || JSON.stringify(json).slice(0, 200)));
    return { authority: String(data.authority), redirect: String(data.payment_link) };
  }
  async verify(authority: string, amount: number): Promise<Verified> {
    let json;
    try { json = await this.call("/verify", { authority: Number(authority), merchant: this.merchant }); }
    catch (e) { console.error("[pay] isunnymoney verify", e); return { ok: false, pending: true, unanswered: true, reason: "پاسخ درگاه هنوز نرسیده است؛ پرداخت چند دقیقه دیگر دوباره بررسی می‌شود." }; }
    const data = (json.data && typeof json.data === "object" ? json.data : {}) as { status?: string; gateway_status?: string | number; amount?: string | number; trans_id?: string | number };
    const status = String(data.status ?? "").trim().toLowerCase();
    if (ISUNNY_PAID.has(status) || String(data.gateway_status ?? "") === "100") {
      // what arrived must match what we asked for; a different amount is never settled automatically
      const got = Number(data.amount);
      if (data.amount === undefined || data.amount === null || data.amount === "") {
        console.error("[pay] isunnymoney paid without an amount", authority);
        return { ok: false, pending: true, unanswered: true, reason: "درگاه مبلغ پرداخت را اعلام نکرد؛ پشتیبانی آن را بررسی می‌کند.", review: "درگاه آی‌سانی‌مانی آن را پرداخت‌شده می‌داند ولی مبلغ را اعلام نکرده است؛ در پنل درگاه بررسی و در صورت درستی دستی ثبت کنید." };
      }
      if (got !== amount) {
        console.error("[pay] isunnymoney amount mismatch", authority, got, amount);
        return { ok: false, reason: "مبلغ پرداخت‌شده با مبلغ صورتحساب یکی نیست؛ پشتیبانی آن را بررسی می‌کند." };
      }
      return { ok: true, refId: String(data.trans_id ?? authority) };
    }
    if (ISUNNY_DEAD.has(status)) {
      // the gateway's own words, for staff (sudo gereh logs): why it said no
      console.warn("[pay] isunnymoney declined", authority, JSON.stringify({ status, gateway_status: data.gateway_status, message: json.message }).slice(0, 300));
      return { ok: false, reason: "پرداخت انجام نشد؛ اگر مبلغی کسر شده، خودکار بازمی‌گردد." };
    }
    if (status === "pending") return { ok: false, pending: true, reason: "پرداخت هنوز در درگاه تأیید نشده است؛ چند دقیقه دیگر خودکار بررسی می‌شود." };
    // neither paid, nor refused, nor pending: an answer we cannot read
    console.error("[pay] isunnymoney unreadable verify", authority, JSON.stringify(json).slice(0, 300));
    return { ok: false, pending: true, unanswered: true, reason: "پاسخ درگاه روشن نیست؛ پرداخت چند دقیقه دیگر دوباره بررسی می‌شود." };
  }
}

/** dev/CI stand-in: /pay/sim shows a fake bank page that calls back with ok=1|0 */
export class SimGateway implements Gateway {
  id = "sim" as const;
  label = "درگاه آزمایشی";
  async start(r: StartReq) {
    const authority = "SIM" + r.paymentId;
    return { authority, redirect: "/pay/sim?" + new URLSearchParams({ authority, amount: String(r.amount), cb: r.callback }) };
  }
  async verify(_authority: string, _amount: number, cb: URLSearchParams): Promise<Verified> {
    return cb.get("ok") === "1" ? { ok: true, refId: "SIM-" + Date.now().toString(36).toUpperCase() } : { ok: false, reason: "پرداخت لغو شد." };
  }
}

/** the simulator settles any payment it is asked to (callback ?ok=1): demo installs and development only. A production
    server (outside demo mode) never offers it, even with PAY_SIMULATOR=1 left in its environment */
const simAllowed = () => demoMode() || (process.env.PAY_SIMULATOR === "1" && process.env.NODE_ENV !== "production");

function build(id: string, c: PayCreds): Gateway | null {
  if (id === "zarinpal" && c.zarinpal.secret) return new Zarinpal(c.zarinpal.secret, c.zarinpal.sandbox);
  if (id === "idpay" && c.idpay.secret) return new IdPay(c.idpay.secret, c.idpay.sandbox);
  if (id === "isunnymoney" && c.isunnymoney.secret) return new IsunnyMoney(c.isunnymoney.secret, process.env.ISUNNYMONEY_BASE_URL || ISUNNY_BASE);
  if (id === "sim" && simAllowed()) return new SimGateway();
  return null;
}

/** enabled gateways in priority order: switched on in admin settings and with a credential */
export function gatewaysFor(settings: { gateways: Record<string, boolean> }, creds: PayCreds): Gateway[] {
  const ids = (["zarinpal", "idpay", "isunnymoney"] as const).filter((id) => settings.gateways[id]);
  const out = ids.map((id) => build(id, creds)).filter((g): g is Gateway => !!g);
  const anyReal = !!(creds.zarinpal.secret || creds.idpay.secret || creds.isunnymoney.secret);
  if (!anyReal && simAllowed() && ids.length) out.push(new SimGateway());
  return out;
}
/** a gateway by id for a callback or a re-check: even when switched off since the payment started, so it can finish */
export function gatewayById(id: string, creds: PayCreds): Gateway | null {
  return build(id, creds);
}
