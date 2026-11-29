import { beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { createOwner } from "@/server/accounts";
import { createSession } from "@/server/auth";
import { createItem, updateItem as updateMenuItem } from "@/server/menu";
import { restaurantMembers } from "@/server/schema";
import { GET as listRoute, POST as createRoute } from "@/app/api/v1/restaurants/[restaurantId]/orders/route";
import { GET as getRoute, PATCH as patchRoute } from "@/app/api/v1/restaurants/[restaurantId]/orders/[orderId]/route";
import { POST as addRoute } from "@/app/api/v1/restaurants/[restaurantId]/orders/[orderId]/items/route";
import { PATCH as lineRoute } from "@/app/api/v1/restaurants/[restaurantId]/orders/[orderId]/items/[orderItemId]/route";
import { POST as voidRoute } from "@/app/api/v1/restaurants/[restaurantId]/orders/[orderId]/items/[orderItemId]/void/route";
import { POST as cancelRoute } from "@/app/api/v1/restaurants/[restaurantId]/orders/[orderId]/cancel/route";
import { GET as floorRoute } from "@/app/api/v1/restaurants/[restaurantId]/floor/route";

const ctx = (p: Record<string, string>) => ({ params: Promise.resolve(p) }) as never;
const req = (method: string, token: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://test/api", {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });

let owner = "", cashier = "", rid = "";
let curry = "", tea = "", soldOut = "";
let tables: { id: string; label: string }[] = [];
const R = () => ({ restaurantId: rid });

beforeAll(async () => {
  const db = await getDb();
  const a = await createOwner(db, { displayName: "Malee", phone: "0811112222", restaurantName: "Krua Malee" });
  const c = await createOwner(db, { displayName: "Nok", phone: "0811113333" });
  rid = a.restaurant!.id;
  await db.insert(restaurantMembers).values({ restaurantId: rid, userId: c.user.id, role: "cashier" });
  owner = (await createSession(db, a.user.id, "device-owner-0000002")).accessToken;
  cashier = (await createSession(db, c.user.id, "device-cashr-0000002")).accessToken;
  const m = { db, restaurantId: rid, userId: a.user.id };
  curry = (await createItem(m, { name: "Green curry", nameTh: "แกงเขียวหวาน", priceSatang: 8500, categoryId: null, isAvailable: true })).id;
  tea = (await createItem(m, { name: "Thai tea", nameTh: null, priceSatang: 4000, categoryId: null, isAvailable: true })).id;
  soldOut = (await createItem(m, { name: "Mango sticky rice", nameTh: null, priceSatang: 9000, categoryId: null, isAvailable: false })).id;
  tables = (await (await floorRoute(req("GET", owner), ctx(R()))).json()).tables;
});

const table = (label: string) => tables.find((t) => t.label === label)!.id;
const open = (token: string, body: unknown, headers?: Record<string, string>) => createRoute(req("POST", token, body, headers), ctx(R()));

describe("eat-here orders", () => {
  let orderId = "", version = 0;

  it("opens an order at a table with its first dishes, priced from the menu", async () => {
    const res = await open(owner, { type: "dine_in", tableId: table("1"), guestCount: 2, items: [{ menuItemId: curry, qty: 2 }, { menuItemId: tea, qty: 1 }] });
    expect(res.status).toBe(201);
    const o = await res.json();
    expect(o).toMatchObject({
      type: "dine_in", status: "open", orderNo: "D-001", guestCount: 2, table: { label: "1" },
      itemCount: 3, subtotalSatang: 2 * 8500 + 4000,
    });
    expect(o.businessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(o.items[0]).toMatchObject({ name: "Green curry", priceSatang: 8500, qty: 2, lineTotalSatang: 17000 });
    orderId = o.id; version = o.version;
  });

  it("shows the table as seated with its running total", async () => {
    const floor = await (await floorRoute(req("GET", owner), ctx(R()))).json();
    expect(floor.tables.find((t: { label: string }) => t.label === "1")).toMatchObject({
      status: "seated", activeOrder: { id: orderId, subtotalSatang: 21000, itemCount: 3 },
    });
  });

  it("refuses a second order on the same table and points at the open one", async () => {
    const res = await open(cashier, { type: "dine_in", tableId: table("1") });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatchObject({ code: "TABLE_OCCUPIED", details: { orderId } });
  });

  it("adds more of the same dish to its line, and a dish with a note as its own line", async () => {
    const res = await addRoute(req("POST", cashier, { items: [{ menuItemId: curry, qty: 1 }, { menuItemId: curry, qty: 1, note: "no chilli" }] }, { "if-match": `"${version}"` }), ctx({ ...R(), orderId }));
    expect(res.status).toBe(200);
    const o = await res.json();
    expect(o.items.filter((i: { name: string }) => i.name === "Green curry").map((i: { qty: number; note: string | null }) => [i.qty, i.note]))
      .toEqual([[3, null], [1, "no chilli"]]);
    expect(o.version).toBe(version + 1);
    version = o.version;
  });

  it("rejects a change based on an old version (another tablet changed the order)", async () => {
    const res = await addRoute(req("POST", owner, { items: [{ menuItemId: tea, qty: 1 }] }, { "if-match": `"${version - 1}"` }), ctx({ ...R(), orderId }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatchObject({ code: "VERSION_CONFLICT", details: { version } });
  });

  it("refuses sold-out or unknown dishes", async () => {
    const res = await addRoute(req("POST", owner, { items: [{ menuItemId: soldOut, qty: 1 }] }), ctx({ ...R(), orderId }));
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatchObject({ code: "ITEM_UNAVAILABLE", details: { menuItemIds: [soldOut] } });
  });

  it("keeps the old price on the order when the menu price changes", async () => {
    const db = await getDb();
    await updateMenuItem({ db, restaurantId: rid, userId: "" }, tea, { priceSatang: 4500 });
    const o = await (await addRoute(req("POST", owner, { items: [{ menuItemId: tea, qty: 1 }] }), ctx({ ...R(), orderId }))).json();
    expect(o.items.filter((i: { name: string }) => i.name === "Thai tea").map((i: { priceSatang: number; qty: number }) => [i.priceSatang, i.qty]))
      .toEqual([[4000, 1], [4500, 1]]);
    version = o.version;
  });

  it("changes a quantity, and quantity 0 takes the line off", async () => {
    const o = await (await getRoute(req("GET", owner), ctx({ ...R(), orderId }))).json();
    const noChilli = o.items.find((i: { note: string | null }) => i.note === "no chilli");
    const two = await (await lineRoute(req("PATCH", owner, { qty: 2 }), ctx({ ...R(), orderId, orderItemId: noChilli.id }))).json();
    expect(two.items.find((i: { id: string }) => i.id === noChilli.id).qty).toBe(2);
    const gone = await (await lineRoute(req("PATCH", owner, { qty: 0 }), ctx({ ...R(), orderId, orderItemId: noChilli.id }))).json();
    expect(gone.items.find((i: { id: string }) => i.id === noChilli.id)).toBeUndefined();
  });

  it("voids a dish with a reason: kept on the order, left out of the total (owner only)", async () => {
    const before = await (await getRoute(req("GET", owner), ctx({ ...R(), orderId }))).json();
    const line = before.items.find((i: { name: string; priceSatang: number }) => i.name === "Thai tea" && i.priceSatang === 4500);
    expect((await voidRoute(req("POST", cashier, { reason: "x" }), ctx({ ...R(), orderId, orderItemId: line.id }))).status).toBe(403);
    const o = await (await voidRoute(req("POST", owner, { reason: "Sent wrong drink" }), ctx({ ...R(), orderId, orderItemId: line.id }))).json();
    expect(o.items.find((i: { id: string }) => i.id === line.id)).toMatchObject({ status: "void", voidReason: "Sent wrong drink", lineTotalSatang: 0 });
    expect(o.subtotalSatang).toBe(before.subtotalSatang - 4500);
  });

  it("moves the order to a free table, but not onto a busy one", async () => {
    const other = await (await open(owner, { type: "dine_in", tableId: table("2") })).json();
    const busy = await patchRoute(req("PATCH", owner, { tableId: table("2") }), ctx({ ...R(), orderId }));
    expect((await busy.json()).error.code).toBe("TABLE_OCCUPIED");
    const moved = await (await patchRoute(req("PATCH", owner, { tableId: table("3"), guestCount: 4 }), ctx({ ...R(), orderId }))).json();
    expect(moved).toMatchObject({ table: { label: "3" }, guestCount: 4 });
    expect(other.orderNo).toBe("D-002");
  });

  it("cancels an order (owner only), which frees the table and locks the order", async () => {
    expect((await cancelRoute(req("POST", cashier), ctx({ ...R(), orderId }))).status).toBe(403);
    const o = await (await cancelRoute(req("POST", owner, { reason: "Customer left" }), ctx({ ...R(), orderId }))).json();
    expect(o).toMatchObject({ status: "cancelled", note: "Cancelled: Customer left" });
    expect(o.closedAt).toBeTruthy();
    const after = await addRoute(req("POST", owner, { items: [{ menuItemId: tea, qty: 1 }] }), ctx({ ...R(), orderId }));
    expect((await after.json()).error.code).toBe("ORDER_NOT_EDITABLE");
    const reopen = await open(owner, { type: "dine_in", tableId: table("3") });
    expect(reopen.status).toBe(201);
  });
});

describe("takeaway orders", () => {
  it("gets its own pickup numbers and never a table", async () => {
    const withTable = await open(owner, { type: "takeaway", tableId: table("4") });
    expect(withTable.status).toBe(422);
    const o = await (await open(owner, { type: "takeaway", customerName: "Khun Nok", items: [{ menuItemId: curry, qty: 1 }] })).json();
    expect(o).toMatchObject({ type: "takeaway", orderNo: "T-001", table: null, customerName: "Khun Nok", subtotalSatang: 8500 });
  });

  it("a retried request with the same Idempotency-Key returns the first order instead of opening another", async () => {
    const body = { type: "takeaway", customerName: "Khun Ploy" };
    const first = await open(owner, body, { "idempotency-key": "tap-123" });
    const again = await open(owner, body, { "idempotency-key": "tap-123" });
    expect(again.status).toBe(201);
    expect(again.headers.get("idempotent-replay")).toBe("true");
    expect((await again.json()).id).toBe((await first.json()).id);
    const misuse = await open(owner, { type: "takeaway", customerName: "Someone else" }, { "idempotency-key": "tap-123" });
    expect(misuse.status).toBe(422);
    const list = await (await listRoute(new Request("http://test/api?type=takeaway", { headers: { authorization: `Bearer ${owner}` } }), ctx(R()))).json();
    expect(list.data.map((x: { orderNo: string }) => x.orderNo)).toEqual(["T-001", "T-002"]);
  });

  it("lists cancelled orders only when asked", async () => {
    const active = await (await listRoute(req("GET", owner), ctx(R()))).json();
    expect(active.data.every((o: { status: string }) => o.status === "open")).toBe(true);
    const cancelled = await (await listRoute(new Request("http://test/api?status=cancelled", { headers: { authorization: `Bearer ${owner}` } }), ctx(R()))).json();
    expect(cancelled.data).toHaveLength(1);
  });
});
