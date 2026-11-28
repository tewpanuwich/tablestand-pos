"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { device, endSession, refresh, type Me, type Session } from "@/lib/api";
import { dictionaries, type Lang } from "@/lib/i18n";
import { SignIn } from "./sign-in";
import { Home } from "./home";

const IDLE_LOCK_MS = 10 * 60_000;

export function PosApp() {
  const [phase, setPhase] = useState<"boot" | "signin" | "app">("boot");
  const [me, setMe] = useState<Me | null>(null);
  // On the server this returns null (no storage), so the first render is the same "th" shell either way.
  const [lang, setLangState] = useState<Lang>(() => device.lang() ?? "th");
  const [notice, setNotice] = useState("");
  const lastActive = useRef(0);
  const t = dictionaries[lang];

  // Start-up: language preference, then resume the session if this device still has one.
  useEffect(() => {
    lastActive.current = Date.now();
    let cancelled = false;
    (async () => {
      const s = device.hasRefresh() ? await refresh() : null;
      if (cancelled) return;
      if (s) { setMe(s.me); setPhase("app"); } else setPhase("signin");
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const setLang = (l: Lang) => { setLangState(l); device.setLang(l); };

  /** Lock: end the session on the server, keep the phone number so only the PIN is needed. */
  const lock = useCallback(async (message = "") => {
    await endSession();
    setMe(null); setNotice(message); setPhase("signin");
  }, []);
  /** Sign out: also forget the phone number, so the next person starts from the beginning. */
  const signOut = useCallback(async () => {
    await endSession();
    device.forget();
    setMe(null); setNotice(""); setPhase("signin");
  }, []);

  // Auto-lock after 10 minutes without a tap or key press.
  useEffect(() => {
    if (phase !== "app") return;
    const touch = () => { lastActive.current = Date.now(); };
    window.addEventListener("pointerdown", touch, true);
    window.addEventListener("keydown", touch, true);
    const timer = window.setInterval(() => {
      if (Date.now() - lastActive.current > IDLE_LOCK_MS) void lock(t.autoLocked);
    }, 30_000);
    return () => {
      window.removeEventListener("pointerdown", touch, true);
      window.removeEventListener("keydown", touch, true);
      window.clearInterval(timer);
    };
  }, [phase, lock, t.autoLocked]);

  if (phase === "boot") return <div className="auth"><div className="brand"><i />Tablestand</div></div>;
  if (phase === "signin" || !me) {
    return (
      <SignIn
        key={notice}
        t={t} lang={lang} setLang={setLang} notice={notice}
        onSignedIn={(s: Session) => { setMe(s.me); setNotice(""); lastActive.current = Date.now(); setPhase("app"); }}
      />
    );
  }
  return <Home t={t} lang={lang} setLang={setLang} me={me} setMe={setMe} onLock={() => lock()} onSignOut={signOut} />;
}
