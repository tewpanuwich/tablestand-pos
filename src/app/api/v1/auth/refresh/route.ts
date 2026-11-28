import { z } from "zod";
import { getDb } from "@/server/db";
import { handle, readJson } from "@/server/http";
import { refreshSession } from "@/server/auth";

const Body = z.object({ refreshToken: z.string().min(40) });

export const POST = handle(async (req) => {
  const { refreshToken } = await readJson(req, Body);
  return Response.json(await refreshSession(await getDb(), refreshToken));
});
