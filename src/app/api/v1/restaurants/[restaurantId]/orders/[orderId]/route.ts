import { handle, readJson } from "@/server/http";
import { requireMember } from "@/server/access";
import { OrderPatchInput, getOrder, readIfMatch, updateOrder } from "@/server/orders";

type Ctx = { params: Promise<{ restaurantId: string; orderId: string }> };

export const GET = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  const order = await getOrder(await requireMember(req, p.restaurantId), p.orderId);
  return Response.json(order, { headers: { etag: `"${order.version}"` } });
});

/** Customer name, guests, note, or move to another table. */
export const PATCH = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  const m = await requireMember(req, p.restaurantId);
  return Response.json(await updateOrder(m, p.orderId, await readJson(req, OrderPatchInput), readIfMatch(req)));
});
