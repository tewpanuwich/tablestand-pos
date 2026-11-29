import { and, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DB } from "./db";
import { ApiError } from "./http";
import { rateLimit } from "./rate-limit";
import {
  ADMIN_TTL_SECONDS, dummyPinHash, generatePassword, hashPassword, newTotpSecret, openSecret, sealSecret,
  signAdminToken, toE164, totpUri, verifyPassword, verifyToken, verifyTotp,
} from "./security";
import { adminUsers, authEvents, restaurantMembers, restaurants, userDevices, userSessions, users } from "./schema";
import { createOwner, issueTempPin } from "./accounts";

type Admin = typeof adminUsers.$inferSelect;

// ---------- Admin accounts (created from the command line only) ----------
export async function createAdmin(db: DB, input: { email: string; displayName: string }) {
  const email = input.email.trim().toLowerCase();
  if (!z.email().safeParse(email).success) throw new ApiError(422, "VALIDATION_FAILED", "Enter a valid email address.");
  const [exists] = await db.select({ id: adminUsers.id }).from(adminUsers).where(eq(adminUsers.email, email)).limit(1);
  if (exists) throw new ApiError(409, "EMAIL_TAKEN", `An admin already uses ${email}.`);
  const password = generatePassword();
  const totp = newTotpSecret();
  const [a] = await db.insert(adminUsers).values({
    email, displayName: input.displayName.trim() || email,
    passwordHash: await hashPassword(password), totpSecret: sealSecret(totp),
  }).returning();
  return { admin: a, password, totpSecret: totp, totpUri: totpUri(totp, email) };
}

/** Lost password or phone: new password and new 2FA secret, lock cleared. */
export async function resetAdmin(db: DB, emailInput: string) {
  const email = emailInput.trim().toLowerCase();
  const [a] = await db.select().from(adminUsers).where(eq(adminUsers.email, email)).limit(1);
  if (!a) throw new ApiError(404, "NOT_FOUND", `No admin uses ${email}.`);
  const password = generatePassword();
  const totp = newTotpSecret();
  await db.update(adminUsers).set({
    passwordHash: await hashPassword(password), totpSecret: sealSecret(totp), totpLastStep: null,
    failedAttempts: 0, lockedUntil: null, disabledAt: null,
  }).where(eq(adminUsers.id, a.id));
  return { admin: a, password, totpSecret: totp, totpUri: totpUri(totp, email) };
}

export async function listAdmins(db: DB) {
  return db.select({ email: adminUsers.email, name: adminUsers.displayName, lastSignInAt: adminUsers.lastSignInAt, disabledAt: adminUsers.disabledAt })
    .from(adminUsers).orderBy(adminUsers.createdAt);
}

// ---------- Sign-in ----------
export const AdminSignInInput = z.object({
  email: z.string().trim().max(200),
  password: z.string().min(1).max(200),
  totp: z.string().trim(),
});

const ADMIN_LOCK_AFTER = 5;
const ADMIN_LOCK_MS = 15 * 60_000;
const failed = () => new ApiError(401, "ADMIN_SIGN_IN_FAILED", "Wrong email, password or code.");

/**
 * Email + password + 2FA code. Every failure gets the same answer, so it never reveals which part was wrong
 * or whether the email exists. 5 failures lock the account for 15 minutes.
 */
export async function signInAdmin(db: DB, input: z.infer<typeof AdminSignInInput>, ip: string) {
  await rateLimit(db, `admin:ip:${ip}`, 20, 15 * 60_000);
  const email = input.email.toLowerCase();
  await rateLimit(db, `admin:email:${email}`, 10, 15 * 60_000);

  const [a] = await db.select().from(adminUsers).where(eq(adminUsers.email, email)).limit(1);
  if (!a || a.disabledAt) {
    await verifyPassword(await dummyPinHash(), input.password); // same work, same timing
    throw failed();
  }
  if (a.lockedUntil && a.lockedUntil > new Date()) {
    throw new ApiError(423, "ADMIN_LOCKED", "Too many failed sign-ins. Try again in 15 minutes.",
      { retryAfterSeconds: Math.ceil((a.lockedUntil.getTime() - Date.now()) / 1000) });
  }
  const passwordOk = await verifyPassword(a.passwordHash, input.password);
  const step = a.totpSecret ? verifyTotp(openSecret(a.totpSecret), input.totp) : null;
  const reused = step !== null && a.totpLastStep !== null && step <= a.totpLastStep;
  if (!passwordOk || step === null || reused) {
    const n = a.failedAttempts + 1;
    await db.update(adminUsers).set(n >= ADMIN_LOCK_AFTER
      ? { failedAttempts: 0, lockedUntil: new Date(Date.now() + ADMIN_LOCK_MS) }
      : { failedAttempts: n }).where(eq(adminUsers.id, a.id));
    throw failed();
  }
  await db.update(adminUsers).set({ failedAttempts: 0, lockedUntil: null, totpLastStep: step, lastSignInAt: new Date() })
    .where(eq(adminUsers.id, a.id));
  return { token: await signAdminToken(a.id), admin: adminOut(a) };
}

