import { connection } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/server/db";

/** Used by Docker's health check: is the server up and can it reach the database? */
export async function GET() {
  await connection(); // always run at request time, never prerendered
  try {
    await (await getDb()).execute(sql`select 1`);
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
