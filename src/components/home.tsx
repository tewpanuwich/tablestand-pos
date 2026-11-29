"use client";
import { useEffect, useState } from "react";
import { api, ApiFailure, type Me } from "@/lib/api";
import type { Lang, T } from "@/lib/i18n";
import { LangSwitch } from "./lang-switch";
import { FloorView } from "./floor-view";
import { MenuView } from "./menu-view";
import { OrderView, type OrderTarget } from "./order-view";
import { TakeawayView } from "./takeaway-view";
import { SettingsView } from "./settings-view";
import { ReportsView } from "./reports-view";

type View = "floor" | "takeaway" | "menu" | "reports" | "settings";

type Restaurant = {
  id: string; name: string; promptpayId: string | null; serviceRateBp: number; vatRateBp: number; myRole: string;
};

export function Home(props: {
  t: T; lang: Lang; setLang: (l: Lang) => void; me: Me; setMe: (m: Me) => void; onLock: () => void; onSignOut: () => void;
}) {
  const { t, me } = props;
  const [list, setList] = useState<Restaurant[] | null>(null);
  const [current, setCurrent] = useState<string | null>(me.restaurants[0]?.id ?? null);
  const [adding, setAdding] = useState(false);
  const [view, setView] = useState<View>("floor");
  const [order, setOrder] = useState<OrderTarget | null>(null); // the order screen, opened from a table or the takeaway list

  useEffect(() => {
    let live = true;
    api<{ data: Restaurant[] }>("/restaurants").then((r) => { if (live) setList(r.data); }).catch(() => { if (live) setList([]); });
    return () => { live = false; };
  }, [me]);

  async function created(r: Restaurant) {
    setAdding(false);
    setCurrent(r.id);
    props.setMe(await api<Me>("/me"));
  }

  if (!me.restaurants.length) {
    return (
      <div className="auth">
        <div className="auth-card" style={{ width: "min(440px, 100%)" }}>
          <div className="brand"><i />Tablestand</div>
          <div><h1>{t.welcome(me.displayName)}</h1><p className="hint" style={{ fontSize: 14 }}>{t.welcomeHint}</p></div>
          <RestaurantForm t={t} onCreated={created} />
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <LangSwitch lang={props.lang} setLang={props.setLang} />
            <button className="btn ghost" onClick={props.onSignOut}>{t.signOut}</button>
          </div>
        </div>
      </div>
    );
  }

  const r = list?.find((x) => x.id === current);
  return (
    <div className="shell">
      <aside className="rail">
        <div className="brand"><i />Tablestand</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div className="label">{t.restaurants}</div>
          {me.restaurants.map((x) => (
            <button key={x.id} className={`rest ${x.id === current ? "on" : ""}`} onClick={() => { setCurrent(x.id); setAdding(false); setOrder(null); }}>
              <span className="av">{x.name.trim()[0]?.toUpperCase()}</span><span>{x.name}</span>
            </button>
          ))}
          <button className="rest" onClick={() => setAdding(true)}><span className="av">+</span><span>{t.addRest}</span></button>
        </div>
        {current && !adding && (
          <nav className="nav" aria-label={t.service}>
            <div className="label">{t.service}</div>
            {([["floor", t.navFloor], ["takeaway", t.navTake], ["menu", t.navMenu], ["reports", t.navReports], ["settings", t.navSettings]] as const)
              .filter(([v]) => v !== "reports" || canManage(me.restaurants.find((x) => x.id === current)?.role ?? "")).map(([v, label]) => (
              <button key={v} className={view === v ? "on" : ""} aria-current={view === v ? "page" : undefined} onClick={() => { setView(v); setOrder(null); }}>{label}</button>
            ))}
          </nav>
        )}
        <div className="rail-foot">
          <LangSwitch lang={props.lang} setLang={props.setLang} />
          <span className="note">{me.displayName} · {t.owner}</span>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn" onClick={props.onLock}>{t.lock}</button>
            <button className="btn" onClick={props.onSignOut}>{t.signOut}</button>
          </div>
        </div>
      </aside>
      <main className="work">
        {adding ? (
          <div className="panel" style={{ maxWidth: 480 }}>
            <h2 style={{ fontSize: 20, marginBottom: 12 }}>{t.addRest}</h2>
            <RestaurantForm t={t} onCreated={created} />
          </div>
        ) : r ? (
          order
            ? <OrderView key={`o-${r.id}-${order.orderId ?? (order.type === "dine_in" ? order.tableId : "new")}`} t={t} lang={props.lang} rid={r.id}
                target={order} canManage={canManage(r.myRole)} canTakePayment={r.myRole !== "waiter"} onClose={() => setOrder(null)} />
            : view === "reports" && canManage(r.myRole)
              ? <ReportsView key={`r-${r.id}`} t={t} lang={props.lang} rid={r.id} />
            : view === "settings"
              ? <SettingsView key={`s-${r.id}`} t={t} rid={r.id} onSaved={async () => props.setMe(await api<Me>("/me"))} />
            : view === "menu"
              ? <MenuView key={`m-${r.id}`} t={t} lang={props.lang} rid={r.id} canManage={canManage(r.myRole)} />
              : view === "takeaway"
                ? <TakeawayView key={`t-${r.id}`} t={t} rid={r.id} onOpen={(orderId) => setOrder({ type: "takeaway", orderId })} />
                : <FloorView key={`f-${r.id}`} t={t} rid={r.id} canManage={canManage(r.myRole)}
                    onOpenTable={(tb) => setOrder({ type: "dine_in", tableId: tb.id, tableLabel: tb.label, orderId: tb.orderId })} />
        ) : null}
      </main>
    </div>
  );
}

const canManage = (role: string) => role === "owner" || role === "manager";

function RestaurantForm({ t, onCreated }: { t: T; onCreated: (r: Restaurant) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="panel"
      style={{ display: "flex", flexDirection: "column", gap: 12, textAlign: "left" }}
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true); setError("");
        try {
          const r = await api<Restaurant>("/restaurants", {
            method: "POST",
            body: JSON.stringify({
              name: String(f.get("name") ?? ""),
              promptpayId: String(f.get("pp") ?? "") || null,
              serviceRateBp: Math.round(Number(f.get("svc") || 0) * 100),
              vatRateBp: Math.round(Number(f.get("vat") || 0) * 100),
            }),
          });
          onCreated(r);
        } catch (err) {
          setError(err instanceof ApiFailure ? err.body.message : t.offline);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="field"><span>{t.restName}</span><input className="input" name="name" required placeholder={t.namePh} autoFocus /></label>
      <label className="field"><span>{t.ppOpt}</span><input className="input" name="pp" inputMode="numeric" placeholder={t.ppPh} /></label>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <label className="field"><span>{t.svc}</span><input className="input num" name="svc" type="number" min={0} max={30} step={0.5} defaultValue={0} /></label>
        <label className="field"><span>{t.vat}</span><input className="input num" name="vat" type="number" min={0} max={20} step={0.5} defaultValue={7} /></label>
      </div>
      <p className="err" role="alert">{error}</p>
      <button className="btn pri big" type="submit" disabled={busy}>{t.create}</button>
    </form>
  );
}
