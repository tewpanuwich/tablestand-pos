import { handle, readJson } from "@/server/http";
import { requireMember } from "@/server/access";
import { AddItemsInput, addItems, readIfMatch } from "@/server/orders";

type Ctx = { params: Promise<{ restaurantId: string; orderId: string }> };

/** Add dishes; names and prices come from the menu, never from the tablet. */
export const POST = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  const m = await requireMember(req, p.restaurantId);
  const { items } = await readJson(req, AddItemsInput);
  return Response.json(await addItems(m, p.orderId, items, readIfMatch(req)));
});
