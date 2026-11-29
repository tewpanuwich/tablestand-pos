import { handle, readJson } from "@/server/http";
import { MANAGERS, requireMember } from "@/server/access";
import { CategoryInput, createCategory } from "@/server/menu";

type Ctx = { params: Promise<{ restaurantId: string }> };

export const POST = handle<Ctx>(async (req, { params }) => {
  const m = await requireMember(req, (await params).restaurantId, MANAGERS);
  return Response.json(await createCategory(m, await readJson(req, CategoryInput)), { status: 201 });
});
