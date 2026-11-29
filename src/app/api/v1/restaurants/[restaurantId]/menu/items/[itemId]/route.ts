import { handle, readJson } from "@/server/http";
import { MANAGERS, requireMember } from "@/server/access";
import { ItemPatch, archiveItem, updateItem } from "@/server/menu";

type Ctx = { params: Promise<{ restaurantId: string; itemId: string }> };

export const PATCH = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  const m = await requireMember(req, p.restaurantId, MANAGERS);
  return Response.json(await updateItem(m, p.itemId, await readJson(req, ItemPatch)));
});

/** Archive: hidden from the menu, still in history and reports. */
export const DELETE = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  await archiveItem(await requireMember(req, p.restaurantId, MANAGERS), p.itemId);
  return new Response(null, { status: 204 });
});
