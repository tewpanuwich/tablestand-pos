import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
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

type TokenKind = "access" | "pin_setup" | "admin";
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

// ---------- Admin accounts ----------
export const ADMIN_TTL_SECONDS = 8 * 3600; // one working day; then sign in again with password + 2FA code
export const signAdminToken = (adminId: string) => sign("admin", adminId, {}, ADMIN_TTL_SECONDS);

/** Admin passwords use the same argon2id + pepper as PINs. */
export const hashPassword = (password: string) => hash(password, { ...ARGON, secret: pepper() });
export const verifyPassword = (passwordHash: string, password: string) =>
  verify(passwordHash, password, { secret: pepper() }).catch(() => false);

/** A random password that's easy to type: 4 groups of 5 letters and digits (about 100 bits). */
export function generatePassword(): string {
  const chars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/l/I
  return Array.from({ length: 4 }, () => Array.from({ length: 5 }, () => chars[randomInt(chars.length)]).join("")).join("-");
}

// ---------- 2FA codes (TOTP, RFC 6238: Google Authenticator, Microsoft Authenticator, 1Password …) ----------
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(text: string): Buffer {
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const c of text.replace(/=+$/, "").toUpperCase()) {
    const i = B32.indexOf(c);
    if (i < 0) throw new Error("not base32");
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export const TOTP_STEP_SECONDS = 30;
export const totpStep = (at = Date.now()) => Math.floor(at / 1000 / TOTP_STEP_SECONDS);

/** The 6-digit code an authenticator app shows for this secret and 30-second step. */
export function totpCode(secretBase32: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", base32Decode(secretBase32)).update(counter).digest();
  const o = mac[mac.length - 1] & 15;
  const n = ((mac[o] & 0x7f) << 24) | (mac[o + 1] << 16) | (mac[o + 2] << 8) | mac[o + 3];
  return String(n % 1_000_000).padStart(6, "0");
}

/**
 * Checks a code against the current step and one step either side (phone clocks drift a little).
 * Returns the matching step, so the caller can refuse a code that was already used.
 */
export function verifyTotp(secretBase32: string, code: string, at = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = totpStep(at);
  for (const step of [now - 1, now, now + 1]) {
    const expected = Buffer.from(totpCode(secretBase32, step));
    if (timingSafeEqual(expected, Buffer.from(code))) return step;
  }
  return null;
}

export const newTotpSecret = () => base32Encode(randomBytes(20));
export const totpUri = (secretBase32: string, email: string) =>
  `otpauth://totp/${encodeURIComponent(`Tablestand:${email}`)}?secret=${secretBase32}&issuer=Tablestand&algorithm=SHA1&digits=6&period=30`;

/** The 2FA secret is stored encrypted with a key derived from PIN_PEPPER, so the database alone can't make codes. */
const secretKey = () => createHash("sha256").update(`tablestand:totp:${env.pinPepper}`).digest();
export function sealSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", secretKey(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), data.toString("base64url"), c.getAuthTag().toString("base64url")].join(".");
}
export function openSecret(sealed: string): string {
  const [v, iv, data, tag] = sealed.split(".");
  if (v !== "v1") throw new Error("unknown secret format");
  const d = createDecipheriv("aes-256-gcm", secretKey(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}
