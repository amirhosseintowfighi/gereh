/* PostgreSQL schema (Drizzle). Money is integer Toman (bigint as JS number; safe below 2^53).
   Timestamps are timestamptz; the UI formats them in the Jalali calendar. Text ids keep the
   human-readable prefixes the panel shows (srv-…, INV-…, TK-…). */
import { sql } from "drizzle-orm";
import type { QualityReport } from "@/lib/builder";
import { bigint, bigserial, boolean, index, integer, jsonb, pgTable, real, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sealedText } from "./sealed";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const money = (name: string) => bigint(name, { mode: "number" });
const created = () => ts("created_at").notNull().defaultNow();

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  phone: text("phone").notNull().default(""),
  company: text("company").notNull().default(""),
  passwordHash: text("password_hash"),
  role: text("role", { enum: ["user", "admin"] }).notNull().default("user"),
  staffRole: text("staff_role", { enum: ["owner", "ops", "support", "finance", "sales", "viewer"] }),
  balance: money("balance").notNull().default(0),
  status: text("status").notNull().default("active"),
  kyc: text("kyc").notNull().default("none"),
  twofaSecret: sealedText("twofa_secret"),
  /** the 30-second step of the last accepted 2FA code: that code and older ones are refused (no replay) */
  twofaStep: bigint("twofa_step", { mode: "number" }),
  notifPrefs: jsonb("notif_prefs").$type<Record<string, boolean>>().notNull().default({}),
  referralCode: text("referral_code").notNull(),
  referredBy: text("referred_by"),
  /** pay renewal invoices from the wallet automatically */
  autoPay: boolean("auto_pay").notNull().default(true),
  virtUid: integer("virt_uid"),
  /** the campaign whose link brought the person to sign up (campaigns.ts) */
  campaignId: text("campaign_id"),
  /** the Google account (OpenID "sub") linked for «ورود با گوگل» */
  googleSub: text("google_sub"),
  /** when one person proved both the mailbox and the account's own sign-in (account.emailVerify, a changed email, an
      account Google made). null: whoever signed up with this address may not own it (google.ts) */
  emailVerifiedAt: ts("email_verified_at"),
  createdAt: created(),
}, (t) => [uniqueIndex("users_email_uq").on(sql`lower(${t.email})`), uniqueIndex("users_ref_uq").on(t.referralCode), index("users_phone_ix").on(t.phone),
  uniqueIndex("users_google_uq").on(t.googleSub).where(sql`${t.googleSub} is not null`)]);

/** WebAuthn credentials («کلید عبور»): id = credential id (base64url), public key as base64url COSE */
export const passkeys = pgTable("passkeys", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  publicKey: text("public_key").notNull(),
  counter: money("counter").notNull().default(0),
  transports: jsonb("transports").$type<string[]>().notNull().default([]),
  name: text("name").notNull().default(""),
  backedUp: boolean("backed_up").notNull().default(false),
  createdAt: created(),
  lastUsedAt: ts("last_used_at"),
}, (t) => [index("passkeys_user_ix").on(t.userId)]);

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(), // sha256 of the cookie token
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  actingAs: text("acting_as").references(() => users.id, { onDelete: "set null" }), // staff impersonation target
  device: text("device").notNull().default(""),
  ip: text("ip").notNull().default(""),
  createdAt: created(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
}, (t) => [index("sessions_user_ix").on(t.userId), index("sessions_acting_as_idx").on(t.actingAs)]);

export const otpCodes = pgTable("otp_codes", {
  phone: text("phone").primaryKey(),
  codeHash: text("code_hash").notNull(),
  attempts: integer("attempts").notNull().default(0),
  expiresAt: ts("expires_at").notNull(),
});

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(0),
  resetAt: ts("reset_at").notNull(),
});

export const servers = pgTable("servers", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  plan: text("plan").notNull(),
  cpu: integer("cpu").notNull(), ram: integer("ram").notNull(), disk: integer("disk").notNull(),
  loc: text("loc").notNull(), os: text("os").notNull(),
  ip: text("ip").notNull().default(""), ipv6: text("ipv6").notNull().default(""), rdns: text("rdns").notNull().default(""),
  status: text("status").notNull().default("running"),
  price: money("price").notNull(),
  billing: text("billing", { enum: ["monthly", "hourly"] }).notNull().default("monthly"),
  backups: boolean("backups").notNull().default(false),
  vpsid: integer("vpsid"),
  hostname: text("hostname").notNull(),
  boot: text("boot").notNull().default("cda"),
  iso: text("iso").notNull().default(""),
  rescue: boolean("rescue").notNull().default(false),
  bwLimit: integer("bw_limit").notNull().default(2000),
  vncHost: text("vnc_host").notNull().default(""), vncPort: integer("vnc_port").notNull().default(0), vncPassword: sealedText("vnc_password").notNull().default(""),
  app: text("app").notNull().default(""),
  alerts: jsonb("alerts").$type<{ cpu: number; bw: number }>().notNull().default({ cpu: 0, bw: 0 }),
  paidUntil: ts("paid_until"),
  /** "<invoice>:<line>" that created it — makes provisioning idempotent */
  orderRef: text("order_ref"),
  suspendedAt: ts("suspended_at"),
  /** why delivery is stuck (shown to the customer and on Admin › undelivered orders); null once delivered */
  provisionError: text("provision_error"),
  /** staff ticket opened on the first provisioning failure */
  provisionTicket: text("provision_ticket"),
  createdAt: created(),
}, (t) => [index("servers_user_ix").on(t.userId), uniqueIndex("servers_vpsid_uq").on(t.vpsid), uniqueIndex("servers_order_uq").on(t.orderRef)]);

export const firewallRules = pgTable("firewall_rules", {
  id: text("id").primaryKey(),
  serverId: text("server_id").notNull().references(() => servers.id, { onDelete: "cascade" }),
  proto: text("proto").notNull(), port: text("port").notNull(), source: text("source").notNull(),
  action: text("action", { enum: ["allow", "deny"] }).notNull(), note: text("note").notNull().default(""),
  position: serial("position"),
}, (t) => [index("firewall_rules_server_id_idx").on(t.serverId)]);

export const snapshots = pgTable("snapshots", {
  id: text("id").primaryKey(),
  serverId: text("server_id").notNull().references(() => servers.id, { onDelete: "cascade" }),
  name: text("name").notNull(), size: real("size").notNull(), createdAt: created(),
}, (t) => [index("snapshots_server_id_idx").on(t.serverId)]);

export const backups = pgTable("backups", {
  id: text("id").primaryKey(),
  serverId: text("server_id").notNull().references(() => servers.id, { onDelete: "cascade" }),
  size: real("size").notNull(), createdAt: created(),
}, (t) => [index("backups_server_id_idx").on(t.serverId)]);

export const serverTasks = pgTable("server_tasks", {
  id: text("id").primaryKey(),
  serverId: text("server_id").notNull().references(() => servers.id, { onDelete: "cascade" }),
  action: text("action").notNull(),
  status: text("status", { enum: ["done", "running", "failed"] }).notNull().default("done"),
  progress: integer("progress").notNull().default(100),
  createdAt: created(),
}, (t) => [index("tasks_server_ix").on(t.serverId)]);

export const hosting = pgTable("hosting", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  domain: text("domain").notNull(), plan: text("plan").notNull(),
  diskUsed: real("disk_used").notNull().default(0), diskTotal: integer("disk_total").notNull(),
  bwUsed: integer("bw_used").notNull().default(0), bwTotal: integer("bw_total").notNull(),
  emails: integer("emails").notNull().default(0), dbs: integer("dbs").notNull().default(0),
  status: text("status").notNull().default("active"),
  expiresAt: ts("expires_at").notNull(),
  price: money("price").notNull(),
  panel: text("panel").notNull().default("cPanel"), server: text("server").notNull().default(""),
  username: text("username").notNull().default(""),
  autoRenew: boolean("auto_renew").notNull().default(true),
  orderRef: text("order_ref"),
  createdAt: created(),
}, (t) => [index("hosting_user_ix").on(t.userId), uniqueIndex("hosting_order_uq").on(t.orderRef)]);

export const domains = pgTable("domains", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  registeredAt: ts("registered_at").notNull(), expiresAt: ts("expires_at").notNull(),
  autoRenew: boolean("auto_renew").notNull().default(true), privacy: boolean("privacy").notNull().default(true), locked: boolean("locked").notNull().default(true),
  status: text("status").notNull().default("active"),
  ns: text("ns").array().notNull(),
  authCode: sealedText("auth_code").notNull().default(""),
  orderRef: text("order_ref"),
}, (t) => [uniqueIndex("domains_name_uq").on(t.name), index("domains_user_ix").on(t.userId)]);

export const dnsRecords = pgTable("dns_records", {
  id: text("id").primaryKey(),
  domainId: text("domain_id").notNull().references(() => domains.id, { onDelete: "cascade" }),
  type: text("type").notNull(), name: text("name").notNull(), value: text("value").notNull(),
  ttl: integer("ttl").notNull().default(3600), priority: integer("priority"),
  position: serial("position"),
  /** answered by the CDN edge instead of the record's own address */
  proxied: boolean("proxied").notNull().default(false),
}, (t) => [index("dns_records_domain_id_idx").on(t.domainId)]);

export const invoices = pgTable("invoices", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  status: text("status").notNull().default("unpaid"),
  /** what to activate/extend when paid: [{kind:"server"|"hosting"|"domain"|"order", ...}] */
  fulfil: jsonb("fulfil").$type<unknown[]>().notNull().default([]),
  coupon: text("coupon"),
  /** true once this invoice is part of coupons.used (it is counted when paid) */
  couponCounted: boolean("coupon_counted").default(false),
  /** VAT % frozen at issue time */
  taxRate: integer("tax_rate").notNull().default(10),
  /** payer's legal details for an official (رسمی) invoice */
  official: jsonb("official").$type<{ name: string; nationalId: string; economicCode: string; address: string; postalCode: string } | null>(),
  /** the campaign the order came from: its link (cookie) or its discount code */
  campaignId: text("campaign_id"),
  createdAt: created(), dueAt: ts("due_at").notNull(), paidAt: ts("paid_at"),
}, (t) => [index("invoices_user_ix").on(t.userId)]);

export const invoiceItems = pgTable("invoice_items", {
  id: serial("id").primaryKey(),
  invoiceId: text("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
  desc: text("desc").notNull(), amount: money("amount").notNull(),
}, (t) => [index("invoice_items_invoice_id_idx").on(t.invoiceId)]);

export const transactions = pgTable("transactions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  type: text("type", { enum: ["topup", "payment", "refund", "commission", "usage"] }).notNull(),
  amount: money("amount").notNull(), method: text("method").notNull(), desc: text("desc").notNull(),
  createdAt: created(),
}, (t) => [index("tx_user_ix").on(t.userId)]);

export const payments = pgTable("payments", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  invoiceId: text("invoice_id").references(() => invoices.id),
  amount: money("amount").notNull(), // Toman
  gateway: text("gateway").notNull(),
  authority: text("authority"),
  refId: text("ref_id"),
  status: text("status", { enum: ["pending", "paid", "failed"] }).notNull().default("pending"),
  createdAt: created(), verifiedAt: ts("verified_at"),
  /** the bank sent the customer back as paid but the gateway did not answer the verify call: pay.sweep asks again */
  returnedAt: ts("returned_at"),
}, (t) => [uniqueIndex("payments_authority_uq").on(t.gateway, t.authority), index("payments_invoice_id_idx").on(t.invoiceId), index("payments_user_id_idx").on(t.userId)]);

export const tickets = pgTable("tickets", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  subject: text("subject").notNull(), dept: text("dept").notNull(), priority: text("priority").notNull(),
  status: text("status").notNull().default("open"),
  service: text("service").notNull().default(""), assignee: text("assignee").notNull().default(""),
  createdAt: created(), updatedAt: ts("updated_at").notNull().defaultNow(), firstResponseAt: ts("first_response_at"),
}, (t) => [index("tickets_user_ix").on(t.userId)]);

export const ticketMessages = pgTable("ticket_messages", {
  id: serial("id").primaryKey(),
  ticketId: text("ticket_id").notNull().references(() => tickets.id, { onDelete: "cascade" }),
  from: text("from", { enum: ["user", "staff"] }).notNull(), name: text("name").notNull(), text: text("text").notNull(),
  createdAt: created(),
  /** posted by «پشتیبانی AI» without a human (0037_support_ai) */
  ai: boolean("ai").notNull().default(false),
}, (t) => [index("ticket_messages_ticket_id_idx").on(t.ticketId)]);

export const sshKeys = pgTable("ssh_keys", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(), fingerprint: text("fingerprint").notNull(), publicKey: text("public_key").notNull(),
  createdAt: created(),
}, (t) => [index("ssh_keys_user_id_idx").on(t.userId)]);

export const apiTokens = pgTable("api_tokens", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(), scope: text("scope").notNull(),
  tokenHash: text("token_hash").notNull(),
  createdAt: created(), lastUsedAt: ts("last_used_at"), expiresAt: ts("expires_at"),
}, (t) => [uniqueIndex("tokens_hash_uq").on(t.tokenHash), index("api_tokens_user_id_idx").on(t.userId)]);

export const notifications = pgTable("notifications", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  icon: text("icon").notNull(), text: text("text").notNull(), read: boolean("read").notNull().default(false),
  createdAt: created(),
}, (t) => [index("notif_user_ix").on(t.userId)]);

export const activity = pgTable("activity", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  icon: text("icon").notNull(), text: text("text").notNull(), ip: text("ip").notNull().default(""),
  createdAt: created(),
}, (t) => [index("activity_user_ix").on(t.userId)]);

export const nodes = pgTable("nodes", {
  id: text("id").primaryKey(),
  loc: text("loc").notNull(), model: text("model").notNull(),
  cpu: integer("cpu").notNull().default(0), ram: integer("ram").notNull().default(0), disk: integer("disk").notNull().default(0), vms: integer("vms").notNull().default(0),
  status: text("status").notNull().default("online"),
});

export const coupons = pgTable("coupons", {
  id: text("id").primaryKey(),
  code: text("code").notNull(),
  type: text("type", { enum: ["percent", "fixed"] }).notNull(),
  value: money("value").notNull(), used: integer("used").notNull().default(0), limit: integer("limit").notNull().default(0),
  expiresAt: ts("expires_at"), active: boolean("active").notNull().default(true),
}, (t) => [uniqueIndex("coupons_code_uq").on(t.code)]);

export const announcements = pgTable("announcements", {
  id: text("id").primaryKey(),
  title: text("title").notNull(), body: text("body").notNull(),
  level: text("level", { enum: ["info", "warning", "critical"] }).notNull(),
  createdAt: created(),
});

/** staff actions; append-only (a database trigger refuses UPDATE, DELETE and TRUNCATE, drizzle/0046_admin_audit.sql).
    before/after hold only non-secret fields (src/server/util.ts redact) */
export const audit = pgTable("audit", {
  id: text("id").primaryKey(),
  actor: text("actor").notNull(), action: text("action").notNull(), target: text("target").notNull(), ip: text("ip").notNull().default(""),
  actorId: text("actor_id").notNull().default(""), entity: text("entity").notNull().default(""), reason: text("reason").notNull().default(""),
  before: jsonb("before").$type<Record<string, unknown> | null>(), after: jsonb("after").$type<Record<string, unknown> | null>(),
  result: text("result").notNull().default("ok"), requestId: text("request_id").notNull().default(""),
  createdAt: created(),
}, (x) => [index("audit_created_idx").on(x.createdAt), index("audit_target_idx").on(x.target)]);

/** idempotency keys of sensitive admin operations (wallet adjustments, manual invoices): a repeated key does nothing */
export const adminOps = pgTable("admin_ops", {
  key: text("key").primaryKey(),
  actorId: text("actor_id").notNull(), method: text("method").notNull(),
  createdAt: created(),
});

/** singleton documents: "settings", "virt" */
export const kv = pgTable("kv", { key: text("key").primaryKey(), value: jsonb("value").notNull() });

