import { handle } from "@/server/http";
import { MANAGERS, requireMember } from "@/server/access";
import { period, summary } from "@/server/reports";

type Ctx = { params: Promise<{ restaurantId: string }> };

/** Sales, bills, average bill and payment split for ?from=&to= (default: the last 30 trading days), plus today. */
export const GET = handle<Ctx>(async (req, { params }) => {
  const m = await requireMember(req, (await params).restaurantId, MANAGERS);
  return Response.json(await summary(m, await period(m, new URL(req.url))));
});
