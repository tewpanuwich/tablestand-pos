import { beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { createOwner } from "@/server/accounts";
import { createSession } from "@/server/auth";
import { orderItems, orders, restaurantMembers } from "@/server/schema";
import { GET as menuGet } from "@/app/api/v1/restaurants/[restaurantId]/menu/route";
import { POST as catPost } from "@/app/api/v1/restaurants/[restaurantId]/menu/categories/route";
import { PATCH as catPatch, DELETE as catDelete } from "@/app/api/v1/restaurants/[restaurantId]/menu/categories/[categoryId]/route";
import { POST as itemPost } from "@/app/api/v1/restaurants/[restaurantId]/menu/items/route";
import { PATCH as itemPatch, DELETE as itemDelete } from "@/app/api/v1/restaurants/[restaurantId]/menu/items/[itemId]/route";
import { GET as floorGet } from "@/app/api/v1/restaurants/[restaurantId]/floor/route";
import { PUT as layoutPut } from "@/app/api/v1/restaurants/[restaurantId]/floor/layout/route";
import { POST as areaPost } from "@/app/api/v1/restaurants/[restaurantId]/floor/areas/route";
import { DELETE as areaDelete } from "@/app/api/v1/restaurants/[restaurantId]/floor/areas/[areaId]/route";
import { POST as tablePost } from "@/app/api/v1/restaurants/[restaurantId]/floor/tables/route";
import { PATCH as tablePatch, DELETE as tableDelete } from "@/app/api/v1/restaurants/[restaurantId]/floor/tables/[tableId]/route";

type Params = Record<string, string>;
const ctx = (p: Params) => ({ params: Promise.resolve(p) }) as never;
const req = (method: string, token: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://test/api", {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });

let owner = "", stranger = "", cashier = "", rid = "", otherRid = "";

beforeAll(async () => {
  const db = await getDb();
  const a = await createOwner(db, { displayName: "Malee", phone: "0811111111", restaurantName: "Krua Malee" });
  const b = await createOwner(db, { displayName: "Somchai", phone: "0822222222", restaurantName: "Somchai Noodles" });
  const c = await createOwner(db, { displayName: "Nok", phone: "0833333333" });
  rid = a.restaurant!.id;
  otherRid = b.restaurant!.id;
  await db.insert(restaurantMembers).values({ restaurantId: rid, userId: c.user.id, role: "cashier" });
  owner = (await createSession(db, a.user.id, "device-owner-0000001")).accessToken;
  stranger = (await createSession(db, b.user.id, "device-strng-0000001")).accessToken;
  cashier = (await createSession(db, c.user.id, "device-cashr-0000001")).accessToken;
});

describe("menu", () => {
  let curries = "", padThai = "";

  it("adds categories and dishes, and returns them grouped", async () => {
    const cat = await catPost(req("POST", owner, { name: "Curries", nameTh: "แกง" }), ctx({ restaurantId: rid }));
    expect(cat.status).toBe(201);
    curries = (await cat.json()).id;

    const dish = await itemPost(req("POST", owner, { name: "Green curry", nameTh: "แกงเขียวหวาน", priceSatang: 8500, categoryId: curries }), ctx({ restaurantId: rid }));
    expect(dish.status).toBe(201);
    const loose = await itemPost(req("POST", owner, { name: "Pad thai", priceSatang: 6500 }), ctx({ restaurantId: rid }));
    padThai = (await loose.json()).id;

    const menu = await (await menuGet(req("GET", owner), ctx({ restaurantId: rid }))).json();
    expect(menu.categories).toEqual([expect.objectContaining({ name: "Curries", nameTh: "แกง", items: [expect.objectContaining({ name: "Green curry", priceSatang: 8500 })] })]);
    expect(menu.uncategorized).toEqual([expect.objectContaining({ name: "Pad thai", nameTh: null, isAvailable: true })]);
  });

  it("answers 304 when the menu hasn't changed", async () => {
    const first = await menuGet(req("GET", owner), ctx({ restaurantId: rid }));
    const etag = first.headers.get("etag")!;
    const again = await menuGet(req("GET", owner, undefined, { "if-none-match": etag }), ctx({ restaurantId: rid }));
    expect(again.status).toBe(304);
  });

  it("refuses a second category with the same name", async () => {
    const res = await catPost(req("POST", owner, { name: "Curries" }), ctx({ restaurantId: rid }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.details.fields.name).toBe("taken");
  });

  it("renames a category, but not to a name another category has", async () => {
    const drinks = await (await catPost(req("POST", owner, { name: "Drinks" }), ctx({ restaurantId: rid }))).json();
    const renamed = await catPatch(req("PATCH", owner, { name: "Cold drinks" }), ctx({ restaurantId: rid, categoryId: drinks.id }));
    expect(await renamed.json()).toMatchObject({ name: "Cold drinks" });
    const clash = await catPatch(req("PATCH", owner, { name: "Curries" }), ctx({ restaurantId: rid, categoryId: drinks.id }));
    expect(clash.status).toBe(422);
    expect((await catDelete(req("DELETE", owner), ctx({ restaurantId: rid, categoryId: drinks.id }))).status).toBe(204);
  });

  it("edits price and sold-out without wiping the Thai name", async () => {
    const res = await itemPatch(req("PATCH", owner, { priceSatang: 7000, isAvailable: false }), ctx({ restaurantId: rid, itemId: padThai }));
    expect(await res.json()).toMatchObject({ priceSatang: 7000, isAvailable: false });
    const named = await itemPatch(req("PATCH", owner, { nameTh: "ผัดไทย" }), ctx({ restaurantId: rid, itemId: padThai }));
    expect(await named.json()).toMatchObject({ nameTh: "ผัดไทย", priceSatang: 7000 });
    const other = await itemPatch(req("PATCH", owner, { priceSatang: 7500 }), ctx({ restaurantId: rid, itemId: padThai }));
    expect((await other.json()).nameTh).toBe("ผัดไทย");
  });

  it("rejects bad input: negative price, unknown category, another restaurant's category", async () => {
    const neg = await itemPost(req("POST", owner, { name: "Free?", priceSatang: -1 }), ctx({ restaurantId: rid }));
    expect(neg.status).toBe(422);
    const theirs = await (await catPost(req("POST", stranger, { name: "Noodles" }), ctx({ restaurantId: otherRid }))).json();
    const cross = await itemPost(req("POST", owner, { name: "Sneaky", priceSatang: 100, categoryId: theirs.id }), ctx({ restaurantId: rid }));
    expect((await cross.json()).error.details.fields.categoryId).toBe("unknown");
  });

  it("deleting a category keeps its dishes, uncategorized", async () => {
    expect((await catDelete(req("DELETE", owner), ctx({ restaurantId: rid, categoryId: curries }))).status).toBe(204);
    const menu = await (await menuGet(req("GET", owner), ctx({ restaurantId: rid }))).json();
    expect(menu.categories).toEqual([]);
    expect(menu.uncategorized.map((i: { name: string }) => i.name).sort()).toEqual(["Green curry", "Pad thai"]);
  });

  it("archiving hides a dish but keeps it for history", async () => {
    expect((await itemDelete(req("DELETE", owner), ctx({ restaurantId: rid, itemId: padThai }))).status).toBe(204);
    const menu = await (await menuGet(req("GET", owner), ctx({ restaurantId: rid }))).json();
    expect(menu.uncategorized.map((i: { name: string }) => i.name)).toEqual(["Green curry"]);
    const all = await (await menuGet(new Request("http://test/api?includeArchived=true", { headers: { authorization: `Bearer ${owner}` } }), ctx({ restaurantId: rid }))).json();
    expect(all.uncategorized).toHaveLength(2);
    expect((await itemPatch(req("PATCH", owner, { priceSatang: 1 }), ctx({ restaurantId: rid, itemId: padThai }))).status).toBe(404);
  });
});

describe("who may do what", () => {
  it("hides another owner's restaurant (404, not 403)", async () => {
    expect((await menuGet(req("GET", stranger), ctx({ restaurantId: rid }))).status).toBe(404);
    expect((await floorGet(req("GET", stranger), ctx({ restaurantId: rid }))).status).toBe(404);
  });

  it("lets a cashier read the menu and floor but not change them", async () => {
    expect((await menuGet(req("GET", cashier), ctx({ restaurantId: rid }))).status).toBe(200);
    expect((await floorGet(req("GET", cashier), ctx({ restaurantId: rid }))).status).toBe(200);
    const res = await itemPost(req("POST", cashier, { name: "Tea", priceSatang: 2000 }), ctx({ restaurantId: rid }));
    expect(res.status).toBe(403);
  });

  it("treats a malformed id as not found", async () => {
    expect((await menuGet(req("GET", owner), ctx({ restaurantId: "not-a-uuid" }))).status).toBe(404);
    expect((await itemDelete(req("DELETE", owner), ctx({ restaurantId: rid, itemId: "123" }))).status).toBe(404);
  });

  it("needs a signed-in user", async () => {
    expect((await menuGet(new Request("http://test/api"), ctx({ restaurantId: rid }))).status).toBe(401);
  });
});

describe("floor plan", () => {
  let five = "";

  it("starts with the four starter tables, all free", async () => {
    const floor = await (await floorGet(req("GET", owner), ctx({ restaurantId: rid }))).json();
    expect(floor.canvas).toEqual({ width: 960, height: 600 });
    expect(floor.tables.map((t: { label: string }) => t.label)).toEqual(["1", "2", "3", "4"]);
    expect(floor.tables.every((t: { status: string }) => t.status === "free")).toBe(true);
  });

  it("adds a table in a free spot and refuses a duplicate label", async () => {
    const res = await tablePost(req("POST", owner, { label: "5", seats: 6, shape: "long" }), ctx({ restaurantId: rid }));
    expect(res.status).toBe(201);
    const t = await res.json();
    five = t.id;
    const floor = await (await floorGet(req("GET", owner), ctx({ restaurantId: rid }))).json();
    const others = floor.tables.filter((x: { id: string }) => x.id !== five);
    // No overlap with the starter tables (all square 92×92; table 5 is long, 150×92).
    for (const o of others) {
      const apart = t.posX >= o.posX + 92 || t.posX + 150 <= o.posX || t.posY >= o.posY + 92 || t.posY + 92 <= o.posY;
      expect(apart).toBe(true);
    }
    const dup = await tablePost(req("POST", owner, { label: "5" }), ctx({ restaurantId: rid }));
    expect(dup.status).toBe(409);
    expect((await dup.json()).error.code).toBe("TABLE_LABEL_TAKEN");
  });

  it("saves a layout, snapping to the grid and keeping tables on the canvas", async () => {
    const res = await layoutPut(req("PUT", owner, { tables: [{ id: five, posX: 5000, posY: 101, rotation: 90 }] }), ctx({ restaurantId: rid }));
    expect(res.status).toBe(200);
    const t = (await res.json()).tables.find((x: { id: string }) => x.id === five);
    // Turned 90°, the long table is 92 wide and 150 tall: x clamps to 960 - 92 = 868 → grid 864; y 101 → 96.
    expect(t).toMatchObject({ posX: 864, posY: 96, rotation: 90 });
  });

  it("resizes a table: snapped to the grid, within limits, kept on the canvas", async () => {
    const floor = await (await floorGet(req("GET", owner), ctx({ restaurantId: rid }))).json();
    const two = floor.tables.find((x: { label: string }) => x.label === "2");
    expect(two).toMatchObject({ width: null, height: null }); // standard size until resized

    const res = await layoutPut(req("PUT", owner, { tables: [{ id: two.id, posX: two.posX, posY: two.posY, width: 197, height: 100 }] }), ctx({ restaurantId: rid }));
    expect((await res.json()).tables.find((x: { id: string }) => x.id === two.id)).toMatchObject({ width: 192, height: 96 });

    // Too small or too big is refused.
    const tiny = await tablePatch(req("PATCH", owner, { width: 20 }), ctx({ restaurantId: rid, tableId: two.id }));
    expect(tiny.status).toBe(422);
    const huge = await tablePatch(req("PATCH", owner, { height: 900 }), ctx({ restaurantId: rid, tableId: two.id }));
    expect(huge.status).toBe(422);

    // A wide table moved to the right edge is pulled back so all of it stays on the floor: 960 - 480 = 480.
    const wide = await tablePatch(req("PATCH", owner, { width: 480, posX: 900 }), ctx({ restaurantId: rid, tableId: two.id }));
    expect(await wide.json()).toMatchObject({ width: 480, posX: 480 });

    // Picking another shape goes back to that shape's standard size.
    const round = await tablePatch(req("PATCH", owner, { shape: "round" }), ctx({ restaurantId: rid, tableId: two.id }));
    expect(await round.json()).toMatchObject({ shape: "round", width: null, height: null });
  });

  it("groups tables into areas; deleting an area keeps its tables", async () => {
    const area = await (await areaPost(req("POST", owner, { name: "Upstairs" }), ctx({ restaurantId: rid }))).json();
    const moved = await tablePatch(req("PATCH", owner, { areaId: area.id, seats: 8 }), ctx({ restaurantId: rid, tableId: five }));
    expect(await moved.json()).toMatchObject({ areaId: area.id, seats: 8, label: "5" });
    expect((await areaDelete(req("DELETE", owner), ctx({ restaurantId: rid, areaId: area.id }))).status).toBe(204);
    const floor = await (await floorGet(req("GET", owner), ctx({ restaurantId: rid }))).json();
    expect(floor.areas).toEqual([]);
    expect(floor.tables.find((x: { id: string }) => x.id === five).areaId).toBeNull();
  });

  it("shows a seated table's running total and refuses to remove it", async () => {
    const db = await getDb();
    const [o] = await db.insert(orders).values({ restaurantId: rid, orderType: "dine_in", tableId: five, orderNo: "D-001", businessDate: "2026-11-29" }).returning();
    await db.insert(orderItems).values([
      { orderId: o.id, nameSnapshot: "Green curry", priceSatang: 8500, qty: 2 },
      { orderId: o.id, nameSnapshot: "Pad thai", priceSatang: 6500, qty: 1, status: "void" },
    ]);
    const floor = await (await floorGet(req("GET", owner), ctx({ restaurantId: rid }))).json();
    expect(floor.tables.find((x: { id: string }) => x.id === five)).toMatchObject({
      status: "seated", activeOrder: { id: o.id, subtotalSatang: 17000, itemCount: 2 },
    });
    const del = await tableDelete(req("DELETE", owner), ctx({ restaurantId: rid, tableId: five }));
    expect(del.status).toBe(409);
    expect((await del.json()).error.code).toBe("TABLE_OCCUPIED");
  });

  it("removes a free table, and its label can be used again", async () => {
    const floor = await (await floorGet(req("GET", owner), ctx({ restaurantId: rid }))).json();
    const four = floor.tables.find((x: { label: string }) => x.label === "4");
    expect((await tableDelete(req("DELETE", owner), ctx({ restaurantId: rid, tableId: four.id }))).status).toBe(204);
    const again = await tablePost(req("POST", owner, { label: "4" }), ctx({ restaurantId: rid }));
    expect(again.status).toBe(201);
  });
});