/** where a customer's notifications also go: a Telegram or Bale chat (linked through the bot) or a signed webhook */
export const notifyChannels = pgTable("notify_channels", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["telegram", "bale", "webhook"] }).notNull(),
  /** chat id, or the webhook URL */
  target: text("target").notNull(),
  label: text("label").notNull().default(""),
  /** webhooks: HMAC key, sealed (secrets.ts) */
  secretEnc: text("secret_enc"),
  /** notification kinds delivered: billing, service, security, news */
  events: jsonb("events").$type<string[]>().notNull().default(["billing", "service", "security"]),
  active: boolean("active").notNull().default(true),
  lastStatus: text("last_status").notNull().default(""),
  lastAt: ts("last_at"),
  createdAt: created(),
}, (t) => [index("notify_channel_user_ix").on(t.userId)]);

export const plans = pgTable("plans", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["cloud", "metal", "hosting"] }).notNull(),
  data: jsonb("data").notNull(), // catalog Plan
  position: integer("position").notNull(),
});

export const tlds = pgTable("tlds", {
  tld: text("tld").primaryKey(),
  reg: money("reg").notNull(), renew: money("renew").notNull(), transfer: money("transfer").notNull(),
  cat: text("cat").notNull(), hot: boolean("hot").notNull().default(false), promo: boolean("promo").notNull().default(false),
  position: integer("position").notNull(),
});

export const virtLog = pgTable("virt_log", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(), result: text("result").notNull(), detail: text("detail").notNull(),
  createdAt: created(),
});

export const planMap = pgTable("plan_map", {
  id: text("id").primaryKey(), name: text("name").notNull(), plid: integer("plid").notNull().default(0), group: text("group").notNull(),
  /** Virtualizor virt type for this plan ("" = VIRTUALIZOR_VIRT, else kvm) */
  virt: text("virt").notNull().default(""),
});

export const osTemplates = pgTable("os_templates", {
  osid: integer("osid").primaryKey(), name: text("name").notNull(), distro: text("distro").notNull(), on: boolean("on").notNull().default(true),
});

export const isos = pgTable("isos", { filename: text("filename").primaryKey() });

export const inbox = pgTable("inbox", {
  id: text("id").primaryKey(),
  name: text("name").notNull(), email: text("email").notNull(), dept: text("dept").notNull(), subject: text("subject").notNull(), message: text("message").notNull(),
  createdAt: created(),
});

export const jobs = pgTable("jobs", {
  id: serial("id").primaryKey(),
  type: text("type").notNull(),
  payload: jsonb("payload").notNull().default({}),
  /** de-duplication key: a second enqueue with the same key is a no-op while the first is pending */
  dedupe: text("dedupe"),
  status: text("status", { enum: ["pending", "running", "done", "failed"] }).notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  runAt: ts("run_at").notNull().defaultNow(),
  lockedAt: ts("locked_at"),
  lastError: text("last_error"),
  createdAt: created(),
}, (t) => [index("jobs_due_ix").on(t.status, t.runAt), uniqueIndex("jobs_dedupe_uq").on(t.dedupe).where(sql`${t.status} in ('pending','running')`)]);

/** monotonically increasing counters for human ids (INV-14231, TK-3101…) */
export const counters = pgTable("counters", { name: text("name").primaryKey(), value: integer("value").notNull() });

/** periodic jobs: a worker claims a run by moving next_run_at forward atomically */
export const schedules = pgTable("schedules", { name: text("name").primaryKey(), nextRunAt: ts("next_run_at").notNull() });

/** latest hypervisor readings (5-minute samples, kept 8 days) */
export const usageSamples = pgTable("usage_samples", {
  id: serial("id").primaryKey(),
  serverId: text("server_id").notNull().references(() => servers.id, { onDelete: "cascade" }),
  cpu: real("cpu").notNull(), ram: real("ram").notNull(), disk: real("disk").notNull(),
  netIn: real("net_in").notNull(), netOut: real("net_out").notNull(), bwUsed: real("bw_used").notNull(),
  /** disk I/O as Virtualizor reports it (0029_vps_panel) */
  ioRead: real("io_read").notNull().default(0), ioWrite: real("io_write").notNull().default(0),
  createdAt: created(),
}, (t) => [index("usage_server_time_ix").on(t.serverId, t.createdAt)]);

/** public status page: incidents with timestamped updates */
export const incidents = pgTable("incidents", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  severity: text("severity", { enum: ["minor", "major", "critical", "maintenance"] }).notNull(),
  status: text("status", { enum: ["investigating", "identified", "monitoring", "resolved", "scheduled"] }).notNull(),
  components: text("components").array().notNull(),
  createdAt: created(),
  resolvedAt: ts("resolved_at"),
});
export const incidentUpdates = pgTable("incident_updates", {
  id: serial("id").primaryKey(),
  incidentId: text("incident_id").notNull().references(() => incidents.id, { onDelete: "cascade" }),
  status: text("status").notNull(),
  text: text("text").notNull(),
  createdAt: created(),
}, (t) => [index("incident_updates_incident_id_idx").on(t.incidentId)]);

/** shared accounts: members work in the owner's panel with a limited role */
export const teamMembers = pgTable("team_members", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  memberId: text("member_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["admin", "tech", "billing"] }).notNull(),
  /** the most this member may spend on AI in a Tehran month (keys they made + the panel), Toman; 0 = no limit */
  aiMonthlyLimit: money("ai_monthly_limit").notNull().default(0),
  createdAt: created(),
}, (t) => [uniqueIndex("team_pair_uq").on(t.ownerId, t.memberId), index("team_member_ix").on(t.memberId)]);
export const teamInvites = pgTable("team_invites", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: text("role", { enum: ["admin", "tech", "billing"] }).notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: created(),
}, (t) => [uniqueIndex("invite_token_uq").on(t.tokenHash), index("team_invites_owner_id_idx").on(t.ownerId)]);

/** live chat from the site widget: visitors hold a random token (only its hash is stored) */
export const chats = pgTable("chats", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull(),
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  email: text("email").notNull().default(""),
  status: text("status", { enum: ["open", "closed"] }).notNull().default("open"),
  /** staff member who answered last (shown to the visitor) */
  agent: text("agent"),
  unread: boolean("unread").notNull().default(true),
  page: text("page").notNull().default(""),
  ip: text("ip").notNull().default(""),
  lastAt: ts("last_at").notNull().defaultNow(),
  createdAt: created(),
}, (t) => [uniqueIndex("chat_token_uq").on(t.tokenHash), index("chat_status_ix").on(t.status, t.lastAt), index("chats_user_id_idx").on(t.userId)]);
export const chatMessages = pgTable("chat_messages", {
  id: serial("id").primaryKey(),
  chatId: text("chat_id").notNull().references(() => chats.id, { onDelete: "cascade" }),
  from: text("from", { enum: ["visitor", "staff", "system"] }).notNull(),
  author: text("author").notNull().default(""),
  text: text("text").notNull(),
  createdAt: created(),
}, (t) => [index("chat_msg_ix").on(t.chatId, t.id)]);

/** blog posts written by staff (Markdown subset) */
export const posts = pgTable("posts", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull(),
  title: text("title").notNull(),
  excerpt: text("excerpt").notNull(),
  body: text("body").notNull(),
  tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
  status: text("status", { enum: ["draft", "published"] }).notNull().default("draft"),
  author: text("author").notNull(),
  publishedAt: ts("published_at"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  createdAt: created(),
}, (t) => [uniqueIndex("post_slug_uq").on(t.slug), index("post_pub_ix").on(t.status, t.publishedAt)]);

/** DevOps consultation requests from /devops (sales pipeline) */
export const devopsLeads = pgTable("devops_leads", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  company: text("company").notNull(),
  role: text("role").notNull().default(""),
  email: text("email").notNull(),
  phone: text("phone").notNull(),
  website: text("website").notNull().default(""),
  size: text("size").notNull(),
  stage: text("stage").notNull(),
  infra: text("infra").array().notNull(),
  services: text("services").array().notNull(),
  pkg: text("pkg").notNull().default(""),
  budget: text("budget").notNull(),
  urgency: text("urgency").notNull(),
  needsNda: boolean("needs_nda").notNull().default(false),
  message: text("message").notNull(),
  /** pipeline */
  status: text("status", { enum: ["new", "contacted", "meeting", "proposal", "won", "lost"] }).notNull().default("new"),
  assignee: text("assignee").notNull().default(""),
  value: bigint("value", { mode: "number" }).notNull().default(0),
  notes: jsonb("notes").$type<{ at: string; by: string; text: string }[]>().notNull().default([]),
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  source: text("source").notNull().default(""),
  ip: text("ip").notNull().default(""),
  createdAt: created(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("devops_lead_status_ix").on(t.status, t.createdAt), index("devops_leads_user_id_idx").on(t.userId)]);

/** signed DevOps engagements, visible to the customer in /panel/devops */
export const devopsProjects = pgTable("devops_projects", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  leadId: text("lead_id").references(() => devopsLeads.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  plan: text("plan", { enum: ["startup", "growth", "enterprise", "project", "audit"] }).notNull(),
  status: text("status", { enum: ["planning", "active", "paused", "done"] }).notNull().default("planning"),
  services: text("services").array().notNull().default(sql`'{}'::text[]`),
  /** retainer fee per month (Toman, excl. VAT); 0 for fixed-price work */
  monthlyFee: bigint("monthly_fee", { mode: "number" }).notNull().default(0),
  hoursIncluded: integer("hours_included").notNull().default(0),
  hoursUsed: real("hours_used").notNull().default(0),
  engineer: text("engineer").notNull().default(""),
  milestones: jsonb("milestones").$type<{ id: string; title: string; due: string; done: boolean }[]>().notNull().default([]),
  /** progress notes the customer can read */
  updates: jsonb("updates").$type<{ at: string; by: string; text: string }[]>().notNull().default([]),
  nextBillAt: ts("next_bill_at"),
  startedAt: ts("started_at"),
  createdAt: created(),
}, (t) => [index("devops_project_user_ix").on(t.userId), index("devops_projects_lead_id_idx").on(t.leadId)]);

/* ---------- Gereh Apps (PaaS) ---------- */
/** sellable sizes for apps and managed databases (staff edit prices in /admin/paas) */
export const paasPlans = pgTable("paas_plans", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["app", "db"] }).notNull(),
  name: text("name").notNull(),
  cpu: real("cpu").notNull(),
  ramMb: integer("ram_mb").notNull(),
  diskGb: integer("disk_gb").notNull().default(0),
  price: bigint("price", { mode: "number" }).notNull(), // Toman per month, billed hourly
  active: boolean("active").notNull().default(true),
  position: integer("position").notNull().default(0),
  /** app plans: builds per app per 24 hours (0 = unlimited) and the longest build allowed */
  deploysPerDay: integer("deploys_per_day").notNull().default(0),
  maxBuildMinutes: integer("max_build_minutes").notNull().default(30),
  /** app plans: days of application logs kept for search (7, 30 or 60) */
  logDays: integer("log_days").notNull().default(7),
});

export const paasApps = pgTable("paas_apps", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  stack: text("stack").notNull(),
  source: text("source", { enum: ["git", "zip", "image", "compose"] }).notNull(),
  gitUrl: text("git_url").notNull().default(""),
  gitBranch: text("git_branch").notNull().default("main"),
  image: text("image").notNull().default(""),
  rootDir: text("root_dir").notNull().default(""),
  buildCommand: text("build_command").notNull().default(""),
  startCommand: text("start_command").notNull().default(""),
  port: integer("port").notNull(),
  healthPath: text("health_path").notNull().default("/"),
  planId: text("plan_id").notNull().references(() => paasPlans.id),
  instances: integer("instances").notNull().default(1),
  autoscale: boolean("autoscale").notNull().default(false),
  maxInstances: integer("max_instances").notNull().default(3),
  /** autoscaling target: average CPU % of the plan per instance */
  autoscaleCpu: integer("autoscale_cpu").notNull().default(70),
  diskGb: integer("disk_gb").notNull().default(0),
  diskMount: text("disk_mount").notNull().default("/data"),
  region: text("region").notNull().default("thr"),
  status: text("status", { enum: ["creating", "building", "running", "stopped", "failed", "suspended"] }).notNull().default("creating"),
  /** secret for the git push webhook */
  hookToken: sealedText("hook_token").notNull(),
  autoDeploy: boolean("auto_deploy").notNull().default(true),
  /** edge cache in front of the app; bumping cacheVersion invalidates everything cached */
  cdn: boolean("cdn").notNull().default(false),
  cacheVersion: integer("cache_version").notNull().default(1),
  /** runs once per deployment, in a new container from the new image, before traffic switches (migrations) */
  releaseCommand: text("release_command").notNull().default(""),
  /** sum of worker process instances (billed like web instances) */
  workerInstances: integer("worker_instances").notNull().default(0),
  /** "wordpress" for managed WordPress sites (same platform, own panel) */
  product: text("product", { enum: ["app", "wordpress"] }).notNull().default("app"),
  /** managed WordPress package (eco, turbo) */
  wpPlan: text("wp_plan"),
  /** pushes to other branches get a preview at <name>-preview.<apps domain> */
  previews: boolean("previews").notNull().default(false),
  /** the running preview (one per app), billed as one extra instance */
  previewDeployment: text("preview_deployment"),
  liveDeployment: text("live_deployment"),
  suspendedAt: ts("suspended_at"),
  createdAt: created(),
}, (t) => [uniqueIndex("paas_app_name_uq").on(t.name), index("paas_app_user_ix").on(t.userId), index("paas_apps_plan_id_idx").on(t.planId)]);

export const paasEnv = pgTable("paas_env", {
  id: serial("id").primaryKey(),
  appId: text("app_id").notNull().references(() => paasApps.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  /** AES-GCM sealed (secrets.ts) */
  valueEnc: text("value_enc").notNull(),
  secret: boolean("secret").notNull().default(false),
  /** set by the platform (e.g. DATABASE_URL from an attached database) */
  managedBy: text("managed_by"),
}, (t) => [uniqueIndex("paas_env_uq").on(t.appId, t.key)]);

export const paasDeployments = pgTable("paas_deployments", {
  id: text("id").primaryKey(),
  appId: text("app_id").notNull().references(() => paasApps.id, { onDelete: "cascade" }),
  status: text("status", { enum: ["queued", "building", "deploying", "live", "failed", "superseded", "cancelled"] }).notNull().default("queued"),
  trigger: text("trigger", { enum: ["create", "manual", "git", "cli", "api", "rollback", "config", "promote"] }).notNull(),
  /** previews run beside production on their own host and never touch its data or release command */
  target: text("target", { enum: ["production", "preview"] }).notNull().default("production"),
  /** git branch built (empty: the app's branch) */
  branch: text("branch").notNull().default(""),
  /** vulnerability scan of the built image (Trivy): "", running, done, failed */
  scanStatus: text("scan_status").notNull().default(""),
  scanCritical: integer("scan_critical").notNull().default(0),
  scanHigh: integer("scan_high").notNull().default(0),
  scanReport: text("scan_report").notNull().default(""),
  /** commit sha, uploaded file name or image tag */
  ref: text("ref").notNull().default(""),
  message: text("message").notNull().default(""),
  /** artifact to roll back to: built image reference */
  image: text("image").notNull().default(""),
  uploadPath: text("upload_path"),
  /** build without the layer cache (this deployment only) */
  noCache: boolean("no_cache").notNull().default(false),
  /** why a failed deployment failed (src/lib/paas-runtime.ts FAILURES): port, oom, start, deps, health, timeout */
  failure: text("failure").notNull().default(""),
  log: text("log").notNull().default(""),
  createdAt: created(),
  startedAt: ts("started_at"),
  finishedAt: ts("finished_at"),
}, (t) => [index("paas_dep_app_ix").on(t.appId, t.createdAt)]);

export const paasDomains = pgTable("paas_domains", {
  id: text("id").primaryKey(),
  appId: text("app_id").notNull().references(() => paasApps.id, { onDelete: "cascade" }),
  host: text("host").notNull(),
  status: text("status", { enum: ["pending", "active", "failed"] }).notNull().default("pending"),
  ssl: text("ssl", { enum: ["pending", "issued", "failed"] }).notNull().default("pending"),
  checkedAt: ts("checked_at"),
  createdAt: created(),
}, (t) => [uniqueIndex("paas_domain_uq").on(t.host), index("paas_domains_app_id_idx").on(t.appId)]);

export const paasDbs = pgTable("paas_dbs", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  engine: text("engine", { enum: ["postgres", "mysql", "mariadb", "mongodb", "redis", "mssql", "elasticsearch", "rabbitmq", "clickhouse", "cassandra", "couchdb", "influxdb", "neo4j", "arangodb", "rethinkdb", "prometheus"] }).notNull(),
  version: text("version").notNull(),
  planId: text("plan_id").notNull().references(() => paasPlans.id),
  status: text("status", { enum: ["creating", "running", "stopped", "failed", "suspended"] }).notNull().default("creating"),
  host: text("host").notNull().default(""),
  port: integer("port").notNull(),
  username: text("username").notNull(),
  passwordEnc: text("password_enc").notNull(),
  dbName: text("db_name").notNull(),
  publicAccess: boolean("public_access").notNull().default(false),
  publicPort: integer("public_port"),
  backups: boolean("backups").notNull().default(true),
  /** PostgreSQL point-in-time recovery: continuous WAL archiving with WAL-G */
  pitr: boolean("pitr").notNull().default(false),
  /** created as a point-in-time copy of another database */
  restoreFrom: text("restore_from"),
  restoreTime: ts("restore_time"),
  suspendedAt: ts("suspended_at"),
  createdAt: created(),
}, (t) => [uniqueIndex("paas_db_name_uq").on(t.userId, t.name), index("paas_db_user_ix").on(t.userId), index("paas_dbs_plan_id_idx").on(t.planId)]);

