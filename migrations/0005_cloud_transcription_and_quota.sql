-- Migration 0005_cloud_transcription_and_quota.sql
-- Cloud transcription quota ledger, job state machine, preview budget kill switch,
-- and zero-content funnel analytics for Cloudflare D1.
-- NOTE: Local migration file only. Do NOT run remotely without explicit approval.
-- NOTE: This migration is independent of R3B cloud audio upload (which can follow as 0006).

-- 1. Executable SQL guard table for D1 batch zero-row rollback enforcement
CREATE TABLE IF NOT EXISTS transcription_tx_guard (
  guard_id TEXT PRIMARY KEY,
  assert_value INTEGER NOT NULL CHECK (assert_value = 1)
);

-- 2. Per-account transcription quota, preview eligibility, suspension, and retention grace
CREATE TABLE IF NOT EXISTS transcription_quota_account (
  user_id TEXT PRIMARY KEY REFERENCES "user"("id") ON DELETE CASCADE,
  plan_tier TEXT NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'coba', 'plus', 'pro')),
  available_seconds INTEGER NOT NULL DEFAULT 0 CHECK (available_seconds >= 0),
  reserved_seconds INTEGER NOT NULL DEFAULT 0 CHECK (reserved_seconds >= 0),
  lifetime_used_seconds INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_used_seconds >= 0),
  preview_used_count INTEGER NOT NULL DEFAULT 0 CHECK (preview_used_count >= 0 AND preview_used_count <= 1),
  active_preview_jobs INTEGER NOT NULL DEFAULT 0 CHECK (active_preview_jobs >= 0 AND active_preview_jobs <= 1),
  active_paid_jobs INTEGER NOT NULL DEFAULT 0 CHECK (active_paid_jobs >= 0),
  is_suspended INTEGER NOT NULL DEFAULT 0 CHECK (is_suspended IN (0, 1)),
  suspension_reason TEXT,
  retention_grace_until INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (reserved_seconds <= available_seconds)
);

-- 3. Immutable quota ledger for credit grants, reservations, settlements, refunds, and expirations
CREATE TABLE IF NOT EXISTS transcription_quota_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  job_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('credit_grant', 'reserve', 'settle', 'refund', 'expire')),
  seconds_delta INTEGER NOT NULL,
  balance_after_seconds INTEGER NOT NULL CHECK (balance_after_seconds >= 0),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quota_ledger_user_created
  ON transcription_quota_ledger(user_id, created_at DESC);

-- 4. Cloud transcription jobs with explicit state machine, duplicate hash, and retention controls
CREATE TABLE IF NOT EXISTS transcription_job (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  workspace_id TEXT,
  recording_id TEXT,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  file_sha256 TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('preview', 'paid')),
  priority INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('queued', 'uploading', 'transcribing', 'ready', 'failed', 'expired', 'deleted')),
  provider TEXT CHECK (provider IN ('elevenlabs-scribe', 'assemblyai-universal-2')),
  fallback_used INTEGER NOT NULL DEFAULT 0 CHECK (fallback_used IN (0, 1)),
  external_job_id TEXT,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/webm')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  probed_duration_seconds REAL NOT NULL CHECK (probed_duration_seconds > 0),
  reserved_seconds INTEGER NOT NULL DEFAULT 0 CHECK (reserved_seconds >= 0),
  settled_seconds INTEGER NOT NULL DEFAULT 0 CHECK (settled_seconds >= 0),
  preview_unlocked INTEGER NOT NULL DEFAULT 0 CHECK (preview_unlocked IN (0, 1)),
  full_transcript_json TEXT,
  provider_deleted_at INTEGER,
  provider_deletion_note TEXT,
  error_code TEXT,
  retention_expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER,
  deleted_at INTEGER,
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_transcription_job_user_created
  ON transcription_job(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transcription_job_dedup
  ON transcription_job(user_id, file_sha256);
CREATE INDEX IF NOT EXISTS idx_transcription_job_queue
  ON transcription_job(status, priority DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_transcription_job_retention
  ON transcription_job(status, retention_expires_at);

-- 5. Global daily preview budget and kill switch (independent of paid capacity)
CREATE TABLE IF NOT EXISTS preview_budget_daily (
  budget_date TEXT PRIMARY KEY,
  spent_units INTEGER NOT NULL DEFAULT 0 CHECK (spent_units >= 0),
  limit_units INTEGER NOT NULL CHECK (limit_units >= 0),
  kill_switch_active INTEGER NOT NULL DEFAULT 0 CHECK (kill_switch_active IN (0, 1)),
  updated_at INTEGER NOT NULL
);

-- 6. Zero-content funnel analytics events (no audio, text, filenames, titles, speakers, or queries)
CREATE TABLE IF NOT EXISTS funnel_analytics_event (
  id TEXT PRIMARY KEY,
  event_date TEXT NOT NULL,
  user_hash TEXT,
  event_name TEXT NOT NULL CHECK (
    event_name IN (
      'preview_started',
      'preview_completed',
      'preview_failed',
      'unlock_clicked',
      'checkout_started',
      'payment_completed',
      'transcript_exported',
      'repeat_purchase',
      'subscription_started',
      'subscription_cancelled'
    )
  ),
  plan_tier TEXT CHECK (plan_tier IN ('free', 'coba', 'plus', 'pro')),
  provider TEXT CHECK (provider IN ('elevenlabs-scribe', 'assemblyai-universal-2')),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_funnel_analytics_date_event
  ON funnel_analytics_event(event_date, event_name);

-- 7. Persistent preview abuse tracking (hashed IP 24h window + signed device cookie 30d window)
CREATE TABLE IF NOT EXISTS preview_abuse_grant (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  ip_hash TEXT,
  device_hash TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'refunded')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_preview_abuse_ip_active
  ON preview_abuse_grant(ip_hash, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_preview_abuse_device_active
  ON preview_abuse_grant(device_hash, status, created_at DESC);
