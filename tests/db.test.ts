import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { openDatabase, migrate } from "@/server/db";

describe("database migrations", () => {
  it("creates every table once and is safe to run again", async () => {
    const h = openDatabase("pglite://memory");
    expect(await migrate(h)).toEqual(["0001_init.sql", "0002_table_size.sql", "0003_bills.sql", "0004_order_item_seq.sql", "0005_admin_console.sql", "0006_rate_limits.sql"]);
    expect(await migrate(h)).toEqual([]);
    const res = (await h.db.execute(sql.raw(
      `select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_name <> 'schema_migrations'`,
    ))) as unknown as { rows: { n: number }[] };
    expect(res.rows[0].n).toBe(18);
    await h.close();
  });
});
