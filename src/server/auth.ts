import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb, type DB } from "./db";
import { authEvents, userDevices, userSessions, users, type AuthEvent } from "./schema";
import { ApiError } from "./http";
import { hit, rateLimit } from "./rate-limit";
import {
  ACCESS_TTL_SECONDS, REFRESH_TTL_DAYS, dummyPinHash, hashPin, isWeakPin, newRefreshToken, sha256,
  signAccessToken, signSetupToken, toE164, verifyPin, verifyToken,
} from "./security";
import { getMe } from "./accounts";

type User = typeof users.$inferSelect;

async function log(db: DB, event: AuthEvent, v: { userId?: string | null; phone?: string | null; deviceId?: string | null }) {
  await db.insert(authEvents).values({ event, userId: v.userId ?? null, phone: v.phone ?? null, deviceId: v.deviceId ?? null });
}

/** Unknown numbers get the same answer as a wrong PIN, including a believable "tries left" count (kept in Postgres). */

const LOCK_5_MIN = 5 * 60_000;
const LOCK_1_HOUR = 60 * 60_000;

function wrongPin(attemptsLeft: number): ApiError {
  return new ApiError(401, "PIN_WRONG", "Wrong phone number or PIN.", { attemptsLeft });
}
function locked(until: Date | null): ApiError {
  const seconds = until ? Math.max(1, Math.ceil((until.getTime() - Date.now()) / 1000)) : null;
  return new ApiError(
    423, "PIN_LOCKED",
    seconds ? "Too many wrong PINs. Try again later." : "This account is locked. Ask Tablestand support for a temporary PIN.",
    { retryAfterSeconds: seconds },
  );
}

export type SignInInput = { phone: string; pin: string; deviceId: string; deviceName?: string | null };

/** POST /auth/pin — the only way to sign in. */
export async function signInWithPin(db: DB, input: SignInInput, ip: string) {
  await rateLimit(db, `pin:device:${input.deviceId}`, 10, 60_000);
  await rateLimit(db, `pin:ip:${ip}`, 30, 60 * 60_000);
  const phone = toE164(input.phone);
  await rateLimit(db, `pin:phone:${phone}`, 15, 60 * 60_000);

  const [u] = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
  if (!u || !u.isActive) {
    await verifyPin(await dummyPinHash(), input.pin); // same work, same timing
    await log(db, "pin_wrong", { phone, deviceId: input.deviceId });
    const n = Math.min((await hit(db, `ghost:${phone}`, 60 * 60_000)).count, 4);
    throw wrongPin(5 - n);
  }

  const now = new Date();
  if (u.pinLockLevel >= 2) throw locked(null);
  if (u.lockedUntil && u.lockedUntil > now) throw locked(u.lockedUntil);

  if (!(await verifyPin(u.pinHash, input.pin))) {
    const failed = u.failedPinAttempts + 1;
    const patch: Partial<User> = { failedPinAttempts: failed };
    let lockedNow = false;
    if (failed >= 15) { patch.pinLockLevel = 2; lockedNow = true; }
    else if (failed % 5 === 0) {
      patch.pinLockLevel = failed === 5 ? 0 : 1;
      patch.lockedUntil = new Date(now.getTime() + (failed === 5 ? LOCK_5_MIN : LOCK_1_HOUR));
      lockedNow = true;
    }
    await db.update(users).set(patch).where(eq(users.id, u.id));
    await log(db, lockedNow ? "locked" : "pin_wrong", { userId: u.id, phone, deviceId: input.deviceId });
    if (lockedNow) throw locked(patch.pinLockLevel === 2 ? null : patch.lockedUntil!);
    throw wrongPin(5 - (failed % 5));
  }

  await db.update(users).set({ failedPinAttempts: 0, pinLockLevel: 0, lockedUntil: null }).where(eq(users.id, u.id));

  if (u.pinIsTemporary) {
    if (!u.pinExpiresAt || u.pinExpiresAt < now) {
      await log(db, "temp_pin_expired", { userId: u.id, phone, deviceId: input.deviceId });
      throw new ApiError(401, "TEMP_PIN_EXPIRED", "This temporary PIN has expired. Contact Tablestand support for a new one.");
    }
    return { next: "set_pin" as const, setupToken: await signSetupToken(u.id, input.deviceId, input.deviceName), displayName: u.displayName };
  }

  await log(db, "pin_ok", { userId: u.id, phone, deviceId: input.deviceId });
  return createSession(db, u.id, input.deviceId, input.deviceName);
}

