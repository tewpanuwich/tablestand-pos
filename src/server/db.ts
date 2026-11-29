// Server code only (also used by the owner CLI and tests, which run outside Next, so no "server-only" import).
import { mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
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

/** Plain SQL inside one transaction (used for migrations). */
type TxSql = { exec: (sql: string) => Promise<void>; rows: <T>(sql: string) => Promise<T[]> };
type Handle = {
  db: DB;
  exec: (sql: string) => Promise<void>;
  /** Runs fn in ONE transaction on ONE connection: committed if it returns, rolled back if it throws. */
  atomic: <T>(fn: (tx: TxSql) => Promise<T>) => Promise<T>;
  close: () => Promise<void>;
};

const MIGRATIONS_DIR = path.join(process.cwd(), "db", "migrations");

export function openDatabase(url = process.env.DATABASE_URL || "pglite://./.data/db"): Handle { // empty = not set
  if (url.startsWith("postgres://") || url.startsWith("postgresql://")) {
    const pool = new Pool({ connectionString: withVerifiedTls(url), max: 10 });
    // Hosted Postgres (Neon) closes idle connections, e.g. when the database sleeps. The pool drops them and opens
    // new ones on the next query; without this listener the "connection terminated" event would crash the server.
    pool.on("error", (e) => console.warn(`Database connection closed: ${e.message}. A new one opens on the next query.`));
    return {
      db: drizzlePg(pool, { schema }) as unknown as DB,
      exec: async (sql) => { await pool.query(sql); },
      atomic: async (fn) => {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const out = await fn({
            exec: async (sql) => { await client.query(sql); },
            rows: async <T,>(sql: string) => (await client.query(sql)).rows as T[],
          });
          await client.query("COMMIT");
          return out;
        } catch (e) {
          await client.query("ROLLBACK").catch(() => {});
          throw e;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  }
  if (url.startsWith("pglite://")) {
    const where = url.slice("pglite://".length);
    let release = () => {};
    if (where !== "memory") {
      mkdirSync(where, { recursive: true });
      release = claimFolder(where);
    }
    const client = where === "memory" ? new PGlite() : new PGlite(where);
    return {
      db: drizzlePglite(client, { schema }) as unknown as DB,
      exec: async (sql) => { await client.exec(sql); },
      atomic: (fn) => client.transaction((tx) => fn({
        exec: async (sql) => { await tx.exec(sql); },
        rows: async <T,>(sql: string) => (await tx.query<T>(sql)).rows,
      })),
      close: async () => { await client.close(); release(); },
    };
  }
  throw new Error(`DATABASE_URL must start with postgres:// or pglite:// (got "${url.split(":")[0]}:")`);
}

/**
 * Neon and most hosts hand out links with sslmode=require. node-postgres already treats that as verify-full
 * (encrypted, certificate checked) but prints a security warning on every connection; asking for verify-full
 * directly keeps exactly that behaviour without the warning.
 */
function withVerifiedTls(url: string): string {
  return url.replace(/([?&])sslmode=(require|prefer|verify-ca)(?=&|$)/, "$1sslmode=verify-full");
}

export class DatabaseInUseError extends Error {}

/**
 * A PGlite folder may only be open in ONE process. A second process (say `npm run admin` while `npm run dev` is running)
 * would write changes the first never sees, and the two can overwrite each other. A lock file next to the folder,
 * holding the owner's process id, turns that into a clear error. A lock left by a process that has died is taken over.
 */
function claimFolder(where: string): () => void {
  const lock = path.resolve(where) + ".lock";
  const me = String(process.pid);
  let holder = "";
  try { holder = readFileSync(lock, "utf8").trim(); } catch { /* no lock yet */ }
  if (holder && holder !== me && isRunning(Number(holder))) {
    throw new DatabaseInUseError(
      `The development database (${where}) is already open in another program (process ${holder}), usually "npm run dev". ` +
      `Only one program can use it at a time. Stop the dev server, run this command, then start the dev server again.`,
    );
  }
  writeFileSync(lock, me);
  const release = () => {
    try { if (readFileSync(lock, "utf8").trim() === me) unlinkSync(lock); } catch { /* already gone */ }
  };
  process.once("exit", release);
  return release;
}

function isRunning(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

/** Any fixed number: every copy of the app asks Postgres for this same lock before migrating. */
const MIGRATION_LOCK = 72_430_051;

/**
 * Applies db/migrations/*.sql in name order, once each, recording them in schema_migrations.
 *
 * Several copies of the app can start at the same moment (Vercel runs many). Everything happens in ONE transaction
 * that first takes a transaction-level advisory lock: the first copy applies the new files, the others wait for it,
 * then see them already recorded and do nothing. A transaction-level lock (not a session lock) still works through
 * Neon's connection pooler, which hands each transaction to whichever server connection is free.
 * If any file fails, nothing from this run is kept.
 */
export async function migrate(handle: Handle): Promise<string[]> {
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  return handle.atomic(async (tx) => {
    await tx.exec(`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK})`);
    await tx.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const applied = new Set((await tx.rows<{ name: string }>(`SELECT name FROM schema_migrations`)).map((r) => r.name));
    const ran: string[] = [];
    for (const file of files) {
      if (applied.has(file)) continue;
      await tx.exec(readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"));
      await tx.exec(`INSERT INTO schema_migrations (name) VALUES ('${file.replace(/'/g, "''")}')`);
      ran.push(file);
    }
    return ran;
  });
}

// A single shared handle per server process. Migrations run once, on first use.
let shared: Promise<Handle> | null = null;
export function getHandle(): Promise<Handle> {
  shared ??= (async () => {
    const h = openDatabase();
    await migrate(h);
    return h;
  })().catch((e) => { shared = null; throw e; }); // e.g. database in use: try again on the next request
  return shared;
}
export async function getDb(): Promise<DB> {
  return (await getHandle()).db;
}
