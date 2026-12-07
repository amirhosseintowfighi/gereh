/* «حالت مدیریت» in the Telegram / Bale bot: a staff member's own chat, switched to the operator console
   (assistant_bot_chats.staff_mode, from the panel), is told what happens on the site and answers from the chat.
   - Alerts (job "bot.staff"): new purchases, deliveries, new tickets and customer replies, live chats. Each goes only
     to staff whose role may see that area (tickets:view, services:view…).
   - Replies: the «✍️ پاسخ» button under a ticket or chat alert (or /tickets, /chats) arms the chat; the next message is
     sent as the staff member's reply through the same methods as the admin panel (tickets.reply, chat.reply), with the
     same permission checks. /cancel disarms it; it lapses after 15 minutes.
   - Everything else (orders, deliveries, wallets, suspensions, reports…) goes to «دستیار گره» in staff mode, whose
     actions are confirmed with a button in the chat and gated by the role exactly as in the panel. */
import "server-only";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { can, type Perm } from "@/lib/rbac";
import { SITE_URL } from "@/lib/seo";
import type { Ctx } from "../ctx";
import type { DB, Tx } from "../db/client";
import { assistantBotChats, chatMessages, chats, kv, tickets, users } from "../db/schema";
import { enqueue } from "../jobs";
import { botConf, sendText, type BotKind, type Button } from "./api";
import { liveAuth, type BotLink } from "./links";

export type StaffAlert = { area: Perm; text: string; reply?: { type: "t" | "c"; id: string }; path?: string };

/** queues one alert for every staff chat in management mode whose role may see `area` (sent by the worker, so a
    messenger outage never slows or fails the request that caused it) */
export const alertStaff = (db: DB | Tx, a: StaffAlert) => enqueue(db, "bot.staff", a as unknown as Record<string, unknown>);

const replyButton = (r: StaffAlert["reply"]): Button[] | undefined => (r ? [{ text: "✍️ پاسخ", data: "sr:" + r.type + ":" + r.id }] : undefined);

/** the staff chats an alert of `area` goes to: management mode, the person's own account, an active staff role */
export async function staffChats(db: DB, area: Perm) {
  const rows = await db.select({ link: assistantBotChats, role: users.staffRole, status: users.status }).from(assistantBotChats)
    .innerJoin(users, eq(users.id, assistantBotChats.userId))
    .where(and(eq(assistantBotChats.staffMode, true), eq(users.role, "admin")));
  return rows.filter((r) => r.link.userId === r.link.accountId && r.status !== "suspended" && can(r.role, area)).map((r) => r.link);
}

/** worker: sends the alert; a chat that fails is skipped (the next alert tries again) */
export async function sendStaffAlert(db: DB, a: StaffAlert) {
  const links = await staffChats(db, a.area);
  const conf = new Map<BotKind, Awaited<ReturnType<typeof botConf>>>();
  let sent = 0;
  for (const l of links) {
    const c = conf.get(l.kind) ?? (await botConf(db, l.kind));
    conf.set(l.kind, c);
    if (!c.enabled || !c.token) continue;
    // the link must still hold (password unchanged, still staff): liveAuth revokes it otherwise
    if (!(await liveAuth(db, l))) continue;
    try { await sendText(c, l.chatId, a.text + (a.path ? "\n" + SITE_URL + a.path : ""), replyButton(a.reply)); sent++; }
    catch (e) { console.warn("[bot] staff alert to " + l.kind + " failed: " + (e as Error).message); }
  }
  return sent;
}

/* ---------- replying from the chat ---------- */
type Armed = { type: "t" | "c"; id: string; exp: number };
const key = (kind: BotKind, chatId: string) => "botreply:" + kind + ":" + chatId;
export async function armReply(db: DB, kind: BotKind, chatId: string, type: "t" | "c", id: string) {
  const value: Armed = { type, id, exp: Date.now() + 15 * 60_000 };
  await db.insert(kv).values({ key: key(kind, chatId), value }).onConflictDoUpdate({ target: kv.key, set: { value } });
}
export async function armed(db: DB, kind: BotKind, chatId: string): Promise<Armed | null> {
  const [r] = await db.select().from(kv).where(eq(kv.key, key(kind, chatId)));
  const v = r?.value as Armed | undefined;
  return v && v.exp > Date.now() ? v : null;
}
export const disarm = (db: DB, kind: BotKind, chatId: string) => db.delete(kv).where(eq(kv.key, key(kind, chatId)));

/** is this linked chat a staff console (its own account, management mode, still staff)? */
export const isStaffChat = (link: BotLink, ctx: Ctx) => link.staffMode && ctx.auth?.user.role === "admin" && ctx.auth.uid === ctx.auth.user.id;

