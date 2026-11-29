import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { resetRateLimits } from "@/server/rate-limit";
import { createOwner, issueTempPin } from "@/server/accounts";
import { users, authEvents } from "@/server/schema";
import { POST as pinRoute } from "@/app/api/v1/auth/pin/route";
import { POST as setRoute } from "@/app/api/v1/auth/pin/set/route";
import { POST as refreshRoute } from "@/app/api/v1/auth/refresh/route";
import { POST as signOutRoute } from "@/app/api/v1/auth/sign-out/route";
import { GET as meRoute } from "@/app/api/v1/me/route";
import { GET as listRestaurants, POST as createRestaurantRoute } from "@/app/api/v1/restaurants/route";

const DEVICE = "tablet-device-id-0001";
const post = (body: unknown, token?: string) =>
  new Request("http://test/api", {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
const get = (token?: string) => new Request("http://test/api", { headers: token ? { authorization: `Bearer ${token}` } : {} });
const signIn = (phone: string, pin: string) => pinRoute(post({ phone, pin, deviceId: DEVICE, deviceName: "Counter iPad" }), undefined);

let ownerPin = "";

beforeAll(async () => {
  const db = await getDb();
  const r = await createOwner(db, { displayName: "Malee", phone: "089-999-9999", restaurantName: "Krua Malee" });
  ownerPin = r.tempPin;
});
beforeEach(async () => resetRateLimits(await getDb()));

describe("first sign-in with the admin's temporary PIN", () => {
  it("asks the owner to choose their own PIN, then signs them in", async () => {
    const res = await signIn("0899999999", ownerPin);
    expect(res.status).toBe(200);
    const step = await res.json();
    expect(step).toMatchObject({ next: "set_pin", displayName: "Malee" });

    const weak = await setRoute(post({ setupToken: step.setupToken, pin: "123456" }), undefined);
    expect((await weak.json()).error.code).toBe("PIN_TOO_WEAK");
    const same = await setRoute(post({ setupToken: step.setupToken, pin: ownerPin }), undefined);
    expect((await same.json()).error.code).toBe("PIN_SAME_AS_TEMPORARY");

    const done = await setRoute(post({ setupToken: step.setupToken, pin: "482615" }), undefined);
    expect(done.status).toBe(200);
    const session = await done.json();
    expect(session.me.restaurants).toEqual([expect.objectContaining({ name: "Krua Malee", role: "owner" })]);
    expect(session.accessToken).toBeTruthy();
  });

  it("no longer accepts the temporary PIN afterwards", async () => {
    const res = await signIn("0899999999", ownerPin);
    expect((await res.json()).error.code).toBe("PIN_WRONG");
  });
});

describe("daily sign-in, tokens and sign-out", () => {
  it("signs in with phone + own PIN and reaches protected endpoints", async () => {
    const s = await (await signIn("089 999 9999", "482615")).json();
    const me = await meRoute(get(s.accessToken), undefined);
    expect(me.status).toBe(200);
    expect((await me.json()).phone).toBe("+66899999999");
    expect((await meRoute(get(), undefined)).status).toBe(401);
  });

  it("rotates refresh tokens and ends the session if an old one is reused", async () => {
    const s = await (await signIn("0899999999", "482615")).json();
    const r1 = await (await refreshRoute(post({ refreshToken: s.refreshToken }), undefined)).json();
    expect(r1.refreshToken).not.toBe(s.refreshToken);
    const reuse = await refreshRoute(post({ refreshToken: s.refreshToken }), undefined);
    expect(reuse.status).toBe(401);
    // the stolen-token check revoked the session, so even the newest token is dead now
    expect((await refreshRoute(post({ refreshToken: r1.refreshToken }), undefined)).status).toBe(401);
    expect((await meRoute(get(r1.accessToken), undefined)).status).toBe(401);
  });

  it("signs out this device", async () => {
    const s = await (await signIn("0899999999", "482615")).json();
    expect((await signOutRoute(post({}, s.accessToken), undefined)).status).toBe(204);
    expect((await meRoute(get(s.accessToken), undefined)).status).toBe(401);
  });
});

describe("protection against guessing", () => {
  it("answers an unknown number exactly like a wrong PIN", async () => {
    const res = await signIn("0811112222", "394817");
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe("PIN_WRONG");
    expect(body.error.details.attemptsLeft).toBeGreaterThan(0);
  });

  it("locks for 5 minutes after 5 wrong PINs, and needs an admin after 15", async () => {
    const db = await getDb();
    await createOwner(db, { displayName: "Lek", phone: "0866666666" });
    for (let i = 1; i <= 4; i++) expect((await signIn("0866666666", "000111")).status).toBe(401);
    const fifth = await signIn("0866666666", "000111");
    expect(fifth.status).toBe(423);
    expect((await fifth.json()).error.details.retryAfterSeconds).toBeGreaterThan(250);

    // jump to 14 failures with the lock expired, then one more wrong PIN locks it for good
    await db.update(users).set({ failedPinAttempts: 14, lockedUntil: null }).where(eq(users.phone, "+66866666666"));
    const fifteenth = await signIn("0866666666", "000111");
    expect(fifteenth.status).toBe(423);
    expect((await fifteenth.json()).error.details.retryAfterSeconds).toBeNull();

    // the admin's new temporary PIN unlocks it
    const fresh = await issueTempPin(db, "0866666666");
    expect((await (await signIn("0866666666", fresh.tempPin)).json()).next).toBe("set_pin");
  });

  it("rejects an expired temporary PIN", async () => {
    const db = await getDb();
    const r = await createOwner(db, { displayName: "Nok", phone: "0877777777" });
    await db.update(users).set({ pinExpiresAt: new Date(Date.now() - 1000) }).where(eq(users.id, r.user.id));
    expect((await (await signIn("0877777777", r.tempPin)).json()).error.code).toBe("TEMP_PIN_EXPIRED");
  });

  it("rate-limits one device after 10 tries a minute", async () => {
    let last: Response | undefined;
    for (let i = 0; i < 11; i++) last = await signIn("0811113333", "394817");
    expect(last!.status).toBe(429);
    expect(last!.headers.get("Retry-After")).toBeTruthy();
  });

  it("keeps an audit trail", async () => {
    const db = await getDb();
    const events = await db.select({ e: authEvents.event }).from(authEvents);
    const kinds = new Set(events.map((x) => x.e));
    for (const k of ["account_created", "temp_pin_issued", "pin_set", "pin_ok", "pin_wrong", "locked", "sign_out", "temp_pin_expired"]) {
      expect(kinds.has(k as never)).toBe(true);
    }
  });
});

describe("restaurants", () => {
  it("creates a restaurant with the caller as owner and validates input", async () => {
    const s = await (await signIn("0899999999", "482615")).json();
    const bad = await createRestaurantRoute(post({ name: "" }, s.accessToken), undefined);
    expect(bad.status).toBe(422);
    const res = await createRestaurantRoute(post({ name: "Noodle Corner", promptpayId: "081-234-5678", serviceRateBp: 1000 }, s.accessToken), undefined);
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ name: "Noodle Corner", promptpayType: "mobile", promptpayId: "0812345678", myRole: "owner" });
    const list = await (await listRestaurants(get(s.accessToken), undefined)).json();
    expect(list.data.map((r: { name: string }) => r.name)).toEqual(["Krua Malee", "Noodle Corner"]);
  });
});
