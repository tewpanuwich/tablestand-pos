import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "./db";
import { authEvents, diningTables, restaurantMembers, restaurants, users, userSessions } from "./schema";
import { ApiError } from "./http";
import { generateTempPin, hashPin, toE164 } from "./security";

// ---------- Me ----------
export async function getMe(db: DB, userId: string) {
  const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!u) throw new ApiError(401, "UNAUTHENTICATED", "Your session has ended. Sign in again.");
  const memberships = await db
    .select({ id: restaurants.id, name: restaurants.name, role: restaurantMembers.role })
    .from(restaurantMembers)
    .innerJoin(restaurants, eq(restaurants.id, restaurantMembers.restaurantId))
    .where(and(eq(restaurantMembers.userId, userId), isNull(restaurants.archivedAt)))
    .orderBy(asc(restaurants.createdAt));
  return { id: u.id, displayName: u.displayName, phone: u.phone, locale: u.locale, restaurants: memberships };
}

// ---------- Restaurants ----------
const promptpayTypeOf = (id: string | null | undefined) => {
  const d = (id ?? "").replace(/\D/g, "");
  if (!d) return null;
  if (d.length === 10 && d.startsWith("0")) return "mobile" as const;
  if (d.length === 13) return "tax_id" as const;
  if (d.length === 15) return "ewallet" as const;
  throw new ApiError(422, "VALIDATION_FAILED", "PromptPay ID must be a 10-digit mobile number, 13-digit tax ID or 15-digit e-wallet ID.", { fields: { promptpayId: "invalid" } });
};

export const RestaurantInput = z.object({
  name: z.string().trim().min(1).max(120),
  promptpayId: z.string().trim().max(20).nullish(),
  serviceRateBp: z.number().int().min(0).max(3000).default(0),
  vatRateBp: z.number().int().min(0).max(2000).default(700),
  vatIncluded: z.boolean().default(false),
  defaultLocale: z.enum(["en", "th"]).default("th"),
});

const STARTER_TABLES = [
  { label: "1", posX: 60, posY: 60 }, { label: "2", posX: 200, posY: 60 },
  { label: "3", posX: 60, posY: 200 }, { label: "4", posX: 200, posY: 200 },
];

/** Creates a restaurant with the caller as owner and four starter tables, in one transaction. */
export async function createRestaurant(db: DB, userId: string, input: z.infer<typeof RestaurantInput>) {
  const promptpayId = input.promptpayId?.replace(/\D/g, "") || null;
  const promptpayType = promptpayTypeOf(promptpayId);
  return db.transaction(async (tx) => {
    const [r] = await tx.insert(restaurants).values({
      name: input.name, promptpayId, promptpayType, serviceRateBp: input.serviceRateBp,
      vatRateBp: input.vatRateBp, vatIncluded: input.vatIncluded, defaultLocale: input.defaultLocale,
    }).returning();
    await tx.insert(restaurantMembers).values({ restaurantId: r.id, userId, role: "owner" });
    await tx.insert(diningTables).values(STARTER_TABLES.map((t) => ({ ...t, restaurantId: r.id })));
    return { ...r, myRole: "owner" as const };
  });
}

/** Settings changes. No defaults here: a field that isn't sent stays as it is (RestaurantInput's defaults are for creating). */
export const RestaurantPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  promptpayId: z.string().trim().max(20).nullish(),
  serviceRateBp: z.number().int().min(0).max(3000).optional(),
  vatRateBp: z.number().int().min(0).max(2000).optional(),
  vatIncluded: z.boolean().optional(),
  defaultLocale: z.enum(["en", "th"]).optional(),
});

