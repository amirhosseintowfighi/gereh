import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import { EMAIL_RE } from "@/lib/format";
import { SITE_URL } from "@/lib/seo";
import { method, needUser } from "../ctx";
import type { DB } from "../db/client";
import { apiTokens, sessions, teamInvites, teamMembers, users } from "../db/schema";
import { sendEmail } from "../messaging";
import { fail, logActivity, notify, rid, sha256 } from "../util";

const role = z.enum(["admin", "tech", "billing"]);
export const ROLE_LABEL: Record<string, string> = { admin: "مدیر حساب", tech: "فنی", billing: "مالی" };
/** only the account owner (not a member working in it) manages the team */
const owner = (ctx: Parameters<typeof needUser>[0]) => { const a = needUser(ctx); if (a.uid !== a.user.id) fail("فقط صاحب حساب می‌تواند تیم را مدیریت کند.", 403); return a; };

/** account admins could make API tokens until this was limited to the owner, and a token does not say who made it: when
    someone leaves, the owner is asked to review the ones the account has */
async function reviewTokens(db: DB, ownerId: string, who: string) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(apiTokens).where(eq(apiTokens.userId, ownerId));
  if (n) await notify(db, ownerId, "key-round", who + " دیگر عضو تیم شما نیست. توکن‌های API حساب را در «SSH و API» بازبینی و موارد ناشناس را باطل کنید.");
}

