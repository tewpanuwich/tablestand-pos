import { handle } from "@/server/http";
import { MANAGERS, requireMember } from "@/server/access";
import { listBills, parseBillQuery } from "@/server/bills";

type Ctx = { params: Promise<{ restaurantId: string }> };

/** Bill history, newest first: ?businessDate=2026-11-29 or ?from=…&to=…, ?status=paid|open|void */
export const GET = handle<Ctx>(async (req, { params }) => {
  const m = await requireMember(req, (await params).restaurantId, MANAGERS);
  return Response.json(await listBills(m, parseBillQuery(new URL(req.url))));
});
