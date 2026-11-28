// Server code only (also used by the owner CLI and tests, which run outside Next, so no "server-only" import).
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import path from "node:path";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import * as schema from "./schema";

/**
 * One database handle for the whole app.
 *
 * - DATABASE_URL=postgres://...      → real PostgreSQL (production, Docker Compose)
 * - DATABASE_URL=pglite://./.data/db → PostgreSQL running inside Node, stored in a folder (local development)
 * - DATABASE_URL=pglite://memory     → in-memory PostgreSQL (tests)
 */
export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;

type Handle = { db: DB; exec: (sql: string) => Promise<void>; close: () => Promise<void> };

const MIGRATIONS_DIR = path.join(process.cwd(), "db", "migrations");

export function openDatabase(url = process.env.DATABASE_URL ?? "pglite://./.data/db"): Handle {
  if (url.startsWith("postgres://") || url.startsWith("postgresql://")) {
    const pool = new Pool({ connectionString: url, max: 10 });
    return {
      db: drizzlePg(pool, { schema }) as unknown as DB,
      exec: async (sql) => { await pool.query(sql); },
      close: () => pool.end(),
    };
  }
  if (url.startsWith("pglite://")) {
    const where = url.slice("pglite://".length);
    if (where !== "memory") mkdirSync(where, { recursive: true });
    const client = where === "memory" ? new PGlite() : new PGlite(where);
    return {
      db: drizzlePglite(client, { schema }) as unknown as DB,
      exec: async (sql) => { await client.exec(sql); },
      close: () => client.close(),
    };
  }
  throw new Error(`DATABASE_URL must start with postgres:// or pglite:// (got "${url.split(":")[0]}:")`);
}

/** Applies db/migrations/*.sql in name order, once each, recording them in schema_migrations. */
export async function migrate(handle: Handle): Promise<string[]> {
  await handle.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = (await handle.db.execute(sql.raw(`SELECT name FROM schema_migrations`))) as unknown as { rows: { name: string }[] };
  const applied = new Set(done.rows.map((r) => r.name));
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  const ran: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    await handle.exec(`BEGIN;\n${sql}\nINSERT INTO schema_migrations (name) VALUES ('${file.replace(/'/g, "''")}');\nCOMMIT;`);
    ran.push(file);
  }
  return ran;
}

// A single shared handle per server process. Migrations run once, on first use.
let shared: Promise<Handle> | null = null;
export function getHandle(): Promise<Handle> {
  shared ??= (async () => {
    const h = openDatabase();
    await migrate(h);
    return h;
  })();
  return shared;
}
export async function getDb(): Promise<DB> {
  return (await getHandle()).db;
}
