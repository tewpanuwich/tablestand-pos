-- Admin console: sign-in protection for admin accounts, and more owner events in the audit trail.

ALTER TABLE admin_users
  ADD COLUMN totp_last_step   bigint,                     -- last 2FA code used; the same code can't be used twice
  ADD COLUMN failed_attempts  smallint NOT NULL DEFAULT 0,
  ADD COLUMN locked_until     timestamptz,                -- 5 wrong sign-ins -> 15 minutes
  ADD COLUMN last_sign_in_at  timestamptz;

-- totp_secret now holds the 2FA secret encrypted (AES-256-GCM) with a key derived from PIN_PEPPER,
-- so a copy of the database alone can't produce admin 2FA codes.

ALTER TABLE auth_events DROP CONSTRAINT auth_events_event_check;
ALTER TABLE auth_events ADD CONSTRAINT auth_events_event_check CHECK (event IN (
  'account_created','temp_pin_issued','temp_pin_expired','pin_set',
  'pin_ok','pin_wrong','locked','sign_out','auto_lock',
  'signed_out_everywhere','account_disabled','account_enabled','profile_changed'));