export const paasDbBackups = pgTable("paas_db_backups", {
  id: text("id").primaryKey(),
  dbId: text("db_id").notNull().references(() => paasDbs.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["auto", "manual"] }).notNull(),
  status: text("status", { enum: ["running", "done", "failed"] }).notNull().default("running"),
  sizeMb: real("size_mb").notNull().default(0),
  location: text("location").notNull().default(""),
  /** weekly restore test into a throwaway server: null = not tested yet */
  verified: boolean("verified"),
  verifyDetail: text("verify_detail").notNull().default(""),
  verifiedAt: ts("verified_at"),
  createdAt: created(),
}, (t) => [index("paas_backup_db_ix").on(t.dbId, t.createdAt)]);

/** background processes of an app (queue workers, bots…): same image, own command, no HTTP */
export const paasProcesses = pgTable("paas_processes", {
  id: serial("id").primaryKey(),
  appId: text("app_id").notNull().references(() => paasApps.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  command: text("command").notNull(),
  instances: integer("instances").notNull().default(1),
}, (t) => [uniqueIndex("paas_process_uq").on(t.appId, t.name)]);

/** scheduled commands (Kubernetes CronJobs) run from the app's live image */
export const paasCrons = pgTable("paas_crons", {
  id: text("id").primaryKey(),
  appId: text("app_id").notNull().references(() => paasApps.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  schedule: text("schedule").notNull(), // 5-field cron, Tehran time
  command: text("command").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: created(),
}, (t) => [uniqueIndex("paas_cron_uq").on(t.appId, t.name)]);

/** one-off containers: release commands, commands run from the panel/CLI/agents */
export const paasJobs = pgTable("paas_jobs", {
  id: text("id").primaryKey(),
  appId: text("app_id").notNull().references(() => paasApps.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["release", "run", "import"] }).notNull(),
  command: text("command").notNull(),
  status: text("status", { enum: ["running", "succeeded", "failed"] }).notNull().default("running"),
  output: text("output").notNull().default(""),
  deploymentId: text("deployment_id"),
  /** import jobs: the uploaded archive */
  sourcePath: text("source_path"),
  createdAt: created(),
  finishedAt: ts("finished_at"),
}, (t) => [index("paas_job_app_ix").on(t.appId, t.createdAt)]);

/** which database is wired into which app (its URL is injected as an env var) */
export const paasLinks = pgTable("paas_links", {
  id: serial("id").primaryKey(),
  appId: text("app_id").notNull().references(() => paasApps.id, { onDelete: "cascade" }),
  dbId: text("db_id").notNull().references(() => paasDbs.id, { onDelete: "cascade" }),
  envKey: text("env_key").notNull(),
}, (t) => [uniqueIndex("paas_link_uq").on(t.appId, t.dbId), index("paas_links_db_id_idx").on(t.dbId)]);

/** 5-minute samples for app and database charts (kept 8 days) */
export const paasMetrics = pgTable("paas_metrics", {
  id: serial("id").primaryKey(),
  target: text("target").notNull(), // app or database id
  cpu: real("cpu").notNull(), // % of the plan
  ramMb: real("ram_mb").notNull(),
  rpm: real("rpm").notNull().default(0), // requests per minute (apps)
  createdAt: created(),
}, (t) => [index("paas_metric_ix").on(t.target, t.createdAt)]);

/* ---------- Inquiry API (استعلام) ---------- */
/** the sellable catalog; definitions (inputs, sample output) live in src/lib/inquiry.ts */
export const inquiryServices = pgTable("inquiry_services", {
  id: text("id").primaryKey(), // technical id used in the API path, e.g. identity_v2
  name: text("name").notNull(),
  price: money("price").notNull(), // Toman per billable request
  active: boolean("active").notNull().default(true),
  /** customers must request access and staff approve (personal-data services) */
  approval: boolean("approval").notNull().default(false),
  /** path at the upstream provider; empty = same as id */
  upstream: text("upstream").notNull().default(""),
  position: integer("position").notNull().default(0),
});

export const inquiryAccounts = pgTable("inquiry_accounts", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  accountNo: integer("account_no").notNull(),
  apiKey: text("api_key").notNull(),
  secretEnc: text("secret_enc").notNull(),
  secretHash: text("secret_hash").notNull(),
  status: text("status", { enum: ["active", "suspended"] }).notNull().default("active"),
  ipAllow: jsonb("ip_allow").$type<string[]>().notNull().default([]),
  createdAt: created(),
}, (t) => [uniqueIndex("inquiry_key_uq").on(t.apiKey), uniqueIndex("inquiry_acct_uq").on(t.accountNo)]);

export const inquiryGrants = pgTable("inquiry_grants", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  serviceId: text("service_id").notNull().references(() => inquiryServices.id, { onDelete: "cascade" }),
  status: text("status", { enum: ["pending", "approved", "rejected"] }).notNull().default("pending"),
  useCase: text("use_case").notNull().default(""),
  note: text("note").notNull().default(""),
  createdAt: created(),
  decidedAt: ts("decided_at"),
}, (t) => [uniqueIndex("inquiry_grant_uq").on(t.userId, t.serviceId), index("inquiry_grants_service_id_idx").on(t.serviceId)]);

export const inquiryCalls = pgTable("inquiry_calls", {
  id: text("id").primaryKey(), // tracking id returned to the caller
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  serviceId: text("service_id").notNull(),
  status: text("status", { enum: ["success", "not_found", "invalid", "error", "denied"] }).notNull(),
  charged: money("charged").notNull().default(0),
  billed: boolean("billed").notNull().default(false),
  latencyMs: integer("latency_ms").notNull().default(0),
  sandbox: boolean("sandbox").notNull().default(false),
  source: text("source", { enum: ["api", "panel"] }).notNull().default("api"),
  /** masked inputs only (last digits); full personal data is never stored */
  input: text("input").notNull().default(""),
  ip: text("ip").notNull().default(""),
  createdAt: created(),
}, (t) => [index("inquiry_call_user_ix").on(t.userId, t.createdAt), index("inquiry_call_bill_ix").on(t.billed)]);

/* ---------- Geo DNS (دسترسی دوطرفه) ---------- */
export const geoPlans = pgTable("geo_plans", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  price: money("price").notNull(), // Toman per month, billed monthly from the wallet
  records: integer("records").notNull(), // max records per zone
  healthChecks: boolean("health_checks").notNull().default(false), // automatic failover
  sync: text("sync", { enum: ["none", "files", "full"] }).notNull().default("none"), // managed mirror sync
  active: boolean("active").notNull().default(true),
  position: integer("position").notNull().default(0),
});

export const geoZones = pgTable("geo_zones", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  domain: text("domain").notNull(),
  planId: text("plan_id").notNull(),
  /** pending: nameservers not delegated yet; suspended: unpaid (served without geo rules) */
  status: text("status", { enum: ["pending", "active", "suspended"] }).notNull().default("pending"),
  nsOk: boolean("ns_ok").notNull().default(false),
  nsSeen: jsonb("ns_seen").$type<string[]>().notNull().default([]),
  nsCheckedAt: ts("ns_checked_at"),
  /** path PowerDNS requests over HTTPS on each server to decide whether it is up */
  healthPath: text("health_path").notNull().default("/"),
  /** managed mirror sync, run by Gereh's team; their agent reports through /api/geo/sync */
  syncStatus: text("sync_status", { enum: ["none", "setup", "ok", "lagging", "failed"] }).notNull().default("none"),
  syncLagSec: integer("sync_lag_sec"),
  lastSyncAt: ts("last_sync_at"),
  syncToken: sealedText("sync_token").notNull(),
  paidUntil: ts("paid_until").notNull(),
  autoRenew: boolean("auto_renew").notNull().default(true),
  createdAt: created(),
}, (t) => [uniqueIndex("geo_zone_domain_uq").on(t.domain), index("geo_zone_user_ix").on(t.userId)]);

export const geoRecords = pgTable("geo_records", {
  id: serial("id").primaryKey(),
  zoneId: text("zone_id").notNull().references(() => geoZones.id, { onDelete: "cascade" }),
  name: text("name").notNull(), // "@", "www", "api"…
  type: text("type", { enum: ["A", "AAAA", "CNAME", "TXT", "MX"] }).notNull(),
  /** answer for visitors inside Iran */
  iran: text("iran").notNull(),
  /** answer for everyone else (search engine bots included); empty = same as iran */
  world: text("world").notNull().default(""),
  ttl: integer("ttl").notNull().default(60),
  priority: integer("priority"),
  iranUp: boolean("iran_up"),
  worldUp: boolean("world_up"),
  checkedAt: ts("checked_at"),
}, (t) => [index("geo_record_zone_ix").on(t.zoneId)]);

/* ---------------- AI API gateway (api.gereh.dev) ---------------- */
export const aiModels = pgTable("ai_models", {
  id: text("id").primaryKey(), // public model id customers send, e.g. claude-opus-5.5
  name: text("name").notNull(),
  vendor: text("vendor").notNull(),
  /** model id at the upstream provider; empty = same as id */
  upstream: text("upstream").notNull().default(""),
  /** Toman per 1M tokens */
  inPrice: money("in_price").notNull(),
  outPrice: money("out_price").notNull(),
  /** competitor reference (Toman per 1M) used by the pricing rule; 0 = unknown */
  refIn: money("ref_in").notNull().default(0),
  refOut: money("ref_out").notNull().default(0),
  context: integer("context").notNull().default(128000),
  vision: boolean("vision").notNull().default(false),
  tools: boolean("tools").notNull().default(true),
  active: boolean("active").notNull().default(true),
  position: integer("position").notNull().default(0),
  /** what the model does; decides the endpoint and the price unit (see AI_KIND_PRICE) */
  kind: text("kind", { enum: ["chat", "embedding", "image", "tts", "stt", "rerank"] }).notNull().default("chat"),
  /** Toman per unit for kinds billed per unit: image (per image), stt (per minute), rerank (per 1000 searches) */
  unitPrice: money("unit_price").notNull().default(0),
  /** Gereh's own upstream cost, Toman per 1M tokens (0 = unknown); admin analytics only, never shown to customers (0043) */
  costIn: money("cost_in").notNull().default(0),
  costOut: money("cost_out").notNull().default(0),
  /** "openrouter": imported and kept current by the OpenRouter sync (0048); "manual": added by staff or the seed */
  source: text("source", { enum: ["manual", "openrouter"] }).notNull().default("manual"),
  description: text("description").notNull().default(""),
  /** OpenRouter's own prices in USD (see OrUsd in src/lib/openrouter.ts); the Toman prices are derived from them */
  usd: jsonb("usd").$type<import("@/lib/openrouter").OrUsd | null>(),
  syncedAt: ts("synced_at"),
}, (t) => [index("ai_models_source_ix").on(t.source)]);

export const aiKeys = pgTable("ai_keys", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** sha256 of the full key; the key itself is shown once */
  hash: text("hash").notNull(),
  prefix: text("prefix").notNull(),
  /** empty = every active model */
  models: jsonb("models").$type<string[]>().notNull().default([]),
  dailyCap: money("daily_cap").notNull().default(0), // 0 = no cap
  monthlyCap: money("monthly_cap").notNull().default(0),
  rpm: integer("rpm").notNull().default(120),
  status: text("status", { enum: ["active", "disabled", "revoked"] }).notNull().default("active"),
  expiresAt: ts("expires_at"),
  lastUsedAt: ts("last_used_at"),
  createdAt: created(),
  /** allowed client IPs (exact or IPv4 CIDR); empty = any */
  ips: jsonb("ips").$type<string[]>().notNull().default([]),
  /** upstream routing preference sent as a header: "" | price | throughput | latency */
  routing: text("routing").notNull().default(""),
  projectId: text("project_id"),
  /** the team member who made the key (null = the owner); their monthly AI limit covers it */
  createdBy: text("created_by"),
}, (t) => [uniqueIndex("ai_key_hash_uq").on(t.hash), index("ai_key_user_ix").on(t.userId)]);

export const aiUsage = pgTable("ai_usage", {
  id: text("id").primaryKey(), // request id returned in x-gereh-request-id
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  keyId: text("key_id"),
  model: text("model").notNull(),
  /** API surface the customer used */
  format: text("format", { enum: ["openai", "responses", "anthropic", "gemini", "panel", "embeddings", "images", "speech", "transcription", "rerank", "kb"] }).notNull(),
  stream: boolean("stream").notNull().default(false),
  status: text("status", { enum: ["success", "error", "denied", "cancelled"] }).notNull(),
  inTokens: integer("in_tokens").notNull().default(0),
  outTokens: integer("out_tokens").notNull().default(0),
  /** true when the upstream reported no usage and tokens were estimated */
  estimated: boolean("estimated").notNull().default(false),
  charged: money("charged").notNull().default(0),
  billed: boolean("billed").notNull().default(false),
  latencyMs: integer("latency_ms").notNull().default(0),
  error: text("error").notNull().default(""),
  createdAt: created(),
  /** finish reason reported by the model (stop, length, tool_calls…) */
  finish: text("finish").notNull().default(""),
  /** non-token quantity billed: images, characters (tts), seconds (stt), searches (rerank) */
  units: real("units").notNull().default(0),
  projectId: text("project_id"),
  /** prompt tokens the upstream actually received and how many were cache reads (0043); in_tokens is the
      request's input size as billed */
  sentTokens: integer("sent_tokens").notNull().default(0),
  cachedTokens: integer("cached_tokens").notNull().default(0),
  /** the team member whose key or panel session made the request (null = the owner) */
  memberId: text("member_id"),
}, (t) => [index("ai_usage_user_ix").on(t.userId, t.createdAt), index("ai_usage_key_ix").on(t.keyId, t.createdAt), index("ai_usage_bill_ix").on(t.billed), index("ai_usage_project_ix").on(t.projectId, t.createdAt)]);