/** sends the armed reply through the panel's own method (and its permission check); the chat is disarmed either way */
export async function sendArmedReply(ctx: Ctx, a: Armed, text: string): Promise<string> {
  // lazy: the RPC registry reaches the bot modules itself
  const { registry } = await import("../rpc");
  const run = (name: string, args: unknown[]) => registry[name].run(ctx, registry[name].args.parse(args));
  if (a.type === "t") { await run("tickets.reply", [a.id, text, "staff"]); return "✅ پاسخ در تیکت " + a.id + " ثبت شد و برای مشتری فرستاده شد."; }
  await run("chat.reply", [a.id, text]);
  return "✅ پاسخ در گفتگوی آنلاین فرستاده شد.";
}

const ago = (d: Date) => { const m = Math.round((Date.now() - d.getTime()) / 60_000); return m < 60 ? m.toLocaleString("fa-IR") + " دقیقه" : Math.round(m / 60).toLocaleString("fa-IR") + " ساعت"; };
const clip = (s: string, n = 200) => (s.length > n ? s.slice(0, n) + "…" : s);

/** /tickets: tickets waiting for staff, oldest first, each with a reply button */
export async function openTicketsList(db: DB, kind: BotKind, chatId: string, ctx: Ctx) {
  const c = await botConf(db, kind);
  if (!can(ctx.auth!.user.staffRole, "tickets:view")) return void (await sendText(c, chatId, "نقش شما تیکت‌ها را نمی‌بیند."));
  const rows = await db.select({ t: tickets, name: users.name }).from(tickets).innerJoin(users, eq(users.id, tickets.userId))
    .where(inArray(tickets.status, ["open", "customer-reply"])).orderBy(asc(tickets.updatedAt)).limit(8);
  if (!rows.length) return void (await sendText(c, chatId, "✅ تیکت بی‌پاسخی نیست."));
  await sendText(c, chatId, "🎫 **" + rows.length.toLocaleString("fa-IR") + " تیکت منتظر پاسخ** (قدیمی‌ترین اول):");
  for (const { t, name } of rows) await sendText(c, chatId, "🎫 **" + t.id + "** — " + clip(t.subject, 80) + "\n👤 " + name + " · " + t.dept + " · " + (t.status === "customer-reply" ? "پاسخ مشتری" : "جدید") + " · " + ago(t.updatedAt) + " پیش\n" + SITE_URL + "/admin/tickets/" + t.id, [{ text: "✍️ پاسخ", data: "sr:t:" + t.id }]);
}

/** /chats: open live chats, newest first, each with its last visitor message and a reply button */
export async function openChatsList(db: DB, kind: BotKind, chatId: string, ctx: Ctx) {
  const c = await botConf(db, kind);
  if (!can(ctx.auth!.user.staffRole, "tickets:view")) return void (await sendText(c, chatId, "نقش شما گفتگوهای آنلاین را نمی‌بیند."));
  const rows = await db.select().from(chats).where(eq(chats.status, "open")).orderBy(desc(chats.lastAt)).limit(8);
  if (!rows.length) return void (await sendText(c, chatId, "✅ گفتگوی آنلاین بازی نیست."));
  for (const ch of rows) {
    const [m] = await db.select().from(chatMessages).where(and(eq(chatMessages.chatId, ch.id), ne(chatMessages.from, "system"))).orderBy(desc(chatMessages.id)).limit(1);
    await sendText(c, chatId, "💬 **" + ch.name + "**" + (ch.unread ? " 🔴" : "") + " · " + ago(ch.lastAt) + " پیش\n" + (m ? (m.from === "visitor" ? "👤 " : "🧑‍💼 ") + clip(m.text) : ""), [{ text: "✍️ پاسخ", data: "sr:c:" + ch.id }]);
  }
}

export const STAFF_HELP = "\n\n**حالت مدیریت فعال است**\n/tickets تیکت‌های منتظر پاسخ\n/chats گفتگوهای آنلاین باز\n/orders سفارش‌های تحویل‌نشده\n/stats فروش امروز و این ماه\n/cancel لغو پاسخ در حال نوشتن\n\n" +
  "رویدادهای سایت (خرید، تحویل، تیکت و گفتگوی آنلاین) همین‌جا می‌آید؛ زیر هر تیکت و گفتگو «✍️ پاسخ» را بزنید و پیام بعدی‌تان برای مشتری فرستاده می‌شود. هر کار دیگری را از دستیار بخواهید؛ اقدامات با دکمه تأیید و در حد نقش شما انجام می‌شوند.";
