"use client";
import { useEffect, useRef, useState } from "react";
import { api, ApiFailure } from "@/lib/api";
import type { Lang, T } from "@/lib/i18n";
import { baht, toSatang } from "@/lib/money";
import { Qr } from "./qr";

type Payment = { id: string; method: "promptpay_qr" | "cash" | "card" | "other"; amountSatang: number; cashReceivedSatang: number | null; changeSatang: number | null };
export type Bill = {
  id: string; billNo: string; orderNo: string; orderType: "dine_in" | "takeaway"; tableLabel: string | null; customerName: string | null;
  restaurantName: string; businessDate: string; status: "open" | "paid" | "void";
  lines: { name: string; menuItemId: string | null; qty: number; priceSatang: number; lineTotalSatang: number; note: string | null }[];
  subtotalSatang: number; discountSatang: number; serviceRateBp: number; serviceSatang: number;
  vatRateBp: number; vatIncluded: boolean; vatSatang: number; totalSatang: number; paidSatang: number; remainingSatang: number;
  promptpayId: string | null; qrPayload: string | null; payments: Payment[]; issuedAt: string; paidAt: string | null;
};

const pct = (bp: number) => `${bp / 100}%`;
const money2 = (s: number) => (s / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The bill: a receipt on the left, the PromptPay QR and payment buttons on the right. */
export function BillView({ t, lang, rid, billId, title, canTakePayment, dishName, onBackToOrder, onDone }: {
  t: T; lang: Lang; rid: string; billId: string; title: string; canTakePayment: boolean;
  dishName: (menuItemId: string | null, fallback: string) => string;
  onBackToOrder: () => void; onDone: () => void;
}) {
  const [bill, setBill] = useState<Bill | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [cashMode, setCashMode] = useState(false);
  const [cash, setCash] = useState("");
  const [lastChange, setLastChange] = useState<number | null>(null);
  const payKey = useRef<string | null>(null); // one key per payment attempt, reused if the tablet retries
  const base = `/restaurants/${rid}/bills/${billId}`;

  useEffect(() => {
    let live = true;
    api<Bill>(base).then((b) => { if (live) setBill(b); }).catch((e) => { if (live) setStatus(e instanceof ApiFailure ? e.body.message : t.offline); });
    return () => { live = false; };
  }, [base, t.offline]);

  const fail = (e: unknown) => setStatus(e instanceof ApiFailure ? e.body.message : t.offline);

  async function pay(method: "promptpay_qr" | "cash", cashReceivedSatang?: number) {
    if (!bill || busy) return;
    setBusy(true); setStatus("");
    payKey.current ??= crypto.randomUUID();
    try {
      const r = await api<{ bill: Bill; payment: Payment }>(`${base}/payments`, {
        method: "POST",
        headers: { "idempotency-key": payKey.current },
        body: JSON.stringify({ method, amountSatang: bill.remainingSatang, cashReceivedSatang }),
      });
      payKey.current = null;
      setBill(r.bill);
      setLastChange(r.payment.changeSatang);
      setCashMode(false); setCash("");
    } catch (e) {
      // A definite answer from the server: the next tap is a new attempt. A network failure keeps the key, so a retry is safe.
      if (e instanceof ApiFailure) payKey.current = null;
      fail(e);
    } finally { setBusy(false); }
  }

  async function backToOrder() {
    setBusy(true);
    try { await api(`${base}/void`, { method: "POST" }); onBackToOrder(); }
    catch (e) { fail(e); setBusy(false); }
  }

  if (!bill) return <p className="hint">{status}</p>;

  const cashSatang = toSatang(cash);
  const change = cashSatang !== null ? cashSatang - bill.remainingSatang : null;
  const paid = bill.status === "paid";
  const quick = [...new Set([bill.remainingSatang, ...[10000, 50000, 100000].filter((v) => v > bill.remainingSatang)])].slice(0, 4);
  const when = new Date(bill.paidAt ?? bill.issuedAt).toLocaleString(lang === "th" ? "th-TH" : "en-GB", { dateStyle: "medium", timeStyle: "short" });

  return (
    <div className="stack">
      <div className="head">
        <div className="row" style={{ gap: 14 }}>
          {!paid && bill.payments.length === 0 && <button className="btn ghost" onClick={backToOrder} disabled={busy}>← {t.backToOrder}</button>}
          <div>
            <h1>{t.billTitle} · {title}</h1>
            <p>{paid ? t.paidAt(when) : t.billHint}</p>
          </div>
        </div>
      </div>

      <div className="bill">
        <section className="receipt num" aria-label={t.receipt}>
          <div className="rh"><b>{bill.restaurantName}</b><span>{t.billNoL} {bill.billNo}</span><span>{when}</span><span>{title} · {bill.orderNo}</span></div>
          <hr />
          {bill.lines.map((l, i) => (
            <div key={i} className="rl"><span>{l.qty} × {dishName(l.menuItemId, l.name)}</span><span>{money2(l.lineTotalSatang)}</span></div>
          ))}
          <hr />
          <div className="rl"><span>{t.subtotal}</span><span>{money2(bill.subtotalSatang)}</span></div>
          {bill.discountSatang > 0 && <div className="rl"><span>{t.discount}</span><span>−{money2(bill.discountSatang)}</span></div>}
          {bill.serviceRateBp > 0 && <div className="rl"><span>{t.svcLine(pct(bill.serviceRateBp))}</span><span>{money2(bill.serviceSatang)}</span></div>}
          {bill.vatRateBp > 0 && (
            <div className="rl"><span>{bill.vatIncluded ? t.vatIncl(pct(bill.vatRateBp)) : t.vatLineR(pct(bill.vatRateBp))}</span>
              <span>{bill.vatIncluded ? `(${money2(bill.vatSatang)})` : money2(bill.vatSatang)}</span></div>
          )}
          <hr />
          <div className="rl tot"><span>{t.totalL}</span><span>{money2(bill.totalSatang)}</span></div>
          {bill.payments.map((p) => (
            <div key={p.id} className="rl pay-line">
              <span>{p.method === "cash" ? t.paidCashL : t.paidQrL}{p.cashReceivedSatang ? ` (${t.received} ${money2(p.cashReceivedSatang)}, ${t.change} ${money2(p.changeSatang ?? 0)})` : ""}</span>
              <span>{money2(p.amountSatang)}</span>
            </div>
          ))}
          {bill.paidSatang > 0 && !paid && <div className="rl tot"><span>{t.stillOwed}</span><span>{money2(bill.remainingSatang)}</span></div>}
          {paid && <div className="stamp">{t.paidStamp}</div>}
        </section>

        <section className="pay" aria-label={t.payment}>
          {paid ? (
            <>
              <div className="done-mark" aria-hidden="true">✓</div>
              <h2>{t.paidDone}</h2>
              {lastChange ? <p className="change">{t.giveChange} <b className="num">{baht(lastChange)}</b></p> : null}
              <button className="btn pri big" onClick={onDone}>{t.doneL}</button>
            </>
          ) : (
            <>
              <div className="pp-head">THAI QR PAYMENT · PromptPay</div>
              {bill.qrPayload ? (
                <>
                  <Qr text={bill.qrPayload} label={t.qrLabel(baht(bill.remainingSatang))} />
                  <div className="amt num">{baht(bill.remainingSatang)}</div>
                  <p className="hint center">{t.scanHint}<br />PromptPay {bill.promptpayId}</p>
                </>
              ) : (
                <>
                  <p className="hint center no-pp">{t.noPPBill}</p>
                  <div className="amt num">{baht(bill.remainingSatang)}</div>
                </>
              )}
              {canTakePayment ? (
                cashMode ? (
                  <form className="cash" onSubmit={(e) => { e.preventDefault(); if (cashSatang !== null && change !== null && change >= 0) void pay("cash", cashSatang); }}>
                    <label className="field"><span>{t.cashReceived}</span>
                      <input className="input num big-in" inputMode="decimal" autoFocus value={cash} onChange={(e) => setCash(e.target.value)} placeholder={money2(bill.remainingSatang)} />
                    </label>
                    <div className="row">
                      {quick.map((v) => <button type="button" key={v} className="chip" onClick={() => setCash(String(v / 100))}>{baht(v)}</button>)}
                    </div>
                    <p className="change" aria-live="polite">
                      {change === null ? " " : change < 0 ? t.notEnough(baht(-change)) : <>{t.change} <b className="num">{baht(change)}</b></>}
                    </p>
                    <button className="btn pri big" type="submit" disabled={busy || change === null || change < 0}>{t.confirmCash}</button>
                    <button className="btn ghost" type="button" onClick={() => { setCashMode(false); setCash(""); }}>{t.cancelL}</button>
                  </form>
                ) : (
                  <>
                    {bill.qrPayload && <button className="btn pri big" disabled={busy} onClick={() => pay("promptpay_qr")}>{t.markQrPaid}</button>}
                    <button className={`btn big ${bill.qrPayload ? "" : "pri"}`} disabled={busy} onClick={() => setCashMode(true)}>{t.paidCash}</button>
                    {bill.qrPayload && <p className="hint center">{t.checkBank}</p>}
                  </>
                )
              ) : <p className="hint center">{t.waiterNoPay}</p>}
            </>
          )}
          <p className="err" role="alert">{status}</p>
        </section>
      </div>
    </div>
  );
}
