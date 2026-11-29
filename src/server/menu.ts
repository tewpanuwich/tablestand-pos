import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { ApiError } from "./http";
import { isUniqueViolation, uuidParam, type Member } from "./access";
import { menuCategories, menuItems } from "./schema";

type Category = typeof menuCategories.$inferSelect;
type Item = typeof menuItems.$inferSelect;

const name = z.string().trim().min(1).max(80);
const nameTh = z.string().trim().max(80).nullish().transform((v) => v || null);

export const CategoryInput = z.object({ name, nameTh, sortOrder: z.number().int().min(0).max(10_000).optional() });
export const CategoryPatch = CategoryInput.partial();

export const ItemInput = z.object({
  name,
  nameTh,
  priceSatang: z.number().int().min(0).max(10_000_000), // up to ฿100,000
  categoryId: z.uuid().nullish().transform((v) => v ?? null),
  isAvailable: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
});
export const ItemPatch = z.object({
  name: name.optional(),
  nameTh: nameTh.optional(), // left out = unchanged; null or "" = remove the Thai name
  priceSatang: z.number().int().min(0).max(10_000_000).optional(),
  categoryId: z.uuid().nullish(),
  isAvailable: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
});

const nameTaken = () =>
  new ApiError(422, "VALIDATION_FAILED", "A category with this name already exists.", { fields: { name: "taken" } });
const notFound = () => new ApiError(404, "NOT_FOUND", "Not found.");

const itemOut = (i: Item) => ({
  id: i.id, name: i.name, nameTh: i.nameTh, priceSatang: i.priceSatang, categoryId: i.categoryId,
  isAvailable: i.isAvailable, sortOrder: i.sortOrder, archivedAt: i.archivedAt,
});
const categoryOut = (c: Category) => ({ id: c.id, name: c.name, nameTh: c.nameTh, sortOrder: c.sortOrder });

/** GET /menu — categories with their dishes, plus dishes without a category. */
export async function getMenu({ db, restaurantId }: Member, includeArchived = false) {
  const cats = await db.select().from(menuCategories)
    .where(eq(menuCategories.restaurantId, restaurantId))
    .orderBy(asc(menuCategories.sortOrder), asc(menuCategories.name));
  const items = await db.select().from(menuItems)
    .where(and(eq(menuItems.restaurantId, restaurantId), includeArchived ? undefined : isNull(menuItems.archivedAt)))
    .orderBy(asc(menuItems.sortOrder), asc(menuItems.createdAt));
  const known = new Set(cats.map((c) => c.id));
  return {
    categories: cats.map((c) => ({ ...categoryOut(c), items: items.filter((i) => i.categoryId === c.id).map(itemOut) })),
    uncategorized: items.filter((i) => !i.categoryId || !known.has(i.categoryId)).map(itemOut),
  };
}

async function nextSort(m: Member, table: typeof menuCategories | typeof menuItems) {
  const rows = await m.db.select({ s: table.sortOrder }).from(table).where(eq(table.restaurantId, m.restaurantId));
  return rows.reduce((a, r) => Math.max(a, r.s + 1), 0);
}

export async function createCategory(m: Member, input: z.infer<typeof CategoryInput>) {
  try {
    const [c] = await m.db.insert(menuCategories).values({
      restaurantId: m.restaurantId, name: input.name, nameTh: input.nameTh ?? null,
      sortOrder: input.sortOrder ?? (await nextSort(m, menuCategories)),
    }).returning();
    return { ...categoryOut(c), items: [] };
  } catch (e) {
    if (isUniqueViolation(e)) throw nameTaken();
    throw e;
  }
}

export async function updateCategory(m: Member, categoryIdParam: string, patch: z.infer<typeof CategoryPatch>) {
  const id = uuidParam(categoryIdParam);
  try {
    const [c] = await m.db.update(menuCategories).set(patch)
      .where(and(eq(menuCategories.id, id), eq(menuCategories.restaurantId, m.restaurantId))).returning();
    if (!c) throw notFound();
    return categoryOut(c);
  } catch (e) {
    if (isUniqueViolation(e)) throw nameTaken();
    throw e;
  }
}

/** Its dishes stay on the menu without a category (the foreign key sets category_id to NULL). */
export async function deleteCategory(m: Member, categoryIdParam: string) {
  const id = uuidParam(categoryIdParam);
  const [c] = await m.db.delete(menuCategories)
    .where(and(eq(menuCategories.id, id), eq(menuCategories.restaurantId, m.restaurantId))).returning({ id: menuCategories.id });
  if (!c) throw notFound();
}

/** A dish may only point at a category of the same restaurant. */
async function checkCategory(m: Member, categoryId: string | null | undefined) {
  if (!categoryId) return;
  const [c] = await m.db.select({ id: menuCategories.id }).from(menuCategories)
    .where(and(eq(menuCategories.id, categoryId), eq(menuCategories.restaurantId, m.restaurantId))).limit(1);
  if (!c) throw new ApiError(422, "VALIDATION_FAILED", "That category doesn't exist.", { fields: { categoryId: "unknown" } });
}

export async function createItem(m: Member, input: z.infer<typeof ItemInput>) {
  await checkCategory(m, input.categoryId);
  const [i] = await m.db.insert(menuItems).values({
    restaurantId: m.restaurantId, name: input.name, nameTh: input.nameTh ?? null, priceSatang: input.priceSatang,
    categoryId: input.categoryId, isAvailable: input.isAvailable,
    sortOrder: input.sortOrder ?? (await nextSort(m, menuItems)),
  }).returning();
  return itemOut(i);
}

/** Price changes don't touch open orders: order lines keep the price they were added at. */
export async function updateItem(m: Member, itemIdParam: string, patch: z.infer<typeof ItemPatch>) {
  const id = uuidParam(itemIdParam);
  await checkCategory(m, patch.categoryId);
  const set = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  if (!Object.keys(set).length) throw new ApiError(422, "VALIDATION_FAILED", "Nothing to change.");
  const [i] = await m.db.update(menuItems).set(set)
    .where(and(eq(menuItems.id, id), eq(menuItems.restaurantId, m.restaurantId), isNull(menuItems.archivedAt))).returning();
  if (!i) throw notFound();
  return itemOut(i);
}

/** Archived, not deleted: old bills and reports still point at it. */
export async function archiveItem(m: Member, itemIdParam: string) {
  const id = uuidParam(itemIdParam);
  const [i] = await m.db.update(menuItems).set({ archivedAt: new Date() })
    .where(and(eq(menuItems.id, id), eq(menuItems.restaurantId, m.restaurantId), isNull(menuItems.archivedAt)))
    .returning({ id: menuItems.id });
  if (!i) throw notFound();
}
