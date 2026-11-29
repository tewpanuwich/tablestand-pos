import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "./db";
import { ApiError } from "./http";
import { isUniqueViolation, uuidParam, type Member } from "./access";
import { bills, diningTables, orderCounters, orderItems, orders, payments, restaurants, type BillStatus } from "./schema";
import { promptpayPayload } from "@/lib/promptpay";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type BillRow = typeof bills.$inferSelect;
type PaymentRow = typeof payments.$inferSelect;

// ---------- Totals ----------
/**
 * Bill totals in satang, rounded to the satang at each step.
 * Discount comes off the food first; the service charge is on the discounted food; VAT is on food + service.
 * With VAT included (menu prices already contain it), the VAT is the part of the total that is tax.
 */
export function billTotals(input: { subtotal: number; discount: number; serviceRateBp: number; vatRateBp: number; vatIncluded: boolean }) {
  const net = input.subtotal - input.discount;
  const service = Math.round((net * input.serviceRateBp) / 10_000);
  const base = net + service;
  if (input.vatIncluded) {
    const vat = Math.round((base * input.vatRateBp) / (10_000 + input.vatRateBp));
    return { service, vat, total: base };
  }
  const vat = Math.round((base * input.vatRateBp) / 10_000);
  return { service, vat, total: base + vat };
}

