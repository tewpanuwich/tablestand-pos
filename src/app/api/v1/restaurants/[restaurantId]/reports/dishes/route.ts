import { z } from "zod";
import { handle } from "@/server/http";
import { MANAGERS, requireMember } from "@/server/access";
import { dishes, period } from "@/server/reports";

type Ctx = { params: Promise<{ restaurantId: string }> };

/** Dishes sold in the period, most ordered first (paid bills only, voided dishes left out). */
export const GET = handle<Ctx>(async (req, { params }) => {
  const m = await requireMember(req, (await params).restaurantId, MANAGERS);
  const url = new URL(req.url);
  const limit = z.coerce.number().int().min(1).max(200).default(50).parse(url.searchParams.get("limit") ?? undefined);
  return Response.json(await dishes(m, await period(m, url), limit));
});
