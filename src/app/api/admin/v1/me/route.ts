import { handle } from "@/server/http";
import { requireAdmin } from "@/server/admin";

/** Who is signed in to the admin console (401 if nobody). */
export const GET = handle(async (req) => {
  const { admin } = await requireAdmin(req);
  return Response.json({ admin }, { headers: { "cache-control": "no-store" } });
});
