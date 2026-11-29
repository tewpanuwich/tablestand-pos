import { handle, readJson } from "@/server/http";
import { MANAGERS, requireMember } from "@/server/access";
import { TablePatch, archiveTable, updateTable } from "@/server/floor";

type Ctx = { params: Promise<{ restaurantId: string; tableId: string }> };

export const PATCH = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  const m = await requireMember(req, p.restaurantId, MANAGERS);
  return Response.json(await updateTable(m, p.tableId, await readJson(req, TablePatch)));
});

/** Removes the table from the floor (archived); refused with TABLE_OCCUPIED while it has an open order. */
export const DELETE = handle<Ctx>(async (req, { params }) => {
  const p = await params;
  await archiveTable(await requireMember(req, p.restaurantId, MANAGERS), p.tableId);
  return new Response(null, { status: 204 });
});