/* ---------- Managed databases (DBaaS extras) ---------- */
/** per-database settings beyond the plan: tuning, extensions, firewall, replica set, seeding */
export const paasDbConfig = pgTable("paas_db_config", {
  dbId: text("db_id").primaryKey().references(() => paasDbs.id, { onDelete: "cascade" }),
  /** engine parameters (validated against src/lib/dbaas.ts DB_PARAMS) */
  params: jsonb("params").$type<Record<string, string>>().notNull().default({}),
  /** PostgreSQL extensions the customer switched on */
  extensions: jsonb("extensions").$type<string[]>().notNull().default([]),
  /** public access is limited to these IPv4 CIDRs; empty = anyone */
  allowlist: jsonb("allowlist").$type<string[]>().notNull().default([]),
  /** MongoDB: single-member replica set (transactions, change streams) */
  replicaSet: boolean("replica_set").notNull().default(false),
  /** PostgreSQL: runs the Gereh image with PostGIS and pgvector */
  extImage: boolean("ext_image").notNull().default(false),
  /** one-off restore of another database's backup once this one is ready */
  seed: jsonb("seed").$type<{ location: string; from: string; status: "pending" | "done" | "failed"; detail?: string } | null>(),
  /** engine-specific first-run setup (users, databases, replica set) is done */
  initialized: boolean("initialized").notNull().default(false),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** extra login users of a database, with read-only or read-write access per database */
export const paasDbUsers = pgTable("paas_db_users", {
  id: text("id").primaryKey(),
  dbId: text("db_id").notNull().references(() => paasDbs.id, { onDelete: "cascade" }),
  username: text("username").notNull(),
  passwordEnc: text("password_enc").notNull(),
  grants: jsonb("grants").$type<{ db: string; access: "ro" | "rw" }[]>().notNull().default([]),
  createdAt: created(),
}, (t) => [uniqueIndex("paas_db_user_uq").on(t.dbId, t.username)]);

/** extra databases (RabbitMQ: vhosts) inside one managed server */
export const paasDbDatabases = pgTable("paas_db_databases", {
  id: text("id").primaryKey(),
  dbId: text("db_id").notNull().references(() => paasDbs.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  createdAt: created(),
}, (t) => [uniqueIndex("paas_db_database_uq").on(t.dbId, t.name)]);

/** temporary web admin panels (phpMyAdmin, pgAdmin…) behind basic auth; removed when they expire */
export const paasDbPanels = pgTable("paas_db_panels", {
  id: text("id").primaryKey(),
  dbId: text("db_id").notNull().references(() => paasDbs.id, { onDelete: "cascade" }),
  tool: text("tool").notNull(),
  host: text("host").notNull(),
  username: text("username").notNull(),
  passwordEnc: text("password_enc").notNull(),
  status: text("status", { enum: ["ready", "failed", "expired"] }).notNull().default("ready"),
  expiresAt: ts("expires_at").notNull(),
  createdAt: created(),
}, (t) => [index("paas_db_panel_ix").on(t.status, t.expiresAt), index("paas_db_panel_db_ix").on(t.dbId)]);

/** uploaded dumps loaded into a database */
export const paasDbImports = pgTable("paas_db_imports", {
  id: text("id").primaryKey(),
  dbId: text("db_id").notNull().references(() => paasDbs.id, { onDelete: "cascade" }),
  format: text("format").notNull(),
  filePath: text("file_path").notNull(),
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull().default(0),
  status: text("status", { enum: ["queued", "running", "succeeded", "failed"] }).notNull().default("queued"),
  output: text("output").notNull().default(""),
  createdAt: created(),
  finishedAt: ts("finished_at"),
}, (t) => [index("paas_db_import_ix").on(t.dbId, t.createdAt)]);

/** what happened to a database (ready, restarts, users, imports…) for the panel's timeline */
export const paasDbEvents = pgTable("paas_db_events", {
  id: serial("id").primaryKey(),
  dbId: text("db_id").notNull().references(() => paasDbs.id, { onDelete: "cascade" }),
  level: text("level", { enum: ["info", "warn", "error"] }).notNull().default("info"),
  message: text("message").notNull(),
  createdAt: created(),
}, (t) => [index("paas_db_event_ix").on(t.dbId, t.createdAt)]);
/* ---------------- Object Storage (فضای ذخیره‌سازی ابری) ---------------- */
export const storagePlans = pgTable("storage_plans", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  sizeGb: integer("size_gb").notNull(),
  price: money("price").notNull(), // Toman per month, billed hourly from the wallet
  active: boolean("active").notNull().default(true),
  position: integer("position").notNull().default(0),
});

/* ---------------- Mail service (سرویس ایمیل) ---------------- */
/** sending limits and mailbox allowances; one plan per mail domain, billed hourly from the wallet */
export const mailPlans = pgTable("mail_plans", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  price: money("price").notNull(), // Toman per month
  dailyLimit: integer("daily_limit").notNull(), // outgoing recipients per day (Tehran time)
  monthlyLimit: integer("monthly_limit").notNull(),
  mailboxes: integer("mailboxes").notNull(),
  quotaMb: integer("quota_mb").notNull(), // largest quota one mailbox may have
  active: boolean("active").notNull().default(true),
  position: integer("position").notNull().default(0),
});

export type StorageCorsRule = { origins: string[]; methods: string[]; headers: string[]; maxAge: number };
export type StorageLifecycle = { days: number; prefix: string };

export const storageBuckets = pgTable("storage_buckets", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** the real bucket name on the S3 backend (globally unique) */
  name: text("name").notNull(),
  planId: text("plan_id").notNull(),
  access: text("access", { enum: ["private", "public"] }).notNull().default("private"),
  status: text("status", { enum: ["active", "suspended"] }).notNull().default("active"),
  versioning: boolean("versioning").notNull().default(false),
  cors: jsonb("cors").$type<StorageCorsRule[]>().notNull().default([]),
  lifecycle: jsonb("lifecycle").$type<StorageLifecycle | null>(),
  usedBytes: bigint("used_bytes", { mode: "number" }).notNull().default(0),
  objects: integer("objects").notNull().default(0),
  /** last cumulative request/traffic counters read from the backend (deltas go to storage_usage) */
  counters: jsonb("counters").$type<{ requests: number; bytesIn: number; bytesOut: number }>().notNull().default({ requests: 0, bytesIn: 0, bytesOut: 0 }),
  usageAt: ts("usage_at"),
  suspendedAt: ts("suspended_at"),
  /** "billing" (resumed automatically after a top-up) or "staff" (resumed by staff only) */
  suspendReason: text("suspend_reason", { enum: ["", "billing", "staff"] }).notNull().default(""),
  createdAt: created(),
}, (t) => [uniqueIndex("storage_bucket_name_uq").on(t.name), index("storage_bucket_user_ix").on(t.userId)]);

export const storageKeys = pgTable("storage_keys", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  accessKey: text("access_key").notNull(),
  /** AES-GCM sealed (secrets.ts); shown to the customer once */
  secretEnc: text("secret_enc").notNull(),
  grants: jsonb("grants").$type<{ bucketId: string; perm: "read" | "write" }[]>().notNull().default([]),
  createdAt: created(),
  rotatedAt: ts("rotated_at"),
}, (t) => [uniqueIndex("storage_key_access_uq").on(t.accessKey), index("storage_key_user_ix").on(t.userId)]);

export const storageDomains = pgTable("storage_domains", {
  id: text("id").primaryKey(),
  bucketId: text("bucket_id").notNull().references(() => storageBuckets.id, { onDelete: "cascade" }),
  host: text("host").notNull(),
  status: text("status", { enum: ["pending", "active", "failed"] }).notNull().default("pending"),
  ssl: text("ssl", { enum: ["pending", "issued", "failed"] }).notNull().default("pending"),
  checkedAt: ts("checked_at"),
  createdAt: created(),
}, (t) => [uniqueIndex("storage_domain_uq").on(t.host), index("storage_domain_bucket_ix").on(t.bucketId)]);

/** one row per bucket per day (UTC date): peak size and request/traffic totals */
export const storageUsage = pgTable("storage_usage", {
  id: serial("id").primaryKey(),
  bucketId: text("bucket_id").notNull().references(() => storageBuckets.id, { onDelete: "cascade" }),
  day: text("day").notNull(), // YYYY-MM-DD
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull().default(0),
  objects: integer("objects").notNull().default(0),
  requests: bigint("requests", { mode: "number" }).notNull().default(0),
  bytesIn: bigint("bytes_in", { mode: "number" }).notNull().default(0),
  bytesOut: bigint("bytes_out", { mode: "number" }).notNull().default(0),
}, (t) => [uniqueIndex("storage_usage_uq").on(t.bucketId, t.day)]);
export type MailDmarc = { p: "none" | "quarantine" | "reject"; pct: number; rua: string; adkim: "r" | "s"; aspf: "r" | "s" };
export type MailDnsCheck = { ok: boolean; seen: string[]; at: string };

export const mailDomains = pgTable("mail_domains", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  domain: text("domain").notNull(),
  planId: text("plan_id").notNull(),
  /** dev: accepted and logged, never delivered */
  mode: text("mode", { enum: ["dev", "live"] }).notNull().default("dev"),
  /** pending: DKIM/SPF/return-path not verified yet; suspended: no credit or by staff */
  status: text("status", { enum: ["pending", "active", "suspended"] }).notNull().default("pending"),
  suspendReason: text("suspend_reason", { enum: ["", "credit", "staff"] }).notNull().default(""),
  dkimSelector: text("dkim_selector").notNull(),
  dkimPublic: text("dkim_public").notNull(), // base64 SubjectPublicKeyInfo (the p= value)
  dkimPrivateEnc: text("dkim_private_enc").notNull(), // sealed PEM
  returnPath: text("return_path").notNull().default("bounces"), // label of the return-path CNAME
  dmarc: jsonb("dmarc").$type<MailDmarc>().notNull(),
  dnsStatus: jsonb("dns_status").$type<Record<string, MailDnsCheck>>().notNull().default({}),
  dnsCheckedAt: ts("dns_checked_at"),
  /** sha256 of the HTTP API key; the key is shown once */
  apiKeyHash: text("api_key_hash").notNull(),
  apiKeyPrefix: text("api_key_prefix").notNull(),
  catchAll: text("catch_all").notNull().default(""),
  spamThreshold: real("spam_threshold").notNull().default(5),
  createdAt: created(),
}, (t) => [uniqueIndex("mail_domain_uq").on(t.domain), uniqueIndex("mail_domain_key_uq").on(t.apiKeyHash), index("mail_domain_user_ix").on(t.userId)]);

export const mailSmtpUsers = pgTable("mail_smtp_users", {
  id: text("id").primaryKey(),
  domainId: text("domain_id").notNull().references(() => mailDomains.id, { onDelete: "cascade" }),
  username: text("username").notNull(),
  passwordEnc: text("password_enc").notNull(),
  createdAt: created(),
}, (t) => [uniqueIndex("mail_smtp_user_uq").on(t.username), index("mail_smtp_domain_ix").on(t.domainId)]);

export const mailMailboxes = pgTable("mail_mailboxes", {
  id: text("id").primaryKey(),
  domainId: text("domain_id").notNull().references(() => mailDomains.id, { onDelete: "cascade" }),
  local: text("local").notNull(),
  name: text("name").notNull().default(""),
  passwordHash: text("password_hash").notNull(),
  quotaMb: integer("quota_mb").notNull(),
  usedMb: real("used_mb").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: created(),
}, (t) => [uniqueIndex("mail_mailbox_uq").on(t.domainId, t.local)]);

/** alias (to local mailboxes) or forward (to outside addresses): local part → destinations */
export const mailAliases = pgTable("mail_aliases", {
  id: text("id").primaryKey(),
  domainId: text("domain_id").notNull().references(() => mailDomains.id, { onDelete: "cascade" }),
  local: text("local").notNull(),
  destinations: jsonb("destinations").$type<string[]>().notNull(),
  createdAt: created(),
}, (t) => [uniqueIndex("mail_alias_uq").on(t.domainId, t.local)]);

/** inbound rules, applied in order before delivery: first match wins */
export const mailRules = pgTable("mail_rules", {
  id: text("id").primaryKey(),
  domainId: text("domain_id").notNull().references(() => mailDomains.id, { onDelete: "cascade" }),
  field: text("field", { enum: ["from", "to", "subject"] }).notNull(),
  op: text("op", { enum: ["contains", "equals", "ends"] }).notNull(),
  value: text("value").notNull(),
  action: text("action", { enum: ["forward", "drop"] }).notNull(),
  target: text("target").notNull().default(""),
  position: serial("position"),
}, (t) => [index("mail_rule_domain_ix").on(t.domainId)]);

/** blocked senders: a full address or "@domain" */
export const mailBlocks = pgTable("mail_blocks", {
  id: text("id").primaryKey(),
  domainId: text("domain_id").notNull().references(() => mailDomains.id, { onDelete: "cascade" }),
  pattern: text("pattern").notNull(),
  createdAt: created(),
}, (t) => [uniqueIndex("mail_block_uq").on(t.domainId, t.pattern)]);

