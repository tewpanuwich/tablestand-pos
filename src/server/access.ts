import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "./db";
import { requireAuth } from "./auth";
import { ApiError } from "./http";
import { restaurantMembers, restaurants, type Role } from "./schema";

/** Roles that may change the menu and the floor plan. Staff roles (cashier, waiter) can only read them. */
export const MANAGERS: Role[] = ["owner", "manager"];
export const EVERYONE: Role[] = ["owner", "manager", "cashier", "waiter"];

const notFound = () => new ApiError(404, "NOT_FOUND", "Not found.");

/** Path ids are UUIDs; anything else is simply "not found" (and never reaches Postgres as a bad cast). */
export function uuidParam(value: string): string {
  if (!z.uuid().safeParse(value).success) throw notFound();
  return value;
}

/**
 * Signed in + member of this restaurant + allowed role.
 * Not a member → 404 (don't reveal that the restaurant exists); member without the role → 403.
 */
export async function requireMember(req: Request, restaurantIdParam: string, roles: Role[] = EVERYONE) {
  const auth = await requireAuth(req);
  const restaurantId = uuidParam(restaurantIdParam);
  const [m] = await auth.db
    .select({ role: restaurantMembers.role })
    .from(restaurantMembers)
    .innerJoin(restaurants, eq(restaurants.id, restaurantMembers.restaurantId))
    .where(and(eq(restaurantMembers.restaurantId, restaurantId), eq(restaurantMembers.userId, auth.userId), isNull(restaurants.archivedAt)))
    .limit(1);
  if (!m) throw notFound();
  if (!roles.includes(m.role)) throw new ApiError(403, "FORBIDDEN", "Your role can't change this.");
  return { ...auth, restaurantId, role: m.role };
}

export type Member = { db: DB; restaurantId: string; userId: string };

/** Postgres unique-constraint violation (code 23505), whether thrown directly or wrapped by Drizzle. */
export function isUniqueViolation(e: unknown): boolean {
  for (let x: unknown = e; x && typeof x === "object"; x = (x as { cause?: unknown }).cause) {
    if ((x as { code?: unknown }).code === "23505") return true;
  }
  return false;
}
