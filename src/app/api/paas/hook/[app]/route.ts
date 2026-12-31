import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { rateLimit } from "@/server/auth";
import { db } from "@/server/ctx";
import { paasApps, paasDeployments } from "@/server/db/schema";
import { checkDeployQuota } from "@/server/paas/runtime";
import { queueDeployment } from "@/server/paas/service";

const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

const json = (raw: Buffer): unknown => { try { return JSON.parse(raw.toString("utf8")) ?? {}; } catch { return {}; } };

/** POST /api/paas/hook/<app> — push webhook from GitHub, GitLab or Gitea. The app's secret signs the body
    (X-Hub-Signature-256: GitHub, Gitea) or comes in X-Gitlab-Token / X-Gereh-Token; addresses with ?token=… from
    before keep working, but put the secret in access logs. Pushes to other branches are acknowledged and ignored. */
export async function POST(req: Request, { params }: RouteContext<"/api/paas/hook/[app]">) {
  const { app: appId } = await params;
  const d = await db();
  const token = new URL(req.url).searchParams.get("token") || req.headers.get("x-gitlab-token") || req.headers.get("x-gereh-token") || "";
  const signature = req.headers.get("x-hub-signature-256") || "";
  const raw = Buffer.from(await req.arrayBuffer());
  const [app] = await d.select().from(paasApps).where(eq(paasApps.id, appId));
  const known = !!app?.hookToken && (token ? same(token, app.hookToken) : same(signature, "sha256=" + createHmac("sha256", app.hookToken).update(raw).digest("hex")));
  if (!app || !known) return NextResponse.json({ error: "invalid token" }, { status: 403 });
  try { await rateLimit(d, "paas-hook:" + app.id, 30, 3600); } catch { return NextResponse.json({ error: "too many deploys" }, { status: 429 }); }
  const event = req.headers.get("x-github-event") || req.headers.get("x-gitlab-event") || req.headers.get("x-gitea-event") || "push";
  if (event === "ping") return NextResponse.json({ ok: true, pong: true });
  const body = json(raw) as { ref?: string; after?: string; checkout_sha?: string; head_commit?: { id?: string; message?: string }; commits?: { id?: string; message?: string }[] };
  const branch = (body.ref || "").replace(/^refs\/heads\//, "");
  const commit = body.head_commit ?? body.commits?.at(-1);
  const sha = (commit?.id || body.checkout_sha || body.after || "").slice(0, 7);
  const message = (commit?.message || "push").split("\n")[0].slice(0, 200);
  if (app.source !== "git" || ["suspended", "stopped"].includes(app.status)) return NextResponse.json({ ok: true, skipped: "app is not running" });
  try { await checkDeployQuota(d, app); } catch { return NextResponse.json({ error: "the plan's daily deploy limit is reached" }, { status: 429 }); }
  // other branches: a preview when the app has previews on
  if (branch && branch !== app.gitBranch) {
    if (!app.previews || !/^[\w./-]{1,100}$/.test(branch)) return NextResponse.json({ ok: true, skipped: "branch " + branch });
    const [pv] = await d.select({ id: paasDeployments.id }).from(paasDeployments).where(and(eq(paasDeployments.appId, app.id), eq(paasDeployments.target, "preview"), inArray(paasDeployments.status, ["queued", "building", "deploying"])));
    if (pv) return NextResponse.json({ ok: true, skipped: "a preview is already building" });
    const id = await queueDeployment(d, app, { trigger: "git", target: "preview", branch, ref: sha, message: "پیش‌نمایش " + branch + ": " + message });
    return NextResponse.json({ ok: true, preview: id });
  }
  if (!app.autoDeploy) return NextResponse.json({ ok: true, skipped: "auto deploy is off" });
  const [busy] = await d.select({ id: paasDeployments.id }).from(paasDeployments).where(and(eq(paasDeployments.appId, app.id), inArray(paasDeployments.status, ["queued", "building"])));
  if (busy) return NextResponse.json({ ok: true, skipped: "a deployment is already running" });
  const id = await queueDeployment(d, app, { trigger: "git", ref: sha, message });
  return NextResponse.json({ ok: true, deployment: id });
}