export const mailMessages = pgTable("mail_messages", {
  id: text("id").primaryKey(),
  domainId: text("domain_id").notNull().references(() => mailDomains.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  direction: text("direction", { enum: ["out", "in"] }).notNull(),
  /** out: queued → sent → delivered | bounced | failed (dev: logged, never sent); in: received | spam | dropped | rejected */
  status: text("status", { enum: ["queued", "dev", "sent", "delivered", "bounced", "failed", "received", "spam", "dropped", "rejected"] }).notNull(),
  source: text("source", { enum: ["api", "smtp", "console", "inbound"] }).notNull(),
  from: text("from").notNull(),
  to: jsonb("to").$type<string[]>().notNull(),
  cc: jsonb("cc").$type<string[]>().notNull().default([]),
  bcc: jsonb("bcc").$type<string[]>().notNull().default([]),
  /** counted against the plan's limits */
  recipients: integer("recipients").notNull().default(1),
  subject: text("subject").notNull().default(""),
  tag: text("tag").notNull().default(""),
  html: text("html").notNull().default(""),
  text: text("text").notNull().default(""),
  /** the full RFC 5322 message as sent or received */
  raw: text("raw").notNull().default(""),
  size: integer("size").notNull().default(0),
  attachments: jsonb("attachments").$type<{ name: string; type: string; size: number }[]>().notNull().default([]),
  messageId: text("message_id").notNull().default(""),
  mailboxId: text("mailbox_id"),
  spamScore: real("spam_score"),
  read: boolean("read").notNull().default(false),
  error: text("error").notNull().default(""),
  createdAt: created(),
}, (t) => [index("mail_msg_domain_ix").on(t.domainId, t.createdAt), index("mail_msg_status_ix").on(t.status), index("mail_msg_mid_ix").on(t.messageId)]);

export const mailEvents = pgTable("mail_events", {
  id: serial("id").primaryKey(),
  messageId: text("message_id").notNull().references(() => mailMessages.id, { onDelete: "cascade" }),
  type: text("type", { enum: ["queued", "sent", "delivered", "bounced", "failed", "received", "forwarded", "dropped"] }).notNull(),
  recipient: text("recipient").notNull().default(""),
  detail: text("detail").notNull().default(""),
  createdAt: created(),
}, (t) => [index("mail_event_msg_ix").on(t.messageId)]);

/* ---------- Gereh Apps: build and runtime options (0017_paas_runtime) ---------- */
/** per-app build hooks, health check, build and runtime options, budget and alerts (one row per app,
    created on first save; a missing row means the defaults in src/lib/paas-runtime.ts) */
export const paasRuntime = pgTable("paas_runtime", {
  appId: text("app_id").primaryKey().references(() => paasApps.id, { onDelete: "cascade" }),
  preBuild: text("pre_build").notNull().default(""),
  postBuild: text("post_build").notNull().default(""),
  preStart: text("pre_start").notNull().default(""),
  /** http (path from paas_apps.health_path), command (exit 0) or tcp (port open) */
  healthType: text("health_type", { enum: ["http", "command", "tcp"] }).notNull().default("http"),
  healthCommand: text("health_command").notNull().default(""),
  /** allowed HTTP status codes: "200-399" or a list like "200,204,301-302" */
  healthCodes: text("health_codes").notNull().default("200-399"),
  healthInterval: integer("health_interval").notNull().default(5),
  healthTimeout: integer("health_timeout").notNull().default(3),
  healthRetries: integer("health_retries").notNull().default(3),
  healthStartPeriod: integer("health_start_period").notNull().default(0),
  /** rolling update behind the readiness check; off = stop the old version first */
  zeroDowntime: boolean("zero_downtime").notNull().default(true),
  buildCache: boolean("build_cache").notNull().default(true),
  /** npm/pip/composer/Go installs through the Gereh package mirror */
  mirror: boolean("mirror").notNull().default(true),
  buildArgs: jsonb("build_args").$type<Record<string, string>>().notNull().default({}),
  dockerfile: text("dockerfile").notNull().default("Dockerfile"),
  timezone: text("timezone").notNull().default("Asia/Tehran"),
  readOnlyFs: boolean("read_only_fs").notNull().default(false),
  dnsServers: jsonb("dns_servers").$type<string[]>().notNull().default([]),
  nginxConf: text("nginx_conf").notNull().default(""),
  phpIni: text("php_ini").notNull().default(""),
  /** <name>.<apps domain> answers; off when only custom domains should */
  defaultDomain: boolean("default_domain").notNull().default(true),
  /** HTTP basic auth on a path prefix ("" = off); the htpasswd line is {SSHA} hashed */
  authPath: text("auth_path").notNull().default(""),
  authUser: text("auth_user").notNull().default(""),
  authHtpasswd: text("auth_htpasswd").notNull().default(""),
  /** monthly spend cap in Toman (0 = none), alert at this percent, optionally stop the app at the cap */
  budget: money("budget").notNull().default(0),
  budgetAlertPct: integer("budget_alert_pct").notNull().default(80),
  budgetStop: boolean("budget_stop").notNull().default(false),
  /** "<month>:alert" / "<month>:cap": what was already sent this month */
  budgetNotified: text("budget_notified").notNull().default(""),
  /** monthly request + response traffic alert in GB (0 = none) */
  trafficAlertGb: integer("traffic_alert_gb").notNull().default(0),
  trafficNotified: text("traffic_notified").notNull().default(""),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** what happened to an app: deploys, power actions, crashes, OOM kills, scaling, failed health checks */
export const paasEvents = pgTable("paas_events", {
  id: serial("id").primaryKey(),
  appId: text("app_id").notNull().references(() => paasApps.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["deploy", "deploy_failed", "start", "stop", "restart", "crash", "oom", "scale", "health_failed", "budget", "traffic"] }).notNull(),
  message: text("message").notNull().default(""),
  createdAt: created(),
}, (t) => [index("paas_event_app_ix").on(t.appId, t.createdAt)]);

/** hourly charges per app, summed per Jalali month ("1405-07") for budgets */
export const paasSpend = pgTable("paas_spend", {
  appId: text("app_id").notNull().references(() => paasApps.id, { onDelete: "cascade" }),
  month: text("month").notNull(),
  amount: money("amount").notNull().default(0),
}, (t) => [uniqueIndex("paas_spend_uq").on(t.appId, t.month)]);

/** request + response bytes through the ingress, per app and Tehran day ("2026-10-12") */
export const paasTraffic = pgTable("paas_traffic", {
  appId: text("app_id").notNull().references(() => paasApps.id, { onDelete: "cascade" }),
  day: text("day").notNull(),
  bytes: money("bytes").notNull().default(0),
}, (t) => [uniqueIndex("paas_traffic_uq").on(t.appId, t.day)]);

/** a custom domain that redirects (301/302) instead of serving the app */
export const paasDomainRedirects = pgTable("paas_domain_redirects", {
  domainId: text("domain_id").primaryKey().references(() => paasDomains.id, { onDelete: "cascade" }),
  target: text("target").notNull(),
  code: integer("code").notNull().default(301),
  /** append the request path and query to the target */
  keepPath: boolean("keep_path").notNull().default(true),
});

/* ---------- Gereh Apps: operator tools (0021_paas_tools) ---------- */
/** named persistent disks of an app. paas_apps.disk_gb stays the total (billing) and disk_mount the
    "data" disk's path; an app with disk_gb > 0 and no rows here has one implicit "data" disk */
export const paasDisks = pgTable("paas_disks", {
  id: text("id").primaryKey(),
  appId: text("app_id").notNull().references(() => paasApps.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  mountPath: text("mount_path").notNull(),
  sizeGb: integer("size_gb").notNull(),
  /** daily automatic backup (the last 3 are kept) */
  backups: boolean("backups").notNull().default(true),
  createdAt: created(),
}, (t) => [uniqueIndex("paas_disk_uq").on(t.appId, t.name), uniqueIndex("paas_disk_mount_uq").on(t.appId, t.mountPath)]);

/** tar.gz snapshots of a disk in the platform backup bucket */
export const paasDiskBackups = pgTable("paas_disk_backups", {
  id: text("id").primaryKey(),
  diskId: text("disk_id").notNull().references(() => paasDisks.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["auto", "manual"] }).notNull(),
  status: text("status", { enum: ["running", "done", "failed", "restoring"] }).notNull().default("running"),
  sizeMb: real("size_mb").notNull().default(0),
  location: text("location").notNull().default(""),
  error: text("error").notNull().default(""),
  createdAt: created(),
}, (t) => [index("paas_disk_backup_ix").on(t.diskId, t.createdAt)]);

/** SFTP accounts, each confined to one disk; the password is sealed (shown again on request) */
export const paasSftpUsers = pgTable("paas_sftp_users", {
  id: text("id").primaryKey(),
  diskId: text("disk_id").notNull().references(() => paasDisks.id, { onDelete: "cascade" }),
  username: text("username").notNull(),
  passwordEnc: text("password_enc").notNull(),
  access: text("access", { enum: ["ro", "rw"] }).notNull().default("rw"),
  createdAt: created(),
}, (t) => [uniqueIndex("paas_sftp_user_uq").on(t.username), index("paas_sftp_disk_ix").on(t.diskId)]);

/** per-app tool state: the SFTP NodePort and host key, and how far logs were collected */
export const paasAppTools = pgTable("paas_app_tools", {
  appId: text("app_id").primaryKey().references(() => paasApps.id, { onDelete: "cascade" }),
  sftpPort: integer("sftp_port"),
  /** sealed PEM; stable across restarts so clients keep trusting the host */
  sftpHostKey: text("sftp_host_key").notNull().default(""),
  logsCursor: ts("logs_cursor"),
});

/** application log lines, kept for the plan's log_days */
export const paasLogs = pgTable("paas_logs", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  appId: text("app_id").notNull().references(() => paasApps.id, { onDelete: "cascade" }),
  at: ts("at").notNull(),
  level: text("level", { enum: ["debug", "info", "warn", "error"] }).notNull().default("info"),
  instance: text("instance").notNull().default(""),
  line: text("line").notNull(),
}, (t) => [index("paas_log_app_ix").on(t.appId, t.at)]);

/** ingress bytes per app every 5 minutes (kept 8 days, like paas_metrics) */
export const paasNetSamples = pgTable("paas_net_samples", {
  id: serial("id").primaryKey(),
  appId: text("app_id").notNull().references(() => paasApps.id, { onDelete: "cascade" }),
  bytes: money("bytes").notNull().default(0),
  createdAt: created(),
}, (t) => [index("paas_net_ix").on(t.appId, t.createdAt)]);

/** hourly averages of paas_metrics plus traffic, for the 30-day charts (kept 31 days) */
export const paasMetricsHourly = pgTable("paas_metrics_hourly", {
  target: text("target").notNull(),
  hour: ts("hour").notNull(),
  cpu: real("cpu").notNull().default(0),
  ramMb: real("ram_mb").notNull().default(0),
  rpm: real("rpm").notNull().default(0),
  netBytes: money("net_bytes").notNull().default(0),
}, (t) => [uniqueIndex("paas_metric_hour_uq").on(t.target, t.hour)]);

/** web console sessions and one-off commands in a running instance (audit trail) */
export const paasConsoleSessions = pgTable("paas_console_sessions", {
  id: text("id").primaryKey(),
  appId: text("app_id").notNull().references(() => paasApps.id, { onDelete: "cascade" }),
  /** the person (team members included), not the account owner */
  userId: text("user_id").notNull(),
  kind: text("kind", { enum: ["shell", "run"] }).notNull(),
  instance: text("instance").notNull().default(""),
  command: text("command").notNull().default(""),
  exitCode: integer("exit_code"),
  /** run: the output tail */
  output: text("output").notNull().default(""),
  ip: text("ip").notNull().default(""),
  startedAt: ts("started_at").notNull().defaultNow(),
  endedAt: ts("ended_at"),
}, (t) => [index("paas_console_app_ix").on(t.appId, t.startedAt)]);

/* ---------------- AI plus: projects, settings, request bodies, web chat, knowledge bases ---------------- */
export const aiProjects = pgTable("ai_projects", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** Toman per Tehran calendar month over all keys of the project; 0 = no limit */
  monthlyLimit: money("monthly_limit").notNull().default(0),
  createdAt: created(),
}, (t) => [index("ai_project_user_ix").on(t.userId)]);

export const aiSettings = pgTable("ai_settings", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  /** days request logs are kept (30 or 60) */
  retentionDays: integer("retention_days").notNull().default(30),
  /** store prompts and answers with the logs (opt-in) */
  logBodies: boolean("log_bodies").notNull().default(false),
  /** notify when the wallet falls under this many Toman; 0 = off */
  lowBalance: money("low_balance").notNull().default(0),
  lowAlertedAt: ts("low_alerted_at"),
});

/** prompts and answers, only for customers who turned body logging on */
export const aiBodies = pgTable("ai_bodies", {
  id: text("id").primaryKey(), // = ai_usage.id
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  request: text("request").notNull().default(""),
  response: text("response").notNull().default(""),
  createdAt: created(),
}, (t) => [index("ai_body_user_ix").on(t.userId, t.createdAt)]);

export const aiChats = pgTable("ai_chats", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  model: text("model").notNull(),
  system: text("system").notNull().default(""),
  temperature: real("temperature").notNull().default(0.7),
  kbId: text("kb_id"),
  createdAt: created(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("ai_chat_user_ix").on(t.userId, t.updatedAt)]);

export const aiChatMessages = pgTable("ai_chat_messages", {
  id: serial("id").primaryKey(),
  chatId: text("chat_id").notNull().references(() => aiChats.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["user", "assistant"] }).notNull(),
  content: text("content").notNull(),
  /** images as data URLs, text files inline */
  attachments: jsonb("attachments").$type<{ name: string; type: "image" | "text"; data: string }[]>().notNull().default([]),
  charged: money("charged").notNull().default(0),
  createdAt: created(),
}, (t) => [index("ai_chat_msg_chat_ix").on(t.chatId, t.id)]);

export const aiKbs = pgTable("ai_kbs", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** embedding model used for every chunk and query of this base */
  model: text("model").notNull(),
  createdAt: created(),
}, (t) => [index("ai_kb_user_ix").on(t.userId)]);

export const aiKbDocs = pgTable("ai_kb_docs", {
  id: text("id").primaryKey(),
  kbId: text("kb_id").notNull().references(() => aiKbs.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  chars: integer("chars").notNull().default(0),
  chunks: integer("chunks").notNull().default(0),
  charged: money("charged").notNull().default(0),
  createdAt: created(),
}, (t) => [index("ai_kb_doc_kb_ix").on(t.kbId)]);

/** chunk vectors as real[]; cosine runs in JS (src/server/ai/vectors.ts), so a pgvector column can replace it later */
export const aiKbChunks = pgTable("ai_kb_chunks", {
  id: serial("id").primaryKey(),
  kbId: text("kb_id").notNull().references(() => aiKbs.id, { onDelete: "cascade" }),
  docId: text("doc_id").notNull().references(() => aiKbDocs.id, { onDelete: "cascade" }),
  idx: integer("idx").notNull(),
  text: text("text").notNull(),
  embedding: real("embedding").array().notNull(),
}, (t) => [index("ai_kb_chunk_kb_ix").on(t.kbId), index("ai_kb_chunks_doc_id_idx").on(t.docId)]);

/* ---------------- domains, DNS and CDN: transfers, DNSSEC, WHOIS cache, CDN settings and rules, traffic alerts ---------------- */
export const domainTransfers = pgTable("domain_transfers", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  domain: text("domain").notNull(),
  direction: text("direction", { enum: ["in", "out"] }).notNull(),
  /** in: pending → processing → completed | rejected | cancelled | failed; out: auth_sent */
  status: text("status").notNull().default("pending"),
  authCode: sealedText("auth_code").notNull().default(""),
  irnicHandle: text("irnic_handle").notNull().default(""),
  /** Toman taken from the wallet when requested; refunded on reject, cancel or failure */
  price: money("price").notNull().default(0),
  domainId: text("domain_id"),
  note: text("note").notNull().default(""),
  createdAt: created(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("domain_transfer_user_ix").on(t.userId, t.createdAt), index("domain_transfer_status_ix").on(t.status)]);

/** per-domain extras the registrar row does not carry */
export const domainExtras = pgTable("domain_extras", {
  domainId: text("domain_id").primaryKey().references(() => domains.id, { onDelete: "cascade" }),
  dnssec: boolean("dnssec").notNull().default(false),
  /** DS records to publish at the registry, presentation format */
  ds: jsonb("ds").$type<string[]>().notNull().default([]),
  irnicHandle: text("irnic_handle").notNull().default(""),
});

/** registrant contact used for new registrations (IRNIC handle for .ir) */
export const domainContacts = pgTable("domain_contacts", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  irnicHandle: text("irnic_handle").notNull().default(""),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const whoisCache = pgTable("whois_cache", {
  domain: text("domain").primaryKey(),
  server: text("server").notNull(),
  body: text("body").notNull(),
  fetchedAt: ts("fetched_at").notNull().defaultNow(),
});

export const cdnSettings = pgTable("cdn_settings", {
  domainId: text("domain_id").primaryKey().references(() => domains.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  /** origin address; empty = the first proxied record at @ or www */
  originHost: text("origin_host").notNull().default(""),
  originHostHeader: text("origin_host_header").notNull().default(""),
  originHttps: boolean("origin_https").notNull().default(false),
  forceHttps: boolean("force_https").notNull().default(true),
  hstsMaxAge: integer("hsts_max_age").notNull().default(0),
  hstsSub: boolean("hsts_sub").notNull().default(false),
  hstsPreload: boolean("hsts_preload").notNull().default(false),
  minTls: text("min_tls").notNull().default("1.2"),
  /** seconds; 0 = keep the origin's Cache-Control */
  browserTtl: integer("browser_ttl").notNull().default(0),
  /** development mode: caching off until this time */
  devUntil: ts("dev_until"),
  underAttack: boolean("under_attack").notNull().default(false),
  /** part of the cache key: bumping it purges everything */
  cacheVersion: integer("cache_version").notNull().default(1),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const cdnRules = pgTable("cdn_rules", {
  id: text("id").primaryKey(),
  domainId: text("domain_id").notNull().references(() => domains.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["cache", "redirect", "header", "auth", "access", "ratelimit"] }).notNull(),
  /** the rule (CdnRule in src/lib/domains.ts) */
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  /** basic auth only: {SSHA} htpasswd line, never sent to the browser */
  secret: text("secret").notNull().default(""),
  position: serial("position"),
  createdAt: created(),
}, (t) => [index("cdn_rule_domain_ix").on(t.domainId)]);

export const domainAlerts = pgTable("domain_alerts", {
  id: text("id").primaryKey(),
  domainId: text("domain_id").notNull().references(() => domains.id, { onDelete: "cascade" }),
  metric: text("metric", { enum: ["requests", "bandwidth", "errors", "blocked"] }).notNull(),
  threshold: real("threshold").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  lastValue: real("last_value").notNull().default(0),
  firedAt: ts("fired_at"),
  createdAt: created(),
}, (t) => [index("domain_alert_domain_ix").on(t.domainId)]);

/* ---------- Cloud server extras + billing and account extras (0023_vps_billing) ---------- */
/** additional IPv4 addresses on a VPS, billed hourly from the wallet; rdns is the PTR of that address */
export const vpsIps = pgTable("vps_ips", {
  id: text("id").primaryKey(),
  serverId: text("server_id").notNull().references(() => servers.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  ip: text("ip").notNull(),
  rdns: text("rdns").notNull().default(""),
  price: money("price").notNull(),
  createdAt: created(),
  /** removed from the VPS in Virtualizor by hand (virt sync); no longer charged */
  goneAt: ts("gone_at"),
}, (t) => [uniqueIndex("vps_ips_ip_uq").on(t.ip), index("vps_ips_server_ix").on(t.serverId), index("vps_ips_user_id_idx").on(t.userId)]);

/** extra block volumes; detached volumes keep their data (and their cost) until deleted */
export const vpsDisks = pgTable("vps_disks", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  serverId: text("server_id").references(() => servers.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  loc: text("loc").notNull(),
  sizeGb: integer("size_gb").notNull(),
  /** hypervisor disk index while attached */
  slot: integer("slot"),
  createdAt: created(),
  /** false: a disk an admin added in Virtualizor by hand (virt sync); shown, never charged */
  billed: boolean("billed").notNull().default(true),
  /** removed from the VPS in Virtualizor by hand (virt sync); no longer charged */
  goneAt: ts("gone_at"),
}, (t) => [index("vps_disks_user_ix").on(t.userId), index("vps_disks_server_ix").on(t.serverId)]);

/** automatic snapshots: daily or weekly, keeping the newest `retention` automatic ones */
export const vpsSnapSchedules = pgTable("vps_snap_schedules", {
  serverId: text("server_id").primaryKey().references(() => servers.id, { onDelete: "cascade" }),
  frequency: text("frequency", { enum: ["daily", "weekly"] }).notNull(),
  retention: integer("retention").notNull().default(3),
  /** Tehran hour of day (0-23) and, for weekly, the weekday (0 = Sunday) */
  hour: integer("hour").notNull().default(3),
  weekday: integer("weekday").notNull().default(5),
  active: boolean("active").notNull().default(true),
  nextRunAt: ts("next_run_at").notNull(),
  lastRunAt: ts("last_run_at"),
});

/** monthly traffic state per server: extra packs bought this month, auto-purchase, alert level sent */
export const vpsTraffic = pgTable("vps_traffic", {
  serverId: text("server_id").primaryKey().references(() => servers.id, { onDelete: "cascade" }),
  month: text("month").notNull(),
  extraGb: integer("extra_gb").notNull().default(0),
  packs: integer("packs").notNull().default(0),
  autoBuy: boolean("auto_buy").notNull().default(false),
  /** highest alert sent this month: 0, 80 or 100 */
  alerted: integer("alerted").notNull().default(0),
  usedGb: real("used_gb").notNull().default(0),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});
export const vpsTrafficDaily = pgTable("vps_traffic_daily", {
  id: serial("id").primaryKey(),
  serverId: text("server_id").notNull().references(() => servers.id, { onDelete: "cascade" }),
  day: text("day").notNull(), // YYYY-MM-DD (UTC)
  inMb: real("in_mb").notNull().default(0),
  outMb: real("out_mb").notNull().default(0),
}, (t) => [uniqueIndex("vps_traffic_day_uq").on(t.serverId, t.day)]);

/** cloud firewall groups: one rule set applied to many servers */
export const fwGroups = pgTable("fw_groups", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  rules: jsonb("rules").$type<{ proto: string; port: string; source: string; action: "allow" | "deny"; note: string }[]>().notNull().default([]),
  createdAt: created(),
}, (t) => [index("fw_groups_user_ix").on(t.userId)]);
export const fwGroupServers = pgTable("fw_group_servers", {
  id: serial("id").primaryKey(),
  groupId: text("group_id").notNull().references(() => fwGroups.id, { onDelete: "cascade" }),
  serverId: text("server_id").notNull().references(() => servers.id, { onDelete: "cascade" }),
}, (t) => [uniqueIndex("fw_group_server_uq").on(t.groupId, t.serverId), index("fw_group_server_ix").on(t.serverId)]);

/** project wallets: money moved out of the main wallet for one project; linked servers bill from it first */
export const subWallets = pgTable("sub_wallets", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  balance: money("balance").notNull().default(0),
  createdAt: created(),
}, (t) => [index("sub_wallets_user_ix").on(t.userId)]);
export const walletTransfers = pgTable("wallet_transfers", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** "" is the main wallet */
  fromWallet: text("from_wallet").notNull(),
  toWallet: text("to_wallet").notNull(),
  amount: money("amount").notNull(),
  note: text("note").notNull().default(""),
  createdAt: created(),
}, (t) => [index("wallet_transfers_user_ix").on(t.userId)]);
export const walletLinks = pgTable("wallet_links", {
  serverId: text("server_id").primaryKey().references(() => servers.id, { onDelete: "cascade" }),
  walletId: text("wallet_id").notNull().references(() => subWallets.id, { onDelete: "cascade" }),
}, (t) => [index("wallet_links_wallet_id_idx").on(t.walletId)]);

/** saved buyer identities for official invoices */
export const invoiceProfiles = pgTable("invoice_profiles", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  name: text("name").notNull(),
  nationalId: text("national_id").notNull(),
  economicCode: text("economic_code").notNull().default(""),
  address: text("address").notNull(),
  postalCode: text("postal_code").notNull(),
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: created(),
}, (t) => [index("invoice_profiles_user_ix").on(t.userId)]);

/** per-account billing settings and the level staff assign (SLA and support priority) */
export const accountMeta = pgTable("account_meta", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  level: text("level", { enum: ["developer", "startup", "enterprise"] }).notNull().default("developer"),
  /** fixed threshold; with lowCreditAuto the threshold is three days of the current burn */
  lowCredit: money("low_credit").notNull().default(0),
  lowCreditAuto: boolean("low_credit_auto").notNull().default(true),
  lowCreditAlertedAt: ts("low_credit_alerted_at"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** monthly spending caps: service "all" is the account-wide cap */
export const budgets = pgTable("budgets", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  service: text("service").notNull(),
  monthlyCap: money("monthly_cap").notNull(),
  alertPct: integer("alert_pct").notNull().default(80),
  /** refuse new purchases (budgetAllows) once the cap is reached */
  block: boolean("block").notNull().default(false),
  alertedMonth: text("alerted_month").notNull().default(""),
  alertedLevel: integer("alerted_level").notNull().default(0),
  createdAt: created(),
}, (t) => [uniqueIndex("budgets_user_service_uq").on(t.userId, t.service)]);

/** browser push subscriptions (Web Push) */
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  device: text("device").notNull().default(""),
  createdAt: created(),
}, (t) => [uniqueIndex("push_endpoint_uq").on(t.endpoint), index("push_user_ix").on(t.userId)]);

