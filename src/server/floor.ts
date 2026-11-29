import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { ApiError } from "./http";
import { isUniqueViolation, uuidParam, type Member } from "./access";
import { diningTables, floorAreas, orderItems, orders } from "./schema";
import { CANVAS, MAX_SIDE, MIN_SIDE, SHAPES, clampSide, clampToCanvas, freeSpot, type Shape } from "@/lib/floor-geometry";

type Table = typeof diningTables.$inferSelect;

const rotation = z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]);
/** A side in canvas pixels; snapped to the grid on save. null = the shape's standard size. */
const side = z.number().int().min(MIN_SIDE).max(MAX_SIDE).nullish();
export const AreaInput = z.object({ name: z.string().trim().min(1).max(60), sortOrder: z.number().int().min(0).max(10_000).optional() });
export const AreaPatch = AreaInput.partial();

export const TableInput = z.object({
  label: z.string().trim().min(1).max(12),
  seats: z.number().int().min(1).max(50).default(4),
  shape: z.enum(SHAPES as [Shape, ...Shape[]]).default("square"),
  areaId: z.uuid().nullish().transform((v) => v ?? null),
  posX: z.number().int().optional(),
  posY: z.number().int().optional(),
  rotation: rotation.default(0),
  width: side.transform((v) => (v == null ? null : clampSide(v))),
  height: side.transform((v) => (v == null ? null : clampSide(v))),
});
export const TablePatch = z.object({
  label: z.string().trim().min(1).max(12).optional(),
  seats: z.number().int().min(1).max(50).optional(),
  shape: z.enum(SHAPES as [Shape, ...Shape[]]).optional(),
  areaId: z.uuid().nullish(),
  posX: z.number().int().optional(),
  posY: z.number().int().optional(),
  rotation: rotation.optional(),
  width: side, // left out = unchanged; null = back to the standard size
  height: side,
});
export const LayoutInput = z.object({
  tables: z.array(z.object({
    id: z.uuid(), posX: z.number().int(), posY: z.number().int(),
    rotation: rotation.optional(), width: side, height: side,
  })).max(500),
});

const notFound = () => new ApiError(404, "NOT_FOUND", "Not found.");
const labelTaken = (label: string) =>
  new ApiError(409, "TABLE_LABEL_TAKEN", `There is already a table called "${label}".`, { fields: { label: "taken" } });

const ACTIVE = ["open", "billed"] as const;

/** Running total, item count and age of each table's current order (open or billed). */
async function activeOrders(m: Member) {
  const rows = await m.db
    .select({
      tableId: orders.tableId,
      id: orders.id,
      status: orders.status,
      openedAt: orders.openedAt,
      subtotalSatang: sql<number>`coalesce(sum(${orderItems.qty} * ${orderItems.priceSatang}) filter (where ${orderItems.status} = 'active'), 0)::int`,
      itemCount: sql<number>`coalesce(sum(${orderItems.qty}) filter (where ${orderItems.status} = 'active'), 0)::int`,
    })
    .from(orders)
    .leftJoin(orderItems, eq(orderItems.orderId, orders.id))
    .where(and(eq(orders.restaurantId, m.restaurantId), inArray(orders.status, [...ACTIVE]), isNotNull(orders.tableId)))
    .groupBy(orders.id);
  return new Map(rows.map((r) => [r.tableId!, r]));
}

function tableOut(t: Table, active?: Awaited<ReturnType<typeof activeOrders>> extends Map<string, infer V> ? V : never) {
  return {
    id: t.id, label: t.label, seats: t.seats, shape: t.shape, areaId: t.areaId,
    posX: t.posX, posY: t.posY, rotation: t.rotation, width: t.width, height: t.height,
    status: !active ? "free" : active.status === "billed" ? "billed" : "seated",
    activeOrder: active
      ? { id: active.id, subtotalSatang: active.subtotalSatang, itemCount: active.itemCount, openedAt: active.openedAt }
      : null,
  };
}

