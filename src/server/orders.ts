import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "./db";
import { ApiError } from "./http";
import { isUniqueViolation, uuidParam, type Member } from "./access";
import { diningTables, menuItems, orderCounters, orderItems, orders, restaurants, type OrderStatus } from "./schema";
import { openBillIds } from "./bills";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type OrderRow = typeof orders.$inferSelect;
type ItemRow = typeof orderItems.$inferSelect;

// ---------- Input ----------
const note = z.string().trim().max(200).nullish().transform((v) => v || null);
export const ItemInput = z.object({
  menuItemId: z.uuid(),
  qty: z.number().int().min(1).max(99),
  note,
});
export const CreateOrderInput = z.object({
  type: z.enum(["dine_in", "takeaway"]),
  tableId: z.uuid().nullish(),
  customerName: z.string().trim().max(60).nullish().transform((v) => v || null),
  guestCount: z.number().int().min(1).max(99).nullish(),
  note,
  items: z.array(ItemInput).max(100).default([]),
});
export const AddItemsInput = z.object({ items: z.array(ItemInput).min(1).max(100) });
export const ItemPatchInput = z.object({
  qty: z.number().int().min(0).max(999).optional(),
  note: z.string().trim().max(200).nullish(),
});
export const OrderPatchInput = z.object({
  customerName: z.string().trim().max(60).nullish(),
  guestCount: z.number().int().min(1).max(99).nullish(),
  note: z.string().trim().max(200).nullish(),
  tableId: z.uuid().optional(),
});
export const VoidInput = z.object({ reason: z.string().trim().min(1).max(200) });
export const CancelInput = z.object({ reason: z.string().trim().max(200).nullish() });

// ---------- Errors ----------
const notFound = () => new ApiError(404, "NOT_FOUND", "Not found.");
const notEditable = (status: OrderStatus) =>
  new ApiError(409, "ORDER_NOT_EDITABLE", status === "billed"
    ? "The bill for this order has been printed, so its dishes can't change."
    : "This order is closed and can't change.", { status });
const tableOccupied = (orderId: string) =>
  new ApiError(409, "TABLE_OCCUPIED", "This table already has an open order.", { orderId });

/** The client's If-Match is the order version it last saw. A stale one means another tablet changed the order. */
export function readIfMatch(req: Request): number | null {
  const raw = req.headers.get("if-match");
  if (!raw) return null;
  const n = Number(raw.replace(/^W\//, "").replace(/"/g, ""));
  if (!Number.isInteger(n)) throw new ApiError(422, "VALIDATION_FAILED", "If-Match must be the order version.");
  return n;
}

// ---------- Output ----------
function orderOut(o: OrderRow, items: ItemRow[], table: { id: string; label: string } | null, openBillId: string | null) {
  const lines = items
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)) // the order they were added in
    .map((i) => ({
      id: i.id, menuItemId: i.menuItemId, name: i.nameSnapshot, priceSatang: i.priceSatang, qty: i.qty,
      lineTotalSatang: i.status === "active" ? i.qty * i.priceSatang : 0,
      note: i.note, status: i.status, voidReason: i.voidReason, addedAt: i.addedAt,
    }));
  const active = lines.filter((l) => l.status === "active");
  return {
    id: o.id, version: o.version, type: o.orderType, status: o.status, orderNo: o.orderNo, businessDate: o.businessDate,
    table, customerName: o.customerName, guestCount: o.guestCount, note: o.note,
    items: lines,
    itemCount: active.reduce((a, l) => a + l.qty, 0),
    subtotalSatang: active.reduce((a, l) => a + l.lineTotalSatang, 0),
    openBillId,
    openedAt: o.openedAt, closedAt: o.closedAt,
  };
}
export type Order = ReturnType<typeof orderOut>;

async function hydrate(db: DB | Tx, rows: OrderRow[]): Promise<Order[]> {
  if (!rows.length) return [];
  const ids = rows.map((o) => o.id);
  const items = await db.select().from(orderItems).where(inArray(orderItems.orderId, ids));
  const tableIds = rows.map((o) => o.tableId).filter((x): x is string => !!x);
  const tables = tableIds.length
    ? await db.select({ id: diningTables.id, label: diningTables.label }).from(diningTables).where(inArray(diningTables.id, tableIds))
    : [];
  const billIds = await openBillIds(db, ids);
  return rows.map((o) => orderOut(o, items.filter((i) => i.orderId === o.id), tables.find((t) => t.id === o.tableId) ?? null, billIds.get(o.id) ?? null));
}

