-- Migration 0006_billing_entitlement_and_r2_upload.sql
-- Widens account_entitlement CHECK constraint to ('coba', 'plus', 'pro'),
-- adds payment_order ledger for Midtrans checkout/webhook reconciliation,
-- adds R3B direct-to-R2 multipart upload tables & durable cleanup outbox,
-- and adds nullable R2 reference columns on transcription_job.
-- NOTE: Local migration file only. Do NOT run remotely without explicit approval.

-- 1. Rebuild account_entitlement to allow 'coba', 'plus', and 'pro' plans while preserving rows
CREATE TABLE IF NOT EXISTS "account_entitlement_v2" (
  "userId" TEXT PRIMARY KEY REFERENCES "user"("id") ON DELETE CASCADE,
  "plan" TEXT NOT NULL CHECK ("plan" IN ('coba', 'plus', 'pro')),
  "status" TEXT NOT NULL CHECK ("status" IN ('active', 'grace', 'expired', 'revoked')),
  "source" TEXT NOT NULL CHECK ("source" IN ('promotion', 'admin', 'midtrans')),
  "startsAt" TEXT NOT NULL,
  "endsAt" TEXT,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);

INSERT INTO "account_entitlement_v2" ("userId", "plan", "status", "source", "startsAt", "endsAt", "createdAt", "updatedAt")
SELECT "userId", "plan", "status", "source", "startsAt", "endsAt", "createdAt", "updatedAt"
FROM "account_entitlement";

DROP TABLE "account_entitlement";

ALTER TABLE "account_entitlement_v2" RENAME TO "account_entitlement";

CREATE INDEX IF NOT EXISTS "idx_account_entitlement_status" ON "account_entitlement"("status");

-- 2. Payment orders for Midtrans Snap checkout and webhook idempotent reconciliation
CREATE TABLE IF NOT EXISTS payment_order (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  order_id TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  plan_tier TEXT NOT NULL CHECK (plan_tier IN ('coba', 'plus', 'pro')),
  amount_idr INTEGER NOT NULL CHECK (amount_idr > 0),
  minutes_granted INTEGER NOT NULL CHECK (minutes_granted > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('qris', 'ewallet', 'virtual_account')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed', 'expired', 'cancelled')),
  snap_token TEXT,
  redirect_url TEXT,
  midtrans_transaction_id TEXT,
  midtrans_payment_type TEXT,
  paid_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_order_user_created
  ON payment_order(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_order_status
  ON payment_order(status);

-- 3. R3B Direct-to-R2 multipart upload sessions (control plane ledger)
CREATE TABLE IF NOT EXISTS audio_upload_session (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  r2_key TEXT NOT NULL UNIQUE,
  r2_upload_id TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/webm')),
  expected_size_bytes INTEGER NOT NULL CHECK (expected_size_bytes > 0),
  declared_duration_seconds REAL NOT NULL CHECK (declared_duration_seconds > 0),
  part_size_bytes INTEGER NOT NULL DEFAULT 8388608 CHECK (part_size_bytes >= 5242880),
  total_parts INTEGER NOT NULL CHECK (total_parts >= 1 AND total_parts <= 10000),
  fingerprint_version TEXT NOT NULL DEFAULT 'v1',
  fingerprint_value TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'uploading', 'completing', 'ready', 'aborted', 'expired', 'failed')),
  completion_lease_token TEXT,
  lease_expires_at INTEGER,
  verified_size_bytes INTEGER,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_upload_session_user_status
  ON audio_upload_session(user_id, status);
CREATE INDEX IF NOT EXISTS idx_upload_session_expires
  ON audio_upload_session(status, expires_at);

-- 4. Canonical part ledger for verified R2 multipart assembly
CREATE TABLE IF NOT EXISTS audio_upload_part (
  session_id TEXT NOT NULL REFERENCES audio_upload_session(id) ON DELETE CASCADE,
  part_number INTEGER NOT NULL CHECK (part_number >= 1 AND part_number <= 10000),
  etag TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (session_id, part_number)
);

-- 5. Durable outbox for physical R2 object deletion and incomplete multipart abort retries
CREATE TABLE IF NOT EXISTS audio_cleanup_outbox (
  id TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL,
  r2_upload_id TEXT,
  action TEXT NOT NULL CHECK (action IN ('delete_object', 'abort_multipart')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  next_retry_at INTEGER NOT NULL,
  last_error_code TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cleanup_outbox_pending
  ON audio_cleanup_outbox(status, next_retry_at);

-- 6. Nullable R2 linkage on transcription_job (backward-compatible with 0005 rows)
ALTER TABLE transcription_job ADD COLUMN r2_object_key TEXT;
ALTER TABLE transcription_job ADD COLUMN upload_session_id TEXT;
