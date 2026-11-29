import { handle, readJson } from "@/server/http";
import { MANAGERS, requireMember } from "@/server/access";
import { TableInput, createTable } from "@/server/floor";

type Ctx = { params: Promise<{ restaurantId: string }> };

/** Without posX/posY the table goes to the first free spot on the floor. */
export const POST = handle<Ctx>(async (req, { params }) => {
  const m = await requireMember(req, (await params).restaurantId, MANAGERS);
  return Response.json(await createTable(m, await readJson(req, TableInput)), { status: 201 });
});
