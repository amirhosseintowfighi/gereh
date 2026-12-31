import { sql } from "drizzle-orm";
import { db } from "@/server/ctx";
import { workerAlive } from "@/server/worker";

export const dynamic = "force-dynamic";

/** GET /api/health — for «gereh update», uptime monitors and load balancers. 503 when the database does not answer or
    the background worker stopped. A queue whose oldest due job has waited 30 minutes shows as queue:false with 200:
    the app is up, and a deploy must not be rolled back for it. Yes and no only; the numbers are in «sudo gereh jobs». */
export async function GET() {
  let ok = false, queue = false;
  try {
    const late = await Promise.race([
      db().then((d) => d.execute(sql`select exists (select 1 from jobs where status = 'pending' and run_at < now() - interval '30 minutes') as late`)),
      new Promise<never>((_, no) => { setTimeout(() => no(new Error("database timeout")), 5000).unref?.(); }),
    ]);
    const [row] = (Array.isArray(late) ? late : (late as unknown as { rows: unknown[] }).rows) as { late: boolean }[];
    ok = true; queue = !row.late;
  } catch (e) { console.error("[health] database", (e as Error).message); }
  const worker = workerAlive();
  return Response.json({ ok: ok && worker, db: ok, worker, queue }, { status: ok && worker ? 200 : 503, headers: { "cache-control": "no-store" } });
}
