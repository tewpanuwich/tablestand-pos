"use client";
import { useEffect, useRef, useState } from "react";
import { api, ApiFailure } from "@/lib/api";
import type { Lang, T } from "@/lib/i18n";
import { baht, toSatang } from "@/lib/money";
import { BillView } from "./bill-view";

type MenuItem = { id: string; name: string; nameTh: string | null; priceSatang: number; categoryId: string | null; isAvailable: boolean };
type Menu = { categories: { id: string; name: string; nameTh: string | null; items: MenuItem[] }[]; uncategorized: MenuItem[] };
type Line = {
  id: string; menuItemId: string | null; name: string; priceSatang: number; qty: number; lineTotalSatang: number;
  note: string | null; status: "active" | "void"; voidReason: string | null;
};
export type Order = {
  id: string; version: number; type: "dine_in" | "takeaway"; status: "open" | "billed" | "paid" | "cancelled";
  orderNo: string; table: { id: string; label: string } | null; customerName: string | null; guestCount: number | null;
  items: Line[]; itemCount: number; subtotalSatang: number; openBillId: string | null; openedAt: string;
};
/** What the order screen is for: a table (with or without an order yet) or a takeaway (new or existing). */
export type OrderTarget =
  | { type: "dine_in"; tableId: string; tableLabel: string; orderId: string | null }
  | { type: "takeaway"; orderId: string | null };

const ALL = "__all", OTHER = "__other";