const adminOut = (a: Admin) => ({ id: a.id, email: a.email, displayName: a.displayName });

// ---------- The admin session cookie ----------
export const ADMIN_COOKIE = "ts_admin";

/** HttpOnly: page scripts can't read it. SameSite=Strict: other sites can't send it. Only sent to the admin API. */
export function adminCookie(token: string | null) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return token
    ? `${ADMIN_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=${ADMIN_TTL_SECONDS}${secure}`
    : `${ADMIN_COOKIE}=; HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=0${secure}`;
}

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

/**
 * A change must come from a page on this same site. Compares host names only: behind Caddy the app itself is reached
 * over plain http inside Docker, while the browser's Origin says https, so the full origins never match.
 */
function sameSite(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // not sent by a browser making a cross-site request
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host).split(",")[0].trim();
  try { return new URL(origin).host === host; } catch { return false; }
}

/**
 * Every admin request: a valid admin cookie from an admin who is still allowed in.
 * Changes must also come from this site (Origin check), on top of SameSite=Strict.
 */
export async function requireAdmin(req: Request) {
  const token = readCookie(req, ADMIN_COOKIE);
  if (!token) throw new ApiError(401, "UNAUTHENTICATED", "Sign in to the admin console.");
  if (req.method !== "GET" && !sameSite(req)) throw new ApiError(403, "FORBIDDEN", "Cross-site request refused.");
  const t = await verifyToken(token, "admin");
  const db = await getDb();
  const [a] = await db.select().from(adminUsers).where(and(eq(adminUsers.id, t.sub), isNull(adminUsers.disabledAt))).limit(1);
  if (!a) throw new ApiError(401, "UNAUTHENTICATED", "Sign in to the admin console.");
  return { db, admin: adminOut(a) };
}

// ---------- Owners ----------
type PinStatus = "own" | "temporary" | "temporary_expired" | "locked";

function pinStatus(u: typeof users.$inferSelect): PinStatus {
  if (u.pinLockLevel >= 2 || (u.lockedUntil && u.lockedUntil > new Date())) return "locked";
  if (u.pinIsTemporary) return u.pinExpiresAt && u.pinExpiresAt > new Date() ? "temporary" : "temporary_expired";
  return "own";
}

async function ownersOut(db: DB, rows: (typeof users.$inferSelect)[]) {
  if (!rows.length) return [];
  const ids = rows.map((u) => u.id);
  const [rests, devices, lastIn] = await Promise.all([
    db.select({ userId: restaurantMembers.userId, id: restaurants.id, name: restaurants.name, role: restaurantMembers.role })
      .from(restaurantMembers).innerJoin(restaurants, eq(restaurants.id, restaurantMembers.restaurantId))
      .where(and(inArray(restaurantMembers.userId, ids), isNull(restaurants.archivedAt))),
    db.select({ userId: userSessions.userId, n: sql<number>`count(distinct ${userSessions.deviceId})::int` })
      .from(userSessions)
      .where(and(inArray(userSessions.userId, ids), isNull(userSessions.revokedAt), sql`${userSessions.expiresAt} > now()`))
      .groupBy(userSessions.userId),
    db.select({ userId: authEvents.userId, at: sql<Date>`max(${authEvents.createdAt})` })
      .from(authEvents).where(and(inArray(authEvents.userId, ids), inArray(authEvents.event, ["pin_ok", "pin_set"])))
      .groupBy(authEvents.userId),
  ]);
  return rows.map((u) => ({
    id: u.id, displayName: u.displayName, phone: u.phone, isActive: u.isActive,
    pinStatus: pinStatus(u),
    temporaryPinExpiresAt: u.pinIsTemporary ? u.pinExpiresAt : null,
    pinSetAt: u.pinSetAt,
    lockedUntil: u.pinLockLevel >= 2 ? null : u.lockedUntil && u.lockedUntil > new Date() ? u.lockedUntil : null,
    restaurants: rests.filter((r) => r.userId === u.id).map(({ id, name, role }) => ({ id, name, role })),
    devices: devices.find((d) => d.userId === u.id)?.n ?? 0,
    lastSignInAt: lastIn.find((l) => l.userId === u.id)?.at ?? null,
    createdAt: u.createdAt,
  }));
}
export type AdminOwner = Awaited<ReturnType<typeof ownersOut>>[number];

/** Owners, newest first. q matches name, phone (any format) or restaurant name. */
export async function listOwnersForAdmin(db: DB, q: string | null) {
  let where;
  const term = q?.trim();
  if (term) {
    const digits = term.replace(/\D/g, "");
    const byRestaurant = db.select({ id: restaurantMembers.userId }).from(restaurantMembers)
      .innerJoin(restaurants, eq(restaurants.id, restaurantMembers.restaurantId)).where(ilike(restaurants.name, `%${term}%`));
    where = or(
      ilike(users.displayName, `%${term}%`),
      digits.length >= 3 ? ilike(users.phone, `%${digits.replace(/^0/, "")}%`) : undefined,
      inArray(users.id, byRestaurant),
    );
  }
  const rows = await db.select().from(users).where(where).orderBy(desc(users.createdAt)).limit(200);
  return { data: await ownersOut(db, rows) };
}

