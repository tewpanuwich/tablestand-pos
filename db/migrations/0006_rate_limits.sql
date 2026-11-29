-- Rate-limit counters shared by every copy of the app (Vercel runs many; in-memory counters would each count alone).
-- One row per key such as "pin:device:<id>" or "admin:email:<email>"; the window restarts when reset_at has passed.
CREATE TABLE rate_limits (
  key       text PRIMARY KEY,
  count     int NOT NULL,
  reset_at  timestamptz NOT NULL
);
CREATE INDEX rate_limits_reset_at ON rate_limits (reset_at);
