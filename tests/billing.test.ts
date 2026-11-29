import { beforeAll, describe, expect, it } from "vitest";
import generatePayload from "promptpay-qr";
import { getDb } from "@/server/db";
import { createOwner } from "@/server/accounts";
import { createSession } from "@/server/auth";
import { createItem } from "@/server/menu";
import { billTotals } from "@/server/bills";
import { restaurantMembers } from "@/server/schema";
import { crc16, promptpayPayload } from "@/lib/promptpay";
import { GET as restaurantGet, PATCH as restaurantPatch } from "@/app/api/v1/restaurants/[restaurantId]/route";
import { POST as openOrder } from "@/app/api/v1/restaurants/[restaurantId]/orders/route";
import { GET as orderGet } from "@/app/api/v1/restaurants/[restaurantId]/orders/[orderId]/route";
import { POST as addItems } from "@/app/api/v1/restaurants/[restaurantId]/orders/[orderId]/items/route";
import { POST as billRoute } from "@/app/api/v1/restaurants/[restaurantId]/orders/[orderId]/bill/route";
import { GET as billsList } from "@/app/api/v1/restaurants/[restaurantId]/bills/route";
import { GET as billGet } from "@/app/api/v1/restaurants/[restaurantId]/bills/[billId]/route";
import { POST as billVoid } from "@/app/api/v1/restaurants/[restaurantId]/bills/[billId]/void/route";
import { POST as payRoute } from "@/app/api/v1/restaurants/[restaurantId]/bills/[billId]/payments/route";
import { GET as floorGet } from "@/app/api/v1/restaurants/[restaurantId]/floor/route";

/** The reference implementation's QR text for an amount in satang. */
const reference = (id: string, satang: number) => generatePayload(id, { amount: satang / 100 });

describe("PromptPay QR", () => {
  it("uses the standard CRC-16/CCITT-FALSE checksum", () => {
    expect(crc16("123456789")).toBe("29B1"); // the published check value for this CRC
  });

  it("matches the promptpay-qr library exactly for mobile numbers, tax IDs and e-wallets", () => {
    for (const id of ["0812345678", "0899999999", "1234567890123", "123456789012345"]) {
      for (const satang of [1, 422, 6500, 34722, 150050, 9999999]) {
        expect(promptpayPayload(id, satang)).toBe(reference(id, satang));
      }
    }
  });

  it("accepts a mobile number typed with dashes or spaces", () => {
    expect(promptpayPayload("081-234-5678", 6500)).toBe(reference("0812345678", 6500));
  });

  it("returns nothing for an invalid PromptPay ID or amount", () => {
    expect(promptpayPayload("12345", 100)).toBeNull();
    expect(promptpayPayload("0812345678", 0)).toBeNull();
  });

  it("puts the exact amount and Thai baht in the code", () => {
    const p = promptpayPayload("0812345678", 34722)!;
    expect(p).toContain("5303764"); // currency 764 = THB
    expect(p).toContain("5406347.22"); // amount ฿347.22
    expect(p.slice(-4)).toBe(crc16(p.slice(0, -4)));
  });
});

describe("bill totals", () => {
  it("adds service on the food and VAT on food + service", () => {
    // ฿295 food, 10% service, 7% VAT on top: 295 + 29.50 = 324.50; VAT 22.715 → 22.72; total 347.22
    expect(billTotals({ subtotal: 29500, discount: 0, serviceRateBp: 1000, vatRateBp: 700, vatIncluded: false }))
      .toEqual({ service: 2950, vat: 2272, total: 34722 });
  });

  it("with VAT included, shows the tax inside the total instead of adding it", () => {
    // 324.50 × 7/107 = 21.229 → 21.23
    expect(billTotals({ subtotal: 29500, discount: 0, serviceRateBp: 1000, vatRateBp: 700, vatIncluded: true }))
      .toEqual({ service: 2950, vat: 2123, total: 32450 });
  });

  it("takes the discount off the food before service and VAT", () => {
    expect(billTotals({ subtotal: 10000, discount: 1000, serviceRateBp: 1000, vatRateBp: 0, vatIncluded: false }))
      .toEqual({ service: 900, vat: 0, total: 9900 });
  });
});

