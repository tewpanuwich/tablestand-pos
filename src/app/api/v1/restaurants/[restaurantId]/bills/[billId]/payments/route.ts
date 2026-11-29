import { handle, readJson } from "@/server/http";
import { requireMember } from "@/server/access";
import { idempotent } from "@/server/idempotency";
import { PaymentInput, addPayment } from "@/server/bills";

type Ctx = { params: Promise<{ restaurantId: string; billId: string }> };

/** Record money received (PromptPay, cash, card). Send an Idempotency-Key so a retry can't record it twice. */
export const POST = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  const m = await requireMember(req, p.restaurantId, ["owner", "manager", "cashier"]);
  const input = await readJson(req, PaymentInput);
  return idempotent(req, m.db, m.userId, input, async () => ({ status: 201, body: await addPayment(m, p.billId, input) }));
});
