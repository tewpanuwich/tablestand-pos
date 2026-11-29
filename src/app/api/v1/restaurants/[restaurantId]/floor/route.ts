import { handle } from "@/server/http";
import { requireMember } from "@/server/access";
import { getFloor } from "@/server/floor";

type Ctx = { params: Promise<{ restaurantId: string }> };

/** Floor plan with each table's live status. */
export const GET = handle<Ctx>(async (req, { params }) => {
  return Response.json(await getFloor(await requireMember(req, (await params).restaurantId)));
});
