import { handle, readJson } from "@/server/http";
import { MANAGERS, requireMember } from "@/server/access";
import { CancelInput, cancelOrder } from "@/server/orders";

type Ctx = { params: Promise<{ restaurantId: string; orderId: string }> };

/** Cancel an open order and free its table. The body (a reason) is optional. */
export const POST = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  const m = await requireMember(req, p.restaurantId, MANAGERS);
  const body = req.headers.get("content-length") === "0" || !req.body ? {} : await readJson(req, CancelInput);
  return Response.json(await cancelOrder(m, p.orderId, CancelInput.parse(body).reason));
});