const ctx = (p: Record<string, string>) => ({ params: Promise.resolve(p) }) as never;
const req = (method: string, token: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://test/api", {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });

let owner = "", waiter = "", rid = "", curry = "", tea = "", tableId = "";
const R = () => ({ restaurantId: rid });

beforeAll(async () => {
  const db = await getDb();
  const a = await createOwner(db, { displayName: "Malee", phone: "0822223333", restaurantName: "Krua Malee" });
  const w = await createOwner(db, { displayName: "Ton", phone: "0822224444" });
  rid = a.restaurant!.id;
  await db.insert(restaurantMembers).values({ restaurantId: rid, userId: w.user.id, role: "waiter" });
  owner = (await createSession(db, a.user.id, "device-owner-0000003")).accessToken;
  waiter = (await createSession(db, w.user.id, "device-waitr-0000003")).accessToken;
  const m = { db, restaurantId: rid, userId: a.user.id };
  curry = (await createItem(m, { name: "Green curry", nameTh: null, priceSatang: 8500, categoryId: null, isAvailable: true })).id;
  tea = (await createItem(m, { name: "Thai tea", nameTh: null, priceSatang: 4000, categoryId: null, isAvailable: true })).id;
  tableId = (await (await floorGet(req("GET", owner), ctx(R()))).json()).tables[0].id;
});

describe("settings", () => {
  it("lets the owner set PromptPay, service charge and VAT; checks the PromptPay ID", async () => {
    const bad = await restaurantPatch(req("PATCH", owner, { promptpayId: "12345" }), ctx(R()));
    expect(bad.status).toBe(422);
    expect((await restaurantPatch(req("PATCH", waiter, { serviceRateBp: 0 }), ctx(R()))).status).toBe(403);
    const ok = await (await restaurantPatch(req("PATCH", owner, { promptpayId: "081-234-5678", serviceRateBp: 1000, vatRateBp: 700 }), ctx(R()))).json();
    expect(ok).toMatchObject({ promptpayId: "0812345678", promptpayType: "mobile", serviceRateBp: 1000, vatRateBp: 700, myRole: "owner" });
    expect((await (await restaurantGet(req("GET", waiter), ctx(R()))).json()).myRole).toBe("waiter");
  });
});

describe("billing a table", () => {
  let orderId = "", billId = "";

  it("refuses to bill an order with no dishes", async () => {
    const o = await (await openOrder(req("POST", owner, { type: "takeaway" }), ctx(R()))).json();
    const res = await billRoute(req("POST", owner), ctx({ ...R(), orderId: o.id }));
    expect((await res.json()).error.code).toBe("ORDER_EMPTY");
  });

  it("summarizes the bill: frozen totals, a bill number, and a PromptPay QR for the total", async () => {
    const o = await (await openOrder(req("POST", waiter, { type: "dine_in", tableId, items: [{ menuItemId: curry, qty: 3 }, { menuItemId: tea, qty: 1 }] }), ctx(R()))).json();
    orderId = o.id; // 3 × 85 + 40 = ฿295
    const res = await billRoute(req("POST", waiter), ctx({ ...R(), orderId }));
    expect(res.status).toBe(201);
    const b = await res.json();
    billId = b.id;
    expect(b).toMatchObject({
      status: "open", subtotalSatang: 29500, serviceRateBp: 1000, serviceSatang: 2950, vatRateBp: 700, vatSatang: 2272,
      totalSatang: 34722, paidSatang: 0, remainingSatang: 34722, orderNo: "D-001", tableLabel: "1", restaurantName: "Krua Malee",
    });
    expect(b.billNo).toMatch(/^\d{8}-0001$/);
    expect(b.lines.map((l: { name: string; qty: number }) => [l.name, l.qty])).toEqual([["Green curry", 3], ["Thai tea", 1]]);
    expect(b.qrPayload).toBe(reference("0812345678", 34722));
  });

  it("locks the order while the bill is out, and shows the table as billed", async () => {
    const add = await addItems(req("POST", owner, { items: [{ menuItemId: tea, qty: 1 }] }), ctx({ ...R(), orderId }));
    expect((await add.json()).error.code).toBe("ORDER_NOT_EDITABLE");
    const order = await (await orderGet(req("GET", owner), ctx({ ...R(), orderId }))).json();
    expect(order).toMatchObject({ status: "billed", openBillId: billId });
    const floor = await (await floorGet(req("GET", owner), ctx(R()))).json();
    expect(floor.tables.find((t: { id: string }) => t.id === tableId).status).toBe("billed");
  });

  it("asking for the bill again returns the same bill", async () => {
    const again = await (await billRoute(req("POST", owner), ctx({ ...R(), orderId }))).json();
    expect(again.id).toBe(billId);
  });

  it("'Back to order' cancels the unpaid bill; the next bill gets a new number and new totals", async () => {
    const v = await (await billVoid(req("POST", waiter), ctx({ ...R(), billId }))).json();
    expect(v.status).toBe("void");
    expect(v.qrPayload).toBeNull();
    await addItems(req("POST", owner, { items: [{ menuItemId: tea, qty: 1 }] }), ctx({ ...R(), orderId }));
    const tooMuch = await billRoute(req("POST", owner, { discountSatang: 99999 }), ctx({ ...R(), orderId }));
    expect(tooMuch.status).toBe(422);
    const b = await (await billRoute(req("POST", owner, { discountSatang: 1500 }), ctx({ ...R(), orderId }))).json();
    // food 335 − 15 = 320; service 32; VAT 7% of 352 = 24.64; total 376.64
    expect(b).toMatchObject({ subtotalSatang: 33500, discountSatang: 1500, serviceSatang: 3200, vatSatang: 2464, totalSatang: 37664 });
    expect(b.billNo).toMatch(/-0002$/);
    billId = b.id;
  });

  it("takes part of the bill by QR; the QR then asks only for the rest", async () => {
    expect((await payRoute(req("POST", waiter, { method: "promptpay_qr", amountSatang: 100 }), ctx({ ...R(), billId }))).status).toBe(403);
    const res = await payRoute(req("POST", owner, { method: "promptpay_qr", amountSatang: 20000 }, { "idempotency-key": "pay-1" }), ctx({ ...R(), billId }));
    expect(res.status).toBe(201);
    const { bill } = await res.json();
    expect(bill).toMatchObject({ status: "open", paidSatang: 20000, remainingSatang: 17664 });
    expect(bill.qrPayload).toBe(reference("0812345678", 17664));
  });

  it("a retried payment with the same Idempotency-Key is not recorded twice", async () => {
    const again = await payRoute(req("POST", owner, { method: "promptpay_qr", amountSatang: 20000 }, { "idempotency-key": "pay-1" }), ctx({ ...R(), billId }));
    expect(again.headers.get("idempotent-replay")).toBe("true");
    const b = await (await billGet(req("GET", owner), ctx({ ...R(), billId }))).json();
    expect(b.payments).toHaveLength(1);
  });

  it("refuses more than what's owed, and can't go back to the order once money was taken", async () => {
    const over = await payRoute(req("POST", owner, { method: "promptpay_qr", amountSatang: 17665 }), ctx({ ...R(), billId }));
    expect((await over.json()).error).toMatchObject({ code: "AMOUNT_EXCEEDS_REMAINING", details: { remainingSatang: 17664 } });
    expect((await (await billVoid(req("POST", owner), ctx({ ...R(), billId }))).json()).error.code).toBe("BILL_ALREADY_PAID");
  });

  it("settles the rest in cash with change; bill and order are paid and the table is free", async () => {
    const res = await payRoute(req("POST", owner, { method: "cash", amountSatang: 17664, cashReceivedSatang: 20000 }), ctx({ ...R(), billId }));
    const { payment, bill } = await res.json();
    expect(payment).toMatchObject({ method: "cash", cashReceivedSatang: 20000, changeSatang: 2336 });
    expect(bill).toMatchObject({ status: "paid", paidSatang: 37664, remainingSatang: 0, qrPayload: null });
    expect(bill.paidAt).toBeTruthy();
    const order = await (await orderGet(req("GET", owner), ctx({ ...R(), orderId }))).json();
    expect(order).toMatchObject({ status: "paid", openBillId: null });
    const floor = await (await floorGet(req("GET", owner), ctx(R()))).json();
    expect(floor.tables.find((t: { id: string }) => t.id === tableId).status).toBe("free");
    const extra = await payRoute(req("POST", owner, { method: "cash", amountSatang: 1 }), ctx({ ...R(), billId }));
    expect((await extra.json()).error.code).toBe("BILL_ALREADY_PAID");
  });

  it("lists paid bills newest first for owners, not for waiters", async () => {
    expect((await billsList(req("GET", waiter), ctx(R()))).status).toBe(403);
    const list = await (await billsList(req("GET", owner), ctx(R()))).json();
    expect(list.data).toHaveLength(1);
    expect(list.data[0]).toMatchObject({ id: billId, status: "paid", totalSatang: 37664 });
    const voided = await (await billsList(new Request("http://test/api?status=void", { headers: { authorization: `Bearer ${owner}` } }), ctx(R()))).json();
    expect(voided.data).toHaveLength(1);
  });
});

describe("a restaurant without PromptPay", () => {
  it("still bills, just without a QR", async () => {
    await restaurantPatch(req("PATCH", owner, { promptpayId: null }), ctx(R()));
    const o = await (await openOrder(req("POST", owner, { type: "takeaway", items: [{ menuItemId: tea, qty: 1 }] }), ctx(R()))).json();
    const b = await (await billRoute(req("POST", owner), ctx({ ...R(), orderId: o.id }))).json();
    expect(b).toMatchObject({ promptpayId: null, qrPayload: null, totalSatang: 4708 }); // 40 + 4 service + 3.08 VAT
  });
});
