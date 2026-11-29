"use client";
import { useEffect, useState } from "react";
import { api, ApiFailure } from "@/lib/api";
import type { Lang, T } from "@/lib/i18n";
import { baht } from "@/lib/money";
import type { Bill } from "./bill-view";

type Summary = {
  from: string; to: string; salesSatang: number; bills: number; averageBillSatang: number; averageItemsPerBill: number;
  byMethod: Record<string, number>; today: { businessDate: string; salesSatang: number; bills: number };
};
type Day = { businessDate: string; bills: number; qrSatang: number; cashSatang: number; otherSatang: number; totalSatang: number };
type Dish = { menuItemId: string | null; name: string; nameTh: string | null; qty: number; salesSatang: number };

const fmtDay = (iso: string, lang: Lang, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(lang === "th" ? "th-TH" : "en-GB", { ...opts, timeZone: "UTC" });
const fmtTime = (iso: string, lang: Lang) =>
  new Date(iso).toLocaleTimeString(lang === "th" ? "th-TH" : "en-GB", { hour: "2-digit", minute: "2-digit" });
const money2 = (s: number) => "฿" + (s / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function ReportsView({ t, lang, rid }: { t: T; lang: Lang; rid: string }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [days, setDays] = useState<Day[]>([]);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [billsList, setBills] = useState<Bill[] | null>(null);
  const [day, setDay] = useState<string | null>(null); // a day picked on the chart or the table
  const [salesDaysOnly, setSalesDaysOnly] = useState(true); // the By day table hides days without sales unless asked
  const [openBill, setOpenBill] = useState<string | null>(null);
  const [error, setError] = useState("");
  const base = `/restaurants/${rid}`;

  useEffect(() => {
    let live = true;
    Promise.all([
      api<Summary>(`${base}/reports/summary`),
      api<{ data: Day[] }>(`${base}/reports/daily`),
      api<{ data: Dish[] }>(`${base}/reports/dishes`),
    ]).then(([s, d, ds]) => {
      if (!live) return;
      setSummary(s); setDays(d.data); setDishes(ds.data);
    }).catch((e) => { if (live) setError(e instanceof ApiFailure ? e.body.message : t.offline); });
    return () => { live = false; };
  }, [base, t.offline]);

  useEffect(() => {
    let live = true;
    api<{ data: Bill[] }>(`${base}/bills${day ? `?businessDate=${day}` : ""}`)
      .then((r) => { if (live) setBills(r.data); })
      .catch((e) => { if (live) setError(e instanceof ApiFailure ? e.body.message : t.offline); });
    return () => { live = false; };
  }, [base, day, t.offline]);

  if (!summary) return <p className="hint">{error}</p>;

  const pick = (d: string | null) => { setDay((cur) => (cur === d ? null : d)); setOpenBill(null); };
  const dishName = (d: Dish) => (lang === "th" && d.nameTh) || d.name;
  const qrShare = summary.salesSatang ? Math.round(((summary.byMethod.promptpay_qr ?? 0) / summary.salesSatang) * 100) : 0;
  const plates = dishes.reduce((a, d) => a + d.qty, 0);
  const shownDays = [...days].reverse().filter((d) => !salesDaysOnly || d.bills > 0); // newest first
  const topQty = dishes[0]?.qty || 1;
  const period = `${fmtDay(summary.from, lang)} – ${fmtDay(summary.to, lang, { day: "numeric", month: "short", year: "numeric" })}`;

  return (
    <div className="stack reports">
      <div className="head">
        <div>
          <h1>{t.navReports}</h1>
          <p>{t.repHint(period)}</p>
        </div>
      </div>

      <div className="tiles four">
        <div className="tile"><div className="k">{t.sales30}</div><div className="v num">{baht(summary.salesSatang)}</div>
          <div className="s">{t.perDay(baht(Math.round(summary.salesSatang / Math.max(days.length, 1))))}</div></div>
        <div className="tile"><div className="k">{t.bills30}</div><div className="v num">{summary.bills.toLocaleString("en-US")}</div>
          <div className="s">{t.qrShare(qrShare)}</div></div>
        <div className="tile"><div className="k">{t.avgBill}</div><div className="v num">{baht(summary.averageBillSatang)}</div>
          <div className="s">{t.itemsPerBill(summary.averageItemsPerBill)}</div></div>
        <div className="tile"><div className="k">{t.todayL}</div><div className="v num">{baht(summary.today.salesSatang)}</div>
          <div className="s">{t.billsN(summary.today.bills)}</div></div>
      </div>

      {summary.bills === 0 && !billsList?.length ? (
        <div className="empty"><h3>{t.noSalesH}</h3>{t.noSales}</div>
      ) : (
        <>
          <section className="panel">
            <div className="sec-head">
              <div><h2>{t.dailyTitle}</h2><p className="hint">{t.dailySub}</p></div>
              {day && <button className="btn" onClick={() => pick(null)}>{t.showAll}</button>}
            </div>
            <DailyChart days={days} lang={lang} t={t} day={day} onPick={pick} />
          </section>

          <div className="rep-grid">
            <section className="panel">
              <div className="sec-head">
                <h2>{t.dailyTable}</h2>
                <div className="seg" role="group" aria-label={t.dailyFilter}>
                  <button className={salesDaysOnly ? "on" : ""} aria-pressed={salesDaysOnly} onClick={() => setSalesDaysOnly(true)}>{t.salesDays}</button>
                  <button className={salesDaysOnly ? "" : "on"} aria-pressed={!salesDaysOnly} onClick={() => setSalesDaysOnly(false)}>{t.allDays}</button>
                </div>
              </div>
              <div className="scroll-y scroll-x">
                <table className="mtable num">
                  <thead><tr><th>{t.dayCol}</th><th className="r">{t.billsCol}</th><th className="r">PromptPay</th><th className="r">{t.paidCashL}</th><th className="r">{t.totalCol}</th></tr></thead>
                  <tbody>
                    {shownDays.length === 0 && (
                      <tr><td colSpan={5} className="hint">{t.noSalesInPeriod}</td></tr>
                    )}
                    {shownDays.map((d) => (
                      <tr key={d.businessDate} className={`clickrow ${d.bills ? "" : "zero"} ${day === d.businessDate ? "on" : ""}`}
                        tabIndex={0} onClick={() => pick(d.businessDate)} onKeyDown={(e) => { if (e.key === "Enter") pick(d.businessDate); }}>
                        <td>{fmtDay(d.businessDate, lang, { weekday: "short", day: "numeric", month: "short" })}</td>
                        <td className="r">{d.bills || "–"}</td>
                        <td className="r">{d.qrSatang ? money2(d.qrSatang) : "–"}</td>
                        <td className="r">{d.cashSatang ? money2(d.cashSatang) : "–"}</td>
                        <td className="r"><b>{d.totalSatang ? money2(d.totalSatang) : "–"}</b></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="panel">
              <h2>{t.topTitle}</h2>
              <p className="hint" style={{ marginBottom: 10 }}>{t.topSub(plates, dishes.length)}</p>
              <div className="scroll-y">
                {dishes.length ? dishes.map((d, i) => (
                  <div key={d.menuItemId ?? d.name} className="dish">
                    <span className="rk num">{i + 1}</span>
                    <span className="nm">{dishName(d)}</span>
                    <span className="ct num">{d.qty.toLocaleString("en-US")}</span>
                    <span />
                    <span className="track" aria-hidden="true"><i style={{ width: `${Math.max(2, (d.qty / topQty) * 100)}%` }} /></span>
                    <span />
                    <span className="rv num">{baht(d.salesSatang)}</span>
                  </div>
                )) : <p className="hint">{t.noSales}</p>}
              </div>
            </section>
          </div>

          <section className="panel">
            <div className="sec-head">
              <div>
                <h2>{t.histTitle}</h2>
                <p className="hint">{day ? t.showingDay(fmtDay(day, lang, { weekday: "long", day: "numeric", month: "long", year: "numeric" })) : t.latestBills}</p>
              </div>
              {day && <button className="btn" onClick={() => pick(null)}>{t.showAll}</button>}
            </div>
            {billsList === null ? null : billsList.length === 0 ? <p className="hint">{t.noBillsDay}</p> : (
              <div className="scroll-x">
                <table className="mtable num">
                  <thead><tr><th>{t.dayCol}</th><th>{t.timeCol}</th><th>{t.billNoL}</th><th>{t.orderCol}</th><th className="r">{t.items}</th><th>{t.methodCol}</th><th className="r">{t.totalCol}</th></tr></thead>
                  <tbody>
                    {billsList.map((b) => {
                      const items = b.lines.reduce((a, l) => a + l.qty, 0);
                      const methods = [...new Set(b.payments.map((p) => p.method))];
                      return [
                        <tr key={b.id} className={`clickrow ${openBill === b.id ? "on" : ""}`} tabIndex={0}
                          aria-expanded={openBill === b.id}
                          onClick={() => setOpenBill(openBill === b.id ? null : b.id)}
                          onKeyDown={(e) => { if (e.key === "Enter") setOpenBill(openBill === b.id ? null : b.id); }}>
                          <td>{fmtDay(b.businessDate, lang)}</td>
                          <td>{b.paidAt ? fmtTime(b.paidAt, lang) : "–"}</td>
                          <td className="mono">{b.billNo}</td>
                          <td>{b.orderType === "dine_in" ? t.table(b.tableLabel ?? "") : `${t.takeaway} ${b.orderNo}`}</td>
                          <td className="r">{items}</td>
                          <td>{methods.map((m) => <span key={m} className={`tag ${m === "promptpay_qr" ? "qr" : ""}`}>{m === "promptpay_qr" ? "PromptPay" : m === "cash" ? t.paidCashL : m}</span>)}</td>
                          <td className="r"><b>{money2(b.totalSatang)}</b></td>
                        </tr>,
                        openBill === b.id && (
                          <tr key={`${b.id}-x`} className="subrow">
                            <td colSpan={7}>
                              {b.lines.map((l) => `${l.qty} × ${(lang === "th" && dishes.find((d) => d.menuItemId === l.menuItemId)?.nameTh) || l.name} (${baht(l.lineTotalSatang)})`).join(" · ")}
                              {b.discountSatang > 0 && ` · ${t.discount.replace(" ฿", "")} −${baht(b.discountSatang)}`}
                              {b.serviceSatang > 0 && ` · ${t.svcLine(`${b.serviceRateBp / 100}%`)} ${baht(b.serviceSatang)}`}
                              {b.vatSatang > 0 && ` · ${b.vatIncluded ? t.vatIncl(`${b.vatRateBp / 100}%`) : t.vatLineR(`${b.vatRateBp / 100}%`)} ${baht(b.vatSatang)}`}
                            </td>
                          </tr>
                        ),
                      ];
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
      {error && <p className="err" role="alert">{error}</p>}
    </div>
  );
}

/** Y-axis gridlines at a round step (1, 2 or 5 × a power of ten), about four of them, the top one at or above the largest day. */
function niceTicks(v: number): number[] {
  if (v <= 0) return [0, 25_000, 50_000, 75_000, 100_000]; // ฿0–1,000 when there are no sales yet
  const rough = v / 4;
  const p = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find((m) => m * p >= rough) ?? 10) * p;
  const top = Math.ceil(v / step) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
}

/**
 * Sales per day as bars (one series, so no legend: the heading names it). Hover or focus a bar for the numbers;
 * tap one to show that day's bills. The table beside it holds the same numbers for anyone who can't use the chart.
 */
function DailyChart({ days, lang, t, day, onPick }: { days: Day[]; lang: Lang; t: T; day: string | null; onPick: (d: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 720, H = 220, pl = 52, pr = 8, pt = 12, pb = 26;
  const iw = W - pl - pr, ih = H - pt - pb;
  const ticks = niceTicks(Math.max(...days.map((d) => d.totalSatang), 0));
  const max = ticks[ticks.length - 1];
  const step = iw / Math.max(days.length, 1);
  const bw = Math.max(2, step - 2); // 2px surface gap between bars
  const y = (v: number) => pt + ih - (v / max) * ih;
  const label = (v: number) => `฿${(v / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  const h = hover !== null ? days[hover] : null;

  return (
    <div className="chart-wrap" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t.dailyTitle} className="chart">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={pl} x2={W - pr} y1={y(v)} y2={y(v)} className="grid" />
            <text x={pl - 8} y={y(v) + 4} textAnchor="end" className="axis">{label(v)}</text>
          </g>
        ))}
        {days.map((d, i) => {
          const x = pl + i * step + (step - bw) / 2;
          const bh = d.totalSatang ? Math.max(2, (d.totalSatang / max) * ih) : 0;
          const r = Math.min(4, bw / 2, bh);
          const top = pt + ih - bh, bottom = pt + ih;
          // Rounded at the data end (top), square on the baseline.
          const path = bh ? `M${x},${bottom} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${bottom} Z` : "";
          const dim = day && day !== d.businessDate;
          return (
            <g key={d.businessDate}>
              {bh > 0 && <path d={path} className={`bar ${dim ? "dim" : ""} ${hover === i ? "hot" : ""}`} />}
              {(i % 5 === 0 || i === days.length - 1) && (
                <text x={x + bw / 2} y={H - 8} textAnchor="middle" className="axis">{fmtDay(d.businessDate, lang)}</text>
              )}
              <rect className="hit" x={pl + i * step} y={pt} width={step} height={ih} tabIndex={0}
                aria-label={`${fmtDay(d.businessDate, lang, { weekday: "long", day: "numeric", month: "long" })}: ${baht(d.totalSatang)}, ${t.billsN(d.bills)}`}
                onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                onClick={() => onPick(d.businessDate)} onKeyDown={(e) => { if (e.key === "Enter") onPick(d.businessDate); }} />
            </g>
          );
        })}
        <line x1={pl} x2={W - pr} y1={pt + ih} y2={pt + ih} className="base" />
      </svg>
      {h && hover !== null && (
        <div className="tip" style={{ left: `${((pl + hover * step + step / 2) / W) * 100}%`, top: `${(Math.max(y(h.totalSatang), pt + 30) / H) * 100}%` }}>
          <span>{fmtDay(h.businessDate, lang, { weekday: "short", day: "numeric", month: "short" })}</span>
          <b className="num">{baht(h.totalSatang)}</b>
          <span>{t.billsN(h.bills)}</span>
          {h.totalSatang > 0 && <span className="num">PromptPay {baht(h.qrSatang)} · {t.paidCashL} {baht(h.cashSatang)}</span>}
        </div>
      )}
    </div>
  );
}