/** one-time 2FA recovery codes (SHA-256 only) */
export const recoveryCodes = pgTable("twofa_recovery_codes", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  usedAt: ts("used_at"),
  createdAt: created(),
}, (t) => [index("recovery_user_ix").on(t.userId)]);

/** owner-defined team roles: a level per service, enforced on top of the member's fixed base role */
export const teamRoles = pgTable("team_roles", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  perms: jsonb("perms").$type<Record<string, "none" | "view" | "deploy" | "operate" | "manage">>().notNull().default({}),
  createdAt: created(),
}, (t) => [index("team_roles_owner_ix").on(t.ownerId)]);
export const teamMemberRoles = pgTable("team_member_roles", {
  memberRowId: text("member_row_id").primaryKey().references(() => teamMembers.id, { onDelete: "cascade" }),
  roleId: text("role_id").notNull().references(() => teamRoles.id, { onDelete: "cascade" }),
}, (t) => [index("team_member_roles_role_id_idx").on(t.roleId)]);

/* ---------- AI app builder (src/server/builder) ---------- */
/** a project the customer describes in words; the AI writes its files and it deploys as a Gereh app */
export const builderProjects = pgTable("builder_projects", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  stack: text("stack", { enum: ["static", "node"] }).notNull().default("static"),
  model: text("model").notNull().default(""),
  status: text("status", { enum: ["draft", "generating", "ready", "deploying", "fixing", "live", "failed"] }).notNull().default("draft"),
  appId: text("app_id").references(() => paasApps.id, { onDelete: "set null" }),
  dbId: text("db_id").references(() => paasDbs.id, { onDelete: "set null" }),
  /** capability for the sandboxed preview route; never shown to anyone but the owner */
  previewToken: sealedText("preview_token").notNull(),
  /** SHA-256 of the token: the preview route finds the project by it */
  previewHash: text("preview_hash"),
  /** current version (0 = no files yet) and the one running on the app */
  version: integer("version").notNull().default(0),
  deployedVersion: integer("deployed_version"),
  deploymentId: text("deployment_id"),
  /** 1-based attempt of the current deploy (the auto-fix loop stops after 3) */
  deployAttempt: integer("deploy_attempt").notNull().default(0),
  deployError: text("deploy_error").notNull().default(""),
  /** maintenance agent: apply its patches and redeploy without asking, within a monthly AI cost cap */
  autoMaintain: boolean("auto_maintain").notNull().default(false),
  /** a second AI pass reviews new projects for quality and security (0032_builder_skills) */
  selfReview: boolean("self_review").notNull().default(true),
  /** the language of the generated site: the owner's choice ("auto" or a BCP-47 tag), and the one the
      last run resolved (an explicit request > the choice > the project's language > the prompt's) */
  languageSetting: text("language_setting").notNull().default("auto"),
  siteLanguage: text("site_language").notNull().default(""),
  siteDir: text("site_dir", { enum: ["rtl", "ltr", ""] }).notNull().default(""),
  maintainCap: money("maintain_cap").notNull().default(300_000),
  maintainSpent: money("maintain_spent").notNull().default(0),
  maintainMonth: text("maintain_month").notNull().default(""),
  /** when the agent looks: continuous (reads the logs every scanEvery minutes), incident (crash, OOM,
      failed health check or a burst of errors in the logs) or manual (only when the owner asks) */
  maintainMode: text("maintain_mode", { enum: ["continuous", "incident", "manual"] }).notNull().default("incident"),
  scanEvery: integer("scan_every").notNull().default(15),
  scannedAt: ts("scanned_at"),
  /** last error line already reported, so one burst of errors starts one diagnosis */
  logSig: text("log_sig").notNull().default(""),
  checkedAt: ts("checked_at"),
  /** AI cost of the project so far (Toman) */
  spent: money("spent").notNull().default(0),
  createdAt: created(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("builder_project_user_ix").on(t.userId), uniqueIndex("builder_preview_token_uq").on(t.previewToken), uniqueIndex("builder_preview_hash_uq").on(t.previewHash), index("builder_project_app_ix").on(t.appId), index("builder_projects_db_id_idx").on(t.dbId)]);

/** every version of a project's files (a full snapshot: path → content), one per AI run or manual edit */
export const builderVersions = pgTable("builder_versions", {
  projectId: text("project_id").notNull().references(() => builderProjects.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  files: jsonb("files").$type<Record<string, string>>().notNull(),
  message: text("message").notNull().default(""),
  runId: text("run_id"),
  createdAt: created(),
}, (t) => [uniqueIndex("builder_version_uq").on(t.projectId, t.version)]);

export const builderMessages = pgTable("builder_messages", {
  id: serial("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => builderProjects.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["user", "assistant"] }).notNull(),
  content: text("content").notNull(),
  runId: text("run_id"),
  createdAt: created(),
}, (t) => [index("builder_message_project_ix").on(t.projectId, t.id)]);

/** one agent step: generate, edit, fix (failed deploy) or maintain (incident on the running app) */
export const builderRuns = pgTable("builder_runs", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => builderProjects.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["generate", "edit", "fix", "maintain"] }).notNull(),
  status: text("status", { enum: ["running", "succeeded", "failed", "cancelled"] }).notNull().default("running"),
  model: text("model").notNull().default(""),
  prompt: text("prompt").notNull().default(""),
  inTokens: integer("in_tokens").notNull().default(0),
  outTokens: integer("out_tokens").notNull().default(0),
  cost: money("cost").notNull().default(0),
  log: text("log").notNull().default(""),
  /** the agent's explanation for the customer (Persian) */
  summary: text("summary").notNull().default(""),
  diff: jsonb("diff").$type<{ added: string[]; changed: string[]; deleted: string[] }>().notNull().default({ added: [], changed: [], deleted: [] }),
  version: integer("version"),
  attempt: integer("attempt").notNull().default(0),
  /** maintain: what was seen (crash, oom, health_failed, manual) and the proposed patch until applied */
  incident: text("incident").notNull().default(""),
  patch: jsonb("patch").$type<Record<string, string | null>>(),
  applied: boolean("applied").notNull().default(false),
  /** skills given to the agent (0032_builder_skills), the quality report of the result and the AI cost
      of its self-review pass (already included in cost) */
  skills: jsonb("skills").$type<string[]>().notNull().default([]),
  quality: jsonb("quality").$type<QualityReport>(),
  reviewCost: money("review_cost").notNull().default(0),
  createdAt: created(),
  finishedAt: ts("finished_at"),
}, (t) => [index("builder_run_project_ix").on(t.projectId, t.createdAt), index("builder_runs_user_id_idx").on(t.userId)]);

