import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type AdminRole = 'super_admin' | 'admin' | 'support_admin' | 'auditor';

export interface DbAdminAccountRow {
  id: string;
  unique_id: string;
  email: string;
  display_name: string;
  role: AdminRole;
  passcode_hash: string;
  salt_hex: string;
  totp_secret_enc: string;
  two_fa_confirmed: number;
  must_change_password: number;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface DbAdminSessionRow {
  jti: string;
  admin_id: string;
  role: AdminRole;
  scope: 'pre_2fa' | 'full';
  ip: string;
  user_agent: string;
  expires_at_ms: number;
  revoked: number;
  created_at: string;
  last_seen_at: string;
}

export interface DbOtpChallengeRow {
  jti: string;
  admin_id: string;
  email: string;
  salt_hex: string;
  otp_hash_hex: string;
  expires_at_ms: number;
  used: number;
  attempts: number;
  sent_at_ms: number;
  resend_available_at_ms: number;
}

export interface DbGooglePlayPurchaseRow {
  id: string;
  uid: string;
  product_id: string;
  product_type: 'inapp' | 'subs';
  package_name: string;
  purchase_token_hash: string;
  order_id: string;
  country_code: string;
  currency: string;
  amount_micros: number;
  purchase_state: string;
  auto_renewing: number;
  acknowledged: number;
  start_time_ms: number;
  expiry_time_ms: number | null;
  entitlement_active: number;
  verification_source: string;
  created_at: string;
  updated_at: string;
}

export interface DbHistoricalRazorpayRow {
  transaction_id: string;
  uid: string;
  plan_id: string;
  order_id: string;
  payment_id: string;
  amount_cents: number;
  currency: string;
  status: string;
  historical_read_only: number;
  raw_meta_enc: string;
  created_at: string;
}

export interface DbRtdnEventRow {
  id: string;
  message_id: string;
  notification_type: number;
  product_id: string;
  purchase_token_hash: string;
  package_name: string;
  status: string;
  summary: string;
  raw_event_enc: string;
  received_at: string;
}

export interface DbAuditLogRow {
  id: string;
  actor: string;
  action: string;
  target_id: string;
  result: string;
  details: string;
  timestamp: string;
}

export interface PiryasDatabase {
  db: DatabaseSync;
  dbPath: string;
  backupDirCreated: string | null;
}

export function initPiryasDatabase(dataDir: string): PiryasDatabase {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'piryas.db');
  const db = new DatabaseSync(dbPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS kv_encrypted (
      key TEXT PRIMARY KEY,
      ciphertext TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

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
    CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires ON admin_sessions(expires_at_ms);

    CREATE TABLE IF NOT EXISTS revoked_tokens (
      token_type TEXT NOT NULL,
      jti TEXT NOT NULL,
      expires_at_ms INTEGER NOT NULL,
      revoked_at TEXT NOT NULL,
      PRIMARY KEY(token_type, jti)
    );
    CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires ON revoked_tokens(expires_at_ms);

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
    CREATE INDEX IF NOT EXISTS idx_gp_product ON google_play_purchases(product_id);
    CREATE INDEX IF NOT EXISTS idx_gp_country ON google_play_purchases(country_code);

    CREATE TABLE IF NOT EXISTS historical_razorpay_transactions (
      transaction_id TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      plan_id TEXT NOT NULL DEFAULT '',
      order_id TEXT NOT NULL DEFAULT '',
      payment_id TEXT NOT NULL DEFAULT '',
      amount_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'INR',
      status TEXT NOT NULL,
      historical_read_only INTEGER NOT NULL DEFAULT 1,
      raw_meta_enc TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hist_rzp_uid ON historical_razorpay_transactions(uid);

    CREATE TABLE IF NOT EXISTS rtdn_events (
      id TEXT PRIMARY KEY,
      message_id TEXT UNIQUE NOT NULL,
      notification_type INTEGER NOT NULL,
      product_id TEXT NOT NULL DEFAULT '',
      purchase_token_hash TEXT NOT NULL DEFAULT '',
      package_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      summary TEXT NOT NULL,
      raw_event_enc TEXT NOT NULL,
      received_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS razorpay_orders (
      order_id TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'INR',
      receipt TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'created' CHECK(status IN ('created','paid','failed','refunded')),
      payment_id TEXT NOT NULL DEFAULT '',
      signature_verified INTEGER NOT NULL DEFAULT 0,
      webhook_verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_rzp_orders_uid ON razorpay_orders(uid);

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
  `);

  const backupDirCreated = backupLegacyJsonFilesIfFirstRun(db, dataDir);
  return { db, dbPath, backupDirCreated };
}

function backupLegacyJsonFilesIfFirstRun(db: DatabaseSync, dataDir: string): string | null {
  const marker = db
    .prepare('SELECT ciphertext FROM kv_encrypted WHERE key = ?')
    .get('migration_v1_backup') as { ciphertext: string } | undefined;
  if (marker) return null;

  const legacyFiles = ['admin-vault.json', 'piryas-admin-state.json', 'piryas-users-auth.json'];
  const existing = legacyFiles
    .map((f) => path.join(dataDir, f))
    .filter((p) => fs.existsSync(p));

  let backupDir: string | null = null;
  if (existing.length > 0) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    backupDir = path.join(dataDir, 'backups', `pre-sqlite-${stamp}`);
    fs.mkdirSync(backupDir, { recursive: true });
    for (const srcPath of existing) {
      fs.copyFileSync(srcPath, path.join(backupDir, path.basename(srcPath)));
    }
  }

  db.prepare(
    'INSERT OR REPLACE INTO kv_encrypted (key, ciphertext, updated_at) VALUES (?, ?, ?)'
  ).run('migration_v1_backup', backupDir || 'none_needed', new Date().toISOString());

  return backupDir;
}
