import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { resetRateLimits } from "@/server/rate-limit";
import { createAdmin } from "@/server/admin";
import { createSession } from "@/server/auth";
import { createOwner } from "@/server/accounts";
import { adminUsers, authEvents } from "@/server/schema";
import { openSecret, totpCode, totpStep } from "@/server/security";
import { POST as signInRoute } from "@/app/api/admin/v1/auth/sign-in/route";
import { POST as signOutRoute } from "@/app/api/admin/v1/auth/sign-out/route";
import { GET as meRoute } from "@/app/api/admin/v1/me/route";
import { GET as ownersGet, POST as ownersPost } from "@/app/api/admin/v1/owners/route";
import { PATCH as ownerPatch } from "@/app/api/admin/v1/owners/[userId]/route";
import { POST as resetPinRoute } from "@/app/api/admin/v1/owners/[userId]/reset-pin/route";
import { POST as signOutEverywhereRoute } from "@/app/api/admin/v1/owners/[userId]/sign-out-everywhere/route";
import { GET as eventsRoute } from "@/app/api/admin/v1/owners/[userId]/events/route";
import { POST as pinRoute } from "@/app/api/v1/auth/pin/route";
import { POST as pinSetRoute } from "@/app/api/v1/auth/pin/set/route";

const URL0 = "http://test.local/api/admin/v1/x";
const json = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(URL0, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
const ctx = (p: Record<string, string>) => ({ params: Promise.resolve(p) }) as never;

let email = "", password = "", secret = "";
let clock = Date.parse("2026-11-29T03:00:00Z");
/** Each sign-in moves the clock to the next 30-second step, because a 2FA code can only be used once. */
const nextCode = () => { clock += 30_000; vi.setSystemTime(clock); return totpCode(secret, totpStep(clock)); };
const signIn = (over: Partial<{ email: string; password: string; totp: string }> = {}) =>
  signInRoute(json("POST", { email, password, totp: nextCode(), ...over }), undefined);
let cookie = "";
const as = (method: string, body?: unknown, extra: Record<string, string> = {}) => json(method, body, { cookie, ...extra });

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(clock);
  const db = await getDb();
  const r = await createAdmin(db, { email: "Ops@Tablestand.test", displayName: "Ops" });
  email = r.admin.email; password = r.password; secret = r.totpSecret;
});
afterAll(() => { vi.useRealTimers(); });
beforeEach(async () => resetRateLimits(await getDb()));

describe("admin accounts", () => {
  it("stores a strong password hash and an encrypted 2FA secret, never the plain values", async () => {
    const db = await getDb();
    const [a] = await db.select().from(adminUsers).where(eq(adminUsers.email, "ops@tablestand.test"));
    expect(password).toMatch(/^[A-Za-z0-9]{5}(-[A-Za-z0-9]{5}){3}$/);
    expect(a.passwordHash).toMatch(/^\$argon2id\$/);
    expect(a.totpSecret).not.toContain(secret);
    expect(openSecret(a.totpSecret!)).toBe(secret);
  });
});

