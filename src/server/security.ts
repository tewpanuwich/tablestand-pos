import { createHash, randomBytes, randomInt } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { SignJWT, jwtVerify } from "jose";
import { env } from "./env";
import { ApiError } from "./http";

// ---------- Phone numbers ----------
/** "081-234-5678", "0812345678" or "+66812345678" -> "+66812345678". */
export function toE164(input: string): string {
  const d = input.replace(/\D/g, "");
  if (/^0\d{9}$/.test(d)) return "+66" + d.slice(1);
  if (/^66\d{9}$/.test(d)) return "+" + d;
  throw new ApiError(422, "VALIDATION_FAILED", "Enter a 10-digit Thai mobile number that starts with 0.", { fields: { phone: "invalid" } });
}

// ---------- PINs ----------
const pepper = () => new TextEncoder().encode(env.pinPepper);
// argon2id with the OWASP-recommended minimum cost; `secret` is the pepper.
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPin = (pin: string) => hash(pin, { ...ARGON, secret: pepper() });
export const verifyPin = (pinHash: string, pin: string) => verify(pinHash, pin, { secret: pepper() }).catch(() => false);

/** Repeated (111111) or sequential (123456, 654321) PINs are rejected. */
export const isWeakPin = (p: string) => /^(\d)\1{5}$/.test(p) || "0123456789".includes(p) || "9876543210".includes(p);

/** A random, non-weak 6-digit PIN from a cryptographically secure source. */
export function generateTempPin(): string {
  let p: string;
  do p = String(randomInt(0, 1_000_000)).padStart(6, "0");
  while (isWeakPin(p));
  return p;
}

// A real hash to verify against when the phone number has no account, so both cases take the same time.
let dummy: Promise<string> | null = null;
export const dummyPinHash = () => (dummy ??= hashPin("000000-not-a-real-pin"));

// ---------- Tokens ----------
const key = () => new TextEncoder().encode(env.jwtSecret);
export const ACCESS_TTL_SECONDS = 15 * 60;
export const SETUP_TTL_SECONDS = 10 * 60;
export const REFRESH_TTL_DAYS = 30;

type TokenKind = "access" | "pin_setup";
async function sign(kind: TokenKind, subject: string, claims: Record<string, string>, ttlSeconds: number) {
  return new SignJWT({ ...claims, typ: kind })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(subject)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(key());
}
export const signAccessToken = (userId: string, sessionId: string) => sign("access", userId, { sid: sessionId }, ACCESS_TTL_SECONDS);
export const signSetupToken = (userId: string, deviceId: string, deviceName?: string | null) =>
  sign("pin_setup", userId, { dev: deviceId, ...(deviceName ? { dn: deviceName } : {}) }, SETUP_TTL_SECONDS);

export async function verifyToken(token: string, kind: TokenKind) {
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    if (payload.typ !== kind || typeof payload.sub !== "string") throw new Error("wrong token type");
    return payload as typeof payload & { sub: string; sid?: string; dev?: string; dn?: string };
  } catch {
    throw new ApiError(401, "UNAUTHENTICATED", "Your session has ended. Sign in again.");
  }
}

/** Refresh tokens are "<sessionId>.<secret>"; only a SHA-256 of the whole token is stored. */
export const newRefreshToken = (sessionId: string) => `${sessionId}.${randomBytes(32).toString("base64url")}`;
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