async function ownerById(db: DB, userIdParam: string) {
  if (!z.uuid().safeParse(userIdParam).success) throw new ApiError(404, "NOT_FOUND", "Not found.");
  const [u] = await db.select().from(users).where(eq(users.id, userIdParam)).limit(1);
  if (!u) throw new ApiError(404, "NOT_FOUND", "Not found.");
  return u;
}

export async function getOwnerForAdmin(db: DB, userId: string) {
  return (await ownersOut(db, [await ownerById(db, userId)]))[0];
}

export const NewOwnerInput = z.object({
  displayName: z.string().trim().min(1).max(80),
  phone: z.string().trim().min(9).max(20),
  restaurantName: z.string().trim().max(120).nullish().transform((v) => v || undefined),
  locale: z.enum(["en", "th"]).default("th"),
});

export async function createOwnerByAdmin(db: DB, adminId: string, input: z.infer<typeof NewOwnerInput>) {
  const r = await createOwner(db, input, adminId);
  return { owner: await getOwnerForAdmin(db, r.user.id), temporaryPin: r.tempPin, temporaryPinExpiresAt: r.expiresAt };
}

export async function resetPinByAdmin(db: DB, adminId: string, userId: string) {
  const u = await ownerById(db, userId);
  const r = await issueTempPin(db, u.phone, adminId);
  return { owner: await getOwnerForAdmin(db, u.id), temporaryPin: r.tempPin, temporaryPinExpiresAt: r.expiresAt };
}

async function revokeAll(db: DB, userId: string) {
  const now = new Date();
  await db.update(userSessions).set({ revokedAt: now }).where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)));
  await db.update(userDevices).set({ revokedAt: now }).where(and(eq(userDevices.userId, userId), isNull(userDevices.revokedAt)));
}

/** Lost or stolen tablet: every device signs out now; the owner signs in again with their PIN. */
export async function signOutEverywhere(db: DB, adminId: string, userId: string) {
  const u = await ownerById(db, userId);
  await revokeAll(db, u.id);
  await db.insert(authEvents).values({ event: "signed_out_everywhere", userId: u.id, phone: u.phone, adminId });
  return getOwnerForAdmin(db, u.id);
}

export const OwnerPatchInput = z.object({
  displayName: z.string().trim().min(1).max(80).optional(),
  phone: z.string().trim().min(9).max(20).optional(),
  isActive: z.boolean().optional(),
});

/** Name, phone, or turn the account off/on. A new phone or turning it off signs every device out. */
export async function updateOwnerByAdmin(db: DB, adminId: string, userId: string, patch: z.infer<typeof OwnerPatchInput>) {
  const u = await ownerById(db, userId);
  const set: Partial<typeof users.$inferInsert> = {};
  if (patch.displayName !== undefined && patch.displayName !== u.displayName) set.displayName = patch.displayName;
  if (patch.phone !== undefined) {
    const phone = toE164(patch.phone);
    if (phone !== u.phone) {
      const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.phone, phone)).limit(1);
      if (taken) throw new ApiError(409, "PHONE_TAKEN", `Another account already uses ${phone}.`, { fields: { phone: "taken" } });
      set.phone = phone;
    }
  }
  if (patch.isActive !== undefined && patch.isActive !== u.isActive) set.isActive = patch.isActive;
  if (!Object.keys(set).length) return getOwnerForAdmin(db, u.id);
  await db.update(users).set(set).where(eq(users.id, u.id));
  if (set.phone || set.isActive === false) await revokeAll(db, u.id);
  const event = set.isActive === false ? "account_disabled" : set.isActive === true ? "account_enabled" : "profile_changed";
  await db.insert(authEvents).values({ event, userId: u.id, phone: set.phone ?? u.phone, adminId });
  return getOwnerForAdmin(db, u.id);
}

/** Sign-in history for support calls ("I can't get in"). */
export async function ownerEvents(db: DB, userId: string) {
  const u = await ownerById(db, userId);
  const rows = await db.select({
    event: authEvents.event, deviceId: authEvents.deviceId, adminEmail: adminUsers.email, createdAt: authEvents.createdAt,
  }).from(authEvents).leftJoin(adminUsers, eq(adminUsers.id, authEvents.adminId))
    .where(eq(authEvents.userId, u.id)).orderBy(desc(authEvents.createdAt)).limit(50);
  const devices = await db.select({ deviceId: userDevices.deviceId, deviceName: userDevices.deviceName }).from(userDevices).where(eq(userDevices.userId, u.id));
  return { data: rows.map((r) => ({ ...r, deviceName: devices.find((d) => d.deviceId === r.deviceId)?.deviceName ?? null })) };
}