export async function getOrder(m: Member, orderIdParam: string, db: DB | Tx = m.db): Promise<Order> {
  const id = uuidParam(orderIdParam);
  const [o] = await db.select().from(orders).where(and(eq(orders.id, id), eq(orders.restaurantId, m.restaurantId))).limit(1);
  if (!o) throw notFound();
  return (await hydrate(db, [o]))[0];
}

export const ListQuery = z.object({
  status: z.array(z.enum(["open", "billed", "paid", "cancelled"])).default(["open", "billed"]),
  type: z.enum(["dine_in", "takeaway"]).optional(),
  tableId: z.uuid().optional(),
  businessDate: z.iso.date().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export function parseListQuery(url: URL) {
  const p = url.searchParams;
  return ListQuery.parse({
    status: p.get("status")?.split(",").filter(Boolean),
    type: p.get("type") ?? undefined,
    tableId: p.get("tableId") ?? undefined,
    businessDate: p.get("businessDate") ?? undefined,
    limit: p.get("limit") ?? undefined,
  });
}

/** Active orders by default (open or billed), oldest first: the order they were taken in. */
export async function listOrders(m: Member, q: z.infer<typeof ListQuery>) {
  const rows = await m.db.select().from(orders).where(and(
    eq(orders.restaurantId, m.restaurantId),
    inArray(orders.status, q.status),
    q.type ? eq(orders.orderType, q.type) : undefined,
    q.tableId ? eq(orders.tableId, q.tableId) : undefined,
    q.businessDate ? eq(orders.businessDate, q.businessDate) : undefined,
  )).orderBy(q.status.some((s) => s === "paid" || s === "cancelled") ? desc(orders.openedAt) : asc(orders.openedAt)).limit(q.limit);
  return { data: await hydrate(m.db, rows), nextCursor: null };
}

// ---------- Helpers inside a transaction ----------
/** The restaurant's business day: its local date, where a day starts at day_starts_at (05:00), so 01:30 is still "yesterday". */
async function businessDate(tx: Tx, restaurantId: string): Promise<string> {
  const [r] = await tx.select({
    d: sql<string>`to_char((now() at time zone ${restaurants.timezone}) - ${restaurants.dayStartsAt}::interval, 'YYYY-MM-DD')`,
  }).from(restaurants).where(eq(restaurants.id, restaurantId));
  return r.d;
}

/** D-001, D-002 … for dine-in and T-001 … for takeaway, starting again each business day. */
async function nextOrderNo(tx: Tx, restaurantId: string, date: string, type: "dine_in" | "takeaway"): Promise<string> {
  const [c] = await tx.insert(orderCounters).values({ restaurantId, businessDate: date, orderType: type, lastValue: 1 })
    .onConflictDoUpdate({
      target: [orderCounters.restaurantId, orderCounters.businessDate, orderCounters.orderType],
      set: { lastValue: sql`${orderCounters.lastValue} + 1` },
    })
    .returning({ n: orderCounters.lastValue });
  return `${type === "dine_in" ? "D" : "T"}-${String(c.n).padStart(3, "0")}`;
}

/** Locks the order row for this transaction and checks it can still change. */
async function lockEditable(tx: Tx, m: Member, orderIdParam: string, ifMatch: number | null): Promise<OrderRow> {
  const id = uuidParam(orderIdParam);
  const [o] = await tx.select().from(orders).where(and(eq(orders.id, id), eq(orders.restaurantId, m.restaurantId))).for("update").limit(1);
  if (!o) throw notFound();
  if (ifMatch !== null && ifMatch !== o.version) {
    throw new ApiError(409, "VERSION_CONFLICT", "Someone else changed this order. It has been reloaded.", { version: o.version });
  }
  if (o.status !== "open") throw notEditable(o.status);
  return o;
}

const bump = (tx: Tx, id: string) => tx.update(orders).set({ version: sql`${orders.version} + 1` }).where(eq(orders.id, id));

/**
 * Adds dishes with the menu's current name and price (clients never send prices).
 * A dish already on the order at the same price and without a note just gets a higher quantity.
 */
async function addItemsTx(tx: Tx, m: Member, orderId: string, items: z.infer<typeof ItemInput>[]) {
  const ids = [...new Set(items.map((i) => i.menuItemId))];
  const menu = await tx.select().from(menuItems)
    .where(and(eq(menuItems.restaurantId, m.restaurantId), inArray(menuItems.id, ids)));
  const unavailable = ids.filter((id) => {
    const d = menu.find((x) => x.id === id);
    return !d || d.archivedAt || !d.isAvailable;
  });
  if (unavailable.length) {
    throw new ApiError(422, "ITEM_UNAVAILABLE", "Some dishes are sold out or no longer on the menu.", { menuItemIds: unavailable });
  }
  const existing = await tx.select().from(orderItems).where(and(eq(orderItems.orderId, orderId), eq(orderItems.status, "active")));
  for (const it of items) {
    const dish = menu.find((x) => x.id === it.menuItemId)!;
    const same = !it.note && existing.find((e) => e.menuItemId === dish.id && e.priceSatang === dish.priceSatang && !e.note);
    if (same) {
      same.qty += it.qty;
      await tx.update(orderItems).set({ qty: same.qty }).where(eq(orderItems.id, same.id));
    } else {
      const [row] = await tx.insert(orderItems).values({
        orderId, menuItemId: dish.id, nameSnapshot: dish.name, priceSatang: dish.priceSatang,
        qty: it.qty, note: it.note, addedBy: m.userId,
      }).returning();
      existing.push(row);
    }
  }
}

// ---------- Actions ----------
export async function createOrder(m: Member, input: z.infer<typeof CreateOrderInput>): Promise<Order> {
  if (input.type === "dine_in" && !input.tableId) {
    throw new ApiError(422, "VALIDATION_FAILED", "Choose a table for an eat-here order.", { fields: { tableId: "required" } });
  }
  if (input.type === "takeaway" && input.tableId) {
    throw new ApiError(422, "VALIDATION_FAILED", "A takeaway order has no table.", { fields: { tableId: "not allowed" } });
  }
  let tableId: string | null = null;
  if (input.tableId) {
    const [t] = await m.db.select({ id: diningTables.id }).from(diningTables)
      .where(and(eq(diningTables.id, input.tableId), eq(diningTables.restaurantId, m.restaurantId), isNull(diningTables.archivedAt))).limit(1);
    if (!t) throw new ApiError(422, "VALIDATION_FAILED", "That table doesn't exist.", { fields: { tableId: "unknown" } });
    tableId = t.id;
    const busy = await activeOrderAt(m.db, tableId);
    if (busy) throw tableOccupied(busy);
  }
  try {
    return await m.db.transaction(async (tx) => {
      const date = await businessDate(tx, m.restaurantId);
      const [o] = await tx.insert(orders).values({
        restaurantId: m.restaurantId, orderType: input.type, tableId, businessDate: date,
        orderNo: await nextOrderNo(tx, m.restaurantId, date, input.type),
        customerName: input.customerName, guestCount: input.guestCount ?? null, note: input.note, openedBy: m.userId,
      }).returning();
      if (input.items.length) await addItemsTx(tx, m, o.id, input.items);
      return getOrder(m, o.id, tx);
    });
  } catch (e) {
    // Two tablets opened the same table at the same moment: the database's one-active-order rule decides.
    if (tableId && isUniqueViolation(e)) throw tableOccupied((await activeOrderAt(m.db, tableId)) ?? "");
    throw e;
  }
}

async function activeOrderAt(db: DB, tableId: string): Promise<string | null> {
  const [o] = await db.select({ id: orders.id }).from(orders)
    .where(and(eq(orders.tableId, tableId), inArray(orders.status, ["open", "billed"]))).limit(1);
  return o?.id ?? null;
}

export async function addItems(m: Member, orderId: string, items: z.infer<typeof ItemInput>[], ifMatch: number | null) {
  return m.db.transaction(async (tx) => {
    const o = await lockEditable(tx, m, orderId, ifMatch);
    await addItemsTx(tx, m, o.id, items);
    await bump(tx, o.id);
    return getOrder(m, o.id, tx);
  });
}

/** Quantity or note of one line. Quantity 0 takes the line off (allowed while the order is open). */
export async function updateItem(m: Member, orderId: string, itemIdParam: string, patch: z.infer<typeof ItemPatchInput>, ifMatch: number | null) {
  const itemId = uuidParam(itemIdParam);
  return m.db.transaction(async (tx) => {
    const o = await lockEditable(tx, m, orderId, ifMatch);
    const [line] = await tx.select().from(orderItems).where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, o.id))).limit(1);
    if (!line) throw notFound();
    if (line.status === "void") throw new ApiError(409, "ORDER_NOT_EDITABLE", "This dish was voided and can't change.");
    if (patch.qty === 0) {
      await tx.delete(orderItems).where(eq(orderItems.id, line.id));
    } else {
      const set: Partial<ItemRow> = {};
      if (patch.qty !== undefined) set.qty = patch.qty;
      if (patch.note !== undefined) set.note = patch.note || null;
      if (!Object.keys(set).length) throw new ApiError(422, "VALIDATION_FAILED", "Nothing to change.");
      await tx.update(orderItems).set(set).where(eq(orderItems.id, line.id));
    }
    await bump(tx, o.id);
    return getOrder(m, o.id, tx);
  });
}

