import { handle } from "@/server/http";
import { requireAdmin, resetPinByAdmin } from "@/server/admin";

type Ctx = { params: Promise<{ userId: string }> };

/** Forgotten PIN or lockout: new temporary PIN (72 hours), lockouts cleared, every device signed out. Shown only here. */
export const POST = handle<Ctx>(async (req, { params }) => {
  const { db, admin } = await requireAdmin(req);
  return Response.json(await resetPinByAdmin(db, admin.id, (await params).userId), { headers: { "cache-control": "no-store" } });
});
