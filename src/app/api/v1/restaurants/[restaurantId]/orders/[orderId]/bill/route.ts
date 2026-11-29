import { ApiError, handle } from "@/server/http";
import { requireMember } from "@/server/access";
import { idempotent } from "@/server/idempotency";
import { BillInput, createBill } from "@/server/bills";

type Ctx = { params: Promise<{ restaurantId: string; orderId: string }> };

/** "Summarize bill": totals, service, VAT and the PromptPay QR. Asking again returns the same unpaid bill. */
export const POST = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  const m = await requireMember(req, p.restaurantId);
  // The body is optional ({ discountSatang }); an empty one means no discount.
  const raw = await req.text();
  let body: unknown = {};
  try { if (raw.trim()) body = JSON.parse(raw); } catch { throw new ApiError(400, "VALIDATION_FAILED", "The request body must be JSON."); }
  const input = BillInput.parse(body);
  return idempotent(req, m.db, m.userId, input, async () => ({ status: 201, body: await createBill(m, p.orderId, input.discountSatang) }));
});