export const teamRpc = {
  "team.invite": method(z.tuple([z.string().max(120), role, z.string().url().max(200).optional()]), async (ctx, [raw, r, origin]) => {
    const a = owner(ctx);
    const email = raw.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) fail("ایمیل معتبر نیست.");
    if (email === a.user.email.toLowerCase()) fail("نمی‌توانید خودتان را دعوت کنید.");
    const [existing] = await ctx.db.select({ id: teamMembers.id }).from(teamMembers).innerJoin(users, eq(users.id, teamMembers.memberId)).where(and(eq(teamMembers.ownerId, a.uid), eq(sql`lower(${users.email})`, email)));
    if (existing) fail("این شخص عضو تیم است.");
    const [{ n }] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(teamMembers).where(eq(teamMembers.ownerId, a.uid));
    if (n >= 20) fail("حداکثر ۲۰ عضو برای هر حساب.");
    const token = randomBytes(24).toString("base64url");
    await ctx.db.delete(teamInvites).where(and(eq(teamInvites.ownerId, a.uid), eq(teamInvites.email, email)));
    await ctx.db.insert(teamInvites).values({ id: rid("inv"), ownerId: a.uid, email, role: r, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 7 * 86400_000) });
    // the link points at this site, never at an origin the browser sent: the email goes out under Gereh's name
    void origin;
    const link = SITE_URL + "/team/accept?token=" + token;
    await sendEmail(email, "دعوت به حساب " + a.user.name + " در گره", a.user.name + " شما را با نقش «" + ROLE_LABEL[r] + "» به حساب خود در گره دعوت کرده است.\n\nبرای پذیرش (تا ۷ روز): " + link + "\n\nاگر حساب ندارید، ابتدا با همین ایمیل ثبت‌نام کنید.");
  }),

  "team.cancelInvite": method(z.tuple([z.string().max(40)]), async (ctx, [id]) => {
    const a = owner(ctx);
    await ctx.db.delete(teamInvites).where(and(eq(teamInvites.id, id), eq(teamInvites.ownerId, a.uid)));
  }),

  "team.accept": method(z.tuple([z.string().max(100)]), async (ctx, [token]) => {
    const a = needUser(ctx);
    const [inv] = await ctx.db.select().from(teamInvites).where(and(eq(teamInvites.tokenHash, sha256(token)), gt(teamInvites.expiresAt, new Date())));
    if (!inv) fail("دعوت‌نامه نامعتبر یا منقضی است.");
    if (inv!.email !== a.user.email.toLowerCase()) fail("این دعوت برای ایمیل دیگری ارسال شده است؛ با همان ایمیل وارد شوید.", 403);
    if (inv!.ownerId === a.user.id) fail("نمی‌توانید عضو حساب خودتان شوید.");
    // a staff session with acting_as is read as impersonation (no team role applied), so staff never join a team
    if (a.user.role === "admin") fail("مدیران از «ورود به‌جای کاربر» استفاده کنند.");
    await ctx.db.insert(teamMembers).values({ id: rid("tm"), ownerId: inv!.ownerId, memberId: a.user.id, role: inv!.role }).onConflictDoUpdate({ target: [teamMembers.ownerId, teamMembers.memberId], set: { role: inv!.role } });
    await ctx.db.delete(teamInvites).where(eq(teamInvites.id, inv!.id));
    await notify(ctx.db, inv!.ownerId, "users-round", a.user.name + " به تیم شما پیوست");
    await logActivity(ctx.db, inv!.ownerId, "users-round", a.user.name + " با نقش " + ROLE_LABEL[inv!.role] + " به تیم پیوست", ctx.ip);
    await ctx.db.update(sessions).set({ actingAs: inv!.ownerId }).where(eq(sessions.id, a.sessionId));
    return { ownerId: inv!.ownerId };
  }),

  "team.setRole": method(z.tuple([z.string().max(40), role]), async (ctx, [memberId, r]) => {
    const a = owner(ctx);
    const res = await ctx.db.update(teamMembers).set({ role: r }).where(and(eq(teamMembers.ownerId, a.uid), eq(teamMembers.memberId, memberId))).returning({ id: teamMembers.id });
    if (!res.length) fail("عضو پیدا نشد.", 404);
  }),

  /** the most a member may spend on AI this Tehran month (their keys and panel use); 0 = no limit */
  "team.setAiLimit": method(z.tuple([z.string().max(40), z.number().int().min(0).max(10_000_000_000)]), async (ctx, [memberId, limit]) => {
    const a = owner(ctx);
    const res = await ctx.db.update(teamMembers).set({ aiMonthlyLimit: limit }).where(and(eq(teamMembers.ownerId, a.uid), eq(teamMembers.memberId, memberId))).returning({ id: teamMembers.id });
    if (!res.length) fail("عضو پیدا نشد.", 404);
  }),

  "team.remove": method(z.tuple([z.string().max(40)]), async (ctx, [memberId]) => {
    const a = owner(ctx);
    const gone = await ctx.db.delete(teamMembers).where(and(eq(teamMembers.ownerId, a.uid), eq(teamMembers.memberId, memberId))).returning({ id: teamMembers.id });
    await ctx.db.update(sessions).set({ actingAs: null }).where(and(eq(sessions.userId, memberId), eq(sessions.actingAs, a.uid)));
    if (!gone.length) return;
    const [m] = await ctx.db.select({ name: users.name }).from(users).where(eq(users.id, memberId));
    await reviewTokens(ctx.db, a.uid, m?.name ?? "یک عضو");
  }),

  /** member: work in a team account (ownerId) or go back to their own (null) */
  "team.switch": method(z.tuple([z.string().max(40).nullable()]), async (ctx, [ownerId]) => {
    const a = needUser(ctx);
    if (a.user.role === "admin") fail("مدیران از «ورود به‌جای کاربر» استفاده کنند.");
    if (ownerId) {
      const [m] = await ctx.db.select().from(teamMembers).where(and(eq(teamMembers.ownerId, ownerId), eq(teamMembers.memberId, a.user.id)));
      if (!m) fail("عضو این حساب نیستید.", 403);
    }
    await ctx.db.update(sessions).set({ actingAs: ownerId }).where(eq(sessions.id, a.sessionId));
  }),

  "team.leave": method(z.tuple([z.string().max(40)]), async (ctx, [ownerId]) => {
    const a = needUser(ctx);
    const gone = await ctx.db.delete(teamMembers).where(and(eq(teamMembers.ownerId, ownerId), eq(teamMembers.memberId, a.user.id))).returning({ id: teamMembers.id });
    await ctx.db.update(sessions).set({ actingAs: null }).where(and(eq(sessions.userId, a.user.id), eq(sessions.actingAs, ownerId)));
    if (gone.length) await reviewTokens(ctx.db, ownerId, a.user.name);
  }),
};
