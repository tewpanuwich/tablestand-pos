import { handle } from "@/server/http";
import { ownerEvents, requireAdmin } from "@/server/admin";

type Ctx = { params: Promise<{ userId: string }> };

/** The last 50 sign-in events: wrong PINs, lockouts, new PINs, sign-outs. */
export const GET = handle<Ctx>(async (req, { params }) => {
  const { db } = await requireAdmin(req);
  return Response.json(await ownerEvents(db, (await params).userId), { headers: { "cache-control": "no-store" } });
});
