import { sql } from "drizzle-orm";
import type { DB } from "./db";
import { ApiError } from "./http";

/**
 * Counts one attempt for `key` in a window of `windowMs`, atomically in Postgres, so all copies of the app
 * (several on Vercel) share the same count. Returns the count so far in the current window.
 */
export async function hit(db: DB, key: string, windowMs: number): Promise<{ count: number; resetAt: Date }> {
  const seconds = Math.ceil(windowMs / 1000);
  const res = (await db.execute(sql`
    INSERT INTO rate_limits (key, count, reset_at) VALUES (${key}, 1, now() + make_interval(secs => ${seconds}))
    ON CONFLICT (key) DO UPDATE SET
      count    = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.count + 1 END,
      reset_at = CASE WHEN rate_limits.reset_at <= now() THEN now() + make_interval(secs => ${seconds}) ELSE rate_limits.reset_at END
    RETURNING count, reset_at`)) as unknown as { rows: { count: number; reset_at: Date | string }[] };
  if (Math.random() < 0.02) {
    // Now and then, tidy rows whose window ended more than a day ago.
    await db.execute(sql`DELETE FROM rate_limits WHERE reset_at < now() - interval '1 day'`);
  }
  const row = res.rows[0];
  return { count: Number(row.count), resetAt: new Date(row.reset_at) };
}

/** Throws 429 RATE_LIMITED once `key` has been used more than `limit` times in the window. */
export async function rateLimit(db: DB, key: string, limit: number, windowMs: number): Promise<void> {
  const { count, resetAt } = await hit(db, key, windowMs);
  if (count > limit) {
    const retry = Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000));
    throw new ApiError(429, "RATE_LIMITED", "Too many attempts. Wait a moment and try again.", { retryAfterSeconds: retry }, { "Retry-After": String(retry) });
  }
}

/** Tests only: start every counter from zero. */
export async function resetRateLimits(db: DB): Promise<void> {
  await db.execute(sql`DELETE FROM rate_limits`);
}
