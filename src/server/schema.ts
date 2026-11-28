/**
 * Typed table definitions for Drizzle. The source of truth is db/migrations/*.sql;
 * these mirror the tables the app reads and writes. Add tables here as endpoints are built.
 */
import { pgTable, uuid, text, boolean, timestamp, smallint, integer, bigint, time, primaryKey } from "drizzle-orm/pg-core";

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
  | "pin_ok" | "pin_wrong" | "locked" | "sign_out" | "auto_lock";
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
  archivedAt: ts("archived_at"),
});
