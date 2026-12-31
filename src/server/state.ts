/* Builds the ClientDB the UI renders for one session.
   Customers (and staff impersonating one) get only that customer's records plus public catalog data;
   staff in the admin panel get every service and ticket their role may see, and page through customers, invoices
   and transactions on the server (./admin-lists.ts). Secrets (password hashes, 2FA secrets, token hashes,
   gateway keys) never leave this file. */
import "server-only";
import { and, asc, count, desc, eq, gte, inArray, max, ne, sql, sum } from "drizzle-orm";
import { can, maskEmail, maskPhone, roleLabel, type Perm } from "@/lib/rbac";
import type { Plan, Tld } from "@/lib/catalog";
import { faDate, faDateTime } from "@/lib/jalali";
import { TEAM_SERVICES } from "@/lib/vps-billing";
import type { ClientDB, Session, Settings } from "@/lib/types";
import type { DB } from "./db/client";
import * as t from "./db/schema";
import type { Auth } from "./auth";
import { memberAccess } from "./account-extras";
import { adminTotals, namedCustomers, NO_TOTALS, clientInvoice } from "./admin-lists";
import { paas } from "./paas/driver";
import { virtFromEnv } from "./virt/driver";
import { planHints, quotaOf, syncInfo } from "./virt/sync";
import { pendingPower } from "./virt/power";
import { getLocations, publicLocations } from "./locations";
import { paasState } from "./paas/state";
import { EMPTY_GEO, geoState } from "./geo/state";
import { EMPTY_STORAGE, storageState } from "./storage/state";
import { aiState, EMPTY_AI } from "./ai/state";
import { ticketAiStates } from "./support-ai/state";
import { botFlags } from "./bots/api";
import { EMPTY_INQUIRY, inquiryState } from "./inquiry/state";
import { gatewaysFor } from "./pay/gateways";
import { loadPayCreds } from "./pay/creds";
import { SERVICES, type ServiceId } from "@/lib/services";
import { undeliveredCount } from "./provisioning";
import { DEFAULT_SETTINGS, DEFAULT_VIRT } from "./seed";
import { demoMode } from "./demo";
import { memberSpent, tehranStarts } from "./ai/service";

export const staffLabel = roleLabel;

export async function getSettings(db: DB): Promise<Settings> {
  const [row] = await db.select().from(t.kv).where(eq(t.kv.key, "settings"));
  const stored = { ...((row?.value as Partial<Settings> & { smsKeyEnc?: string; otpyKeyEnc?: string }) || {}) };
  // the old default apps domain was written back on every settings save; it never went live
  if (stored.paasDomain === "gereh.app") delete stored.paasDomain;
  const { smsKeyEnc: _secret, otpyKeyEnc: _otpy, payGateway: _derived, demo: _mode, ...v } = { ...DEFAULT_SETTINGS, ...stored } as typeof DEFAULT_SETTINGS & Partial<Settings> & { smsKeyEnc?: string; otpyKeyEnc?: string };
  // services switched off for sale; a service missing from the stored map is on
  const services = Object.fromEntries(SERVICES.map((s) => [s.id, (stored.services ?? {})[s.id] !== false])) as Record<ServiceId, boolean>;
  // whether an OTPy key is in force (saved here or OTPY_API_KEY); never the key itself
  const otpyKeySet = !!stored.otpyKeyEnc || !!(process.env.OTPY_API_KEY || "").trim();
  return { ...v, services, otpyKeySet, payGateway: gatewaysFor(v, await loadPayCreds(db))[0]?.label ?? "", demo: demoMode() };
}
/** the stored (encrypted) SMS API key, server-side only */
export async function getSmsKeySealed(db: DB): Promise<string | null> {
  const [row] = await db.select().from(t.kv).where(eq(t.kv.key, "settings"));
  return ((row?.value as { smsKeyEnc?: string }) || {}).smsKeyEnc ?? null;
}
export async function getVirt(db: DB) {
  const [row] = await db.select().from(t.kv).where(eq(t.kv.key, "virt"));
  return { ...DEFAULT_VIRT, ...((row?.value as Record<string, string | number | boolean>) || {}) };
}

