/**
 * Typed table definitions for Drizzle. The source of truth is db/migrations/*.sql;
 * these mirror the tables the app reads and writes. Add tables here as endpoints are built.
 */
import { pgTable, uuid, text, boolean, timestamp, smallint, integer, bigint, time, date, jsonb, primaryKey } from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  phone: text("phone").notNull().unique(), // +66XXXXXXXXX
  displayName: text("display_name").notNull(),
  pinHash: text("pin_hash").notNull(),
  pinIsTemporary: boolean("pin_is_temporary").notNull().default(true),
  pinExpiresAt: ts("pin_expires_at"),
  pinSetAt: ts("pin_set_at"),
  createdByAdminId: uuid("created_by_admin_id"),
  failedPinAttempts: smallint("failed_pin_attempts").notNull().default(0),
  pinLockLevel: smallint("pin_lock_level").notNull().default(0),
  lockedUntil: ts("locked_until"),
  locale: text("locale").$type<"en" | "th">().notNull().default("th"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const restaurants = pgTable("restaurants", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  promptpayType: text("promptpay_type").$type<"mobile" | "tax_id" | "ewallet">(),
  promptpayId: text("promptpay_id"),
  serviceRateBp: integer("service_rate_bp").notNull().default(0),
  vatRateBp: integer("vat_rate_bp").notNull().default(700),
  vatIncluded: boolean("vat_included").notNull().default(false),
  timezone: text("timezone").notNull().default("Asia/Bangkok"),
  dayStartsAt: time("day_starts_at").notNull().default("05:00"),
  defaultLocale: text("default_locale").$type<"en" | "th">().notNull().default("th"),
  createdAt: ts("created_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
});

export type Role = "owner" | "manager" | "cashier" | "waiter";
export const restaurantMembers = pgTable(
  "restaurant_members",
  {
    restaurantId: uuid("restaurant_id").notNull().references(() => restaurants.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<Role>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.restaurantId, t.userId] })],
);

export const userSessions = pgTable("user_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  deviceId: text("device_id").notNull(),
  deviceName: text("device_name"),
  refreshTokenHash: text("refresh_token_hash").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
  revokedAt: ts("revoked_at"),
});

export const userDevices = pgTable(
  "user_devices",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    deviceId: text("device_id").notNull(),
    deviceName: text("device_name"),
    firstSeenAt: ts("first_seen_at").notNull().defaultNow(),
    lastUsedAt: ts("last_used_at"),
    revokedAt: ts("revoked_at"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.deviceId] })],
);

export type AuthEvent =
  | "account_created" | "temp_pin_issued" | "temp_pin_expired" | "pin_set"
  | "pin_ok" | "pin_wrong" | "locked" | "sign_out" | "auto_lock"
  | "signed_out_everywhere" | "account_disabled" | "account_enabled" | "profile_changed";

/** Tablestand's own team. Created from the command line only; they sign in to /admin, never to the POS. */
export const adminUsers = pgTable("admin_users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  displayName: text("display_name").notNull(),
  passwordHash: text("password_hash").notNull(),
  totpSecret: text("totp_secret"), // encrypted, see security.ts
  totpLastStep: bigint("totp_last_step", { mode: "number" }),
  failedAttempts: smallint("failed_attempts").notNull().default(0),
  lockedUntil: ts("locked_until"),
  lastSignInAt: ts("last_sign_in_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  disabledAt: ts("disabled_at"),
});
export const authEvents = pgTable("auth_events", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: uuid("user_id"),
  phone: text("phone"),
  event: text("event").$type<AuthEvent>().notNull(),
  deviceId: text("device_id"),
  adminId: uuid("admin_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const diningTables = pgTable("dining_tables", {
  id: uuid("id").primaryKey().defaultRandom(),
  restaurantId: uuid("restaurant_id").notNull().references(() => restaurants.id, { onDelete: "cascade" }),
  areaId: uuid("area_id"),
  label: text("label").notNull(),
  seats: smallint("seats").notNull().default(4),
  shape: text("shape").$type<"square" | "round" | "long">().notNull().default("square"),
  posX: integer("pos_x").notNull().default(0),
  posY: integer("pos_y").notNull().default(0),
  rotation: smallint("rotation").notNull().default(0),
  width: smallint("width"), // null = the shape's standard size
  height: smallint("height"),
  archivedAt: ts("archived_at"),
});