/* ---------- Virtualizor sync: the hypervisor is the source of truth for every VPS (0028_virt_sync) ---------- */
/** what the last sync saw for a VPS, and the monthly traffic limit the site itself last pushed */
export const vpsSync = pgTable("vps_sync", {
  serverId: text("server_id").primaryKey().references(() => servers.id, { onDelete: "cascade" }),
  syncedAt: ts("synced_at"),
  /** ok | missing (deleted in Virtualizor) */
  state: text("state").notNull().default("ok"),
  missingSince: ts("missing_since"),
  node: text("node").notNull().default(""),
  nodeId: integer("node_id").notNull().default(0),
  osid: integer("osid").notNull().default(0),
  plid: integer("plid").notNull().default(0),
  ramMb: integer("ram_mb").notNull().default(0),
  /** KB/s, 0 = unlimited */
  netSpeed: integer("net_speed").notNull().default(0),
  suspendReason: text("suspend_reason").notNull().default(""),
  /** GB/month as Virtualizor has it (0 = unlimited) and as the site last set it (null = never) */
  bwLimit: integer("bw_limit").notNull().default(0),
  bwPushed: integer("bw_pushed"),
  bwUsed: real("bw_used").notNull().default(0),
  ipv4: jsonb("ipv4").$type<string[]>().notNull().default([]),
  ipv6: jsonb("ipv6").$type<string[]>().notNull().default([]),
  disks: jsonb("disks").$type<{ slot: number; sizeGb: number; primary: boolean }[]>().notNull().default([]),
  lastError: text("last_error").notNull().default(""),
});
/** every change the sync found, once (shown to staff; the customer sees a server task line) */
export const vpsSyncLog = pgTable("vps_sync_log", {
  id: serial("id").primaryKey(),
  serverId: text("server_id").notNull().references(() => servers.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  field: text("field").notNull(),
  before: text("before").notNull().default(""),
  after: text("after").notNull().default(""),
  text: text("text").notNull(),
  createdAt: created(),
}, (t) => [index("vps_sync_log_server_ix").on(t.serverId, t.createdAt), index("vps_sync_log_user_ix").on(t.userId, t.createdAt)]);

/* ---------- VPS panel: confirmed power actions, disk layouts, usage history (0029_vps_panel) ---------- */
/** a power action sent to Virtualizor and not yet confirmed by a live status read; while it exists the panel shows
    the transition and no poll may overwrite the server's power state */
export const vpsPower = pgTable("vps_power", {
  serverId: text("server_id").primaryKey().references(() => servers.id, { onDelete: "cascade" }),
  /** start | stop | restart | poweroff */
  action: text("action").notNull(),
  /** the state that confirms it: running | stopped */
  target: text("target").notNull(),
  checks: integer("checks").notNull().default(0),
  requestedAt: ts("requested_at").notNull().defaultNow(),
});
/** the disk GB a server's plan covers, split by the customer into disks (primary + unbilled vps_disks rows) */
export const vpsLayouts = pgTable("vps_layouts", {
  serverId: text("server_id").primaryKey().references(() => servers.id, { onDelete: "cascade" }),
  allowanceGb: integer("allowance_gb").notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});
/** hourly averages of usage_samples for the 7- and 30-day charts (kept 400 days) */
export const usageHourly = pgTable("usage_hourly", {
  id: serial("id").primaryKey(),
  serverId: text("server_id").notNull().references(() => servers.id, { onDelete: "cascade" }),
  hour: ts("hour").notNull(),
  cpu: real("cpu").notNull().default(0), ram: real("ram").notNull().default(0), disk: real("disk").notNull().default(0),
  netIn: real("net_in").notNull().default(0), netOut: real("net_out").notNull().default(0),
  ioRead: real("io_read").notNull().default(0), ioWrite: real("io_write").notNull().default(0),
  n: integer("n").notNull().default(0),
}, (t) => [uniqueIndex("usage_hourly_uq").on(t.serverId, t.hour)]);

/* ---------- VPS disk layout by recreating the VPS (0030_vps_relayout) ---------- */
/** a layout that shrinks or removes a disk: Virtualizor cannot shrink through Edit VPS, so the worker (virt.relayout)
    creates a new VPS on the same node and deletes the old one. One row per server while it runs; each step is stored
    so a retried job continues where it stopped and never creates twice. */
export const vpsRelayout = pgTable("vps_relayout", {
  serverId: text("server_id").primaryKey().references(() => servers.id, { onDelete: "cascade" }),
  /** GB per disk, primary first */
  sizes: jsonb("sizes").$type<number[]>().notNull(),
  /** the layout before, e.g. "160" or "60+100" */
  before: text("before").notNull(),
  allowanceGb: integer("allowance_gb").notNull(),
  osid: integer("osid").notNull(), os: text("os").notNull(),
  /** the new VPS's root password (sealed) */
  passEnc: text("pass_enc").notNull(),
  /** read | create | build | delete | ip | finish | failed */
  step: text("step").notNull().default("read"),
  /** A: the new VPS next to the old one, then the addresses move; B: the old VPS goes first and its addresses are reused */
  plan: text("plan").notNull().default("A"),
  prevStatus: text("prev_status").notNull(),
  /** the old VPS as Virtualizor described it before anything changed */
  old: jsonb("old").$type<{ vpsid: number; uid: number; plid: number; cores: number; ramMb: number; bwLimit: number; node: number; ipv4: string[]; ipv6: string[]; storage: string; disks: number[] }>(),
  newVpsid: integer("new_vpsid"),
  newIp: text("new_ip").notNull().default(""), newIpv6: text("new_ipv6").notNull().default(""),
  vnc: jsonb("vnc").$type<{ host: string; port: number; password: string }>(),
  /** the old addresses are on the new VPS */
  ipKept: boolean("ip_kept").notNull().default(false),
  checks: integer("checks").notNull().default(0),
  errors: integer("errors").notNull().default(0),
  lastError: text("last_error").notNull().default(""),
  /** who asked: «مشتری» or «پشتیبانی» */
  by: text("by").notNull().default(""),
  requestedAt: ts("requested_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/* ---------- one-time root/rescue password display (0031_server_credentials) ---------- */
/** a password the site generated or set on a cloud server, shown once in the panel besides the email. Sealed
    (../secrets.ts); the ciphertext is cleared when the owner presses «ذخیره کردم» or after expiresAt. One row per
    server and kind: a newer password replaces the pending one. */
export const serverCredentials = pgTable("server_credentials", {
  id: serial("id").primaryKey(),
  serverId: text("server_id").notNull().references(() => servers.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** root | rescue */
  kind: text("kind").notNull(),
  username: text("username").notNull().default("root"),
  passEnc: text("pass_enc"),
  createdAt: created(),
  expiresAt: ts("expires_at").notNull(),
  revealedAt: ts("revealed_at"),
  acknowledgedAt: ts("acknowledged_at"),
}, (t) => [uniqueIndex("server_credentials_uq").on(t.serverId, t.kind), index("server_credentials_user_idx").on(t.userId)]);

/* ---------- Gereh Apps outbound proxy (0033_paas_egress) ---------- */
/** an app's outbound HTTP(S)/SOCKS5 proxy: its own URL (sealed, ../secrets.ts) or the platform's shared one
    (kv "paas_egress" or PAAS_EGRESS_PROXY); injected as HTTP(S)_PROXY, ALL_PROXY and NO_PROXY on the next deploy */
export const paasEgress = pgTable("paas_egress", {
  appId: text("app_id").primaryKey().references(() => paasApps.id, { onDelete: "cascade" }),
  /** off | custom | platform */
  mode: text("mode", { enum: ["off", "custom", "platform"] }).notNull().default("off"),
  proxyEnc: text("proxy_enc").notNull().default(""),
  /** NO_PROXY entries beside the cluster-internal defaults */
  noProxy: jsonb("no_proxy").$type<string[]>().notNull().default([]),
  /** further env names that receive the proxy URL (e.g. TELEGRAM_PROXY) */
  extraKeys: jsonb("extra_keys").$type<string[]>().notNull().default([]),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/* ---------- «دستیار گره»: the account assistant (0034_assistant) ---------- */
/** a conversation with the assistant, kept per person (a team member or staff member has their own) and per
    account the tools act on */
export const assistantThreads = pgTable("assistant_threads", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull().default(""),
  /** what fell out of the context window, in a few lines (built without a model call) */
  summary: text("summary").notNull().default(""),
  spent: money("spent").notNull().default(0),
  createdAt: created(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  /** customer: the panel assistant over the account; staff: the operator console in /admin (0036_assistant_staff) */
  mode: text("mode", { enum: ["customer", "staff"] }).notNull().default("customer"),
}, (t) => [index("assistant_threads_user_ix").on(t.userId, t.accountId, t.mode), index("assistant_threads_account_id_idx").on(t.accountId)]);

export const assistantMessages = pgTable("assistant_messages", {
  id: serial("id").primaryKey(),
  threadId: text("thread_id").notNull().references(() => assistantThreads.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["user", "assistant", "tool"] }).notNull(),
  content: text("content").notNull().default(""),
  /** assistant turns: the tool calls the model asked for (OpenAI shape) */
  toolCalls: jsonb("tool_calls").$type<{ id: string; type: "function"; function: { name: string; arguments: string } }[]>(),
  /** tool turns: the call this answers */
  toolCallId: text("tool_call_id"),
  toolName: text("tool_name"),
  /** what the panel shows: tool label and summary, the confirmation card, the page context */
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  inTokens: integer("in_tokens").notNull().default(0),
  outTokens: integer("out_tokens").notNull().default(0),
  cost: money("cost").notNull().default(0),
  createdAt: created(),
}, (t) => [index("assistant_messages_thread_ix").on(t.threadId, t.id)]);

/** a sensitive action the model proposed; it runs only when the person confirms it with the one-time token,
    which is bound to the person, the account, the exact arguments and a short expiry */
export const assistantActions = pgTable("assistant_actions", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull(),
  threadId: text("thread_id").notNull().references(() => assistantThreads.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  toolCallId: text("tool_call_id").notNull(),
  tool: text("tool").notNull(),
  args: jsonb("args").$type<Record<string, unknown>>().notNull(),
  argsHash: text("args_hash").notNull(),
  summary: text("summary").notNull().default(""),
  /** Toman from the real pricing; null when the action itself costs nothing */
  cost: money("cost"),
  status: text("status", { enum: ["pending", "done", "failed", "cancelled"] }).notNull().default("pending"),
  result: text("result").notNull().default(""),
  expiresAt: ts("expires_at").notNull(),
  decidedAt: ts("decided_at"),
  createdAt: created(),
}, (t) => [uniqueIndex("assistant_actions_token_uq").on(t.tokenHash), index("assistant_actions_thread_ix").on(t.threadId), index("assistant_actions_account_id_idx").on(t.accountId), index("assistant_actions_user_id_idx").on(t.userId)]);

/* ---------- AI error explainer «توضیح بده و درستش کن» (0035_ai_explain) ---------- */
/** one explanation of a customer-visible error, cached by (user, resource, error) for an hour. `actions` are the
    fixes the server offered and the model chose, with their RPC arguments derived on the server (never the model's). */
export const aiExplanations = pgTable("ai_explanations", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** paas | vps | dbaas | rpc */
  kind: text("kind").notNull(),
  resourceId: text("resource_id").notNull(),
  errorRef: text("error_ref").notNull().default(""),
  /** sha256 of kind, resource and the normalized error text */
  errorHash: text("error_hash").notNull(),
  summary: text("summary").notNull().default(""),
  cause: text("cause").notNull().default(""),
  steps: jsonb("steps").$type<string[]>().notNull().default([]),
  actions: jsonb("actions").$type<{ id: string; label: string; rpc: string; costly: boolean; price?: number; priceNote?: string; input?: { label: string; placeholder?: string; secret?: boolean }; calls: [string, unknown[]][] }[]>().notNull().default([]),
  applied: jsonb("applied").$type<string[]>().notNull().default([]),
  charged: money("charged").notNull().default(0),
  requestId: text("request_id"),
  simulated: boolean("simulated").notNull().default(false),
  createdAt: created(),
}, (t) => [index("ai_explanations_lookup_ix").on(t.userId, t.errorHash, t.createdAt)]);

/* ---------- «پشتیبانی AI», the AI first responder (0037_support_ai) ---------- */
/** one AI run on a ticket or a live chat: the model's (or the simulator's) classification, the customer reply and the
    staff-only note. `draft` waits for staff (send / edit and send / reject); `auto` was posted to the customer. */
export const supportAiRuns = pgTable("support_ai_runs", {
  id: text("id").primaryKey(),
  ticketId: text("ticket_id").references(() => tickets.id, { onDelete: "cascade" }),
  chatId: text("chat_id").references(() => chats.id, { onDelete: "cascade" }),
  /** the customer message this run answers (ticket_messages.id or chat_messages.id) */
  messageId: integer("message_id").notNull().default(0),
  status: text("status", { enum: ["draft", "auto", "sent", "rejected", "superseded", "skipped", "error"] }).notNull(),
  category: text("category").notNull().default(""),
  confidence: real("confidence").notNull().default(0),
  needsHuman: boolean("needs_human").notNull().default(true),
  reason: text("reason").notNull().default(""),
  /** why it was not posted automatically (staff only) */
  escalation: text("escalation").notNull().default(""),
  reply: text("reply").notNull().default(""),
  internalNote: text("internal_note").notNull().default(""),
  suggestedActions: jsonb("suggested_actions").$type<string[]>().notNull().default([]),
  model: text("model").notNull().default(""),
  cost: money("cost").notNull().default(0),
  simulated: boolean("simulated").notNull().default(false),
  /** the ticket or chat message the reply became */
  postedId: integer("posted_id"),
  decidedBy: text("decided_by").notNull().default(""),
  edited: boolean("edited").notNull().default(false),
  decidedAt: ts("decided_at"),
  createdAt: created(),
}, (t) => [index("support_ai_runs_ticket_ix").on(t.ticketId, t.createdAt), index("support_ai_runs_chat_ix").on(t.chatId, t.createdAt), index("support_ai_runs_created_ix").on(t.createdAt)]);

/** per ticket or chat (exactly one of the two): AI turns, the customer's «با پشتیبان انسانی» escalation and «مشکلم حل شد»
    resolution, and whether the first response (for SLA) was an AI auto reply */
export const supportAiThreads = pgTable("support_ai_threads", {
  key: text("key").primaryKey(), // "t:<ticket id>" or "c:<chat id>"
  ticketId: text("ticket_id").references(() => tickets.id, { onDelete: "cascade" }),
  chatId: text("chat_id").references(() => chats.id, { onDelete: "cascade" }),
  turns: integer("turns").notNull().default(0),
  autoReplies: integer("auto_replies").notNull().default(0),
  escalated: boolean("escalated").notNull().default(false),
  escalatedAt: ts("escalated_at"),
  resolvedAt: ts("resolved_at"),
  firstResponseAi: boolean("first_response_ai").notNull().default(false),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("support_ai_threads_ticket_ix").on(t.ticketId), index("support_ai_threads_chat_id_idx").on(t.chatId)]);

/** AI the platform pays for itself (never a customer's wallet): one row per metered request, by purpose */
export const platformAiUsage = pgTable("platform_ai_usage", {
  id: text("id").primaryKey(),
  /** e.g. "support" */
  purpose: text("purpose").notNull(),
  /** what it was for, e.g. a ticket id */
  ref: text("ref").notNull().default(""),
  model: text("model").notNull(),
  status: text("status", { enum: ["success", "error", "cancelled"] }).notNull(),
  inTokens: integer("in_tokens").notNull().default(0),
  outTokens: integer("out_tokens").notNull().default(0),
  estimated: boolean("estimated").notNull().default(false),
  cost: money("cost").notNull().default(0),
  error: text("error").notNull().default(""),
  createdAt: created(),
  sentTokens: integer("sent_tokens").notNull().default(0),
  cachedTokens: integer("cached_tokens").notNull().default(0),
}, (t) => [index("platform_ai_usage_ix").on(t.purpose, t.createdAt)]);

/* ---------- «مشاور هزینه», the cost and right-sizing advisor (0038_advisor) ---------- */
/** one recommendation per account and resource (key = "<rule>:<resource id>"), computed by src/server/advisor from usage
    and the real pricing functions. open → applied (through «اعمال») or ignored (hidden until ignored_until); a finding
    the engine no longer produces becomes expired. `action` holds the server-derived calls and is never sent to a client. */
export const advisorFindings = pgTable("advisor_findings", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  rule: text("rule").notNull(),
  resourceKind: text("resource_kind").notNull().default(""),
  resourceId: text("resource_id").notNull().default(""),
  resourceName: text("resource_name").notNull().default(""),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  /** Toman per month saved, or added, by following the recommendation; one_time: charged once now (packs, proration) */
  saving: money("saving").notNull().default(0),
  extraCost: money("extra_cost").notNull().default(0),
  oneTime: money("one_time").notNull().default(0),
  confidence: real("confidence").notNull().default(0),
  risk: text("risk", { enum: ["low", "medium", "high"] }).notNull().default("low"),
  action: jsonb("action").$type<Record<string, unknown> | null>(),
  status: text("status", { enum: ["open", "applied", "ignored", "expired"] }).notNull().default("open"),
  ignoredUntil: ts("ignored_until"),
  notifiedAt: ts("notified_at"),
  appliedAt: ts("applied_at"),
  createdAt: created(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("advisor_findings_key_uq").on(t.userId, t.key), index("advisor_findings_status_ix").on(t.status, t.userId)]);

/** per account: the last computation (run-rate, runway, resources without enough data), the AI summary and the mute */
export const advisorState = pgTable("advisor_state", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  runRate: money("run_rate").notNull().default(0),
  parts: jsonb("parts").$type<{ label: string; amount: number }[]>().notNull().default([]),
  balance: money("balance").notNull().default(0),
  burn: money("burn").notNull().default(0),
  runwayDays: real("runway_days"),
  insufficient: jsonb("insufficient").$type<{ kind: string; id: string; name: string; days: number; reason: string }[]>().notNull().default([]),
  summary: text("summary").notNull().default(""),
  summaryHash: text("summary_hash").notNull().default(""),
  summarySimulated: boolean("summary_simulated").notNull().default(true),
  summaryAt: ts("summary_at"),
  /** no weekly notification or email digest */
  muted: boolean("muted").notNull().default(false),
  computedAt: ts("computed_at"),
  digestAt: ts("digest_at"),
});

/* ---------- «پایش هوشمند», smart monitoring and anomaly/security detection (0039_monitor) ---------- */
/** one incident per resource and detector while it lasts (open or muted); monitor.scan updates it, resolves it after
    clean scans, and the customer may mute it or mark it «هشدار اشتباه بود» (false_positive). `notified_severity` is the
    highest severity already sent, so only an escalation notifies again. `abuse`: the platform's IPs are at risk and
    staff are alerted too. */
export const monitorIncidents = pgTable("monitor_incidents", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  resourceKind: text("resource_kind", { enum: ["server", "app"] }).notNull(),
  resourceId: text("resource_id").notNull(),
  resourceName: text("resource_name").notNull().default(""),
  detector: text("detector").notNull(),
  severity: text("severity", { enum: ["info", "warn", "critical"] }).notNull(),
  confidence: real("confidence").notNull().default(0),
  status: text("status", { enum: ["open", "resolved", "muted", "false_positive"] }).notNull().default("open"),
  title: text("title").notNull(),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  explanation: text("explanation").notNull().default(""),
  explanationAi: boolean("explanation_ai").notNull().default(false),
  abuse: boolean("abuse").notNull().default(false),
  cleanCount: integer("clean_count").notNull().default(0),
  notifiedSeverity: text("notified_severity").notNull().default(""),
  notifiedAt: ts("notified_at"),
  staffNotifiedAt: ts("staff_notified_at"),
  mutedUntil: ts("muted_until"),
  feedback: text("feedback").notNull().default(""),
  feedbackAt: ts("feedback_at"),
  /** one-click actions taken on it: [{ action, label, by, at }] */
  taken: jsonb("taken").$type<{ action: string; label: string; by: string; at: string }[]>().notNull().default([]),
  startedAt: ts("started_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  resolvedAt: ts("resolved_at"),
}, (t) => [
  uniqueIndex("monitor_incidents_live_uq").on(t.resourceKind, t.resourceId, t.detector).where(sql`${t.status} in ('open','muted')`),
  index("monitor_incidents_user_ix").on(t.userId, t.status),
  index("monitor_incidents_status_ix").on(t.status, t.severity),
]);

/** per account (resource_kind = '') the severity threshold per channel; per resource its sensitivity and mute */
export const monitorSettings = pgTable("monitor_settings", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  resourceKind: text("resource_kind").notNull().default(""),
  resourceId: text("resource_id").notNull().default(""),
  sensitivity: text("sensitivity", { enum: ["low", "normal", "high"] }).notNull().default("normal"),
  mutedUntil: ts("muted_until"),
  prefs: jsonb("prefs").$type<Record<string, string>>().notNull().default({}),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("monitor_settings_uq").on(t.userId, t.resourceKind, t.resourceId)]);

/** the scanner's state per resource ("server:srv-…", "app:app-…"): the last sample seen (resources with nothing new
    are skipped), the cached hour-of-week baseline, the last hourly trend pass, the last power state and when the
    miner process check last ran */
export const monitorScan = pgTable("monitor_scan", {
  key: text("key").primaryKey(),
  lastSampleAt: ts("last_sample_at"),
  baseline: jsonb("baseline").$type<Record<string, unknown> | null>(),
  baselineAt: ts("baseline_at"),
  trendAt: ts("trend_at"),
  lastStatus: text("last_status").notNull().default(""),
  downSince: ts("down_since"),
  procAt: ts("proc_at"),
  scannedAt: ts("scanned_at"),
});

/* ---------- «دستیار گره» in Telegram and Bale (0040_assistant_bots) ---------- */
/** a private Telegram/Bale chat linked to a person (in their own or a team account) through a one-time /start code.
    The assistant runs there as that person; `credMark` is a hash of their password hash at link time, so changing
    the password (or suspension, or leaving the team) revokes the link. The owner's link also feeds notifications
    through its notify_channels row. */
export const assistantBotChats = pgTable("assistant_bot_chats", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["telegram", "bale"] }).notNull(),
  chatId: text("chat_id").notNull(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  label: text("label").notNull().default(""),
  threadId: text("thread_id").references(() => assistantThreads.id, { onDelete: "set null" }),
  /** staff in their own account who switched the chat to «حالت مدیریت»: site alerts, replies, the staff assistant (src/server/bots/staff.ts) */
  staffMode: boolean("staff_mode").notNull().default(false),
  notifyChannelId: text("notify_channel_id").references(() => notifyChannels.id, { onDelete: "set null" }),
  credMark: text("cred_mark").notNull().default(""),
  lastAt: ts("last_at"),
  createdAt: created(),
}, (t) => [uniqueIndex("assistant_bot_chats_chat_uq").on(t.kind, t.chatId), index("assistant_bot_chats_user_ix").on(t.userId, t.accountId), index("assistant_bot_chats_account_id_idx").on(t.accountId), index("assistant_bot_chats_notify_channel_id_idx").on(t.notifyChannelId), index("assistant_bot_chats_thread_id_idx").on(t.threadId)]);

/** an inline «تأیید / لغو» button: the short opaque id in callback_data maps to the sealed one-time confirm token,
    bound to the chat, the person and the account; single use and expiring with the proposal */
export const assistantBotButtons = pgTable("assistant_bot_buttons", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["telegram", "bale"] }).notNull(),
  chatId: text("chat_id").notNull(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  actionId: text("action_id").notNull().references(() => assistantActions.id, { onDelete: "cascade" }),
  tokenEnc: text("token_enc").notNull(),
  messageId: text("message_id").notNull().default(""),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdAt: created(),
}, (t) => [index("assistant_bot_buttons_action_ix").on(t.actionId), index("assistant_bot_buttons_account_id_idx").on(t.accountId), index("assistant_bot_buttons_user_id_idx").on(t.userId)]);

