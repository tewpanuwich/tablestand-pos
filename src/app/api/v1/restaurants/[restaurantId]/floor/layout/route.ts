import { handle, readJson } from "@/server/http";
import { MANAGERS, requireMember } from "@/server/access";
import { LayoutInput, saveLayout } from "@/server/floor";

type Ctx = { params: Promise<{ restaurantId: string }> };

/** Saves every moved table in one request when the owner taps "Done". */
export const PUT = handle<Ctx>(async (req, { params }) => {
  const m = await requireMember(req, (await params).restaurantId, MANAGERS);
  return Response.json(await saveLayout(m, await readJson(req, LayoutInput)));
});
