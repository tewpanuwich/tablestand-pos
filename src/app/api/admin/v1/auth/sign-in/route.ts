import { clientIp, handle, readJson } from "@/server/http";
import { getDb } from "@/server/db";
import { AdminSignInInput, adminCookie, signInAdmin } from "@/server/admin";

/** Email + password + 6-digit 2FA code. On success the session goes into an HttpOnly cookie, never into page scripts. */
export const POST = handle(async (req) => {
  const input = await readJson(req, AdminSignInInput);
  const { token, admin } = await signInAdmin(await getDb(), input, clientIp(req));
  return Response.json({ admin }, { headers: { "set-cookie": adminCookie(token), "cache-control": "no-store" } });
});
