"use client";
import { useEffect, useState } from "react";
import { api, ApiFailure } from "@/lib/api";
import type { T } from "@/lib/i18n";
import { promptpayPayload } from "@/lib/promptpay";
import { Qr } from "./qr";

type Restaurant = {
  id: string; name: string; promptpayId: string | null; serviceRateBp: number; vatRateBp: number; vatIncluded: boolean; myRole: string;
};

/** Restaurant settings: what appears on every bill. Only the owner can change them. */
export function SettingsView({ t, rid, onSaved }: { t: T; rid: string; onSaved: () => void }) {
  const [r, setR] = useState<Restaurant | null>(null);
  const [form, setForm] = useState({ name: "", pp: "", svc: "0", vat: "7", incl: false });
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api<Restaurant>(`/restaurants/${rid}`).then((x) => {
      if (!live) return;
      setR(x);
      setForm({ name: x.name, pp: x.promptpayId ?? "", svc: String(x.serviceRateBp / 100), vat: String(x.vatRateBp / 100), incl: x.vatIncluded });
    }).catch(() => { if (live) setError(t.offline); });
    return () => { live = false; };
  }, [rid, t.offline]);

  if (!r) return <p className="hint">{error}</p>;
  const owner = r.myRole === "owner";
  const testQr = form.pp.trim() ? promptpayPayload(form.pp, 100) : null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const svc = Number(form.svc), vat = Number(form.vat);
    if (!form.name.trim()) { setError(t.needRestName); return; }
    if (!(svc >= 0 && svc <= 30) || !(vat >= 0 && vat <= 20)) { setError(t.ratesBad); return; }
    if (form.pp.trim() && !testQr) { setError(t.ppBad); return; }
    setBusy(true); setError(""); setStatus("");
    try {
      const x = await api<Restaurant>(`/restaurants/${rid}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: form.name.trim(), promptpayId: form.pp.trim() || null,
          serviceRateBp: Math.round(svc * 100), vatRateBp: Math.round(vat * 100), vatIncluded: form.incl,
        }),
      });
      setR(x);
      setStatus(t.saved);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiFailure ? err.body.message : t.offline);
    } finally { setBusy(false); }
  }

  return (
    <div className="stack">
      <div className="head">
        <div>
          <h1>{t.settings}</h1>
          <p>{owner ? t.settingsHint : t.readOnly}</p>
        </div>
      </div>
      <div className="settings">
        <form className="panel stack" style={{ gap: 14 }} onSubmit={save} noValidate>
          <label className="field"><span>{t.restName}</span>
            <input className="input" value={form.name} maxLength={120} disabled={!owner} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className="field"><span>{t.ppOpt}</span>
            <input className="input num" value={form.pp} inputMode="numeric" maxLength={20} placeholder={t.ppPh} disabled={!owner}
              onChange={(e) => setForm({ ...form, pp: e.target.value })} />
            <small className="hint">{t.ppHint}</small>
          </label>
          <div className="two">
            <label className="field"><span>{t.svc}</span>
              <input className="input num" type="number" min={0} max={30} step={0.5} value={form.svc} disabled={!owner} onChange={(e) => setForm({ ...form, svc: e.target.value })} />
            </label>
            <label className="field"><span>{t.vat}</span>
              <input className="input num" type="number" min={0} max={20} step={0.5} value={form.vat} disabled={!owner} onChange={(e) => setForm({ ...form, vat: e.target.value })} />
            </label>
          </div>
          <label className="check">
            <input type="checkbox" checked={form.incl} disabled={!owner} onChange={(e) => setForm({ ...form, incl: e.target.checked })} />
            <span>{t.vatInclL}<small className="hint">{t.vatInclHint}</small></span>
          </label>
          <p className="hint">{t.ratesNote}</p>
          {error && <p className="err" role="alert">{error}</p>}
          {owner && <button className="btn pri big" type="submit" disabled={busy}>{t.saveL}</button>}
          <p className="hint" role="status" aria-live="polite">{status}</p>
        </form>

        <aside className="panel test-qr">
          <h2>{t.testQrTitle}</h2>
          {testQr ? (
            <>
              <Qr text={testQr} label={t.qrLabel("฿1.00")} size={200} />
              <p className="hint center">{t.testQrHint}</p>
            </>
          ) : <p className="hint">{t.testQrNone}</p>}
        </aside>
      </div>
    </div>
  );
}
