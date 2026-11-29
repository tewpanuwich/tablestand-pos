"use client";
import { useCallback, useEffect, useState } from "react";
import { device } from "@/lib/api";
import type { Lang } from "@/lib/i18n";
import { adminDictionaries, type AdminT } from "@/lib/admin-i18n";
import { LangSwitch } from "./lang-switch";

type Admin = { id: string; email: string; displayName: string };
type PinStatus = "own" | "temporary" | "temporary_expired" | "locked";
type Owner = {
  id: string; displayName: string; phone: string; isActive: boolean; pinStatus: PinStatus;
  temporaryPinExpiresAt: string | null; lockedUntil: string | null;
  restaurants: { id: string; name: string; role: string }[]; devices: number; lastSignInAt: string | null; createdAt: string;
};
type Issued = { owner: Owner; temporaryPin: string; temporaryPinExpiresAt: string };
type Event = { event: string; deviceId: string | null; deviceName: string | null; adminEmail: string | null; createdAt: string };

class Failure extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }

/** The admin API: the session is an HttpOnly cookie the browser sends by itself, so no token is handled here. */
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/admin/v1${path}`, {
    ...init, credentials: "same-origin",
    headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Failure(res.status, body.error?.code ?? "NETWORK", body.error?.message ?? "");
  return body as T;
}

/** +66815550101 → 081-555-0101 */
const localPhone = (e164: string) => {
  const d = "0" + e164.replace(/^\+66/, "");
  return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
};
const when = (iso: string, lang: Lang) =>
  new Date(iso).toLocaleString(lang === "th" ? "th-TH" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" });

export function AdminApp() {
  const [lang, setLangState] = useState<Lang>(() => device.lang() ?? "th");
  const [admin, setAdmin] = useState<Admin | null>(null);
  const [phase, setPhase] = useState<"boot" | "signin" | "console">("boot");
  const t = adminDictionaries[lang];
  const setLang = (l: Lang) => { setLangState(l); device.setLang(l); };

  useEffect(() => { document.documentElement.lang = lang; document.title = t.title; }, [lang, t.title]);
  useEffect(() => {
    let live = true;
    call<{ admin: Admin }>("/me")
      .then((r) => { if (live) { setAdmin(r.admin); setPhase("console"); } })
      .catch(() => { if (live) setPhase("signin"); });
    return () => { live = false; };
  }, []);

  const signedOut = useCallback(() => { setAdmin(null); setPhase("signin"); }, []);

  if (phase === "boot") return <div className="auth"><div className="brand"><i />Tablestand</div></div>;
  if (phase === "signin" || !admin) {
    return <AdminSignIn t={t} lang={lang} setLang={setLang} onSignedIn={(a) => { setAdmin(a); setPhase("console"); }} />;
  }
  return <AdminConsole t={t} lang={lang} setLang={setLang} admin={admin} onSignedOut={signedOut} />;
}

function AdminSignIn({ t, lang, setLang, onSignedIn }: { t: AdminT; lang: Lang; setLang: (l: Lang) => void; onSignedIn: (a: Admin) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="auth">
      <form className="auth-card admin-signin" noValidate onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true); setError("");
        try {
          const r = await call<{ admin: Admin }>("/auth/sign-in", {
            method: "POST",
            body: JSON.stringify({ email: String(f.get("email") ?? ""), password: String(f.get("password") ?? ""), totp: String(f.get("totp") ?? "").replace(/\s/g, "") }),
          });
          onSignedIn(r.admin);
        } catch (err) {
          setError(err instanceof Failure ? err.message : t.offline);
          const code = e.currentTarget.elements.namedItem("totp") as HTMLInputElement | null;
          if (code) code.value = "";
        } finally { setBusy(false); }
      }}>
        <div className="brand"><i />Tablestand</div>
        <div><h1>{t.signInTitle}</h1><p className="hint" style={{ marginTop: 4 }}>{t.signInHint}</p></div>
        <label className="field"><span>{t.email}</span><input className="input" name="email" type="email" autoComplete="username" required autoFocus /></label>
        <label className="field"><span>{t.password}</span><input className="input" name="password" type="password" autoComplete="current-password" required /></label>
        <label className="field"><span>{t.code}</span>
          <input className="input num code-in" name="totp" inputMode="numeric" autoComplete="one-time-code" maxLength={7} pattern="\d{3}\s?\d{3}" required placeholder="123 456" />
        </label>
        <p className="err" role="alert">{error}</p>
        <button className="btn pri big" type="submit" disabled={busy}>{t.signIn}</button>
        <LangSwitch lang={lang} setLang={setLang} />
      </form>
    </div>
  );
}

function AdminConsole({ t, lang, setLang, admin, onSignedOut }: {
  t: AdminT; lang: Lang; setLang: (l: Lang) => void; admin: Admin; onSignedOut: () => void;
}) {
  const [owners, setOwners] = useState<Owner[] | null>(null);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");

  const fail = useCallback((e: unknown) => {
    if (e instanceof Failure && e.status === 401) { onSignedOut(); return; } // session ended (8 hours) or signed out elsewhere
    setError(e instanceof Failure ? e.message : t.offline);
  }, [onSignedOut, t.offline]);

  const load = useCallback(async (query: string) => {
    try { setOwners((await call<{ data: Owner[] }>(`/owners${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ""}`)).data); setError(""); }
    catch (e) { fail(e); }
  }, [fail]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(q); }, q ? 250 : 0); // search as you type, without a request per key
    return () => window.clearTimeout(timer);
  }, [q, load]);

  const replace = (o: Owner) => setOwners((list) => (list ?? []).some((x) => x.id === o.id) ? (list ?? []).map((x) => (x.id === o.id ? o : x)) : [o, ...(list ?? [])]);

  async function signOut() {
    await call("/auth/sign-out", { method: "POST" }).catch(() => {});
    onSignedOut();
  }

  return (
    <div className="admin">
      <header className="admin-bar">
        <div className="brand"><i />Tablestand <span className="admin-tag">admin</span></div>
        <div className="row">
          <LangSwitch lang={lang} setLang={setLang} />
          <span className="hint">{admin.displayName} · {admin.email}</span>
          <button className="btn" onClick={signOut}>{t.signOut}</button>
        </div>
      </header>

      <main className="admin-main stack">
        <div className="head">
          <div><h1>{t.owners}</h1><p>{owners ? t.ownersHint(owners.length) : " "}</p></div>
          <div className="row">
            <input className="input" type="search" style={{ width: 260 }} placeholder={t.search} aria-label={t.search} value={q} onChange={(e) => setQ(e.target.value)} />
            {!adding && <button className="btn pri" onClick={() => { setAdding(true); setIssued(null); }}>+ {t.newOwner}</button>}
          </div>
        </div>

        {issued && <PinCard t={t} lang={lang} issued={issued} onDone={() => setIssued(null)} />}
        {adding && (
          <NewOwnerForm t={t} onCancel={() => setAdding(false)} onCreated={(r) => { setAdding(false); setIssued(r); replace(r.owner); }} fail={fail} />
        )}
        {error && <p className="err" role="alert">{error}</p>}

        {owners && (owners.length === 0 ? (
          <div className="empty">{q ? t.noOwners : t.noOwnersYet}</div>
        ) : (
          <div className="panel scroll-x" style={{ padding: "6px 8px" }}>
            <table className="mtable admin-table">
              <thead><tr><th>{t.name}</th><th>{t.phone}</th><th>{t.restaurants}</th><th>{t.pin}</th><th className="r">{t.devices}</th><th>{t.lastIn}</th></tr></thead>
              <tbody>
                {owners.map((o) => [
                  <tr key={o.id} className={`clickrow ${open === o.id ? "on" : ""} ${o.isActive ? "" : "off"}`} tabIndex={0} aria-expanded={open === o.id}
                    onClick={() => setOpen(open === o.id ? null : o.id)} onKeyDown={(e) => { if (e.key === "Enter") setOpen(open === o.id ? null : o.id); }}>
                    <td><b>{o.displayName}</b></td>
                    <td className="num">{localPhone(o.phone)}</td>
                    <td>{o.restaurants.map((r) => r.name).join(", ") || "–"}</td>
                    <td><StatusPill t={t} o={o} /></td>
                    <td className="r num">{o.devices}</td>
                    <td>{o.lastSignInAt ? when(o.lastSignInAt, lang) : t.never}</td>
                  </tr>,
                  open === o.id && (
                    <tr key={`${o.id}-d`} className="subrow">
                      <td colSpan={6}><OwnerDetail key={o.id} t={t} lang={lang} owner={o} onChanged={replace} onIssued={(r) => { replace(r.owner); setIssued(r); setOpen(null); }} fail={fail} /></td>
                    </tr>
                  ),
                ])}
              </tbody>
            </table>
          </div>
        ))}
      </main>
    </div>
  );
}

function StatusPill({ t, o }: { t: AdminT; o: Owner }) {
  if (!o.isActive) return <span className="pill-st off">{t.inactive}</span>;
  return <span className={`pill-st ${o.pinStatus}`}>{t[`st_${o.pinStatus}`]}</span>;
}

/** The temporary PIN, shown once in large type, with a ready-made message for LINE. */
function PinCard({ t, lang, issued, onDone }: { t: AdminT; lang: Lang; issued: Issued; onDone: () => void }) {
  const [copied, setCopied] = useState<"" | "pin" | "msg">("");
  const until = when(issued.temporaryPinExpiresAt, lang);
  const copy = async (text: string, what: "pin" | "msg") => {
    try { await navigator.clipboard.writeText(text); setCopied(what); } catch { /* clipboard blocked: the PIN is on screen */ }
  };
  return (
    <section className="panel pin-card" aria-live="polite">
      <div>
        <h2>{t.pinFor(issued.owner.displayName)}</h2>
        <p className="hint">{localPhone(issued.owner.phone)} · {t.pinUntil(until)}</p>
      </div>
      <div className="pin-big num" aria-label={issued.temporaryPin.split("").join(" ")}>{issued.temporaryPin.slice(0, 3)} {issued.temporaryPin.slice(3)}</div>
      <p className="hint">{t.pinOnce}</p>
      <div className="row">
        <button className="btn" onClick={() => copy(issued.temporaryPin, "pin")}>{copied === "pin" ? t.copied : t.copyPin}</button>
        <button className="btn" onClick={() => copy(t.message(issued.owner.displayName, localPhone(issued.owner.phone), issued.temporaryPin, until), "msg")}>
          {copied === "msg" ? t.copied : t.copyMsg}
        </button>
        <button className="btn pri" onClick={onDone}>{t.donePin}</button>
      </div>
    </section>
  );
}

function NewOwnerForm({ t, onCancel, onCreated, fail }: { t: AdminT; onCancel: () => void; onCreated: (r: Issued) => void; fail: (e: unknown) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form className="panel admin-form" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      setBusy(true); setError("");
      try {
        onCreated(await call<Issued>("/owners", {
          method: "POST",
          body: JSON.stringify({ displayName: String(f.get("name") ?? ""), phone: String(f.get("phone") ?? ""), restaurantName: String(f.get("restaurant") ?? "") || null }),
        }));
      } catch (err) {
        if (err instanceof Failure && err.status !== 401) setError(err.message); else fail(err);
      } finally { setBusy(false); }
    }}>
      <label className="field"><span>{t.name}</span><input className="input" name="name" maxLength={80} required autoFocus placeholder={t.namePh} /></label>
      <label className="field"><span>{t.phone}</span><input className="input num" name="phone" inputMode="tel" maxLength={20} required placeholder={t.phonePh} /></label>
      <label className="field"><span>{t.restaurant}</span><input className="input" name="restaurant" maxLength={120} placeholder={t.restaurantPh} /></label>
      <div className="row">
        <button className="btn pri" type="submit" disabled={busy}>{t.create}</button>
        <button className="btn ghost" type="button" onClick={onCancel}>{t.cancel}</button>
      </div>
      {error && <p className="err" role="alert" style={{ gridColumn: "1 / -1" }}>{error}</p>}
    </form>
  );
}

/** One owner opened in the table: edit name/phone, the three support actions, and their sign-in history. */
function OwnerDetail({ t, lang, owner, onChanged, onIssued, fail }: {
  t: AdminT; lang: Lang; owner: Owner; onChanged: (o: Owner) => void; onIssued: (r: Issued) => void; fail: (e: unknown) => void;
}) {
  const [armed, setArmed] = useState<"" | "pin" | "out" | "active">("");
  const [events, setEvents] = useState<Event[] | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    call<{ data: Event[] }>(`/owners/${owner.id}/events`).then((r) => { if (live) setEvents(r.data); }).catch(fail);
    return () => { live = false; };
  }, [owner.id, owner.pinStatus, owner.isActive, owner.devices, fail]);

  /** Two taps for anything that signs people out or changes their PIN. */
  async function act(kind: "pin" | "out" | "active") {
    if (armed !== kind) { setArmed(kind); return; }
    setArmed(""); setBusy(true); setStatus("");
    try {
      if (kind === "pin") onIssued(await call<Issued>(`/owners/${owner.id}/reset-pin`, { method: "POST" }));
      if (kind === "out") onChanged(await call<Owner>(`/owners/${owner.id}/sign-out-everywhere`, { method: "POST" }));
      if (kind === "active") onChanged(await call<Owner>(`/owners/${owner.id}`, { method: "PATCH", body: JSON.stringify({ isActive: !owner.isActive }) }));
      setStatus(t.saved);
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  return (
    <div className="owner-detail">
      <form className="admin-form" noValidate onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true); setStatus("");
        try {
          onChanged(await call<Owner>(`/owners/${owner.id}`, { method: "PATCH", body: JSON.stringify({ displayName: String(f.get("name") ?? ""), phone: String(f.get("phone") ?? "") }) }));
          setStatus(t.saved);
        } catch (err) { if (err instanceof Failure && err.status !== 401) setStatus(err.message); else fail(err); } finally { setBusy(false); }
      }}>
        <label className="field"><span>{t.name}</span><input className="input" name="name" defaultValue={owner.displayName} maxLength={80} /></label>
        <label className="field"><span>{t.phone}</span><input className="input num" name="phone" defaultValue={localPhone(owner.phone)} inputMode="tel" maxLength={20} /></label>
        <div className="row"><button className="btn" type="submit" disabled={busy}>{t.save}</button></div>
      </form>
      {owner.lockedUntil && <p className="hint">{t.lockedUntil(when(owner.lockedUntil, lang))}</p>}

      <div className="actions">
        <div><button className="btn pri" disabled={busy} onClick={() => act("pin")}>{armed === "pin" ? t.confirm : t.newPin}</button><p className="hint">{t.newPinHint}</p></div>
        <div><button className="btn" disabled={busy} onClick={() => act("out")}>{armed === "out" ? t.confirm : t.signOutAll}</button><p className="hint">{t.signOutAllHint}</p></div>
        <div><button className={`btn ${owner.isActive ? "danger" : ""}`} disabled={busy} onClick={() => act("active")}>
          {armed === "active" ? t.confirm : owner.isActive ? t.turnOff : t.turnOn}</button>{owner.isActive && <p className="hint">{t.turnOffHint}</p>}</div>
      </div>
      <p className="hint" role="status" aria-live="polite">{status}</p>

      <h3 className="hist-title">{t.history}</h3>
      {events === null ? null : events.length === 0 ? <p className="hint">{t.noHistory}</p> : (
        <ul className="events">
          {events.map((e, i) => (
            <li key={i}>
              <span className="num when">{when(e.createdAt, lang)}</span>
              <span className={`ev ${e.event}`}>{(t as Record<string, unknown>)[`ev_${e.event}`] as string ?? e.event}</span>
              <span className="hint">{[e.deviceName, e.adminEmail && t.byAdmin(e.adminEmail)].filter(Boolean).join(" · ")}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
