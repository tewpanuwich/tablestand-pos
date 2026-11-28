"use client";
import { useEffect, useEffectEvent, useState } from "react";
import { ApiFailure, device, setOwnPin, signInWithPin, type Session } from "@/lib/api";
import type { Lang, T } from "@/lib/i18n";
import { LangSwitch } from "./lang-switch";

type Step = "phone" | "pin" | "setpin" | "confirm";
const isWeakPin = (p: string) => /^(\d)\1{5}$/.test(p) || "0123456789".includes(p) || "9876543210".includes(p);
const fmtPhone = (d: string) => (d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : d);

export function SignIn(props: { t: T; lang: Lang; setLang: (l: Lang) => void; notice?: string; onSignedIn: (s: Session) => void }) {
  const { t } = props;
  // Only ever rendered in the browser (after start-up), so reading this device's storage here is safe.
  const [remembered, setRemembered] = useState(() => device.remembered());
  const [step, setStep] = useState<Step>(remembered ? "pin" : "phone");
  const [phone, setPhone] = useState(remembered?.phone ?? "");
  const [pin, setPin] = useState("");
  const [firstPin, setFirstPin] = useState("");
  const [setup, setSetup] = useState<{ token: string; name: string } | null>(null);
  const [error, setError] = useState(props.notice ?? "");
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);

  const known = remembered?.phone === phone ? remembered.name : "";
  const fail = (msg: string) => { setError(msg); setPin(""); setShake((n) => n + 1); };

  function explain(e: unknown) {
    if (!(e instanceof ApiFailure)) return fail(t.offline);
    const { code, details } = e.body;
    if (code === "PIN_WRONG") return fail(t.pinWrong(Number(details.attemptsLeft ?? 1)));
    if (code === "PIN_LOCKED") return fail(details.retryAfterSeconds ? t.lockedFor(Math.ceil(Number(details.retryAfterSeconds) / 60)) : t.lockedAdmin);
    if (code === "TEMP_PIN_EXPIRED") return fail(t.tempExpired);
    if (code === "PIN_TOO_WEAK") { setStep("setpin"); return fail(t.pinWeak); }
    if (code === "PIN_SAME_AS_TEMPORARY") { setStep("setpin"); return fail(t.pinSameAsTemp); }
    fail(e.body.message);
  }

  async function complete(full: string) {
    setBusy(true);
    try {
      if (step === "pin") {
        const r = await signInWithPin(phone, full);
        if ("accessToken" in r) { device.remember(phone, r.me.displayName); return props.onSignedIn(r); }
        setSetup({ token: r.setupToken, name: r.displayName });
        setPin(""); setError(""); setStep("setpin");
      } else if (step === "setpin") {
        if (isWeakPin(full)) return fail(t.pinWeak);
        setFirstPin(full); setPin(""); setStep("confirm");
      } else if (step === "confirm") {
        if (full !== firstPin) { setStep("setpin"); return fail(t.pinMismatch); }
        const s = await setOwnPin(setup!.token, full);
        device.remember(phone, s.me.displayName);
        props.onSignedIn(s);
      }
    } catch (e) {
      explain(e);
    } finally {
      setBusy(false);
    }
  }

  function press(k: string) {
    if (busy) return;
    if (k === "back") return setPin((p) => p.slice(0, -1));
    if (pin.length >= 6) return;
    const next = pin + k;
    setError("");
    setPin(next);
    if (next.length === 6) void complete(next);
  }

  // Physical keyboard works on the PIN pad too.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (/^\d$/.test(e.key)) { e.preventDefault(); press(e.key); }
    else if (e.key === "Backspace") { e.preventDefault(); press("back"); }
  });
  useEffect(() => {
    if (step === "phone") return;
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  function useAnotherNumber() {
    device.forget();
    setRemembered(null);
    setPhone(""); setPin(""); setError(""); setSetup(null); setStep("phone");
  }

  if (step === "phone") {
    return (
      <div className="auth">
        <form
          className="auth-card"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const d = phone.replace(/\D/g, "");
            if (!/^0\d{9}$/.test(d)) return setError(t.phoneBad);
            setPhone(d); setError(""); setStep("pin"); // any valid number goes on, so the screen never reveals which numbers have accounts
          }}
        >
          <div className="brand"><i />Tablestand</div>
          <div><h1>{t.signInTitle}</h1><p className="hint" style={{ fontSize: 14 }}>{t.signInHint}</p></div>
          <label className="field">
            <span>{t.phone}</span>
            <input id="phone" className="input phone-in num" type="tel" inputMode="numeric" autoComplete="username" autoFocus
              placeholder="08x-xxx-xxxx" maxLength={12} value={fmtPhone(phone.replace(/\D/g, ""))} onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))} />
          </label>
          <p className="err" role="alert">{error}</p>
          <button className="btn pri big" type="submit">{t.next}</button>
          <LangSwitch lang={props.lang} setLang={props.setLang} />
        </form>
      </div>
    );
  }

  const first = step !== "pin";
  const title = first ? t.welcome(setup?.name ?? "") : known ? t.hi(known) : t.signInTitle;
  const prompt = step === "pin" ? t.enterPin : step === "setpin" ? t.setPinTitle : t.confirmPinTitle;
  return (
    <div className="auth">
      <div className="auth-card">
        {first || known ? <div className="avatar">{(first ? setup?.name : known)?.trim()[0]?.toUpperCase()}</div> : <div className="brand"><i />Tablestand</div>}
        <div><h1>{title}</h1><p className="num hint" style={{ fontSize: 14 }}>{fmtPhone(phone)}</p></div>
        <div>
          <p style={{ fontWeight: 600 }}>{prompt}</p>
          {step === "pin" && <p className="hint">{t.tempHint}</p>}
          {step === "setpin" && <p className="hint">{t.setPinHint}</p>}
        </div>
        <div key={shake} className={`dots ${shake ? "shake" : ""}`} role="img" aria-label={`PIN ${pin.length} / 6`}>
          {[0, 1, 2, 3, 4, 5].map((i) => <i key={i} className={i < pin.length ? "on" : ""} />)}
        </div>
        <p className="err" role="alert">{error}</p>
        <div className="pad">
          {"123456789".split("").map((k) => <button key={k} type="button" onClick={() => press(k)} disabled={busy}>{k}</button>)}
          <span />
          <button type="button" onClick={() => press("0")} disabled={busy}>0</button>
          <button type="button" className="bk" aria-label={t.digitDel} onClick={() => press("back")}>⌫</button>
        </div>
        <button type="button" className="btn ghost" onClick={useAnotherNumber}>{t.notYou}</button>
        {step === "pin" && <p className="hint">{t.forgotPin}</p>}
        <LangSwitch lang={props.lang} setLang={props.setLang} />
      </div>
    </div>
  );
}