export const menuCategories = pgTable("menu_categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  restaurantId: uuid("restaurant_id").notNull().references(() => restaurants.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  nameTh: text("name_th"),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const menuItems = pgTable("menu_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  restaurantId: uuid("restaurant_id").notNull().references(() => restaurants.id, { onDelete: "cascade" }),
  categoryId: uuid("category_id"),
  name: text("name").notNull(),
  nameTh: text("name_th"),
  priceSatang: integer("price_satang").notNull(),
  isAvailable: boolean("is_available").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
});

export const floorAreas = pgTable("floor_areas", {
  id: uuid("id").primaryKey().defaultRandom(),
  restaurantId: uuid("restaurant_id").notNull().references(() => restaurants.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
});

// ---------- Orders ----------
export type OrderStatus = "open" | "billed" | "paid" | "cancelled";
export type OrderType = "dine_in" | "takeaway";
export const orders = pgTable("orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  restaurantId: uuid("restaurant_id").notNull(),
  orderType: text("order_type").$type<OrderType>().notNull(),
  tableId: uuid("table_id"),
  orderNo: text("order_no").notNull(),
  businessDate: date("business_date", { mode: "string" }).notNull(),
  customerName: text("customer_name"),
  guestCount: smallint("guest_count"),
  status: text("status").$type<OrderStatus>().notNull().default("open"),
  note: text("note"),
  version: integer("version").notNull().default(1),
  openedBy: uuid("opened_by"),
  openedAt: ts("opened_at").notNull().defaultNow(),
  closedAt: ts("closed_at"),
});

export const orderItems = pgTable("order_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderId: uuid("order_id").notNull(),
  menuItemId: uuid("menu_item_id"),
  nameSnapshot: text("name_snapshot").notNull(),
  priceSatang: integer("price_satang").notNull(),
  qty: integer("qty").notNull(),
  note: text("note"),
  status: text("status").$type<"active" | "void">().notNull().default("active"),
  voidReason: text("void_reason"),
  addedBy: uuid("added_by"),
  addedAt: ts("added_at").notNull().defaultNow(),
  seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(), // the order lines were added in
});

export const orderCounters = pgTable(
  "order_counters",
  {
    restaurantId: uuid("restaurant_id").notNull(),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    orderType: text("order_type").notNull(),
    lastValue: integer("last_value").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.restaurantId, t.businessDate, t.orderType] })],
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    key: text("key").notNull(),
    userId: uuid("user_id").notNull(),
    requestHash: text("request_hash").notNull(),
    statusCode: smallint("status_code").notNull(),
    responseBody: jsonb("response_body").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

// ---------- Bills and payments ----------
export type BillStatus = "open" | "paid" | "void";
export const bills = pgTable("bills", {
  id: uuid("id").primaryKey().defaultRandom(),
  restaurantId: uuid("restaurant_id").notNull(),
  orderId: uuid("order_id").notNull(),
  billNo: text("bill_no").notNull(),
  businessDate: date("business_date", { mode: "string" }).notNull(),
  subtotalSatang: integer("subtotal_satang").notNull(),
  serviceRateBp: integer("service_rate_bp").notNull(),
  serviceSatang: integer("service_satang").notNull(),
  vatRateBp: integer("vat_rate_bp").notNull(),
  vatSatang: integer("vat_satang").notNull(),
  vatIncluded: boolean("vat_included").notNull().default(false),
  discountSatang: integer("discount_satang").notNull().default(0),
  totalSatang: integer("total_satang").notNull(),
  status: text("status").$type<BillStatus>().notNull().default("open"),
  qrPayload: text("qr_payload"),
  issuedAt: ts("issued_at").notNull().defaultNow(),
  paidAt: ts("paid_at"),
});

export type PaymentMethod = "promptpay_qr" | "cash" | "card" | "other";
export const payments = pgTable("payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  billId: uuid("bill_id").notNull(),
  method: text("method").$type<PaymentMethod>().notNull(),
  amountSatang: integer("amount_satang").notNull(),
  cashReceivedSatang: integer("cash_received_satang"),
  changeSatang: integer("change_satang"),
  reference: text("reference"),
  receivedBy: uuid("received_by"),
  receivedAt: ts("received_at").notNull().defaultNow(),
});
