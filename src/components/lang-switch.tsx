"use client";
import type { Lang } from "@/lib/i18n";

export function LangSwitch({ lang, setLang }: { lang: Lang; setLang: (l: Lang) => void }) {
  return (
    <div className="seg" role="group" aria-label="Language / ภาษา" style={{ alignSelf: "center" }}>
      {(["en", "th"] as const).map((l) => (
        <button key={l} type="button" className={lang === l ? "on" : ""} onClick={() => setLang(l)}>
          {l === "en" ? "English" : "ภาษาไทย"}
        </button>
      ))}
    </div>
  );
}
