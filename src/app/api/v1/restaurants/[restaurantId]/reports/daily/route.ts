import { handle } from "@/server/http";
import { MANAGERS, requireMember } from "@/server/access";
import { daily, period } from "@/server/reports";

type Ctx = { params: Promise<{ restaurantId: string }> };

/** One row per trading day (zeros included), split by payment method. */
export const GET = handle<Ctx>(async (req, { params }) => {
  const m = await requireMember(req, (await params).restaurantId, MANAGERS);
  return Response.json(await daily(m, await period(m, new URL(req.url))));
});
