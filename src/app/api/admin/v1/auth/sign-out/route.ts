import { handle } from "@/server/http";
import { adminCookie } from "@/server/admin";

export const POST = handle(async () => new Response(null, { status: 204, headers: { "set-cookie": adminCookie(null) } }));
