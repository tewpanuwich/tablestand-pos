-- Tablestand POS — initial schema (migration 0001, PostgreSQL 15+)
-- Money is stored as integer satang (1 THB = 100 satang) to avoid rounding errors.
-- Every row that belongs to a restaurant carries restaurant_id, so one database serves many restaurants.

-- gen_random_uuid() is built into PostgreSQL 13+, so no extension is needed.

------------------------------------------------------------------------
-- 1. People and restaurants
------------------------------------------------------------------------
-- Tablestand's own team. Admins create owner accounts and reset forgotten PINs.
-- They sign in to a separate console (email + password + 2FA), never the POS itself.
CREATE TABLE admin_users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  display_name  text NOT NULL,
  password_hash text NOT NULL,
  totp_secret   text,                          -- 2FA
  created_at    timestamptz NOT NULL DEFAULT now(),
  disabled_at   timestamptz
);

-- People who use the POS. v1: owners only, created by an admin.
-- Sign-in is mobile number + 6-digit PIN only (no SMS). An admin creates the account with a one-time
-- temporary PIN and passes it to the owner; at first sign-in the owner replaces it with their own PIN.
-- A forgotten PIN works the same way: the admin issues a new temporary PIN.
CREATE TABLE users (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone               text NOT NULL UNIQUE CHECK (phone ~ '^\+66[0-9]{9}$'),  -- stored E.164: 0812345678 -> +66812345678
  display_name        text NOT NULL,
  pin_hash            text NOT NULL,           -- argon2id + server-side pepper of the current PIN (temporary or own)
  pin_is_temporary    boolean NOT NULL DEFAULT true,   -- issued by an admin; must be replaced at first sign-in
  pin_expires_at      timestamptz,             -- temporary PINs only: 72 hours after issue
  pin_set_at          timestamptz,             -- when the owner chose their own PIN
  created_by_admin_id uuid REFERENCES admin_users(id),
  failed_pin_attempts smallint NOT NULL DEFAULT 0,
  pin_lock_level      smallint NOT NULL DEFAULT 0,     -- 0: 5 min lock, 1: 1 hour lock, 2: locked until an admin issues a temporary PIN
  locked_until        timestamptz,             -- 5 wrong PINs -> locked for 5 minutes
  locale              text NOT NULL DEFAULT 'th' CHECK (locale IN ('en','th')),
  is_active           boolean NOT NULL DEFAULT true,   -- turn off a staff account without deleting history
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE restaurants (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL,
  promptpay_type    text CHECK (promptpay_type IN ('mobile','tax_id','ewallet')),
  promptpay_id      text,                     -- 0812345678 / 13-digit tax ID / 15-digit e-wallet
  service_rate_bp   int  NOT NULL DEFAULT 0   CHECK (service_rate_bp BETWEEN 0 AND 3000),  -- basis points: 1000 = 10%
  vat_rate_bp       int  NOT NULL DEFAULT 700 CHECK (vat_rate_bp BETWEEN 0 AND 2000),      -- 700 = 7%
  vat_included      boolean NOT NULL DEFAULT false,  -- true = menu prices already include VAT
  timezone          text NOT NULL DEFAULT 'Asia/Bangkok',
  day_starts_at     time NOT NULL DEFAULT '05:00',   -- a 01:30 bill still counts as the previous business day
  default_locale    text NOT NULL DEFAULT 'th' CHECK (default_locale IN ('en','th')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  archived_at       timestamptz
);

CREATE TABLE restaurant_members (
  restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role          text NOT NULL CHECK (role IN ('owner','manager','cashier','waiter')),  -- v1 uses 'owner' only; staff roles are ready for later
  PRIMARY KEY (restaurant_id, user_id)
);

-- One row per signed-in device. "Lock" keeps the session but asks for the PIN again;
-- "Sign out" revokes it, so the next person starts from the phone-number screen.
CREATE TABLE user_sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id          text NOT NULL,            -- random id the tablet stores locally
  device_name        text,                     -- "Front counter iPad"
  refresh_token_hash text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_seen_at       timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL,
  revoked_at         timestamptz
);
CREATE INDEX ON user_sessions (user_id) WHERE revoked_at IS NULL;

-- Devices that have signed in. Owners can see and remove them; removing one signs it out.
CREATE TABLE user_devices (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id    text NOT NULL,
  device_name  text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at   timestamptz,
  PRIMARY KEY (user_id, device_id)
);

-- Audit trail of sign-ins, wrong PINs, lockouts and PIN resets.
CREATE TABLE auth_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  phone       text,                            -- kept even when the number matched no user
  event       text NOT NULL CHECK (event IN ('account_created','temp_pin_issued','temp_pin_expired','pin_set',
                                             'pin_ok','pin_wrong','locked','sign_out','auto_lock')),
  device_id   text,
  admin_id    uuid REFERENCES admin_users(id), -- set for account_created and temp_pin_issued
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON auth_events (user_id, created_at DESC);

------------------------------------------------------------------------
-- 2. Menu
------------------------------------------------------------------------
CREATE TABLE menu_categories (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name          text NOT NULL,
  name_th       text,
  sort_order    int  NOT NULL DEFAULT 0,
  UNIQUE (restaurant_id, name)
);

CREATE TABLE menu_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  category_id   uuid REFERENCES menu_categories(id) ON DELETE SET NULL,
  name          text NOT NULL,
  name_th       text,                          -- shown when the UI is in Thai
  price_satang  int  NOT NULL CHECK (price_satang >= 0),
  is_available  boolean NOT NULL DEFAULT true, -- "sold out today" without deleting
  sort_order    int  NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  archived_at   timestamptz                    -- soft delete: old bills still point here
);
CREATE INDEX ON menu_items (restaurant_id) WHERE archived_at IS NULL;