/** GET /floor — areas, tables and each table's live status. */
export async function getFloor(m: Member) {
  const [areas, tables, active] = await Promise.all([
    m.db.select({ id: floorAreas.id, name: floorAreas.name, sortOrder: floorAreas.sortOrder }).from(floorAreas)
      .where(eq(floorAreas.restaurantId, m.restaurantId)).orderBy(asc(floorAreas.sortOrder), asc(floorAreas.name)),
    m.db.select().from(diningTables)
      .where(and(eq(diningTables.restaurantId, m.restaurantId), isNull(diningTables.archivedAt))),
    activeOrders(m),
  ]);
  tables.sort((a, b) => a.label.localeCompare(b.label, "th", { numeric: true }));
  return { canvas: CANVAS, areas, tables: tables.map((t) => tableOut(t, active.get(t.id))) };
}

/** PUT /floor/layout — positions from "Edit layout", all in one transaction. */
export async function saveLayout(m: Member, input: z.infer<typeof LayoutInput>) {
  await m.db.transaction(async (tx) => {
    for (const p of input.tables) {
      const [t] = await tx.select({ shape: diningTables.shape, rotation: diningTables.rotation, width: diningTables.width, height: diningTables.height })
        .from(diningTables)
        .where(and(eq(diningTables.id, p.id), eq(diningTables.restaurantId, m.restaurantId), isNull(diningTables.archivedAt))).limit(1);
      if (!t) throw new ApiError(422, "VALIDATION_FAILED", "One of the tables no longer exists. Reload the floor plan.", { fields: { tables: p.id } });
      const f = {
        shape: t.shape,
        rotation: p.rotation ?? t.rotation,
        width: p.width === undefined ? t.width : p.width === null ? null : clampSide(p.width),
        height: p.height === undefined ? t.height : p.height === null ? null : clampSide(p.height),
      };
      const [posX, posY] = clampToCanvas(p.posX, p.posY, f);
      await tx.update(diningTables).set({ posX, posY, rotation: f.rotation, width: f.width, height: f.height }).where(eq(diningTables.id, p.id));
    }
  });
  return getFloor(m);
}

// ---------- Areas ----------
async function checkArea(m: Member, areaId: string | null | undefined) {
  if (!areaId) return;
  const [a] = await m.db.select({ id: floorAreas.id }).from(floorAreas)
    .where(and(eq(floorAreas.id, areaId), eq(floorAreas.restaurantId, m.restaurantId))).limit(1);
  if (!a) throw new ApiError(422, "VALIDATION_FAILED", "That area doesn't exist.", { fields: { areaId: "unknown" } });
}

export async function createArea(m: Member, input: z.infer<typeof AreaInput>) {
  const existing = await m.db.select({ s: floorAreas.sortOrder }).from(floorAreas).where(eq(floorAreas.restaurantId, m.restaurantId));
  const [a] = await m.db.insert(floorAreas).values({
    restaurantId: m.restaurantId, name: input.name,
    sortOrder: input.sortOrder ?? existing.reduce((x, r) => Math.max(x, r.s + 1), 0),
  }).returning({ id: floorAreas.id, name: floorAreas.name, sortOrder: floorAreas.sortOrder });
  return a;
}

export async function updateArea(m: Member, areaIdParam: string, patch: z.infer<typeof AreaPatch>) {
  const id = uuidParam(areaIdParam);
  if (patch.name === undefined && patch.sortOrder === undefined) throw new ApiError(422, "VALIDATION_FAILED", "Nothing to change.");
  const [a] = await m.db.update(floorAreas).set(patch)
    .where(and(eq(floorAreas.id, id), eq(floorAreas.restaurantId, m.restaurantId)))
    .returning({ id: floorAreas.id, name: floorAreas.name, sortOrder: floorAreas.sortOrder });
  if (!a) throw notFound();
  return a;
}