/** Void: the line stays on the order for the record but no longer counts towards totals or reports. */
export async function voidItem(m: Member, orderId: string, itemIdParam: string, reason: string, ifMatch: number | null) {
  const itemId = uuidParam(itemIdParam);
  return m.db.transaction(async (tx) => {
    const o = await lockEditable(tx, m, orderId, ifMatch);
    const [line] = await tx.update(orderItems).set({ status: "void", voidReason: reason })
      .where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, o.id), eq(orderItems.status, "active"))).returning({ id: orderItems.id });
    if (!line) throw notFound();
    await bump(tx, o.id);
    return getOrder(m, o.id, tx);
  });
}

/** Customer name, guests, note, or move a dine-in order to another free table. */
export async function updateOrder(m: Member, orderId: string, patch: z.infer<typeof OrderPatchInput>, ifMatch: number | null) {
  return m.db.transaction(async (tx) => {
    const o = await lockEditable(tx, m, orderId, ifMatch);
    const set: Partial<OrderRow> = {};
    if (patch.customerName !== undefined) set.customerName = patch.customerName || null;
    if (patch.guestCount !== undefined) set.guestCount = patch.guestCount ?? null;
    if (patch.note !== undefined) set.note = patch.note || null;
    if (patch.tableId && patch.tableId !== o.tableId) {
      if (o.orderType !== "dine_in") throw new ApiError(422, "VALIDATION_FAILED", "A takeaway order has no table.", { fields: { tableId: "not allowed" } });
      const [t] = await tx.select({ id: diningTables.id }).from(diningTables)
        .where(and(eq(diningTables.id, patch.tableId), eq(diningTables.restaurantId, m.restaurantId), isNull(diningTables.archivedAt))).limit(1);
      if (!t) throw new ApiError(422, "VALIDATION_FAILED", "That table doesn't exist.", { fields: { tableId: "unknown" } });
      const [busy] = await tx.select({ id: orders.id }).from(orders)
        .where(and(eq(orders.tableId, t.id), inArray(orders.status, ["open", "billed"]))).limit(1);
      if (busy) throw tableOccupied(busy.id);
      set.tableId = t.id;
    }
    if (!Object.keys(set).length) throw new ApiError(422, "VALIDATION_FAILED", "Nothing to change.");
    await tx.update(orders).set({ ...set, version: sql`${orders.version} + 1` }).where(eq(orders.id, o.id));
    return getOrder(m, o.id, tx);
  });
}

/** Cancel an open order: the table is free again. The reason is kept in the order's note. */
export async function cancelOrder(m: Member, orderId: string, reason: string | null | undefined) {
  return m.db.transaction(async (tx) => {
    const o = await lockEditable(tx, m, orderId, null);
    const note = reason ? [o.note, `Cancelled: ${reason}`].filter(Boolean).join(" · ").slice(0, 400) : o.note;
    await tx.update(orders).set({ status: "cancelled", closedAt: new Date(), note, version: sql`${orders.version} + 1` }).where(eq(orders.id, o.id));
    return getOrder(m, o.id, tx);
  });
}
