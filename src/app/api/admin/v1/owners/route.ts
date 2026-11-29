import { handle, readJson } from "@/server/http";
import { NewOwnerInput, createOwnerByAdmin, listOwnersForAdmin, requireAdmin } from "@/server/admin";

const noStore = { "cache-control": "no-store" };

/** Owners, newest first; ?q= searches name, phone and restaurant. */
export const GET = handle(async (req) => {
  const { db } = await requireAdmin(req);
  return Response.json(await listOwnersForAdmin(db, new URL(req.url).searchParams.get("q")), { headers: noStore });
});

/** New owner (+ optional first restaurant). The temporary PIN appears only in this response. */
export const POST = handle(async (req) => {
  const { db, admin } = await requireAdmin(req);
  const input = await readJson(req, NewOwnerInput);
  return Response.json(await createOwnerByAdmin(db, admin.id, input), { status: 201, headers: noStore });
});