// ---------- Input ----------
export const BillInput = z.object({ discountSatang: z.number().int().min(0).default(0) });
export const PaymentInput = z.object({
  method: z.enum(["promptpay_qr", "cash", "card", "other"]),
  amountSatang: z.number().int().min(1),
  cashReceivedSatang: z.number().int().min(1).nullish(),
  reference: z.string().trim().max(80).nullish().transform((v) => v || null),
});
export const BillListQuery = z.object({
  businessDate: z.iso.date().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  status: z.enum(["open", "paid", "void"]).default("paid"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const notFound = () => new ApiError(404, "NOT_FOUND", "Not found.");

// ---------- Output ----------
async function billsOut(db: DB | Tx, rows: BillRow[]) {
  if (!rows.length) return [];
  const orderIds = rows.map((b) => b.orderId);
  const [ords, lines, pays] = await Promise.all([
    db.select({ id: orders.id, orderNo: orders.orderNo, orderType: orders.orderType, customerName: orders.customerName, tableLabel: diningTables.label })
      .from(orders).leftJoin(diningTables, eq(diningTables.id, orders.tableId)).where(inArray(orders.id, orderIds)),
    db.select().from(orderItems).where(and(inArray(orderItems.orderId, orderIds), eq(orderItems.status, "active"))),
    db.select().from(payments).where(inArray(payments.billId, rows.map((b) => b.id))),
  ]);
  const [r] = await db.select({ promptpayId: restaurants.promptpayId, name: restaurants.name }).from(restaurants).where(eq(restaurants.id, rows[0].restaurantId));
  return rows.map((b) => {
    const o = ords.find((x) => x.id === b.orderId)!;
    const paid = pays.filter((p) => p.billId === b.id);
    const paidSatang = paid.reduce((a, p) => a + p.amountSatang, 0);
    const remaining = b.status === "open" ? b.totalSatang - paidSatang : 0;
    return {
      id: b.id, billNo: b.billNo, orderId: b.orderId, orderNo: o.orderNo, orderType: o.orderType,
      tableLabel: o.tableLabel, customerName: o.customerName, restaurantName: r.name,
      businessDate: b.businessDate, status: b.status,
      lines: lines.filter((l) => l.orderId === b.orderId)
        .sort((a, c) => (a.seq ?? 0) - (c.seq ?? 0))
        .map((l) => ({ name: l.nameSnapshot, menuItemId: l.menuItemId, qty: l.qty, priceSatang: l.priceSatang, lineTotalSatang: l.qty * l.priceSatang, note: l.note })),
      subtotalSatang: b.subtotalSatang, discountSatang: b.discountSatang,
      serviceRateBp: b.serviceRateBp, serviceSatang: b.serviceSatang,
      vatRateBp: b.vatRateBp, vatIncluded: b.vatIncluded, vatSatang: b.vatSatang,
      totalSatang: b.totalSatang, paidSatang, remainingSatang: remaining,
      // The QR is always for what's still owed, so after a part-payment the next scan asks for the rest.
      promptpayId: r.promptpayId,
      qrPayload: remaining > 0 && r.promptpayId ? promptpayPayload(r.promptpayId, remaining) : null,
      payments: paid.sort((a, c) => a.receivedAt.getTime() - c.receivedAt.getTime()).map(paymentOut),
      issuedAt: b.issuedAt, paidAt: b.paidAt,
    };
  });
}
export type Bill = Awaited<ReturnType<typeof billsOut>>[number];

const paymentOut = (p: PaymentRow) => ({
  id: p.id, method: p.method, amountSatang: p.amountSatang, cashReceivedSatang: p.cashReceivedSatang,
  changeSatang: p.changeSatang, reference: p.reference, receivedAt: p.receivedAt,
});

export async function getBill(m: Member, billIdParam: string, db: DB | Tx = m.db): Promise<Bill> {
  const id = uuidParam(billIdParam);
  const [b] = await db.select().from(bills).where(and(eq(bills.id, id), eq(bills.restaurantId, m.restaurantId))).limit(1);
  if (!b) throw notFound();
  return (await billsOut(db, [b]))[0];
}

export function parseBillQuery(url: URL) {
  const p = url.searchParams;
  return BillListQuery.parse(Object.fromEntries([...p.entries()].filter(([k]) => ["businessDate", "from", "to", "status", "limit"].includes(k))));
}

/** Bill history, newest first. */
export async function listBills(m: Member, q: z.infer<typeof BillListQuery>) {
  const rows = await m.db.select().from(bills).where(and(
    eq(bills.restaurantId, m.restaurantId),
    eq(bills.status, q.status),
    q.businessDate ? eq(bills.businessDate, q.businessDate) : undefined,
    q.from ? gte(bills.businessDate, q.from) : undefined,
    q.to ? lte(bills.businessDate, q.to) : undefined,
  )).orderBy(desc(bills.issuedAt)).limit(q.limit);
  return { data: await billsOut(m.db, rows), nextCursor: null };
}

// ---------- Actions ----------
/** Bill numbers run per restaurant per business day: 20261129-0001, 20261129-0002 … */
async function nextBillNo(tx: Tx, restaurantId: string, date: string) {
  const [c] = await tx.insert(orderCounters).values({ restaurantId, businessDate: date, orderType: "bill", lastValue: 1 })
    .onConflictDoUpdate({
      target: [orderCounters.restaurantId, orderCounters.businessDate, orderCounters.orderType],
      set: { lastValue: sql`${orderCounters.lastValue} + 1` },
    })
    .returning({ n: orderCounters.lastValue });
  return `${date.replace(/-/g, "")}-${String(c.n).padStart(4, "0")}`;
}

/**
 * "Summarize bill": freezes the totals and rates, and stops the order from changing.
 * Asking again while that bill is unpaid returns the same bill.
 */
export async function createBill(m: Member, orderIdParam: string, discount: number): Promise<Bill> {
  const orderId = uuidParam(orderIdParam);
  try {
    return await m.db.transaction(async (tx) => {
      const [o] = await tx.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.restaurantId, m.restaurantId))).for("update").limit(1);
      if (!o) throw notFound();
      if (o.status === "billed") {
        const [open] = await tx.select().from(bills).where(and(eq(bills.orderId, o.id), eq(bills.status, "open"))).limit(1);
        if (open) return (await billsOut(tx, [open]))[0];
      }
      if (o.status !== "open") throw new ApiError(409, "ORDER_NOT_EDITABLE", "This order is closed.", { status: o.status });

      const lines = await tx.select().from(orderItems).where(and(eq(orderItems.orderId, o.id), eq(orderItems.status, "active")));
      const subtotal = lines.reduce((a, l) => a + l.qty * l.priceSatang, 0);
      if (!lines.length || subtotal === 0) throw new ApiError(409, "ORDER_EMPTY", "Add a dish before making the bill.");
      if (discount >= subtotal) {
        throw new ApiError(422, "VALIDATION_FAILED", "The discount must be less than the food total.", { fields: { discountSatang: "too large" } });
      }
      const [r] = await tx.select().from(restaurants).where(eq(restaurants.id, m.restaurantId));
      const t = billTotals({ subtotal, discount, serviceRateBp: r.serviceRateBp, vatRateBp: r.vatRateBp, vatIncluded: r.vatIncluded });
      const [b] = await tx.insert(bills).values({
        restaurantId: m.restaurantId, orderId: o.id, businessDate: o.businessDate,
        billNo: await nextBillNo(tx, m.restaurantId, o.businessDate),
        subtotalSatang: subtotal, discountSatang: discount,
        serviceRateBp: r.serviceRateBp, serviceSatang: t.service,
        vatRateBp: r.vatRateBp, vatIncluded: r.vatIncluded, vatSatang: t.vat, totalSatang: t.total,
        qrPayload: r.promptpayId ? promptpayPayload(r.promptpayId, t.total) : null,
      }).returning();
      await tx.update(orders).set({ status: "billed", version: sql`${orders.version} + 1` }).where(eq(orders.id, o.id));
      return (await billsOut(tx, [b]))[0];
    });
  } catch (e) {
    // Two tablets pressed "Summarize bill" together: the second gets the bill the first one made.
    if (isUniqueViolation(e)) {
      const [open] = await m.db.select().from(bills).where(and(eq(bills.orderId, orderId), eq(bills.status, "open"))).limit(1);
      if (open) return (await billsOut(m.db, [open]))[0];
    }
    throw e;
  }
}

