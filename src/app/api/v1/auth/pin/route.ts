import { z } from "zod";
import { getDb } from "@/server/db";
import { clientIp, handle, readJson } from "@/server/http";
import { signInWithPin } from "@/server/auth";

const Body = z.object({
  phone: z.string().min(9).max(20),
  pin: z.string().regex(/^\d{6}$/, "PIN must be 6 digits"),
  deviceId: z.string().min(16).max(100),
  deviceName: z.string().max(80).nullish(),
});

/** Sign in with mobile number + PIN. Returns a session, or `next: "set_pin"` for a temporary PIN. */
export const POST = handle(async (req) => {
  const body = await readJson(req, Body);
  return Response.json(await signInWithPin(await getDb(), body, clientIp(req)));
});