/** POST /auth/pin/set — swap the admin's temporary PIN for the owner's own. */
export async function setOwnPin(db: DB, input: { setupToken: string; pin: string }) {
  const t = await verifyToken(input.setupToken, "pin_setup");
  const [u] = await db.select().from(users).where(eq(users.id, t.sub)).limit(1);
  if (!u || !u.isActive || !u.pinIsTemporary) throw new ApiError(401, "UNAUTHENTICATED", "This setup link is no longer valid. Sign in again.");
  if (isWeakPin(input.pin)) throw new ApiError(422, "PIN_TOO_WEAK", "That PIN is too easy to guess. Avoid repeated or sequential digits.");
  if (await verifyPin(u.pinHash, input.pin)) throw new ApiError(422, "PIN_SAME_AS_TEMPORARY", "Choose a new PIN, not the temporary one.");

  await db.update(users)
    .set({ pinHash: await hashPin(input.pin), pinIsTemporary: false, pinExpiresAt: null, pinSetAt: new Date(), failedPinAttempts: 0, pinLockLevel: 0, lockedUntil: null })
    .where(eq(users.id, u.id));
  await log(db, "pin_set", { userId: u.id, phone: u.phone, deviceId: t.dev });
  return createSession(db, u.id, t.dev!, t.dn);
}

export async function createSession(db: DB, userId: string, deviceId: string, deviceName?: string | null) {
  const sessionId = crypto.randomUUID();
  const refreshToken = newRefreshToken(sessionId);
  await db.insert(userSessions).values({
    id: sessionId, userId, deviceId, deviceName: deviceName ?? null,
    refreshTokenHash: sha256(refreshToken),
    expiresAt: new Date(Date.now() + REFRESH_TTL_DAYS * 86_400_000),
  });
  await db.insert(userDevices)
    .values({ userId, deviceId, deviceName: deviceName ?? null, lastUsedAt: new Date() })
    .onConflictDoUpdate({
      target: [userDevices.userId, userDevices.deviceId],
      set: { lastUsedAt: new Date(), revokedAt: null, deviceName: sql`coalesce(excluded.device_name, ${userDevices.deviceName})` },
    });
  return {
    accessToken: await signAccessToken(userId, sessionId),
    refreshToken,
    expiresIn: ACCESS_TTL_SECONDS,
    me: await getMe(db, userId),
  };
}

/** POST /auth/refresh — rotate the refresh token. Reusing an old one ends the session (it was probably stolen). */
export async function refreshSession(db: DB, refreshToken: string) {
  const sessionId = refreshToken.split(".")[0];
  const invalid = new ApiError(401, "UNAUTHENTICATED", "Your session has ended. Sign in again.");
  if (!/^[0-9a-f-]{36}$/.test(sessionId)) throw invalid;
  const [s] = await db.select().from(userSessions).where(eq(userSessions.id, sessionId)).limit(1);
  if (!s || s.revokedAt || s.expiresAt < new Date()) throw invalid;
  if (sha256(refreshToken) !== s.refreshTokenHash) {
    await db.update(userSessions).set({ revokedAt: new Date() }).where(eq(userSessions.id, s.id));
    throw invalid;
  }
  const [u] = await db.select({ isActive: users.isActive }).from(users).where(eq(users.id, s.userId)).limit(1);
  if (!u?.isActive) throw invalid;

  const next = newRefreshToken(s.id);
  await db.update(userSessions).set({ refreshTokenHash: sha256(next), lastSeenAt: new Date() }).where(eq(userSessions.id, s.id));
  return { accessToken: await signAccessToken(s.userId, s.id), refreshToken: next, expiresIn: ACCESS_TTL_SECONDS, me: await getMe(db, s.userId) };
}

/**
 * Reads and checks the bearer token on every protected request.
 * The request header is read before the database is touched, so Next never tries to prerender these routes.
 */
export async function requireAuth(req: Request): Promise<{ userId: string; sessionId: string; db: DB }> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) throw new ApiError(401, "UNAUTHENTICATED", "Sign in to continue.");
  const t = await verifyToken(token, "access");
  const db = await getDb();
  const [s] = await db
    .select({ id: userSessions.id })
    .from(userSessions)
    .innerJoin(users, eq(users.id, userSessions.userId))
    .where(and(eq(userSessions.id, t.sid!), eq(userSessions.userId, t.sub), isNull(userSessions.revokedAt), eq(users.isActive, true)))
    .limit(1);
  if (!s) throw new ApiError(401, "UNAUTHENTICATED", "Your session has ended. Sign in again.");
  return { userId: t.sub, sessionId: s.id, db };
}

/** POST /auth/sign-out */
export async function signOut(db: DB, auth: { userId: string; sessionId: string }) {
  const [s] = await db.update(userSessions).set({ revokedAt: new Date() }).where(eq(userSessions.id, auth.sessionId)).returning({ deviceId: userSessions.deviceId });
  await log(db, "sign_out", { userId: auth.userId, deviceId: s?.deviceId });
}
