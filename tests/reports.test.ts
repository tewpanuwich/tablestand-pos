import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { createOwner } from "@/server/accounts";
import { createSession } from "@/server/auth";
import { createItem } from "@/server/menu";
import { bills, orders, restaurantMembers } from "@/server/schema";
import { POST as openOrder } from "@/app/api/v1/restaurants/[restaurantId]/orders/route";
import { POST as cancelRoute } from "@/app/api/v1/restaurants/[restaurantId]/orders/[orderId]/cancel/route";
import { POST as voidLine } from "@/app/api/v1/restaurants/[restaurantId]/orders/[orderId]/items/[orderItemId]/void/route";
import { POST as billRoute } from "@/app/api/v1/restaurants/[restaurantId]/orders/[orderId]/bill/route";
import { POST as payRoute } from "@/app/api/v1/restaurants/[restaurantId]/bills/[billId]/payments/route";
import { GET as summaryRoute } from "@/app/api/v1/restaurants/[restaurantId]/reports/summary/route";
import { GET as dailyRoute } from "@/app/api/v1/restaurants/[restaurantId]/reports/daily/route";
import { GET as dishesRoute } from "@/app/api/v1/restaurants/[restaurantId]/reports/dishes/route";

const ctx = (p: Record<string, string>) => ({ params: Promise.resolve(p) }) as never;
const req = (method: string, token: string, body?: unknown, url = "http://test/api") =>
  new Request(url, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });

let owner = "", waiter = "", rid = "", curry = "", tea = "", rice = "";
const R = () => ({ restaurantId: rid });
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
let today = "";

/** Opens a takeaway order, bills it, and optionally pays it; returns the order and bill ids. */
async function sale(items: { menuItemId: string; qty: number }[], pay?: { method: "promptpay_qr" | "cash"; part?: number }) {
  const o = await (await openOrder(req("POST", owner, { type: "takeaway", items }), ctx(R()))).json();
  const b = await (await billRoute(req("POST", owner), ctx({ ...R(), orderId: o.id }))).json();
  if (pay) {
    if (pay.part) await payRoute(req("POST", owner, { method: "promptpay_qr", amountSatang: pay.part }), ctx({ ...R(), billId: b.id }));
    await payRoute(req("POST", owner, { method: pay.method, amountSatang: b.totalSatang - (pay.part ?? 0) }), ctx({ ...R(), billId: b.id }));
  }
  return { order: o, bill: b };
}

/** Moves a bill (and its order) to another trading day, as if it was paid then. */
async function backdate(billId: string, orderId: string, day: string) {
  const db = await getDb();
  await db.update(bills).set({ businessDate: day }).where(eq(bills.id, billId));
  await db.update(orders).set({ businessDate: day }).where(eq(orders.id, orderId));
}

beforeAll(async () => {
  const db = await getDb();
  const a = await createOwner(db, { displayName: "Malee", phone: "0833334444", restaurantName: "Krua Malee" });
  const w = await createOwner(db, { displayName: "Ton", phone: "0833335555" });
  rid = a.restaurant!.id; // no service charge; VAT 7% on top (the defaults)
  await db.insert(restaurantMembers).values({ restaurantId: rid, userId: w.user.id, role: "waiter" });
  owner = (await createSession(db, a.user.id, "device-owner-0000004")).accessToken;
  waiter = (await createSession(db, w.user.id, "device-waitr-0000004")).accessToken;
  const m = { db, restaurantId: rid, userId: a.user.id };
  curry = (await createItem(m, { name: "Green curry", nameTh: "แกงเขียวหวาน", priceSatang: 10000, categoryId: null, isAvailable: true })).id;
  tea = (await createItem(m, { name: "Thai tea", nameTh: null, priceSatang: 5000, categoryId: null, isAvailable: true })).id;
  rice = (await createItem(m, { name: "Rice", nameTh: null, priceSatang: 1000, categoryId: null, isAvailable: true })).id;

  // Today: two paid bills. ฿100 curry + ฿50 tea = 150 → 160.50 with VAT (QR); ฿100 curry = 107.00 (cash).
  const s1 = await sale([{ menuItemId: curry, qty: 1 }, { menuItemId: tea, qty: 1 }], { method: "promptpay_qr" });
  today = s1.bill.businessDate;
  await sale([{ menuItemId: curry, qty: 1 }], { method: "cash" });
  // Three days ago: 2 × tea = 107.00, part QR (50.00) part cash (57.00).
  const s3 = await sale([{ menuItemId: tea, qty: 2 }], { method: "cash", part: 5000 });
  await backdate(s3.bill.id, s3.order.id, addDays(today, -3));
  // 40 days ago: outside the default 30-day window.
  const old = await sale([{ menuItemId: rice, qty: 9 }], { method: "cash" });
  await backdate(old.bill.id, old.order.id, addDays(today, -40));

  // Never counted: an unpaid bill, a cancelled order, and a voided dish on a paid bill.
  await sale([{ menuItemId: rice, qty: 5 }]);
  const cancelled = await (await openOrder(req("POST", owner, { type: "takeaway", items: [{ menuItemId: rice, qty: 7 }] }), ctx(R()))).json();
  await cancelRoute(req("POST", owner), ctx({ ...R(), orderId: cancelled.id }));
  const v = await (await openOrder(req("POST", owner, { type: "takeaway", items: [{ menuItemId: curry, qty: 1 }, { menuItemId: rice, qty: 3 }] }), ctx(R()))).json();
  const riceLine = v.items.find((l: { menuItemId: string }) => l.menuItemId === rice);
  await voidLine(req("POST", owner, { reason: "Not served" }), ctx({ ...R(), orderId: v.id, orderItemId: riceLine.id }));
  const vb = await (await billRoute(req("POST", owner), ctx({ ...R(), orderId: v.id }))).json();
  await payRoute(req("POST", owner, { method: "cash", amountSatang: vb.totalSatang }), ctx({ ...R(), billId: vb.id })); // another 107.00 cash, today
});

