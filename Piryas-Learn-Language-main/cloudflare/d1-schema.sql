-- PIRYAS Unified Ecosystem Schema for Cloudflare D1 (SQLite Edge Database)
-- Compatible with local SQLite WAL schema in src/server/db.ts + edge tables

CREATE TABLE IF NOT EXISTS kv_encrypted (
  key TEXT PRIMARY KEY,
  ciphertext TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users_auth (
  uid TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  email_verified INTEGER NOT NULL DEFAULT 0,
  auth_provider TEXT NOT NULL DEFAULT 'anonymous' CHECK(auth_provider IN ('anonymous','gmail','clerk')),
  clerk_user_id TEXT UNIQUE,
  display_name TEXT NOT NULL DEFAULT 'Polyglot Learner',
  role TEXT NOT NULL DEFAULT 'learner' CHECK(role = 'learner'),
  password_hash TEXT,
  recovery_codes_json TEXT NOT NULL DEFAULT '[]',
  token_version INTEGER NOT NULL DEFAULT 1,
  subscription_plan TEXT NOT NULL DEFAULT 'free',
  subscription_status TEXT NOT NULL DEFAULT 'inactive',
  subscription_starts_at TEXT,
  subscription_expires_at TEXT,
  renewal_status TEXT NOT NULL DEFAULT 'none',
  ai_coach_unlocked INTEGER NOT NULL DEFAULT 0,
  is_verified INTEGER NOT NULL DEFAULT 0,
  is_blocked INTEGER NOT NULL DEFAULT 0,
  blocked_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_auth_email ON users_auth(email);
CREATE INDEX IF NOT EXISTS idx_users_auth_clerk ON users_auth(clerk_user_id);

CREATE TABLE IF NOT EXISTS admin_accounts (
  id TEXT PRIMARY KEY,
  unique_id TEXT UNIQUE NOT NULL,
  email TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('super_admin','admin','support_admin','auditor')),
  passcode_hash TEXT NOT NULL,
  salt_hex TEXT NOT NULL,
  totp_secret_enc TEXT NOT NULL,
  two_fa_confirmed INTEGER NOT NULL DEFAULT 0,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  jti TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL,
  role TEXT NOT NULL,
  scope TEXT NOT NULL CHECK(scope IN ('pre_2fa','full')),
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  expires_at_ms INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin_id ON admin_sessions(admin_id);

CREATE TABLE IF NOT EXISTS revoked_tokens (
  token_type TEXT NOT NULL,
  jti TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  revoked_at TEXT NOT NULL,
  PRIMARY KEY(token_type, jti)
);

CREATE TABLE IF NOT EXISTS otp_challenges (
  jti TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL,
  email TEXT NOT NULL,
  salt_hex TEXT NOT NULL,
  otp_hash_hex TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at_ms INTEGER NOT NULL,
  resend_available_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  hits_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_lockouts (
  lock_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  first_attempt_at INTEGER NOT NULL,
  locked_until INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS razorpay_orders (
  order_id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  receipt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'created' CHECK(status IN ('created','paid','failed','refunded')),
  payment_id TEXT,
  signature_verified INTEGER NOT NULL DEFAULT 0,
  webhook_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rzp_orders_uid ON razorpay_orders(uid);

CREATE TABLE IF NOT EXISTS google_play_purchases (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  product_id TEXT NOT NULL,
  product_type TEXT NOT NULL CHECK(product_type IN ('inapp','subs')),
  package_name TEXT NOT NULL,
  purchase_token_hash TEXT UNIQUE NOT NULL,
  order_id TEXT NOT NULL DEFAULT '',
  country_code TEXT NOT NULL DEFAULT 'IN',
  currency TEXT NOT NULL DEFAULT 'INR',
  amount_micros INTEGER NOT NULL DEFAULT 0,
  purchase_state TEXT NOT NULL,
  auto_renewing INTEGER NOT NULL DEFAULT 0,
  acknowledged INTEGER NOT NULL DEFAULT 0,
  start_time_ms INTEGER NOT NULL DEFAULT 0,
  expiry_time_ms INTEGER,
  entitlement_active INTEGER NOT NULL DEFAULT 0,
  verification_source TEXT NOT NULL DEFAULT 'google_play_api',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gp_uid ON google_play_purchases(uid);

CREATE TABLE IF NOT EXISTS r2_assets (
  asset_key TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK(category IN ('audio','pack','media','backup')),
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL,
  storage_mode TEXT NOT NULL CHECK(storage_mode IN ('cloudflare_r2','local_encrypted_mirror')),
  uploaded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS security_checkpoints_120 (
  checkpoint_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  evidence TEXT NOT NULL,
  verified_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target_id TEXT NOT NULL,
  result TEXT NOT NULL,
  details TEXT NOT NULL,
  timestamp TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_logs(timestamp);
