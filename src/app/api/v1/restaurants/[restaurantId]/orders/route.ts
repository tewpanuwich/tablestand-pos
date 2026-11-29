import { handle, readJson } from "@/server/http";
import { requireMember } from "@/server/access";
import { idempotent } from "@/server/idempotency";
import { CreateOrderInput, createOrder, listOrders, parseListQuery } from "@/server/orders";

type Ctx = { params: Promise<{ restaurantId: string }> };

/** Active orders by default; filter with ?status=paid,cancelled&type=takeaway&tableId=…&businessDate=… */
export const GET = handle<Ctx>(async (req, { params }) => {
  const m = await requireMember(req, (await params).restaurantId);
  return Response.json(await listOrders(m, parseListQuery(new URL(req.url))));
});

/** Open an order. Send an Idempotency-Key so a retry after a dropped reply can't open a second one. */
export const POST = handle<Ctx>(async (req, { params }) => {
  const m = await requireMember(req, (await params).restaurantId);
  const input = await readJson(req, CreateOrderInput);
  return idempotent(req, m.db, m.userId, input, async () => ({ status: 201, body: await createOrder(m, input) }));
});