------------------------------------------------------------------------
-- 3. Floor plan
------------------------------------------------------------------------
CREATE TABLE floor_areas (                       -- "Main room", "Window bar", "Upstairs"
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name          text NOT NULL,
  sort_order    int  NOT NULL DEFAULT 0
);

CREATE TABLE dining_tables (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  area_id       uuid REFERENCES floor_areas(id) ON DELETE SET NULL,
  label         text NOT NULL,                 -- "5", "B1"
  seats         smallint NOT NULL DEFAULT 4 CHECK (seats BETWEEN 1 AND 50),
  shape         text NOT NULL DEFAULT 'square' CHECK (shape IN ('square','round','long')),
  pos_x         int  NOT NULL DEFAULT 0,       -- px on the floor canvas
  pos_y         int  NOT NULL DEFAULT 0,
  rotation      smallint NOT NULL DEFAULT 0,
  archived_at   timestamptz
);
CREATE UNIQUE INDEX dining_tables_label_uq ON dining_tables (restaurant_id, label) WHERE archived_at IS NULL;

------------------------------------------------------------------------
-- 4. Orders (eat here + takeaway)
------------------------------------------------------------------------
CREATE TABLE orders (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id  uuid NOT NULL REFERENCES restaurants(id),
  order_type     text NOT NULL CHECK (order_type IN ('dine_in','takeaway')),
  table_id       uuid REFERENCES dining_tables(id),
  order_no       text NOT NULL,                -- "T-012" for takeaway, "D-034" for dine-in; resets daily
  business_date  date NOT NULL,                -- set from restaurant timezone + day_starts_at
  customer_name  text,
  guest_count    smallint,
  status         text NOT NULL DEFAULT 'open'
                 CHECK (status IN ('open','billed','paid','cancelled')),
  note           text,
  version        int NOT NULL DEFAULT 1,       -- bumped on every change; clients send it back to avoid overwriting each other
  opened_by      uuid REFERENCES users(id),
  opened_at      timestamptz NOT NULL DEFAULT now(),
  closed_at      timestamptz,
  CHECK ((order_type = 'dine_in') = (table_id IS NOT NULL)),  -- dine-in needs a table, takeaway has none
  UNIQUE (restaurant_id, business_date, order_no)
);
-- A table can have only one active order at a time.
CREATE UNIQUE INDEX one_active_order_per_table ON orders (table_id) WHERE status IN ('open','billed');
CREATE INDEX ON orders (restaurant_id, status);
CREATE INDEX ON orders (restaurant_id, business_date);

CREATE TABLE order_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id       uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id   uuid REFERENCES menu_items(id),
  name_snapshot  text NOT NULL,                -- copied at order time so menu edits don't rewrite history
  price_satang   int  NOT NULL CHECK (price_satang >= 0),
  qty            int  NOT NULL CHECK (qty > 0),
  note           text,                         -- "no chilli", "extra egg"
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  void_reason    text,
  added_by       uuid REFERENCES users(id),
  added_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON order_items (order_id);
CREATE INDEX ON order_items (menu_item_id);