const ago = (d: Date) => {
  const m = Math.round((Date.now() - d.getTime()) / 60_000);
  if (m < 2) return "همین حالا";
  if (m < 60) return m.toLocaleString("fa-IR") + " دقیقه پیش";
  if (m < 1440) return Math.round(m / 60).toLocaleString("fa-IR") + " ساعت پیش";
  if (m < 2880) return "دیروز";
  return Math.round(m / 1440).toLocaleString("fa-IR") + " روز پیش";
};

export function clientSession(auth: Auth | null): Session | null {
  if (!auth) return null;
  return { userId: auth.uid, role: auth.user.role, name: auth.user.name, actorId: auth.user.id, staffRole: auth.user.staffRole ?? undefined, teamRole: auth.teamRole };
}

/** scope "admin" only for staff on /admin; customers and impersonation get "customer" */
/** staff read the full invoice list page by page (admin.invoiceList); the dashboard shows this many */
const LATEST_INVOICES = 6;

export async function buildState(db: DB, auth: Auth | null, scope: "customer" | "admin"): Promise<{ session: Session | null; db: ClientDB }> {
  const settings = await getSettings(db);
  const [planRows, tldRows] = await Promise.all([
    db.select().from(t.plans).orderBy(asc(t.plans.position)),
    db.select().from(t.tlds).orderBy(asc(t.tlds.position)),
  ]);
  const plans = { cloud: [] as Plan[], metal: [] as Plan[], hosting: [] as Plan[] };
  for (const p of planRows) plans[p.kind].push(p.data as Plan);
  const tlds: Tld[] = tldRows.map((x) => ({ tld: x.tld, reg: x.reg, renew: x.renew, transfer: x.transfer, cat: x.cat, hot: x.hot, promo: x.promo }));
  const empty: ClientDB = {
    users: [], servers: [], hosting: [], domains: [], invoices: [], transactions: [], tickets: [], sshKeys: [], apiTokens: [], sessions: [],
    notifPrefs: {}, channels: [], bots: { telegram: false, bale: false }, twofa: false, emailVerified: false, inbox: [], notifications: [], activity: [], nodes: [], locations: [], virtGroups: [], coupons: [], announcements: [], audit: [], staff: [],
    settings: { ...settings, smsKeySet: false }, plans, tlds, virt: {}, virtLog: [], planMap: [], undelivered: 0, totals: NO_TOTALS, osTemplates: [], isos: [], affiliate: { code: "", referred: 0, earned: 0 }, incidents: [], chats: [], posts: [], devopsLeads: [], devopsProjects: [], paasApps: [], paasDbs: [], paasPlans: [], paasDriver: "", inquiry: EMPTY_INQUIRY, ai: EMPTY_AI, geo: EMPTY_GEO, storage: EMPTY_STORAGE, team: { members: [], invites: [], memberships: [] },
  };
  if (!auth) return { session: null, db: empty };

  const admin = scope === "admin" && auth.user.role === "admin";
  const uid = auth.uid;
  /* staff get only what their role may see (src/lib/rbac.ts); hiding a page in the panel is not the gate, this is */
  const sees = (p: Perm) => admin && can(auth.user.staffRole, p);
  const vUsers = sees("users:view"), vSvc = sees("services:view"), vBill = sees("billing:view"), vTk = sees("tickets:view"), pii = sees("users:pii");
  /* a team member gets the sections their role may read through RPC, and secrets only with the method that uses them */
  const may = await memberAccess(db, admin ? null : auth);
  const reads = (group: string) => may(group + ".list");
  // notifications and the activity log mention every service, billing included
  const readsAll = Object.keys(TEAM_SERVICES).every(reads);
  const owner = !auth.teamRole;
  /** the account id for a section's queries; "" (nobody) when the member may not read it, which leaves only the public plans */
  const uidFor = (group: string) => (reads(group) ? uid : "");
  const own = <T extends { userId: unknown }>(col: T["userId"], ok: boolean, group: string) => (admin ? (ok ? undefined : sql`false`) : eq(col as never, uidFor(group)));

  const [users, servers, hosting, domains, invoices, items, txs, tickets, msgs, anns, osT, isoRows, nodes] = await Promise.all([
    db.select().from(t.users).where(eq(t.users.id, uid)),
    db.select().from(t.servers).where(own(t.servers.userId, vSvc, "servers")).orderBy(asc(t.servers.createdAt)),
    db.select().from(t.hosting).where(own(t.hosting.userId, vSvc, "hosting")).orderBy(asc(t.hosting.createdAt)),
    db.select().from(t.domains).where(own(t.domains.userId, vSvc, "domains")).orderBy(asc(t.domains.registeredAt)),
    ((q) => (admin ? q.limit(LATEST_INVOICES) : q))(db.select().from(t.invoices).where(own(t.invoices.userId, vBill, "billing")).orderBy(desc(t.invoices.createdAt), desc(t.invoices.id)).$dynamic()),
    admin ? (vBill ? db.select().from(t.invoiceItems).where(inArray(t.invoiceItems.invoiceId, db.select({ id: t.invoices.id }).from(t.invoices).orderBy(desc(t.invoices.createdAt), desc(t.invoices.id)).limit(LATEST_INVOICES))).orderBy(asc(t.invoiceItems.id)) : [])
      : db.select({ id: t.invoiceItems.id, invoiceId: t.invoiceItems.invoiceId, desc: t.invoiceItems.desc, amount: t.invoiceItems.amount }).from(t.invoiceItems).innerJoin(t.invoices, eq(t.invoices.id, t.invoiceItems.invoiceId)).where(eq(t.invoices.userId, uidFor("billing"))).orderBy(asc(t.invoiceItems.id)),
    admin ? [] : db.select().from(t.transactions).where(own(t.transactions.userId, vBill, "billing")).orderBy(desc(t.transactions.createdAt)),
    db.select().from(t.tickets).where(own(t.tickets.userId, vTk, "tickets")).orderBy(desc(t.tickets.updatedAt)),
    admin ? (vTk ? db.select().from(t.ticketMessages).orderBy(asc(t.ticketMessages.id)) : [])
      : db.select({ id: t.ticketMessages.id, ticketId: t.ticketMessages.ticketId, from: t.ticketMessages.from, name: t.ticketMessages.name, text: t.ticketMessages.text, createdAt: t.ticketMessages.createdAt, ai: t.ticketMessages.ai }).from(t.ticketMessages).innerJoin(t.tickets, eq(t.tickets.id, t.ticketMessages.ticketId)).where(eq(t.tickets.userId, uidFor("tickets"))).orderBy(asc(t.ticketMessages.id)),
    db.select().from(t.announcements).orderBy(desc(t.announcements.createdAt)),
    db.select().from(t.osTemplates).orderBy(asc(t.osTemplates.osid)),
    db.select().from(t.isos),
    db.select().from(t.nodes).orderBy(asc(t.nodes.id)),
  ]);

  const sids = servers.map((s) => s.id);
  const [fw, snaps, bks, tasks] = sids.length ? await Promise.all([
    db.select().from(t.firewallRules).where(inArray(t.firewallRules.serverId, sids)).orderBy(asc(t.firewallRules.position)),
    db.select().from(t.snapshots).where(inArray(t.snapshots.serverId, sids)).orderBy(desc(t.snapshots.createdAt)),
    db.select().from(t.backups).where(inArray(t.backups.serverId, sids)).orderBy(desc(t.backups.createdAt)),
    db.select().from(t.serverTasks).where(inArray(t.serverTasks.serverId, sids)).orderBy(desc(t.serverTasks.createdAt)),
  ]) : [[], [], [], []];
  const [{ sync: syncBy, traffic: trafficBy }, syncLogs, hints, powerBy] = await Promise.all([
    syncInfo(db, sids),
    // the latest change per server
    sids.length ? db.selectDistinctOn([t.vpsSyncLog.serverId]).from(t.vpsSyncLog).where(inArray(t.vpsSyncLog.serverId, sids)).orderBy(t.vpsSyncLog.serverId, desc(t.vpsSyncLog.createdAt), desc(t.vpsSyncLog.id)) : [],
    admin ? planHints(db, servers) : new Map<string, string>(),
    // power actions still being confirmed (./virt/power.ts)
    pendingPower(db, sids),
  ]);
  const lastLog = new Map(syncLogs.map((l) => [l.serverId, l]));
  const samples = !admin && sids.length ? await db.select().from(t.usageSamples).where(and(inArray(t.usageSamples.serverId, sids), gte(t.usageSamples.createdAt, new Date(Date.now() - 4 * 3600_000)))).orderBy(asc(t.usageSamples.createdAt)) : [];
  const dids = domains.map((d) => d.id);
  const dns = dids.length ? await db.select().from(t.dnsRecords).where(inArray(t.dnsRecords.domainId, dids)).orderBy(asc(t.dnsRecords.position)) : [];
  const group = <T, K extends keyof T>(rows: T[], key: K) => { const m = new Map<T[K], T[]>(); for (const r of rows) { const a = m.get(r[key]); if (a) a.push(r); else m.set(r[key], [r]); } return m; };
  const usageBy = group(samples, "serverId"), fwBy = group(fw, "serverId"), snapBy = group(snaps, "serverId"), bkBy = group(bks, "serverId"), taskBy = group(tasks, "serverId"), dnsBy = group(dns, "domainId");
  const itemsBy = group(items, "invoiceId"), msgBy = group(msgs, "ticketId");
  const aiBy = await ticketAiStates(db, tickets.map((x) => x.id), admin);
  const servicesBy = new Map<string, number>();
  for (const r of [...servers, ...hosting, ...domains]) servicesBy.set(r.userId, (servicesBy.get(r.userId) || 0) + 1);

  const me = users.find((u) => u.id === uid) || (await db.select().from(t.users).where(eq(t.users.id, uid)))[0];
  const [keys, tokens, sess, notifs, acts] = await Promise.all([
    db.select().from(t.sshKeys).where(eq(t.sshKeys.userId, may("account.addKey") ? uid : "")).orderBy(asc(t.sshKeys.createdAt)),
    db.select().from(t.apiTokens).where(eq(t.apiTokens.userId, owner ? uid : "")).orderBy(asc(t.apiTokens.createdAt)),
    db.select().from(t.sessions).where(eq(t.sessions.userId, auth.user.id)).orderBy(desc(t.sessions.lastSeenAt)),
    db.select().from(t.notifications).where(eq(t.notifications.userId, readsAll ? uid : "")).orderBy(desc(t.notifications.createdAt)).limit(30),
    db.select().from(t.activity).where(eq(t.activity.userId, readsAll ? uid : "")).orderBy(desc(t.activity.createdAt)).limit(50),
  ]);

  const out: ClientDB = {
    ...empty,
    users: users.map((u) => ({ id: u.id, name: u.name, email: !admin || pii || u.id === auth.user.id ? u.email : maskEmail(u.email), phone: !admin || pii || u.id === auth.user.id ? u.phone : maskPhone(u.phone), company: u.company, ...(reads("billing") ? { balance: u.balance } : { balance: 0, balanceHidden: true as const }), status: u.status, kyc: u.kyc, joined: faDate(u.createdAt), services: servicesBy.get(u.id) || 0, role: u.role, referralCode: owner ? u.referralCode : "", autoPay: u.autoPay })),
    servers: servers.map((s) => ({
      id: s.id, userId: s.userId, name: s.name, plan: s.plan, cpu: s.cpu, ram: s.ram, disk: s.disk, loc: s.loc, os: s.os, ip: s.ip, ipv6: s.ipv6, rdns: s.rdns,
      status: s.status, created: faDate(s.createdAt), price: s.price, backups: s.backups, billing: s.billing, app: s.app, alerts: s.alerts,
      firewall: (fwBy.get(s.id) || []).map((r) => ({ id: r.id, proto: r.proto, port: r.port, source: r.source, action: r.action, note: r.note })),
      snapshots: (snapBy.get(s.id) || []).map((x) => ({ id: x.id, name: x.name, size: x.size, at: faDate(x.createdAt) })),
      backupsList: (bkBy.get(s.id) || []).map((x) => ({ id: x.id, size: x.size, at: faDateTime(x.createdAt) })),
      vpsid: s.vpsid || 0, delayed: !!s.provisionError, ...(admin ? { provisionError: s.provisionError ?? "" } : {}), hostname: s.hostname, boot: s.boot, iso: s.iso, rescue: s.rescue,
      bwLimit: quotaOf(s.bwLimit, trafficBy.get(s.id)?.extraGb ?? 0),
      // the month's traffic only once Virtualizor reported something (a sync, metered days or samples); else no number
      ...(syncBy.get(s.id)?.syncedAt || (trafficBy.get(s.id)?.usedGb ?? 0) > 0 || usageBy.has(s.id) ? { bwUsed: +(trafficBy.get(s.id)?.usedGb ?? 0).toFixed(1) } : {}),
      ...((sy, lg) => (sy?.syncedAt || lg ? { sync: {
        at: sy?.syncedAt ? faDateTime(sy.syncedAt) : "", last: lg?.text ?? "", lastAt: lg ? faDateTime(lg.createdAt) : "", netSpeed: sy?.netSpeed ?? 0,
        ...(admin ? { node: sy?.node ?? "", error: sy?.lastError ?? "", hint: hints.get(s.id) ?? "" } : {}),
      } } : {}))(syncBy.get(s.id), lastLog.get(s.id)),
      // console passwords go only to the customer's own scope (staff use «ورود به‌جای کاربر» when they need the console)
      vnc: { host: s.vncHost, port: s.vncPort, password: admin || !may("servers.vnc") ? "" : s.vncPassword },
      ...((p) => (p ? { power: { action: p.action as "start" | "stop" | "restart" | "poweroff", since: faDateTime(p.requestedAt) } } : {}))(powerBy.get(s.id)),
      usage: (usageBy.get(s.id) || []).map((u) => ({ at: faDateTime(u.createdAt), cpu: u.cpu, ram: u.ram, disk: u.disk, netIn: u.netIn, netOut: u.netOut, bwUsed: u.bwUsed })),
      tasks: (taskBy.get(s.id) || []).map((x) => ({ id: x.id, action: x.action, status: x.status, progress: x.progress, at: faDateTime(x.createdAt) })),
    })),
    hosting: hosting.map((h) => ({ id: h.id, userId: h.userId, domain: h.domain, plan: h.plan, diskUsed: h.diskUsed, diskTotal: h.diskTotal, bwUsed: h.bwUsed, bwTotal: h.bwTotal, emails: h.emails, dbs: h.dbs, status: h.status, expires: faDate(h.expiresAt), price: h.price, panel: h.panel, server: h.server, autoRenew: h.autoRenew })),
    domains: domains.map((d) => ({ id: d.id, userId: d.userId, name: d.name, registered: faDate(d.registeredAt), expires: faDate(d.expiresAt), autoRenew: d.autoRenew, privacy: d.privacy, locked: d.locked, status: d.status, ns: d.ns, authCode: d.locked || admin || !may("domains.transferOut") ? "" : d.authCode,
      dns: (dnsBy.get(d.id) || []).map((r) => ({ id: r.id, type: r.type, name: r.name, value: r.value, ttl: r.ttl, ...(r.priority !== null ? { priority: r.priority } : {}), ...(r.proxied ? { proxied: true } : {}) })) })),
    invoices: invoices.map((i) => clientInvoice(i, itemsBy.get(i.id) || [])),
    transactions: txs.map((x) => ({ id: x.id, userId: x.userId, date: faDate(x.createdAt), type: x.type, amount: x.amount, method: x.method, desc: x.desc })),
    tickets: tickets.map((x) => ({ id: x.id, userId: x.userId, subject: x.subject, dept: x.dept, priority: x.priority, status: x.status, service: x.service, assignee: x.assignee, updated: faDate(x.updatedAt),
      messages: (msgBy.get(x.id) || []).map((m) => ({ from: m.from, name: m.name, text: m.text, at: faDateTime(m.createdAt), ...(m.ai ? { ai: true } : {}) })),
      ...((s) => (s ? { ai: s } : {}))(aiBy.get(x.id)) })),
    sshKeys: keys.map((k) => ({ id: k.id, name: k.name, fingerprint: k.fingerprint, added: faDate(k.createdAt) })),
    apiTokens: tokens.map((k) => ({ id: k.id, name: k.name, scope: k.scope, created: faDate(k.createdAt), lastUsed: k.lastUsedAt ? faDate(k.lastUsedAt) : "—", expires: k.expiresAt ? faDate(k.expiresAt) : "بدون انقضا" })),
    sessions: sess.map((x) => ({ id: x.id.slice(0, 16), device: x.device || "مرورگر", ip: x.ip, place: "", last: ago(x.lastSeenAt), current: x.id === auth.sessionId })),
    notifPrefs: me?.notifPrefs || {},
    channels: (await db.select().from(t.notifyChannels).where(eq(t.notifyChannels.userId, owner ? uid : ""))).map((c) => ({
      id: c.id, kind: c.kind, label: c.label, target: c.kind === "webhook" ? c.target : "", events: c.events, active: c.active, lastStatus: c.lastStatus, lastAt: c.lastAt ? faDateTime(c.lastAt) : "",
    })),
    bots: await botFlags(db),
    twofa: owner && !!me?.twofaSecret,
    emailVerified: !!me?.emailVerifiedAt,
    notifications: notifs.map((n) => ({ id: n.id, icon: n.icon, text: n.text, read: n.read, at: ago(n.createdAt) })),
    activity: acts.map((a) => ({ id: a.id, icon: a.icon, text: a.text, ip: a.ip, at: faDateTime(a.createdAt) })),
    announcements: anns.map((a) => ({ id: a.id, title: a.title, body: a.body, level: a.level, at: faDate(a.createdAt) })),
    osTemplates: osT, isos: isoRows.map((x) => x.filename),
    settings: { ...settings, smsKeySet: admin ? settings.smsKeySet : false },
  };
  {
    const [mem, inv, ships] = await Promise.all([
      auth.uid === auth.user.id ? db.select({ id: t.users.id, name: t.users.name, email: t.users.email, role: t.teamMembers.role, since: t.teamMembers.createdAt, aiLimit: t.teamMembers.aiMonthlyLimit }).from(t.teamMembers).innerJoin(t.users, eq(t.users.id, t.teamMembers.memberId)).where(eq(t.teamMembers.ownerId, auth.uid)) : [],
      auth.uid === auth.user.id ? db.select().from(t.teamInvites).where(eq(t.teamInvites.ownerId, auth.uid)) : [],
      db.select({ ownerId: t.teamMembers.ownerId, ownerName: t.users.name, role: t.teamMembers.role }).from(t.teamMembers).innerJoin(t.users, eq(t.users.id, t.teamMembers.ownerId)).where(eq(t.teamMembers.memberId, auth.user.id)),
    ]);
    const monthStart = tehranStarts().month;
    const aiSpent = await Promise.all(mem.map((m) => memberSpent(db, auth.uid, m.id, monthStart)));
    out.team = { members: mem.map((m, i) => ({ ...m, since: faDate(m.since), aiSpent: aiSpent[i] })), invites: inv.map((i) => ({ id: i.id, email: i.email, role: i.role, expires: faDate(i.expiresAt) })), memberships: ships };
  }
  if (me && owner) {
    const [[ref], [earned]] = await Promise.all([
      db.select({ n: count() }).from(t.users).where(eq(t.users.referredBy, me.id)),
      db.select({ s: sum(t.transactions.amount) }).from(t.transactions).where(and(eq(t.transactions.userId, me.id), eq(t.transactions.type, "commission"))),
    ]);
    out.affiliate = { code: me.referralCode, referred: ref.n, earned: Number(earned.s || 0) };
  }
  const projRows = await db.select().from(t.devopsProjects).where(own(t.devopsProjects.userId, sees("devops:view"), "devops")).orderBy(desc(t.devopsProjects.createdAt));
  out.devopsProjects = projRows.map((p) => ({ id: p.id, userId: p.userId, leadId: admin ? p.leadId : null, title: p.title, plan: p.plan, status: p.status, services: p.services, monthlyFee: p.monthlyFee, hoursIncluded: p.hoursIncluded, hoursUsed: p.hoursUsed, engineer: p.engineer, milestones: p.milestones,
    updates: [...p.updates].reverse().map((u) => ({ ...u, at: faDateTime(new Date(u.at)) })), nextBill: p.nextBillAt && p.status === "active" ? faDate(p.nextBillAt) : "", started: p.startedAt ? faDate(p.startedAt) : "" }));
  Object.assign(out, await paasState(db, { uid, apps: reads("paas"), dbs: reads("dbaas"), hook: may("paas.deploy"), admin: admin && vSvc, domain: settings.paasDomain || process.env.PAAS_APPS_DOMAIN || "gereh.dev", siteUrl: (process.env.NEXT_PUBLIC_SITE_URL || "https://gereh.net").replace(/\/$/, "") }));
  out.inquiry = await inquiryState(db, { uid: uidFor("inquiry"), admin: sees("inquiry:view") });
  out.ai = await aiState(db, { uid: uidFor("ai"), admin: sees("ai:view") });
  out.geo = await geoState(db, { uid: uidFor("geo"), admin: sees("geo:view") });
  out.storage = await storageState(db, { uid: uidFor("storage"), admin: admin && vSvc });
  const locations = await getLocations(db);
  if (!admin) {
    out.locations = publicLocations(locations);
    out.nodes = nodes.map((n) => ({ ...n, cpu: 0, ram: 0, disk: 0, vms: 0, model: "" })); // locations/status only
    return { session: clientSession(auth), db: out };
  }

  const vVirt = sees("virtualizor:view"), vInfra = sees("infra:view"), vStaff = sees("staff:manage");
  const [coupons, audit, staff, virtLog, planMap, inbox] = await Promise.all([
    sees("coupons:view") ? db.select().from(t.coupons).orderBy(asc(t.coupons.id)) : [],
    // the full log is paged on the server (admin.auditList); the state carries only the latest entries
    sees("audit:view") ? db.select().from(t.audit).orderBy(desc(t.audit.createdAt)).limit(100) : [],
    vStaff ? db.select().from(t.users).where(and(eq(t.users.role, "admin"), ne(t.users.status, "deleted"))).orderBy(asc(t.users.createdAt)) : [],
    vVirt ? db.select().from(t.virtLog).orderBy(desc(t.virtLog.createdAt)).limit(200) : [],
    vVirt ? db.select().from(t.planMap) : [],
    vTk ? db.select().from(t.inbox).orderBy(desc(t.inbox.createdAt)).limit(200) : [],
  ]);
  const twofaOn = new Set(staff.filter((s) => s.twofaSecret).map((s) => s.id));
  const lastSeen = staff.length ? new Map((await db.select({ userId: t.sessions.userId, at: max(t.sessions.lastSeenAt) }).from(t.sessions).where(inArray(t.sessions.userId, staff.map((s) => s.id))).groupBy(t.sessions.userId)).map((r) => [r.userId, r.at])) : new Map<string, Date | null>();
  const virt = await getVirt(db);
  out.paasDriver = (await paas()).name;
  const incs = vInfra ? await db.select().from(t.incidents).orderBy(desc(t.incidents.createdAt)).limit(100) : [];
  const incUpd = incs.length ? await db.select().from(t.incidentUpdates).where(inArray(t.incidentUpdates.incidentId, incs.map((i) => i.id))).orderBy(desc(t.incidentUpdates.createdAt)) : [];
  out.incidents = incs.map((i) => ({ id: i.id, title: i.title, severity: i.severity, status: i.status, components: i.components, at: faDateTime(i.createdAt), resolvedAt: i.resolvedAt ? faDateTime(i.resolvedAt) : "",
    updates: incUpd.filter((u) => u.incidentId === i.id).map((u) => ({ status: u.status, text: u.text, at: faDateTime(u.createdAt) })) }));
  const [openChats, closedChats] = !vTk ? [[], []] : await Promise.all([
    db.select().from(t.chats).where(eq(t.chats.status, "open")).orderBy(desc(t.chats.lastAt)).limit(200),
    db.select().from(t.chats).where(eq(t.chats.status, "closed")).orderBy(desc(t.chats.lastAt)).limit(30),
  ]);
  const chatRows = [...openChats, ...closedChats];
  const chatMsgs = chatRows.length ? await db.select().from(t.chatMessages).where(inArray(t.chatMessages.chatId, chatRows.map((c) => c.id))).orderBy(asc(t.chatMessages.id)) : [];
  out.chats = chatRows.map((c) => ({ id: c.id, name: c.name, email: c.email, userId: c.userId, status: c.status, unread: c.unread, agent: c.agent, page: c.page, at: faDateTime(c.createdAt), lastAt: faDateTime(c.lastAt),
    messages: chatMsgs.filter((m) => m.chatId === c.id).map((m) => ({ id: m.id, from: m.from, author: m.author, text: m.text, at: faDateTime(m.createdAt) })) }));
  const leadRows = sees("devops:view") ? await db.select().from(t.devopsLeads).orderBy(desc(t.devopsLeads.createdAt)).limit(500) : [];
  out.devopsLeads = leadRows.map((l) => ({ id: l.id, name: l.name, company: l.company, role: l.role, email: l.email, phone: l.phone, website: l.website, size: l.size, stage: l.stage, infra: l.infra, services: l.services, pkg: l.pkg, budget: l.budget, urgency: l.urgency, needsNda: l.needsNda, message: l.message,
    status: l.status, assignee: l.assignee, value: l.value, notes: l.notes.map((n) => ({ ...n, at: faDateTime(new Date(n.at)) })), userId: l.userId, source: l.source, at: faDateTime(l.createdAt), updatedAt: faDateTime(l.updatedAt) }));
  const postRows = sees("content:view") ? await db.select().from(t.posts).orderBy(desc(t.posts.updatedAt)).limit(500) : [];
  out.posts = postRows.map((p) => ({ id: p.id, slug: p.slug, title: p.title, excerpt: p.excerpt, body: p.body, tags: p.tags, status: p.status, author: p.author, publishedAt: p.publishedAt ? faDate(p.publishedAt) : "", updatedAt: faDateTime(p.updatedAt) }));
  out.nodes = vInfra || vVirt || vSvc ? nodes : [];
  out.coupons = coupons.map((c) => ({ id: c.id, code: c.code, type: c.type, value: c.value, used: c.used, limit: c.limit, expires: c.expiresAt ? faDate(c.expiresAt) : "—", active: c.active }));
  out.audit = audit.map((a) => ({ id: a.id, actor: a.actor, action: a.action, target: a.target, ip: a.ip, at: faDateTime(a.createdAt) }));
  out.staff = staff.map((s) => ({ id: s.id, name: s.name, email: s.email, role: staffLabel(s.staffRole), roleId: s.staffRole ?? "viewer", active: s.status !== "suspended", twofa: twofaOn.has(s.id), lastSeen: ((d) => (d ? faDateTime(d) : ""))(lastSeen.get(s.id)), me: s.id === auth.user.id }));
  const { passEnc: _secret, ...virtPublic } = virt;
  out.locations = locations;
  out.virtGroups = Array.isArray(virt.groups) ? (virt.groups as unknown as string[]) : [];
  out.virt = !vVirt ? {} : { ...virtPublic, ...(sees("virtualizor:manage") ? {} : { key: "" }), fromEnv: virtFromEnv(), lastSync: virt.lastSync ? faDateTime(new Date(String(virt.lastSync))) : "—" };
  out.virtLog = virtLog.map((v) => ({ id: v.id, kind: v.kind, result: v.result, detail: v.detail, at: faDateTime(v.createdAt) }));
  // every orderable server plan (also ones added after seeding) plus the configurator, mapped or not
  const mapped = new Map(planMap.map((m) => [m.id, m]));
  out.planMap = [...planRows.filter((p) => p.kind !== "hosting").map((p) => ({ id: p.id, name: (p.data as Plan).name })), { id: "custom", name: "پیکربندی سفارشی" }]
    .map((p) => ({ plid: 0, group: "", virt: "", ...mapped.get(p.id), ...p }));
  if (vUsers) out.users = [...out.users, ...await namedCustomers(db, out, { pii, me: auth.user.id, services: servicesBy })];
  out.totals = await adminTotals(db, { users: vUsers, billing: vBill });
  out.undelivered = vSvc ? await undeliveredCount(db) : 0;
  out.inbox = inbox.map((m) => ({ id: m.id, name: m.name, email: m.email, dept: m.dept, subject: m.subject, message: m.message, at: faDateTime(m.createdAt) }));
  return { session: clientSession(auth), db: out };
}
