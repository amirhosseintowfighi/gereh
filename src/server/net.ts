/* Requests to addresses a customer chose (uptime ping, webhooks): only to the public internet, never into the
   platform's own network. */
import "server-only";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { Agent, fetch as ufetch } from "undici";

const blocked = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blocked.addSubnet(net, bits, "ipv4");
// 64:ff9b::/96 and 2002::/16 carry an IPv4 address inside (NAT64, 6to4)
for (const [net, bits] of [["::", 127], ["64:ff9b::", 96], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) blocked.addSubnet(net, bits, "ipv6");

/** true for loopback, private, link-local (cloud metadata), multicast and reserved addresses, IPv4-mapped ones included */
export const isPrivateAddr = (ip: string) => { const v = isIP(ip); return !v || blocked.check(ip, v === 6 ? "ipv6" : "ipv4"); };

const bare = (host: string) => host.replace(/^\[|\]$/g, "");
/** does the URL name, or resolve to, an address inside the platform? (an unknown host is not: it may be down) */
export async function privateTarget(url: string) {
  const host = bare(new URL(url).hostname);
  if (isIP(host)) return isPrivateAddr(host);
  if (host === "localhost" || /\.(localhost|local|internal)$/.test(host)) return true;
  return new Promise<boolean>((r) => dnsLookup(host, { all: true }, (err, found) => r(!err && found.some((a) => isPrivateAddr(a.address)))));
}
export class PrivateAddressError extends Error { constructor(host: string) { super("private address: " + host); } }

/** the lookup of the connection itself: what was checked is what gets connected to (no DNS rebinding in between) */
const publicLookup: LookupFunction = (host, opts, cb) => {
  dnsLookup(host, { ...opts, all: true }, (err, found) => {
    const list = (found ?? []) as LookupAddress[];
    if (err) return cb(err, "", 0);
    if (!list.length || list.some((a) => isPrivateAddr(a.address))) return cb(new PrivateAddressError(host), "", 0);
    if (opts.all) (cb as unknown as (e: null, a: LookupAddress[]) => void)(null, list); else cb(null, list[0].address, list[0].family);
  });
};
let agent: Agent | null = null;

/** GET that follows up to `redirects` redirects, each hop to a public address only; the body is not read */
export async function publicGet(url: string, o: { timeoutMs?: number; redirects?: number; headers?: Record<string, string> } = {}) {
  agent ??= new Agent({ connect: { lookup: publicLookup } });
  const signal = AbortSignal.timeout(o.timeoutMs ?? 10_000);
  let u = new URL(url);
  for (let hop = 0; ; hop++) {
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("unsupported protocol " + u.protocol);
    // an address written in the URL is connected to without a lookup
    const host = bare(u.hostname);
    if (isIP(host) && isPrivateAddr(host)) throw new PrivateAddressError(host);
    const r = await ufetch(u, { method: "GET", redirect: "manual", signal, headers: o.headers, dispatcher: agent });
    await r.body?.cancel().catch(() => {});
    const to = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
    if (!to || hop >= (o.redirects ?? 5)) return { status: r.status };
    u = new URL(to, u);
  }
}
