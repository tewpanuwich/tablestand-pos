import { handle, readJson } from "@/server/http";
import { MANAGERS, requireMember } from "@/server/access";
import { CategoryPatch, deleteCategory, updateCategory } from "@/server/menu";

type Ctx = { params: Promise<{ restaurantId: string; categoryId: string }> };

export const PATCH = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  const m = await requireMember(req, p.restaurantId, MANAGERS);
  return Response.json(await updateCategory(m, p.categoryId, await readJson(req, CategoryPatch)));
});

/** Its dishes stay on the menu, without a category. */
export const DELETE = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  await deleteCategory(await requireMember(req, p.restaurantId, MANAGERS), p.categoryId);
  return new Response(null, { status: 204 });
});
