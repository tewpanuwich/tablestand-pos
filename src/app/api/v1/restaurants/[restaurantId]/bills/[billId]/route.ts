import { handle } from "@/server/http";
import { requireMember } from "@/server/access";
import { getBill } from "@/server/bills";

type Ctx = { params: Promise<{ restaurantId: string; billId: string }> };

/** One bill with its lines, payments and (while unpaid) the PromptPay QR for what's still owed. */
export const GET = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  return Response.json(await getBill(await requireMember(req, p.restaurantId), p.billId));
});
