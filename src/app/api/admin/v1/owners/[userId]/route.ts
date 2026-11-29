import { handle, readJson } from "@/server/http";
import { OwnerPatchInput, getOwnerForAdmin, requireAdmin, updateOwnerByAdmin } from "@/server/admin";

type Ctx = { params: Promise<{ userId: string }> };

export const GET = handle<Ctx>(async (req, { params }) => {
  const { db } = await requireAdmin(req);
  return Response.json(await getOwnerForAdmin(db, (await params).userId), { headers: { "cache-control": "no-store" } });
});

/** Name, phone, or turn the account off/on. A new phone or turning it off signs every device out. */
export const PATCH = handle<Ctx>(async (req, { params }) => {
  const { db, admin } = await requireAdmin(req);
  return Response.json(await updateOwnerByAdmin(db, admin.id, (await params).userId, await readJson(req, OwnerPatchInput)));
});