-- Per-restaurant, per-day counters for order_no (T-001, T-002 ...).
CREATE TABLE order_counters (
  restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  business_date date NOT NULL,
  order_type    text NOT NULL,
  last_value    int  NOT NULL DEFAULT 0,
  PRIMARY KEY (restaurant_id, business_date, order_type)
);
-- Usage: INSERT ... ON CONFLICT DO UPDATE SET last_value = order_counters.last_value + 1 RETURNING last_value;

------------------------------------------------------------------------
-- 5. Bills and payments
------------------------------------------------------------------------
-- "Summarize bill" creates a bill: totals and rates are frozen here.
CREATE TABLE bills (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id     uuid NOT NULL REFERENCES restaurants(id),
  order_id          uuid NOT NULL REFERENCES orders(id),
  bill_no           text NOT NULL,             -- receipt number, e.g. "20261128-0042"
  business_date     date NOT NULL,
  subtotal_satang   int NOT NULL,
  service_rate_bp   int NOT NULL,
  service_satang    int NOT NULL,
  vat_rate_bp       int NOT NULL,
  vat_satang        int NOT NULL,
  discount_satang   int NOT NULL DEFAULT 0,
  total_satang      int NOT NULL,
  status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','void')),
  qr_payload        text,                      -- PromptPay EMVCo string shown as the QR
  issued_at         timestamptz NOT NULL DEFAULT now(),
  paid_at           timestamptz,
  UNIQUE (restaurant_id, bill_no)
);
CREATE INDEX ON bills (restaurant_id, business_date) WHERE status = 'paid';
CREATE INDEX ON bills (order_id);

-- One bill can be paid by more than one payment (half QR, half cash).
CREATE TABLE payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id          uuid NOT NULL REFERENCES bills(id),
  method           text NOT NULL CHECK (method IN ('promptpay_qr','cash','card','other')),
  amount_satang    int  NOT NULL CHECK (amount_satang > 0),
  cash_received_satang int,                    -- cash only: what the customer handed over
  change_satang    int,
  reference        text,                       -- bank slip ref for QR payments
  received_by      uuid REFERENCES users(id),
  received_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON payments (bill_id);

------------------------------------------------------------------------
-- 6. Safe retries
------------------------------------------------------------------------
-- Tablets on restaurant wifi retry requests. A repeated Idempotency-Key returns the first response
-- instead of creating a second order or a second payment.
CREATE TABLE idempotency_keys (
  key           text NOT NULL,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_hash  text NOT NULL,                 -- same key + different body = 422
  status_code   smallint NOT NULL,
  response_body jsonb NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),   -- purge after 24 h
  PRIMARY KEY (user_id, key)
);

------------------------------------------------------------------------
-- 7. Report queries
------------------------------------------------------------------------

-- Total paid each day, last 30 days, split by payment method.
-- SELECT b.business_date,
--        count(DISTINCT b.id)                                              AS bills,
--        sum(p.amount_satang) FILTER (WHERE p.method = 'promptpay_qr') / 100.0 AS qr_thb,
--        sum(p.amount_satang) FILTER (WHERE p.method = 'cash')         / 100.0 AS cash_thb,
--        sum(p.amount_satang) / 100.0                                      AS total_thb
-- FROM bills b JOIN payments p ON p.bill_id = b.id
-- WHERE b.restaurant_id = $1 AND b.status = 'paid'
--   AND b.business_date >= current_date - 29
-- GROUP BY b.business_date ORDER BY b.business_date DESC;

-- Dishes ordered, last 30 days.
-- SELECT oi.menu_item_id, oi.name_snapshot AS dish,
--        sum(oi.qty)                         AS qty,
--        sum(oi.qty * oi.price_satang) / 100.0 AS sales_thb
-- FROM order_items oi JOIN orders o ON o.id = oi.order_id
-- WHERE o.restaurant_id = $1 AND o.status = 'paid' AND oi.status = 'active'
--   AND o.business_date >= current_date - 29
-- GROUP BY oi.menu_item_id, oi.name_snapshot ORDER BY qty DESC;

-- Bill history for one day.
-- SELECT b.bill_no, b.paid_at, o.order_type, t.label AS table_label, o.order_no,
--        b.total_satang / 100.0 AS total_thb,
--        string_agg(DISTINCT p.method, ', ') AS paid_by
-- FROM bills b JOIN orders o ON o.id = b.order_id
-- LEFT JOIN dining_tables t ON t.id = o.table_id
-- JOIN payments p ON p.bill_id = b.id
-- WHERE b.restaurant_id = $1 AND b.status = 'paid' AND b.business_date = $2
-- GROUP BY b.id, o.id, t.label ORDER BY b.paid_at DESC;