async function lockBill(tx: Tx, m: Member, billIdParam: string) {
  const id = uuidParam(billIdParam);
  const [b] = await tx.select().from(bills).where(and(eq(bills.id, id), eq(bills.restaurantId, m.restaurantId))).for("update").limit(1);
  if (!b) throw notFound();
  return b;
}
const closed = (s: BillStatus) =>
  s === "paid" ? new ApiError(409, "BILL_ALREADY_PAID", "This bill is already paid.") : new ApiError(409, "BILL_VOID", "This bill was cancelled.");

/** "Back to order": cancels an unpaid bill so dishes can change again. Not allowed once any money was taken. */
export async function voidBill(m: Member, billIdParam: string): Promise<Bill> {
  return m.db.transaction(async (tx) => {
    const b = await lockBill(tx, m, billIdParam);
    if (b.status !== "open") throw closed(b.status);
    const [taken] = await tx.select({ id: payments.id }).from(payments).where(eq(payments.billId, b.id)).limit(1);
    if (taken) throw new ApiError(409, "BILL_ALREADY_PAID", "Part of this bill is already paid, so it can't go back to the order.");
    await tx.update(bills).set({ status: "void" }).where(eq(bills.id, b.id));
    await tx.update(orders).set({ status: "open", version: sql`${orders.version} + 1` }).where(eq(orders.id, b.orderId));
    return getBill(m, b.id, tx);
  });
}

/**
 * Records money received. When payments reach the total, the bill and order are paid and the table is free.
 * amountSatang is what goes towards the bill; with cash, cashReceivedSatang may be more and the change is worked out.
 */
export async function addPayment(m: Member, billIdParam: string, input: z.infer<typeof PaymentInput>) {
  return m.db.transaction(async (tx) => {
    const b = await lockBill(tx, m, billIdParam);
    if (b.status !== "open") throw closed(b.status);
    const done = await tx.select({ a: payments.amountSatang }).from(payments).where(eq(payments.billId, b.id));
    const remaining = b.totalSatang - done.reduce((s, p) => s + p.a, 0);
    if (input.amountSatang > remaining) {
      throw new ApiError(409, "AMOUNT_EXCEEDS_REMAINING", "That's more than what's left to pay.", { remainingSatang: remaining });
    }
    let cashReceived: number | null = null, change: number | null = null;
    if (input.method === "cash") {
      cashReceived = input.cashReceivedSatang ?? input.amountSatang;
      if (cashReceived < input.amountSatang) {
        throw new ApiError(422, "VALIDATION_FAILED", "Cash received is less than the amount.", { fields: { cashReceivedSatang: "too small" } });
      }
      change = cashReceived - input.amountSatang;
    } else if (input.cashReceivedSatang) {
      throw new ApiError(422, "VALIDATION_FAILED", "Cash received is only for cash payments.", { fields: { cashReceivedSatang: "not allowed" } });
    }
    const [p] = await tx.insert(payments).values({
      billId: b.id, method: input.method, amountSatang: input.amountSatang,
      cashReceivedSatang: cashReceived, changeSatang: change, reference: input.reference, receivedBy: m.userId,
    }).returning();
    if (input.amountSatang === remaining) {
      const now = new Date();
      await tx.update(bills).set({ status: "paid", paidAt: now }).where(eq(bills.id, b.id));
      await tx.update(orders).set({ status: "paid", closedAt: now, version: sql`${orders.version} + 1` }).where(eq(orders.id, b.orderId));
    }
    return { payment: paymentOut(p), bill: await getBill(m, b.id, tx) };
  });
}

/** Unpaid bill ids for these orders (shown on the order as openBillId). */
export async function openBillIds(db: DB | Tx, orderIds: string[]): Promise<Map<string, string>> {
  if (!orderIds.length) return new Map();
  const rows = await db.select({ id: bills.id, orderId: bills.orderId }).from(bills)
    .where(and(inArray(bills.orderId, orderIds), eq(bills.status, "open")));
  return new Map(rows.map((r) => [r.orderId, r.id]));
}