/* ---------- «پرسش از دیتابیس» (natural-language database queries) ---------- */
/** questions and queries per database, with saved ones; never any result rows */
export const dbqHistory = pgTable("dbq_history", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  dbId: text("db_id").notNull().references(() => paasDbs.id, { onDelete: "cascade" }),
  database: text("database").notNull(),
  question: text("question").notNull().default(""),
  query: text("query").notNull(),
  explanation: text("explanation").notNull().default(""),
  chart: jsonb("chart").$type<{ type: "bar" | "line" | "pie" | "table"; x: string; y: string }>().notNull().default({ type: "table", x: "", y: "" }),
  source: text("source", { enum: ["panel", "assistant"] }).notNull().default("panel"),
  saved: boolean("saved").notNull().default(false),
  title: text("title").notNull().default(""),
  /** the person changed the generated query */
  edited: boolean("edited").notNull().default(false),
  simulated: boolean("simulated").notNull().default(false),
  charged: integer("charged").notNull().default(0),
  runs: integer("runs").notNull().default(0),
  lastRowCount: integer("last_row_count"),
  lastRunAt: ts("last_run_at"),
  createdAt: created(),
}, (t) => [index("dbq_history_db_ix").on(t.dbId, t.createdAt), index("dbq_history_user_ix").on(t.userId)]);

/** every executed (or refused) query: a hash of its text, who, where, how many rows and how long; never the rows */
export const dbqAudit = pgTable("dbq_audit", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  userId: text("user_id").notNull(),
  /** the person who ran it (a team member, or staff viewing the account) */
  actorId: text("actor_id").notNull(),
  dbId: text("db_id").notNull(),
  database: text("database").notNull(),
  engine: text("engine").notNull(),
  queryHash: text("query_hash").notNull(),
  source: text("source", { enum: ["panel", "assistant", "analysis"] }).notNull(),
  status: text("status", { enum: ["ok", "error", "rejected"] }).notNull(),
  rowCount: integer("row_count").notNull().default(0),
  durationMs: integer("duration_ms").notNull().default(0),
  impersonated: boolean("impersonated").notNull().default(false),
  error: text("error").notNull().default(""),
  createdAt: created(),
}, (t) => [index("dbq_audit_db_ix").on(t.dbId, t.createdAt), index("dbq_audit_user_ix").on(t.userId, t.createdAt)]);

/** per database: may sample values go to the model («نمونه داده برای دقت بیشتر», off by default) */
export const dbqSettings = pgTable("dbq_settings", {
  dbId: text("db_id").primaryKey().references(() => paasDbs.id, { onDelete: "cascade" }),
  samples: boolean("samples").notNull().default(false),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/* ---------- real data only: platform health checks for /status (0042_status_checks) ---------- */
/** one row per component per check run (every 5 minutes): uptime on /status is ok / all of these, never assumed */
export const statusChecks = pgTable("status_checks", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  component: text("component").notNull(),
  ok: boolean("ok").notNull(),
  detail: text("detail").notNull().default(""),
  createdAt: created(),
}, (t) => [index("status_checks_ix").on(t.component, t.createdAt)]);

/* ---------- «بهینه‌ساز توکن», the token optimizer (0043_ai_optimizer) ---------- */
/** one row per metered chat request that went through the optimizer. No message content: counts, costs and hashes only. */
export const aiOptEvents = pgTable("ai_opt_events", {
  id: text("id").primaryKey(), // the request id (ai_usage / platform_ai_usage)
  feature: text("feature").notNull(),
  model: text("model").notNull(),
  /** API surface or "panel" */
  format: text("format").notNull().default(""),
  policy: text("policy").notNull().default(""),
  status: text("status").notNull().default("success"),
  changed: boolean("changed").notNull().default(false),
  /** estimated input tokens of the original and the optimized request (same heuristic) */
  origEst: integer("orig_est").notNull().default(0),
  optEst: integer("opt_est").notNull().default(0),
  /** input tokens the customer was billed for (the original request's size) */
  billedIn: integer("billed_in").notNull().default(0),
  /** what the upstream reported: prompt tokens actually sent, cache reads and writes, output */
  actualIn: integer("actual_in").notNull().default(0),
  cachedTokens: integer("cached_tokens").notNull().default(0),
  cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
  outTokens: integer("out_tokens").notNull().default(0),
  usageReported: boolean("usage_reported").notNull().default(false),
  /** Toman: the customer's charge, Gereh's actual upstream cost and what the unoptimized request would have cost */
  charged: money("charged").notNull().default(0),
  actualCost: real("actual_cost").notNull().default(0),
  unoptCost: real("unopt_cost").notNull().default(0),
  /** reported (provider's usage.cost × USD rate) | model (ai_models.cost_in/out) | sale-proxy (sale prices: ratios only, no margin) */
  costSource: text("cost_source").notNull().default("sale-proxy"),
  /** the provider's own figure (OpenRouter usage.cost, USD) × 1e6 */
  upstreamUsdMicros: bigint("upstream_usd_micros", { mode: "number" }).notNull().default(0),
  latencyMs: real("latency_ms").notNull().default(0),
  validatorFailures: integer("validator_failures").notNull().default(0),
  fallback: text("fallback").notNull().default(""),
  overBudget: boolean("over_budget").notNull().default(false),
  cacheFamily: text("cache_family").notNull().default(""),
  cacheBreakpoints: integer("cache_breakpoints").notNull().default(0),
  cacheSkipped: text("cache_skipped").notNull().default(""),
  cacheHit: boolean("cache_hit").notNull().default(false),
  prefixHash: text("prefix_hash").notNull().default(""),
  translated: integer("translated").notNull().default(0),
  langMismatch: boolean("lang_mismatch").notNull().default(false),
  steps: jsonb("steps").$type<Record<string, number>>().notNull().default({}),
  createdAt: created(),
}, (t) => [index("ai_opt_events_ix").on(t.createdAt), index("ai_opt_events_feature_ix").on(t.feature, t.createdAt)]);

/** per-model estimator calibration: actual prompt tokens / heuristic estimate, an EMA over real requests */
export const aiOptCalibration = pgTable("ai_opt_calibration", {
  model: text("model").primaryKey(),
  factor: real("factor").notNull().default(1),
  samples: integer("samples").notNull().default(0),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** admin-triggered live benchmark runs (original vs optimized, same model and parameters, within a USD budget) */
export const aiOptBenchmarks = pgTable("ai_opt_benchmarks", {
  id: text("id").primaryKey(),
  byUser: text("by_user").notNull().default(""),
  model: text("model").notNull(),
  status: text("status", { enum: ["running", "done", "budget", "failed"] }).notNull().default("running"),
  budgetUsd: real("budget_usd").notNull().default(5),
  spentUsd: real("spent_usd").notNull().default(0),
  report: jsonb("report").$type<Record<string, unknown>>().notNull().default({}),
  error: text("error").notNull().default(""),
  createdAt: created(),
  finishedAt: ts("finished_at"),
});

/* ---------- «پایش پیشرفته», paid ongoing watch of a running service (0045_watch) ---------- */
/** one row per watched resource (kept when it ends, so a second trial is never given) */
export const watchPlans = pgTable("watch_plans", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  resourceKind: text("resource_kind", { enum: ["server", "app"] }).notNull(),
  resourceId: text("resource_id").notNull(),
  mode: text("mode", { enum: ["every3h", "continuous"] }).notNull(),
  status: text("status", { enum: ["trial", "active", "expired", "cancelled"] }).notNull(),
  /** renew at paidUntil (after a trial: start paying); off = ends then */
  renew: boolean("renew").notNull().default(true),
  /** a downgrade waits for the renewal */
  nextMode: text("next_mode", { enum: ["every3h", "continuous"] }),
  /** the monthly price last charged (Toman) */
  price: money("price").notNull().default(0),
  paidUntil: ts("paid_until"),
  trialEnds: ts("trial_ends"),
  trialNoticeAt: ts("trial_notice_at"),
  /** apply بافت maintenance patches by themselves */
  autoFix: boolean("auto_fix").notNull().default(false),
  /** the address the ping checks every minute ("" = none; apps default to their own address) */
  uptimeUrl: text("uptime_url").notNull().default(""),
  lastCheckAt: ts("last_check_at"),
  lastDailyAt: ts("last_daily_at"),
  lastWeeklyAt: ts("last_weekly_at"),
  /** what the last anomaly read covered: the newest error line's hash, event id and incident time */
  lastSig: text("last_sig").notNull().default(""),
  lastEventId: integer("last_event_id").notNull().default(0),
  pingFails: integer("ping_fails").notNull().default(0),
  downSince: ts("down_since"),
  createdAt: created(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("watch_plan_res_uq").on(t.resourceKind, t.resourceId), index("watch_plan_user_ix").on(t.userId), index("watch_plan_status_ix").on(t.status)]);

/** every AI check, with Gereh's token cost and what the customer was charged for it (on-demand only) */
export const watchChecks = pgTable("watch_checks", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  resourceKind: text("resource_kind", { enum: ["server", "app"] }).notNull(),
  resourceId: text("resource_id").notNull(),
  planId: text("plan_id"),
  trigger: text("trigger", { enum: ["manual", "schedule", "anomaly", "daily"] }).notNull(),
  status: text("status", { enum: ["healthy", "warn", "critical", "failed"] }).notNull(),
  summary: text("summary").notNull().default(""),
  /** Toman: Gereh's token cost (model cost price) and the customer's charge */
  cost: real("cost").notNull().default(0),
  charged: money("charged").notNull().default(0),
  createdAt: created(),
}, (t) => [index("watch_checks_res_ix").on(t.resourceKind, t.resourceId, t.createdAt), index("watch_checks_at_ix").on(t.createdAt), index("watch_checks_user_id_idx").on(t.userId)]);

/** the uptime ping, one row per plan per minute (kept 35 days) */
export const watchPings = pgTable("watch_pings", {
  id: serial("id").primaryKey(),
  planId: text("plan_id").notNull().references(() => watchPlans.id, { onDelete: "cascade" }),
  ok: boolean("ok").notNull(),
  ms: integer("ms").notNull().default(0),
  code: integer("code").notNull().default(0),
  at: ts("at").notNull().defaultNow(),
}, (t) => [index("watch_pings_plan_ix").on(t.planId, t.at)]);

/* ---------- campaigns: messages to groups of customers, discount offers and tracked links (src/server/campaigns.ts) ---------- */
export type CampaignAudience = { segment: string; days?: number; amount?: number; service?: string; users?: string[] };
export type CampaignStats = { recipients: number; inapp: number; email: number; sms: number; bot: number; failed: number; optedOut: number };
export const campaigns = pgTable("campaigns", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** news: خبر و اطلاعیه · offer: تخفیف و پیشنهاد · alert: هشدار سرویس یا مالی · link: فقط لینک ردیابی */
  kind: text("kind", { enum: ["news", "offer", "alert", "link"] }).notNull(),
  status: text("status", { enum: ["draft", "scheduled", "sending", "sent", "cancelled"] }).notNull().default("draft"),
  audience: jsonb("audience").$type<CampaignAudience>().notNull().default({ segment: "all" }),
  /** inapp, email, sms, bot */
  channels: jsonb("channels").$type<string[]>().notNull().default([]),
  subject: text("subject").notNull().default(""),
  body: text("body").notNull().default(""),
  smsText: text("sms_text").notNull().default(""),
  /** the tracked link /c/<slug> → target (a path on the site) */
  slug: text("slug"),
  target: text("target").notNull().default("/"),
  couponId: text("coupon_id"),
  /** a recipient's purchases within this many days of the message count as influenced by it */
  attributionDays: integer("attribution_days").notNull().default(7),
  stats: jsonb("stats").$type<CampaignStats>().notNull().default({ recipients: 0, inapp: 0, email: 0, sms: 0, bot: 0, failed: 0, optedOut: 0 }),
  /** the last user id sent to (batches resume after it) */
  cursor: text("cursor").notNull().default(""),
  scheduledAt: ts("scheduled_at"), startedAt: ts("started_at"), finishedAt: ts("finished_at"),
  createdBy: text("created_by").notNull().default(""),
  createdAt: created(),
}, (t) => [uniqueIndex("campaigns_slug_uq").on(t.slug), index("campaigns_created_ix").on(t.createdAt)]);

export const campaignRecipients = pgTable("campaign_recipients", {
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** in the person's links (/c/<slug>?r=…) and the unsubscribe link (/unsub/…) */
  token: text("token").notNull(),
  channels: jsonb("channels").$type<string[]>().notNull().default([]),
  error: text("error").notNull().default(""),
  sentAt: ts("sent_at").notNull().defaultNow(),
  clickedAt: ts("clicked_at"),
}, (t) => [uniqueIndex("campaign_rcpt_uq").on(t.campaignId, t.userId), uniqueIndex("campaign_rcpt_token_uq").on(t.token), index("campaign_rcpt_user_ix").on(t.userId)]);

export const campaignClicks = pgTable("campaign_clicks", {
  id: serial("id").primaryKey(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  /** sha256 of a per-browser cookie id: unique visitors without storing who they are */
  visitor: text("visitor").notNull(),
  userId: text("user_id"),
  at: ts("at").notNull().defaultNow(),
}, (t) => [index("campaign_clicks_ix").on(t.campaignId, t.at)]);
