import { handle, readJson } from "@/server/http";
import { MANAGERS, requireMember } from "@/server/access";
import { AreaInput, createArea } from "@/server/floor";

type Ctx = { params: Promise<{ restaurantId: string }> };

export const POST = handle<Ctx>(async (req, { params }) => {
  const m = await requireMember(req, (await params).restaurantId, MANAGERS);
  return Response.json(await createArea(m, await readJson(req, AreaInput)), { status: 201 });
});