describe("admin sign-in", () => {
  it("gives the same answer for a wrong email, password or code", async () => {
    for (const over of [{ email: "nobody@x.test" }, { password: "wrong-password" }, { totp: "000000" }]) {
      const res = await signIn(over);
      expect(res.status).toBe(401);
      expect((await res.json()).error).toMatchObject({ code: "ADMIN_SIGN_IN_FAILED", message: "Wrong email, password or code." });
    }
  });

  it("signs in with password + current code and sets a locked-down cookie", async () => {
    const res = await signIn({ email: "OPS@tablestand.test" }); // email is not case-sensitive
    expect(res.status).toBe(200);
    expect((await res.json()).admin).toMatchObject({ email: "ops@tablestand.test", displayName: "Ops" });
    const c = res.headers.get("set-cookie")!;
    expect(c).toMatch(/^ts_admin=ey/);
    expect(c).toContain("HttpOnly");
    expect(c).toContain("SameSite=Strict");
    expect(c).toContain("Path=/api/admin");
    cookie = c.split(";")[0];
    expect((await meRoute(as("GET"), undefined)).status).toBe(200);
  });

  it("refuses a 2FA code that was already used", async () => {
    const code = nextCode();
    expect((await signIn({ totp: code })).status).toBe(200);
    expect((await signIn({ totp: code })).status).toBe(401);
  });

  it("locks the account for 15 minutes after 5 failures", async () => {
    for (let i = 0; i < 5; i++) await signIn({ password: "nope" });
    const locked = await signIn();
    expect(locked.status).toBe(423);
    expect((await locked.json()).error.code).toBe("ADMIN_LOCKED");
    clock += 16 * 60_000;
    expect((await signIn()).status).toBe(200);
  });

  it("sign-out clears the cookie", async () => {
    const res = await signOutRoute(as("POST"), undefined);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});

describe("who may use the admin API", () => {
  it("needs the admin cookie; an owner's POS token is not enough", async () => {
    expect((await ownersGet(json("GET"), undefined)).status).toBe(401);
    const db = await getDb();
    const o = await createOwner(db, { displayName: "Sneaky", phone: "0890000001" });
    const pos = await createSession(db, o.user.id, "device-sneaky-000001");
    expect((await ownersGet(json("GET", undefined, { cookie: `ts_admin=${pos.accessToken}` }), undefined)).status).toBe(401);
    expect((await ownersGet(json("GET", undefined, { authorization: `Bearer ${pos.accessToken}` }), undefined)).status).toBe(401);
  });

  it("accepts changes from its own site behind an HTTPS proxy (browser says https, the app sees http)", async () => {
    const res = await ownersPost(as("POST", { displayName: "Via proxy", phone: "0890000003" }, { origin: "https://test.local" }), undefined);
    expect(res.status).toBe(201);
  });

  it("refuses changes sent from another site", async () => {
    const res = await ownersPost(as("POST", { displayName: "X", phone: "0890000002" }, { origin: "https://evil.example" }), undefined);
    expect(res.status).toBe(403);
  });
});

describe("managing owners", () => {
  let ownerId = "", tempPin = "";

  it("creates an owner with a restaurant and shows the temporary PIN once", async () => {
    const res = await ownersPost(as("POST", { displayName: "Malee", phone: "081-555-0101", restaurantName: "Krua Malee" }), undefined);
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const b = await res.json();
    expect(b.temporaryPin).toMatch(/^\d{6}$/);
    expect(b.owner).toMatchObject({ displayName: "Malee", phone: "+66815550101", pinStatus: "temporary", isActive: true, restaurants: [{ name: "Krua Malee", role: "owner" }] });
    ownerId = b.owner.id; tempPin = b.temporaryPin;

    const dup = await ownersPost(as("POST", { displayName: "Again", phone: "0815550101" }), undefined);
    expect((await dup.json()).error.code).toBe("PHONE_TAKEN");
  });

  it("the owner signs in with that PIN and chooses their own; the console then shows 'own PIN'", async () => {
    const step = await (await pinRoute(json("POST", { phone: "0815550101", pin: tempPin, deviceId: "device-malee-000001" }), undefined)).json();
    expect(step.next).toBe("set_pin");
    expect((await pinSetRoute(json("POST", { setupToken: step.setupToken, pin: "482615" }), undefined)).status).toBe(200);
    const list = await (await ownersGet(as("GET"), undefined)).json();
    expect(list.data.find((o: { id: string }) => o.id === ownerId)).toMatchObject({ pinStatus: "own", devices: 1 });
  });

  it("searches by name, phone in any format, or restaurant", async () => {
    for (const q of ["mal", "0815550101", "081-555", "krua"]) {
      const r = await (await ownersGet(new Request(`${URL0}?q=${encodeURIComponent(q)}`, { headers: { cookie } }), undefined)).json();
      expect(r.data.map((o: { id: string }) => o.id)).toContain(ownerId);
    }
    const none = await (await ownersGet(new Request(`${URL0}?q=zzz`, { headers: { cookie } }), undefined)).json();
    expect(none.data).toEqual([]);
  });

  it("resets a forgotten PIN: new temporary PIN, old PIN gone, every device signed out", async () => {
    const res = await (await resetPinRoute(as("POST"), ctx({ userId: ownerId }))).json();
    expect(res.temporaryPin).toMatch(/^\d{6}$/);
    expect(res.owner).toMatchObject({ pinStatus: "temporary", devices: 0 });
    const old = await pinRoute(json("POST", { phone: "0815550101", pin: "482615", deviceId: "device-malee-000001" }), undefined);
    expect((await old.json()).error.code).toBe("PIN_WRONG");
    const fresh = await (await pinRoute(json("POST", { phone: "0815550101", pin: res.temporaryPin, deviceId: "device-malee-000001" }), undefined)).json();
    expect(fresh.next).toBe("set_pin");
  });

  it("turns an account off (it can't sign in) and on again", async () => {
    const off = await (await ownerPatch(as("PATCH", { isActive: false }), ctx({ userId: ownerId }))).json();
    expect(off.isActive).toBe(false);
    const res = await resetPinRoute(as("POST"), ctx({ userId: ownerId }));
    const pin = (await res.json()).temporaryPin;
    const denied = await pinRoute(json("POST", { phone: "0815550101", pin, deviceId: "device-malee-000001" }), undefined);
    expect((await denied.json()).error.code).toBe("PIN_WRONG");
    const on = await (await ownerPatch(as("PATCH", { isActive: true }), ctx({ userId: ownerId }))).json();
    expect(on.isActive).toBe(true);
  });

  it("changes name and phone, refusing a phone another owner has", async () => {
    const taken = await ownerPatch(as("PATCH", { phone: "0890000001" }), ctx({ userId: ownerId }));
    expect(taken.status).toBe(409);
    const ok = await (await ownerPatch(as("PATCH", { displayName: "Malee S.", phone: "0815550199" }), ctx({ userId: ownerId }))).json();
    expect(ok).toMatchObject({ displayName: "Malee S.", phone: "+66815550199" });
  });

  it("signs out everywhere, and keeps a history that says which admin did what", async () => {
    expect((await signOutEverywhereRoute(as("POST"), ctx({ userId: ownerId }))).status).toBe(200);
    const ev = await (await eventsRoute(as("GET"), ctx({ userId: ownerId }))).json();
    const kinds = ev.data.map((e: { event: string }) => e.event);
    for (const k of ["account_created", "temp_pin_issued", "pin_set", "pin_wrong", "account_disabled", "account_enabled", "profile_changed", "signed_out_everywhere"]) {
      expect(kinds).toContain(k);
    }
    expect(ev.data.find((e: { event: string }) => e.event === "account_created").adminEmail).toBe("ops@tablestand.test");
    const db = await getDb();
    const rows = await db.select().from(authEvents).where(eq(authEvents.userId, ownerId));
    expect(rows.filter((r) => r.event === "temp_pin_issued").every((r) => r.adminId)).toBe(true);
  });
});