export function OrderView({ t, lang, rid, target, canManage, canTakePayment, onClose }: {
  t: T; lang: Lang; rid: string; target: OrderTarget; canManage: boolean; canTakePayment: boolean; onClose: () => void;
}) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [cat, setCat] = useState(ALL);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [draft, setDraft] = useState({ customerName: "", guestCount: "" }); // before the order exists
  const [discount, setDiscount] = useState("");
  // Taps are sent one after another, in order, so quick taps never race each other.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const orderRef = useRef<Order | null>(null);
  const base = `/restaurants/${rid}`;

  const show = (o: Order) => { orderRef.current = o; setOrder(o); };
  const fail = (e: unknown) => setStatus(e instanceof ApiFailure ? e.body.message : t.offline);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const m = await api<Menu>(`${base}/menu`);
        if (live) setMenu(m);
        if (target.orderId) {
          const o = await api<Order>(`${base}/orders/${target.orderId}`);
          if (live) show(o);
        }
      } catch (e) { if (live) fail(e); }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per order screen
  }, [base, target.orderId]);

  /** Runs a change after any earlier ones finish. If another tablet changed the order first, reload and try once more. */
  function enqueue(change: (o: Order | null) => Promise<Order>) {
    queue.current = queue.current.then(async () => {
      setBusy(true);
      try {
        show(await change(orderRef.current));
        setStatus("");
      } catch (e) {
        if (e instanceof ApiFailure && e.body.code === "VERSION_CONFLICT" && orderRef.current) {
          try {
            show(await api<Order>(`${base}/orders/${orderRef.current.id}`));
            show(await change(orderRef.current));
            setStatus("");
          } catch (e2) { fail(e2); }
        } else fail(e);
      } finally {
        setBusy(false);
      }
    });
  }

  const ifMatch = (o: Order) => ({ "if-match": `"${o.version}"` });

  function addDish(d: MenuItem) {
    enqueue(async (o) => {
      const items = [{ menuItemId: d.id, qty: 1 }];
      if (o) return api<Order>(`${base}/orders/${o.id}/items`, { method: "POST", headers: ifMatch(o), body: JSON.stringify({ items }) });
      // The first dish opens the order. The key makes a retry after a dropped reply safe.
      try {
        return await api<Order>(`${base}/orders`, {
          method: "POST",
          headers: { "idempotency-key": crypto.randomUUID() },
          body: JSON.stringify({
            type: target.type, tableId: target.type === "dine_in" ? target.tableId : undefined, items,
            customerName: draft.customerName.trim() || undefined,
            guestCount: Number(draft.guestCount) > 0 ? Number(draft.guestCount) : undefined,
          }),
        });
      } catch (e) {
        // Someone opened this table a moment ago on another tablet: add to their order instead.
        const other = e instanceof ApiFailure && e.body.code === "TABLE_OCCUPIED" ? String(e.body.details.orderId ?? "") : "";
        if (!other) throw e;
        const existing = await api<Order>(`${base}/orders/${other}`);
        return api<Order>(`${base}/orders/${other}/items`, { method: "POST", headers: ifMatch(existing), body: JSON.stringify({ items }) });
      }
    });
  }

  function setQty(line: Line, qty: number) {
    enqueue(async (o) => api<Order>(`${base}/orders/${o!.id}/items/${line.id}`, { method: "PATCH", headers: ifMatch(o!), body: JSON.stringify({ qty }) }));
  }
  function setNote(line: Line, note: string) {
    if ((line.note ?? "") === note.trim()) return;
    enqueue(async (o) => api<Order>(`${base}/orders/${o!.id}/items/${line.id}`, { method: "PATCH", headers: ifMatch(o!), body: JSON.stringify({ note: note.trim() || null }) }));
  }
  function patchOrder(p: { customerName?: string | null; guestCount?: number | null }) {
    enqueue(async (o) => api<Order>(`${base}/orders/${o!.id}`, { method: "PATCH", headers: ifMatch(o!), body: JSON.stringify(p) }));
  }
  /** "Summarize bill": freezes the order and shows the bill with its PromptPay QR. */
  async function summarize() {
    const o = orderRef.current;
    if (!o) return;
    const d = discount.trim() ? toSatang(discount) : 0;
    if (d === null) { setStatus(t.discountBad); return; }
    setBusy(true); setStatus("");
    try {
      const b = await api<{ id: string }>(`${base}/orders/${o.id}/bill`, {
        method: "POST", headers: { "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ discountSatang: d }),
      });
      show({ ...o, status: "billed", openBillId: b.id });
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function reload() {
    if (orderRef.current) show(await api<Order>(`${base}/orders/${orderRef.current.id}`));
  }

  async function cancel() {
    if (!order) return;
    if (!armed) { setArmed(true); return; }
    try {
      await api(`${base}/orders/${order.id}/cancel`, { method: "POST", body: "{}" });
      onClose();
    } catch (e) { fail(e); }
  }

  if (!menu) return <p className="hint">{status}</p>;

  const title = target.type === "dine_in" ? t.table(target.tableLabel) : t.takeaway;
  const allDishes = [...menu.categories.flatMap((c) => c.items), ...menu.uncategorized];
  if (order?.status === "billed" && order.openBillId) {
    return (
      <BillView key={order.openBillId} t={t} lang={lang} rid={rid} billId={order.openBillId}
        title={order.customerName ? `${title} · ${order.customerName}` : title}
        canTakePayment={canTakePayment}
        dishName={(id, fallback) => (lang === "th" && allDishes.find((d) => d.id === id)?.nameTh) || fallback}
        onBackToOrder={() => { void reload().catch(fail); }} onDone={onClose} />
    );
  }

  const dishName = (d: { name: string; nameTh: string | null }) => (lang === "th" && d.nameTh) || d.name;
  const all = [...menu.categories.flatMap((c) => c.items), ...menu.uncategorized];
  const shown = cat === ALL ? all : cat === OTHER ? menu.uncategorized : menu.categories.find((c) => c.id === cat)?.items ?? [];
  // Lines keep the name they were ordered under; in Thai, show the dish's Thai name when it still has one.
  const lineName = (l: Line) => (lang === "th" && all.find((d) => d.id === l.menuItemId)?.nameTh) || l.name;
  const qtyOf = (id: string) => (order?.items ?? []).filter((l) => l.menuItemId === id && l.status === "active").reduce((a, l) => a + l.qty, 0);
  const editable = !order || order.status === "open";

  return (
    <div className="stack">
      <div className="head">
        <div className="row" style={{ gap: 14 }}>
          <button className="btn ghost" onClick={onClose}>← {target.type === "dine_in" ? t.navFloor : t.navTake}</button>
          <div>
            <h1>{title}{order && <span className="order-no num"> {order.orderNo}</span>}</h1>
            <p>{order ? t.openedAgo(minutesSince(order.openedAt)) : t.newOrderHint}</p>
          </div>
        </div>
      </div>

      <div className="order">
        <section aria-label={t.navMenu}>
          <div className="cats" role="group" aria-label={t.category}>
            <button className={`chip ${cat === ALL ? "on" : ""}`} onClick={() => setCat(ALL)}>{t.allAreas}</button>
            {menu.categories.filter((c) => c.items.length).map((c) => (
              <button key={c.id} className={`chip ${cat === c.id ? "on" : ""}`} onClick={() => setCat(c.id)}>{dishName(c)}</button>
            ))}
            {menu.uncategorized.length > 0 && menu.categories.length > 0 && (
              <button className={`chip ${cat === OTHER ? "on" : ""}`} onClick={() => setCat(OTHER)}>{t.uncategorized}</button>
            )}
          </div>
          {all.length === 0 ? (
            <div className="empty"><h3>{t.noDishesH}</h3>{t.noDishesOrder}</div>
          ) : (
            <div className="menu-grid">
              {shown.map((d) => {
                const q = qtyOf(d.id);
                return (
                  <button key={d.id} className={`mi ${q ? "on" : ""}`} disabled={!d.isAvailable || !editable}
                    onClick={() => addDish(d)} aria-label={`${dishName(d)} ${baht(d.priceSatang)}${q ? ` × ${q}` : ""}`}>
                    <span className="n">{dishName(d)}</span>
                    <span className="p num">{d.isAvailable ? baht(d.priceSatang) : t.soldOut}</span>
                    {q > 0 && <span className="q num">{q}</span>}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <aside className="ticket" aria-label={t.ticket}>
          <div className="th">
            <h3>{order ? `${title} · ${order.orderNo}` : title}</h3>
            {target.type === "dine_in" ? (
              <label className="field inline"><span>{t.guests}</span>
                <input className="input num" type="number" min={1} max={99} inputMode="numeric" style={{ width: 72 }}
                  key={`g-${order?.id ?? "new"}`} defaultValue={order?.guestCount ?? draft.guestCount}
                  disabled={!editable}
                  onChange={(e) => { if (!order) setDraft({ ...draft, guestCount: e.target.value }); }}
                  onBlur={(e) => { const v = Number(e.target.value) || null; if (order && v !== order.guestCount) patchOrder({ guestCount: v }); }} />
              </label>
            ) : (
              <label className="field inline"><span>{t.customer}</span>
                <input className="input" maxLength={60} placeholder={t.customerPh}
                  key={`c-${order?.id ?? "new"}`} defaultValue={order?.customerName ?? draft.customerName}
                  disabled={!editable}
                  onChange={(e) => { if (!order) setDraft({ ...draft, customerName: e.target.value }); }}
                  onBlur={(e) => { const v = e.target.value.trim() || null; if (order && v !== order.customerName) patchOrder({ customerName: v }); }} />
              </label>
            )}
          </div>

          <div className="tb">
            {!order || order.items.length === 0 ? (
              <p className="hint" style={{ padding: "18px 16px" }}>{t.tapDish}</p>
            ) : order.items.map((l) => (
              <div key={l.id} className={`tl ${l.status === "void" ? "void" : ""}`}>
                <div>
                  <div className="n">{lineName(l)}</div>
                  <div className="u num">{baht(l.priceSatang)}{l.status === "void" && ` · ${t.voided}: ${l.voidReason}`}</div>
                  {l.status === "active" && (noteFor === l.id ? (
                    <input className="input note-in" autoFocus maxLength={200} defaultValue={l.note ?? ""} placeholder={t.notePh}
                      onBlur={(e) => { setNoteFor(null); setNote(l, e.target.value); }}
                      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setNoteFor(null); }} />
                  ) : l.note ? (
                    <button className="line-note" disabled={!editable} onClick={() => setNoteFor(l.id)}>“{l.note}”</button>
                  ) : editable && (
                    <button className="line-note add" onClick={() => setNoteFor(l.id)}>+ {t.addNote}</button>
                  ))}
                </div>
                {l.status === "active" ? (
                  <div className="qty" role="group" aria-label={t.qtyOf(lineName(l))}>
                    <button aria-label={t.less} disabled={!editable} onClick={() => setQty(l, l.qty - 1)}>−</button>
                    <span className="num">{l.qty}</span>
                    <button aria-label={t.more} disabled={!editable} onClick={() => setQty(l, l.qty + 1)}>+</button>
                  </div>
                ) : <span className="u">×{l.qty}</span>}
                <div className="lt num">{baht(l.lineTotalSatang)}</div>
              </div>
            ))}
          </div>

          <div className="tf">
            <div className="sumrow"><span>{t.items}</span><span className="num">{order?.itemCount ?? 0}</span></div>
            <div className="sumrow big"><span>{t.subtotal}</span><span className="num">{baht(order?.subtotalSatang ?? 0)}</span></div>
            {order && editable && (
              <>
                <label className="field inline"><span>{t.discount}</span>
                  <input className="input num" inputMode="decimal" style={{ width: 100 }} placeholder="0" value={discount} onChange={(e) => setDiscount(e.target.value)} />
                </label>
                <button className="btn pri big" disabled={busy || !order.itemCount} onClick={summarize}>{t.summarize}</button>
              </>
            )}
            {order && canManage && editable && (
              <button className="btn ghost cancel-order" onClick={cancel}>{armed ? t.confirmCancel : t.cancelOrder}</button>
            )}
            <p className="hint" role="status" aria-live="polite">{busy ? t.saving : status}</p>
          </div>
        </aside>
      </div>
    </div>
  );
}

function minutesSince(iso: string) {
  return Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
}
