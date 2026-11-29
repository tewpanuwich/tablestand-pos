import { z } from "zod";
import { unstable_rethrow } from "next/navigation";

/** Every error leaves the API in one shape: { error: { code, message, details } } (see docs/api/openapi.yaml). */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: Record<string, unknown> = {},
    public headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

/** Wraps a route handler so thrown ApiErrors and validation errors become proper JSON responses. */
export function handle<C = unknown>(fn: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    try {
      return await fn(req, ctx);
    } catch (e) {
      // Next signals "this route can't be prerendered" (and notFound/redirect) by throwing; let those through.
      unstable_rethrow(e);
      if (e instanceof ApiError) {
        return Response.json({ error: { code: e.code, message: e.message, details: e.details } }, { status: e.status, headers: e.headers });
      }
      if (e instanceof z.ZodError) {
        const fields = Object.fromEntries(e.issues.map((i) => [i.path.join(".") || "body", i.message]));
        return Response.json({ error: { code: "VALIDATION_FAILED", message: "Some fields are missing or invalid.", details: { fields } } }, { status: 422 });
      }
      console.error(e);
      return Response.json({ error: { code: "INTERNAL", message: "Something went wrong on the server.", details: {} } }, { status: 500 });
    }
  };
}

export async function readJson<T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new ApiError(400, "VALIDATION_FAILED", "The request body must be JSON.");
  }
  return schema.parse(body);
}

export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}
