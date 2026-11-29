import { handle, readJson } from "@/server/http";
import { MANAGERS, requireMember } from "@/server/access";
import { AreaPatch, deleteArea, updateArea } from "@/server/floor";

type Ctx = { params: Promise<{ restaurantId: string; areaId: string }> };

export const PATCH = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  const m = await requireMember(req, p.restaurantId, MANAGERS);
  return Response.json(await updateArea(m, p.areaId, await readJson(req, AreaPatch)));
});

/** Its tables stay, with no area. */
export const DELETE = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  await deleteArea(await requireMember(req, p.restaurantId, MANAGERS), p.areaId);
  return new Response(null, { status: 204 });
});
