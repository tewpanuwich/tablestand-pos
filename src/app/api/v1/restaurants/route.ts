import { handle, readJson } from "@/server/http";
import { requireAuth } from "@/server/auth";
import { RestaurantInput, createRestaurant, listMyRestaurants } from "@/server/accounts";

/** Restaurants I belong to. */
export const GET = handle(async (req) => {
  const { userId, db } = await requireAuth(req);
  return Response.json({ data: await listMyRestaurants(db, userId) });
});

/** Create a restaurant; the caller becomes its owner and it starts with four tables. */
export const POST = handle(async (req) => {
  const { userId, db } = await requireAuth(req);
  const input = await readJson(req, RestaurantInput);
  return Response.json(await createRestaurant(db, userId, input), { status: 201 });
});
