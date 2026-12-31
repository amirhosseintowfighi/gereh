/* ARCH-02: a foreign key without an index makes every delete of the parent scan the whole child table */
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { db, fresh } from "./helpers";

it("every foreign key starts an index", async () => {
  await fresh();
  const r = await (await db()).execute(sql`select c.conrelid::regclass::text || '.' || a.attname as col from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1] and i.indpred is null) order by 1`);
  expect((r as unknown as { rows: { col: string }[] }).rows.map((x) => x.col)).toEqual([]);
});
