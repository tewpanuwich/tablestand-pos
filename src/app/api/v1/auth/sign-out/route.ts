import { handle } from "@/server/http";
import { requireAuth, signOut } from "@/server/auth";

export const POST = handle(async (req) => {
  const auth = await requireAuth(req);
  await signOut(auth.db, auth);
  return new Response(null, { status: 204 });
});
