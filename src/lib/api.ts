"use client";
/**
 * Tablet-side API client.
 * - Access token: memory only (15 min).
 * - Refresh token: this device's storage, so a reload stays signed in. Lock and sign-out remove it.
 * - On a 401 it refreshes once and retries.
 */
export type Me = { id: string; displayName: string; phone: string; locale: "en" | "th"; restaurants: { id: string; name: string; role: string }[] };
export type Session = { accessToken: string; refreshToken: string; expiresIn: number; me: Me };
export type PinSetup = { next: "set_pin"; setupToken: string; displayName: string };
export type ApiErrorBody = { code: string; message: string; details: Record<string, unknown> };

export class ApiFailure extends Error {
  constructor(public status: number, public body: ApiErrorBody) { super(body.message); }
}

const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode: keep going */ } },
  del: (k: string) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
const K = { refresh: "ts.refresh", device: "ts.device", phone: "ts.phone", name: "ts.name", lang: "ts.lang" };

let accessToken: string | null = null;

export const device = {
  id(): string {
    let id = store.get(K.device);
    if (!id) { id = crypto.randomUUID() + crypto.randomUUID().slice(0, 8); store.set(K.device, id); }
    return id;
  },
  remembered(): { phone: string; name: string } | null {
    const phone = store.get(K.phone);
    return phone ? { phone, name: store.get(K.name) ?? "" } : null;
  },
  remember(phone: string, name: string) { store.set(K.phone, phone); store.set(K.name, name); },
  forget() { store.del(K.phone); store.del(K.name); },
  lang: () => (store.get(K.lang) as "en" | "th" | null),
  setLang: (l: "en" | "th") => store.set(K.lang, l),
  hasRefresh: () => !!store.get(K.refresh),
};

async function raw<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("content-type", "application/json");
  if (auth && accessToken) headers.set("authorization", `Bearer ${accessToken}`);
  const res = await fetch(`/api/v1${path}`, { ...init, headers });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({ error: { code: "NETWORK", message: "The server sent an unreadable reply.", details: {} } }));
  if (!res.ok) throw new ApiFailure(res.status, body.error);
  return body as T;
}

function adopt(s: Session) {
  accessToken = s.accessToken;
  store.set(K.refresh, s.refreshToken);
  return s;
}

/**
 * One refresh at a time. Refresh tokens rotate and the server treats a reused one as stolen (it ends the session),
 * so two parallel refreshes with the same token — two 401s at once, or React running start-up twice in development —
 * would sign the tablet out. Everyone waiting shares the same attempt instead.
 */
let refreshing: Promise<Session | null> | null = null;
export function refresh(): Promise<Session | null> {
  refreshing ??= (async () => {
    const token = store.get(K.refresh);
    if (!token) return null;
    try {
      return adopt(await raw<Session>("/auth/refresh", { method: "POST", body: JSON.stringify({ refreshToken: token }) }, false));
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 401) store.del(K.refresh);
      return null;
    }
  })().finally(() => { refreshing = null; });
  return refreshing;
}

/** Authenticated request; refreshes the access token once if it expired. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  try {
    return await raw<T>(path, init);
  } catch (e) {
    if (e instanceof ApiFailure && e.status === 401 && (await refresh())) return raw<T>(path, init);
    throw e;
  }
}

export async function signInWithPin(phone: string, pin: string): Promise<Session | PinSetup> {
  const r = await raw<Session | PinSetup>("/auth/pin", {
    method: "POST",
    body: JSON.stringify({ phone, pin, deviceId: device.id(), deviceName: navigator.userAgent.slice(0, 80) }),
  }, false);
  return "accessToken" in r ? adopt(r) : r;
}

export async function setOwnPin(setupToken: string, pin: string): Promise<Session> {
  return adopt(await raw<Session>("/auth/pin/set", { method: "POST", body: JSON.stringify({ setupToken, pin }) }, false));
}

/** Ends this device's session on the server and drops the tokens. */
export async function endSession(): Promise<void> {
  try { if (accessToken || device.hasRefresh()) await api("/auth/sign-out", { method: "POST" }); } catch { /* already ended */ }
  accessToken = null;
  store.del(K.refresh);
}
