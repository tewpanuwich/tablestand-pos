import { handle } from "@/server/http";
import { requireMember } from "@/server/access";
import { voidBill } from "@/server/bills";

type Ctx = { params: Promise<{ restaurantId: string; billId: string }> };

/** "Back to order": cancels an unpaid bill so the order can change again. */
export const POST = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  return Response.json(await voidBill(await requireMember(req, p.restaurantId), p.billId));
});
