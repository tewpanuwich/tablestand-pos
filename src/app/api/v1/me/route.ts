import { handle } from "@/server/http";
import { requireAuth } from "@/server/auth";
import { getMe } from "@/server/accounts";

export const GET = handle(async (req) => {
  const { userId, db } = await requireAuth(req);
  return Response.json(await getMe(db, userId));
});
