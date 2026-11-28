import { z } from "zod";
import { getDb } from "@/server/db";
import { handle, readJson } from "@/server/http";
import { setOwnPin } from "@/server/auth";

const Body = z.object({ setupToken: z.string().min(10), pin: z.string().regex(/^\d{6}$/, "PIN must be 6 digits") });

/** Replace the temporary PIN with the owner's own and sign in. */
export const POST = handle(async (req) => {
  const body = await readJson(req, Body);
  return Response.json(await setOwnPin(await getDb(), body));
});
