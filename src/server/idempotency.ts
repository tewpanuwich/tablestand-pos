import { and, eq, lt } from "drizzle-orm";
import type { DB } from "./db";
import { ApiError } from "./http";
import { idempotencyKeys } from "./schema";
import { sha256 } from "./security";

const KEEP_MS = 24 * 3_600_000;

/**
 * Safe retries for actions that must not happen twice (open an order, take a payment).
 * Restaurant wifi drops replies; the tablet then retries with the same Idempotency-Key header
 * and gets the first answer back instead of creating a second order.
 * Without the header the action simply runs.
 */
export async function idempotent(
  req: Request, db: DB, userId: string, body: unknown,
  run: () => Promise<{ status: number; body: unknown }>,
): Promise<Response> {
  const key = req.headers.get("idempotency-key")?.trim();
  if (!key) {
    const r = await run();
    return Response.json(r.body, { status: r.status });
  }
  if (key.length > 100) throw new ApiError(422, "VALIDATION_FAILED", "Idempotency-Key is too long.");
  const hash = sha256(`${new URL(req.url).pathname}\n${JSON.stringify(body)}`);

  const [seen] = await db.select().from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key))).limit(1);
  if (seen && Date.now() - seen.createdAt.getTime() < KEEP_MS) {
    if (seen.requestHash !== hash) {
      throw new ApiError(422, "VALIDATION_FAILED", "This Idempotency-Key was already used for a different request.");
    }
    return Response.json(seen.responseBody, { status: seen.statusCode, headers: { "idempotent-replay": "true" } });
  }

  const r = await run();
  if (r.status < 500) {
    await db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, new Date(Date.now() - KEEP_MS))); // tidy old keys
    await db.insert(idempotencyKeys)
      .values({ key, userId, requestHash: hash, statusCode: r.status, responseBody: r.body as object })
      .onConflictDoUpdate({
        target: [idempotencyKeys.userId, idempotencyKeys.key],
        set: { requestHash: hash, statusCode: r.status, responseBody: r.body as object, createdAt: new Date() },
      });
  }
  return Response.json(r.body, { status: r.status });
}
