import { handle, readJson } from "@/server/http";
import { requireMember } from "@/server/access";
import { RestaurantPatch, getRestaurant, updateRestaurant } from "@/server/accounts";

type Ctx = { params: Promise<{ restaurantId: string }> };

/** Restaurant details and settings. */
export const GET = handle<Ctx>(async (req, { params }) => {
  const m = await requireMember(req, (await params).restaurantId);
  return Response.json(await getRestaurant(m.db, m.restaurantId, m.userId));
});

/** Settings (owner only): name, PromptPay ID, service charge, VAT. Existing bills keep their frozen rates. */
export const PATCH = handle<Ctx>(async (req, { params }) => {
  const m = await requireMember(req, (await params).restaurantId, ["owner"]);
  return Response.json(await updateRestaurant(m.db, m.restaurantId, m.userId, await readJson(req, RestaurantPatch)));
});
