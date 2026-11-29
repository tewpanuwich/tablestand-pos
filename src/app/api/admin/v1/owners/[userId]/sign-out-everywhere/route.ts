import { handle } from "@/server/http";
import { requireAdmin, signOutEverywhere } from "@/server/admin";

type Ctx = { params: Promise<{ userId: string }> };

/** Lost or stolen tablet: every device signs out; the PIN stays the same. */
export const POST = handle<Ctx>(async (req, { params }) => {
  const { db, admin } = await requireAdmin(req);
  return Response.json(await signOutEverywhere(db, admin.id, (await params).userId));
});
