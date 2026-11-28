/**
 * Server secrets. Read lazily (at request time), so `next build` never needs them.
 * In production every value must be set; in development a clearly fake default is used.
 */
function need(name: string, devDefault: string): string {
  const value = process.env[name];
  if (value) return value;
  if (process.env.NODE_ENV === "production") throw new Error(`Environment variable ${name} must be set in production`);
  return devDefault;
}

export const env = {
  /** HMAC key for access and setup tokens. At least 32 random characters. */
  get jwtSecret() { return need("JWT_SECRET", "dev-only-jwt-secret-change-me-0123456789"); },
  /** Pepper mixed into every PIN hash. Kept outside the database, so a leaked database alone can't be brute-forced. */
  get pinPepper() { return need("PIN_PEPPER", "dev-only-pin-pepper"); },
};
