import { handle, readJson } from "@/server/http";
import { MANAGERS, requireMember } from "@/server/access";
import { VoidInput, readIfMatch, voidItem } from "@/server/orders";

type Ctx = { params: Promise<{ restaurantId: string; orderId: string; orderItemId: string }> };

/** Void a dish with a reason: kept on the order for the record, left out of totals and reports. */
export const POST = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  const m = await requireMember(req, p.restaurantId, MANAGERS);
  const { reason } = await readJson(req, VoidInput);
  return Response.json(await voidItem(m, p.orderId, p.orderItemId, reason, readIfMatch(req)));
});