/** Settings: name, PromptPay, service charge, VAT. Rate changes only affect bills made afterwards. */
export async function updateRestaurant(db: DB, restaurantId: string, userId: string, patch: z.infer<typeof RestaurantPatch>) {
  const set: Partial<typeof restaurants.$inferInsert> = {};
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.serviceRateBp !== undefined) set.serviceRateBp = patch.serviceRateBp;
  if (patch.vatRateBp !== undefined) set.vatRateBp = patch.vatRateBp;
  if (patch.vatIncluded !== undefined) set.vatIncluded = patch.vatIncluded;
  if (patch.defaultLocale !== undefined) set.defaultLocale = patch.defaultLocale;
  if (patch.promptpayId !== undefined) {
    set.promptpayId = patch.promptpayId?.replace(/\D/g, "") || null;
    set.promptpayType = promptpayTypeOf(set.promptpayId);
  }
  if (!Object.keys(set).length) throw new ApiError(422, "VALIDATION_FAILED", "Nothing to change.");
  await db.update(restaurants).set(set).where(eq(restaurants.id, restaurantId));
  return getRestaurant(db, restaurantId, userId);
}

export async function getRestaurant(db: DB, restaurantId: string, userId: string) {
  const rows = await listMyRestaurants(db, userId);
  const r = rows.find((x) => x.id === restaurantId);
  if (!r) throw new ApiError(404, "NOT_FOUND", "Not found.");
  return r;
}

export async function listMyRestaurants(db: DB, userId: string) {
  return db
    .select({ restaurant: restaurants, myRole: restaurantMembers.role })
    .from(restaurantMembers)
    .innerJoin(restaurants, eq(restaurants.id, restaurantMembers.restaurantId))
    .where(and(eq(restaurantMembers.userId, userId), isNull(restaurants.archivedAt)))
    .orderBy(asc(restaurants.createdAt))
    .then((rows) => rows.map(({ restaurant, myRole }) => ({ ...restaurant, myRole })));
}

// ---------- Admin (used by the CLI, never exposed over HTTP) ----------
const TEMP_PIN_HOURS = 72;

/** adminId: who created it, when done from the admin console (the command line leaves it empty). */
export async function createOwner(db: DB, input: { displayName: string; phone: string; restaurantName?: string; locale?: "en" | "th" }, adminId: string | null = null) {
  const phone = toE164(input.phone);
  const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.phone, phone)).limit(1);
  if (exists) throw new ApiError(409, "PHONE_TAKEN", `An account already uses ${phone}.`);
  const tempPin = generateTempPin();
  const expiresAt = new Date(Date.now() + TEMP_PIN_HOURS * 3_600_000);
  const [u] = await db.insert(users).values({
    phone, displayName: input.displayName, locale: input.locale ?? "th",
    pinHash: await hashPin(tempPin), pinIsTemporary: true, pinExpiresAt: expiresAt, createdByAdminId: adminId,
  }).returning();
  await db.insert(authEvents).values([
    { event: "account_created", userId: u.id, phone, adminId },
    { event: "temp_pin_issued", userId: u.id, phone, adminId },
  ]);
  const restaurant = input.restaurantName ? await createRestaurant(db, u.id, RestaurantInput.parse({ name: input.restaurantName })) : null;
  return { user: u, tempPin, expiresAt, restaurant };
}

/** Forgotten PIN or lockout: new temporary PIN, lockouts cleared, every session signed out. */
export async function issueTempPin(db: DB, phoneInput: string, adminId: string | null = null) {
  const phone = toE164(phoneInput);
  const [u] = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
  if (!u) throw new ApiError(404, "NOT_FOUND", `No account uses ${phone}.`);
  const tempPin = generateTempPin();
  const expiresAt = new Date(Date.now() + TEMP_PIN_HOURS * 3_600_000);
  await db.update(users).set({
    pinHash: await hashPin(tempPin), pinIsTemporary: true, pinExpiresAt: expiresAt, pinSetAt: null,
    failedPinAttempts: 0, pinLockLevel: 0, lockedUntil: null,
  }).where(eq(users.id, u.id));
  await db.update(userSessions).set({ revokedAt: new Date() }).where(and(eq(userSessions.userId, u.id), isNull(userSessions.revokedAt)));
  await db.insert(authEvents).values({ event: "temp_pin_issued", userId: u.id, phone, adminId });
  return { user: u, tempPin, expiresAt };
}

export async function listOwners(db: DB) {
  return db.select({
    name: users.displayName, phone: users.phone, temporary: users.pinIsTemporary,
    expiresAt: users.pinExpiresAt, lockLevel: users.pinLockLevel, active: users.isActive, createdAt: users.createdAt,
  }).from(users).orderBy(asc(users.createdAt));
}
