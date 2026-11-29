import { handle } from "@/server/http";
import { requireMember } from "@/server/access";
import { getMenu } from "@/server/menu";
import { sha256 } from "@/server/security";

type Ctx = { params: Promise<{ restaurantId: string }> };

/** Full menu in one call. Sends an ETag; a matching If-None-Match gets 304 so tablets can poll cheaply. */
export const GET = handle<Ctx>(async (req, { params }) => {
  const m = await requireMember(req, (await params).restaurantId);
  const includeArchived = new URL(req.url).searchParams.get("includeArchived") === "true";
  const body = JSON.stringify(await getMenu(m, includeArchived));
  const etag = `"${sha256(body).slice(0, 27)}"`;
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: { etag } });
  return new Response(body, { headers: { "content-type": "application/json", etag } });
});
