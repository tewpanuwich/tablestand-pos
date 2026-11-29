"use client";
import { useEffect, useState } from "react";
import { api, ApiFailure } from "@/lib/api";
import type { T } from "@/lib/i18n";
import { baht } from "@/lib/money";
import type { Order } from "./order-view";

const REFRESH_MS = 15_000; // other tablets' orders show up within this time

/** Open takeaway orders, oldest first: the order the kitchen and the counter work through them. */
export function TakeawayView({ t, rid, onOpen }: { t: T; rid: string; onOpen: (orderId: string | null) => void }) {
  const [list, setList] = useState<Order[] | null>(null);
  const [status, setStatus] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let live = true;
    const load = () => api<{ data: Order[] }>(`/restaurants/${rid}/orders?type=takeaway`)
      .then((r) => { if (live) { setList(r.data); setNow(Date.now()); setStatus(""); } })
      .catch((e) => { if (live) setStatus(e instanceof ApiFailure ? e.body.message : t.offline); });
    void load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, [rid, t.offline]);

  return (
    <div className="stack">
      <div className="head">
        <div>
          <h1>{t.navTake}</h1>
          <p>{t.takeHint}</p>
        </div>
        <button className="btn pri" onClick={() => onOpen(null)}>+ {t.newTake}</button>
      </div>
      {list === null ? <p className="hint">{status}</p> : list.length === 0 ? (
        <div className="empty"><h3>{t.noTakeH}</h3>{t.noTake}</div>
      ) : (
        <div className="cards">
          {list.map((o) => (
            <button key={o.id} className="card" onClick={() => onOpen(o.id)}>
              <div className="top">
                <span className="no num">{o.orderNo}</span>
                <span className="meta">{t.mins(Math.max(0, Math.round((now - new Date(o.openedAt).getTime()) / 60_000)))}</span>
              </div>
              {o.customerName && <div className="who">{o.customerName}</div>}
              <div className="lines">
                {o.items.filter((l) => l.status === "active").map((l) => `${l.qty}× ${l.name}`).join(", ") || t.noItemsYet}
              </div>
              <div className="top">
                <span className="meta">{t.itemsN(o.itemCount)}</span>
                <span className="tot num">{baht(o.subtotalSatang)}</span>
              </div>
            </button>
          ))}
        </div>
      )}
      {list !== null && status && <p className="hint" role="status">{status}</p>}
    </div>
  );
}
