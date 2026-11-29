import { handle, readJson } from "@/server/http";
import { requireMember } from "@/server/access";
import { ItemPatchInput, readIfMatch, updateItem } from "@/server/orders";

type Ctx = { params: Promise<{ restaurantId: string; orderId: string; orderItemId: string }> };

/** Quantity or note; quantity 0 takes the dish off the order. */
export const PATCH = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  const m = await requireMember(req, p.restaurantId);
  return Response.json(await updateItem(m, p.orderId, p.orderItemId, await readJson(req, ItemPatchInput), readIfMatch(req)));
});