describe("reports", () => {
  it("are for owners and managers only", async () => {
    expect((await summaryRoute(req("GET", waiter), ctx(R()))).status).toBe(403);
    expect((await dailyRoute(req("GET", waiter), ctx(R()))).status).toBe(403);
    expect((await dishesRoute(req("GET", waiter), ctx(R()))).status).toBe(403);
  });

  it("summary: last 30 trading days, paid bills only, with the payment split and today", async () => {
    const s = await (await summaryRoute(req("GET", owner), ctx(R()))).json();
    expect(s).toMatchObject({
      from: addDays(today, -29), to: today,
      salesSatang: 16050 + 10700 + 10700 + 10700, // 481.50
      bills: 4,
      averageBillSatang: Math.round(48150 / 4),
      averageItemsPerBill: 1.5, // (2 + 1 + 2 + 1) / 4
      byMethod: { promptpay_qr: 16050 + 5000, cash: 10700 + 5700 + 10700 },
      today: { businessDate: today, salesSatang: 16050 + 10700 + 10700, bills: 3 },
    });
  });

  it("daily: one row per day, zeros included, split by method", async () => {
    const d = await (await dailyRoute(req("GET", owner), ctx(R()))).json();
    expect(d.data).toHaveLength(30);
    expect(d.data[0].businessDate).toBe(addDays(today, -29));
    expect(d.data.at(-1)).toEqual({ businessDate: today, bills: 3, qrSatang: 16050, cashSatang: 21400, otherSatang: 0, totalSatang: 37450 });
    expect(d.data.find((x: { businessDate: string }) => x.businessDate === addDays(today, -3)))
      .toEqual({ businessDate: addDays(today, -3), bills: 1, qrSatang: 5000, cashSatang: 5700, otherSatang: 0, totalSatang: 10700 });
    expect(d.data.filter((x: { bills: number }) => x.bills === 0)).toHaveLength(28);
  });

  it("dishes: ranked by quantity, at the prices charged; unpaid, cancelled and voided dishes left out", async () => {
    const d = await (await dishesRoute(req("GET", owner), ctx(R()))).json();
    expect(d.data).toEqual([
      { menuItemId: tea, name: "Thai tea", nameTh: null, qty: 3, salesSatang: 15000 },
      { menuItemId: curry, name: "Green curry", nameTh: "แกงเขียวหวาน", qty: 3, salesSatang: 30000 },
    ].sort((a, b) => b.qty - a.qty || b.salesSatang - a.salesSatang));
  });

  it("takes any period, e.g. one that reaches the old bill", async () => {
    const url = `http://test/api?from=${addDays(today, -45)}&to=${addDays(today, -35)}`;
    const s = await (await summaryRoute(req("GET", owner, undefined, url), ctx(R()))).json();
    expect(s).toMatchObject({ salesSatang: 9630, bills: 1 }); // 9 × ฿10 + 7% VAT
    const d = await (await dishesRoute(req("GET", owner, undefined, url), ctx(R()))).json();
    expect(d.data).toEqual([{ menuItemId: rice, name: "Rice", nameTh: null, qty: 9, salesSatang: 9000 }]);
  });

  it("rejects a backwards or over-long period", async () => {
    const back = await summaryRoute(req("GET", owner, undefined, `http://test/api?from=${today}&to=${addDays(today, -1)}`), ctx(R()));
    expect(back.status).toBe(422);
    const long = await dailyRoute(req("GET", owner, undefined, `http://test/api?from=${addDays(today, -400)}&to=${today}`), ctx(R()));
    expect(long.status).toBe(422);
  });
});