/** Its tables stay, with no area (the foreign key sets area_id to NULL). */
export async function deleteArea(m: Member, areaIdParam: string) {
  const id = uuidParam(areaIdParam);
  const [a] = await m.db.delete(floorAreas)
    .where(and(eq(floorAreas.id, id), eq(floorAreas.restaurantId, m.restaurantId))).returning({ id: floorAreas.id });
  if (!a) throw notFound();
}

// ---------- Tables ----------
export async function createTable(m: Member, input: z.infer<typeof TableInput>) {
  await checkArea(m, input.areaId);
  let posX: number, posY: number;
  if (input.posX !== undefined && input.posY !== undefined) {
    [posX, posY] = clampToCanvas(input.posX, input.posY, input);
  } else {
    const placed = await m.db.select({
      posX: diningTables.posX, posY: diningTables.posY, shape: diningTables.shape,
      rotation: diningTables.rotation, width: diningTables.width, height: diningTables.height,
    })
      .from(diningTables).where(and(eq(diningTables.restaurantId, m.restaurantId), isNull(diningTables.archivedAt)));
    [posX, posY] = freeSpot(placed, input.shape);
  }
  try {
    const [t] = await m.db.insert(diningTables).values({
      restaurantId: m.restaurantId, label: input.label, seats: input.seats, shape: input.shape,
      areaId: input.areaId, posX, posY, rotation: input.rotation, width: input.width, height: input.height,
    }).returning();
    return tableOut(t);
  } catch (e) {
    if (isUniqueViolation(e)) throw labelTaken(input.label);
    throw e;
  }
}

export async function updateTable(m: Member, tableIdParam: string, patch: z.infer<typeof TablePatch>) {
  const id = uuidParam(tableIdParam);
  const [cur] = await m.db.select().from(diningTables)
    .where(and(eq(diningTables.id, id), eq(diningTables.restaurantId, m.restaurantId), isNull(diningTables.archivedAt))).limit(1);
  if (!cur) throw notFound();
  await checkArea(m, patch.areaId);
  const set = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<Table>;
  if (!Object.keys(set).length) throw new ApiError(422, "VALIDATION_FAILED", "Nothing to change.");
  if (typeof set.width === "number") set.width = clampSide(set.width);
  if (typeof set.height === "number") set.height = clampSide(set.height);
  // Picking another shape starts from that shape's standard size, unless a size is sent too.
  if (set.shape && set.shape !== cur.shape) {
    if (patch.width === undefined) set.width = null;
    if (patch.height === undefined) set.height = null;
  }
  // A new shape, size or rotation changes the footprint, so re-check that the table still fits on the canvas.
  const f = {
    shape: set.shape ?? cur.shape, rotation: set.rotation ?? cur.rotation,
    width: set.width !== undefined ? set.width : cur.width, height: set.height !== undefined ? set.height : cur.height,
  };
  [set.posX, set.posY] = clampToCanvas(set.posX ?? cur.posX, set.posY ?? cur.posY, f);
  try {
    const [t] = await m.db.update(diningTables).set(set).where(eq(diningTables.id, id)).returning();
    return tableOut(t, (await activeOrders(m)).get(t.id));
  } catch (e) {
    if (isUniqueViolation(e)) throw labelTaken(set.label ?? cur.label);
    throw e;
  }
}

/** Archived so old orders keep their table; refused while the table has an open or billed order. */
export async function archiveTable(m: Member, tableIdParam: string) {
  const id = uuidParam(tableIdParam);
  const [busy] = await m.db.select({ id: orders.id }).from(orders)
    .where(and(eq(orders.tableId, id), inArray(orders.status, [...ACTIVE]))).limit(1);
  if (busy) throw new ApiError(409, "TABLE_OCCUPIED", "This table has an open order. Settle or cancel it first.");
  const [t] = await m.db.update(diningTables).set({ archivedAt: new Date() })
    .where(and(eq(diningTables.id, id), eq(diningTables.restaurantId, m.restaurantId), isNull(diningTables.archivedAt)))
    .returning({ id: diningTables.id });
  if (!t) throw notFound();
}
