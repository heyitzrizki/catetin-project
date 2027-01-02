import type { D1Database } from '../env.ts';
import type { CloudTranscript, CloudTranscriptionProviderId } from '../../src/lib/cloud-transcript.ts';
import {
  CLOUD_PRIVACY_POLICY,
  getRetentionDaysForPlan,
  PREVIEW_POLICY,
  type PlanTier,
} from '../../src/config/pricing-config.ts';
import {
  getDefaultEntitlementDurationMs,
  isPaidEntitlementAuthorized,
  loadEffectiveEntitlement,
  type EntitlementSource,
} from '../entitlement.ts';
import { truncatePreviewTranscript } from './preview-redactor.ts';
import {
  PREVIEW_DEVICE_WINDOW_MS,
  PREVIEW_IP_WINDOW_MS,
  PREVIEW_MAX_PER_DEVICE_30D,
  PREVIEW_MAX_PER_IP_24H,
} from './abuse-controls.ts';

export type TranscriptionJobStatus =
  | 'queued'
  | 'uploading'
  | 'transcribing'
  | 'ready'
  | 'failed'
  | 'expired'
  | 'deleted';

export const ALLOWED_JOB_TRANSITIONS: Record<TranscriptionJobStatus, readonly TranscriptionJobStatus[]> = {
  queued: ['uploading', 'transcribing', 'ready', 'failed'],
  uploading: ['transcribing', 'failed'],
  transcribing: ['ready', 'failed'],
  ready: ['expired', 'deleted'],
  failed: ['deleted'],
  expired: ['deleted'],
  deleted: [],
};

export interface QuotaAccountRow {
  user_id: string;
  plan_tier: PlanTier;
  available_seconds: number;
  reserved_seconds: number;
  lifetime_used_seconds: number;
  preview_used_count: number;
  active_preview_jobs: number;
  active_paid_jobs: number;
  is_suspended: number;
  suspension_reason: string | null;
  retention_grace_until: number | null;
  version: number;
  created_at: number;
  updated_at: number;
}

export interface TranscriptionJobRow {
  id: string;
  user_id: string;
  workspace_id: string | null;
  recording_id: string | null;
  idempotency_key: string;
  request_hash: string;
  file_sha256: string;
  mode: 'preview' | 'paid';
  priority: number;
  status: TranscriptionJobStatus;
  provider: CloudTranscriptionProviderId | null;
  fallback_used: number;
  external_job_id: string | null;
  mime_type: string;
  size_bytes: number;
  probed_duration_seconds: number;
  reserved_seconds: number;
  settled_seconds: number;
  preview_unlocked: number;
  full_transcript_json: string | null;
  provider_deleted_at: number | null;
  provider_deletion_note: string | null;
  error_code: string | null;
  retention_expires_at: number | null;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
  deleted_at: number | null;
  r2_object_key?: string | null;
  upload_session_id?: string | null;
}

export class TranscriptionQuotaError extends Error {
  readonly code:
    | 'ACCOUNT_SUSPENDED'
    | 'ENTITLEMENT_REQUIRED'
    | 'PREVIEW_ALREADY_USED'
    | 'PREVIEW_CONCURRENCY_LIMIT'
    | 'PREVIEW_BUDGET_PAUSED'
    | 'PREVIEW_IP_LIMIT'
    | 'PREVIEW_DEVICE_LIMIT'
    | 'INSUFFICIENT_QUOTA'
    | 'SETTLEMENT_DURATION_MISMATCH'
    | 'SETTLEMENT_INSUFFICIENT_QUOTA'
    | 'IDEMPOTENCY_CONFLICT'
    | 'JOB_NOT_FOUND'
    | 'INVALID_JOB_TRANSITION'
    | 'JOB_ALREADY_SETTLED'
    | 'INVALID_AMOUNT';
  readonly httpStatus: number;

  constructor(code: TranscriptionQuotaError['code'], message: string, httpStatus: number) {
    super(message);
    this.name = 'TranscriptionQuotaError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export const DEFAULT_PREVIEW_DAILY_BUDGET_IDR = 157_000; // ~1,000 previews/day cap unless configured
export const DEFAULT_RETENTION_MS = CLOUD_PRIVACY_POLICY.defaultRetentionDays * 24 * 60 * 60 * 1000;
export const PRO_RETENTION_MS = CLOUD_PRIVACY_POLICY.proRetentionDays * 24 * 60 * 60 * 1000;

export const SETTLEMENT_TOLERANCE_MIN_SECONDS = 5;
export const SETTLEMENT_TOLERANCE_MAX_SECONDS = 15;
export const SETTLEMENT_TOLERANCE_RATIO = 0.02;

export function computeSettlementToleranceSeconds(reservedSeconds: number): number {
  const safeReserved = Math.max(0, Math.floor(Number.isFinite(reservedSeconds) ? reservedSeconds : 0));
  return Math.min(
    SETTLEMENT_TOLERANCE_MAX_SECONDS,
    Math.max(SETTLEMENT_TOLERANCE_MIN_SECONDS, Math.ceil(safeReserved * SETTLEMENT_TOLERANCE_RATIO))
  );
}

export function getRetentionMsForPlan(planTier: PlanTier): number {
  return getRetentionDaysForPlan(planTier) * 24 * 60 * 60 * 1000;
}

export function getUtcDateKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export async function ensureQuotaAccount(
  db: D1Database,
  userId: string,
  nowMs: number = Date.now()
): Promise<QuotaAccountRow> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO transcription_quota_account (
        user_id, plan_tier, available_seconds, reserved_seconds, lifetime_used_seconds,
        preview_used_count, active_preview_jobs, active_paid_jobs, is_suspended,
        suspension_reason, retention_grace_until, version, created_at, updated_at
      ) VALUES (?, 'free', 0, 0, 0, 0, 0, 0, 0, NULL, NULL, 1, ?, ?)`
    )
    .bind(userId, nowMs, nowMs)
    .run();

  const res = await db
    .prepare(`SELECT * FROM transcription_quota_account WHERE user_id = ?`)
    .bind(userId)
    .all<QuotaAccountRow>();

  return res.results[0];
}

export async function ensurePreviewBudgetRow(
  db: D1Database,
  budgetDate: string,
  limitUnits: number = DEFAULT_PREVIEW_DAILY_BUDGET_IDR,
  nowMs: number = Date.now()
): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO preview_budget_daily (
        budget_date, spent_units, limit_units, kill_switch_active, updated_at
      ) VALUES (?, 0, ?, 0, ?)`
    )
    .bind(budgetDate, Math.max(0, Math.floor(limitUnits)), nowMs)
    .run();
}

export async function setPreviewKillSwitch(
  db: D1Database,
  budgetDate: string,
  active: boolean,
  limitUnits: number = DEFAULT_PREVIEW_DAILY_BUDGET_IDR,
  nowMs: number = Date.now()
): Promise<void> {
  await ensurePreviewBudgetRow(db, budgetDate, limitUnits, nowMs);
  await db
    .prepare(
      `UPDATE preview_budget_daily
       SET kill_switch_active = ?, limit_units = ?, updated_at = ?
       WHERE budget_date = ?`
    )
    .bind(active ? 1 : 0, Math.max(0, Math.floor(limitUnits)), nowMs, budgetDate)
    .run();
}

export async function suspendAccount(
  db: D1Database,
  userId: string,
  suspended: boolean,
  reason: string | null = null,
  nowMs: number = Date.now()
): Promise<void> {
  await ensureQuotaAccount(db, userId, nowMs);
  await db
    .prepare(
      `UPDATE transcription_quota_account
       SET is_suspended = ?, suspension_reason = ?, version = version + 1, updated_at = ?
       WHERE user_id = ?`
    )
    .bind(suspended ? 1 : 0, reason, nowMs, userId)
    .run();
}

export async function grantPaidCredits(
  db: D1Database,
  input: {
    userId: string;
    planTier: Exclude<PlanTier, 'free'>;
    addSeconds: number;
    idempotencyKey: string;
    source?: EntitlementSource;
    endsAtMs?: number | null;
    nowMs?: number;
  }
): Promise<QuotaAccountRow> {
  const nowMs = input.nowMs ?? Date.now();
  const addSeconds = Math.floor(input.addSeconds);
  if (!Number.isFinite(addSeconds) || addSeconds <= 0) {
    throw new TranscriptionQuotaError('INVALID_AMOUNT', 'Jumlah detik kredit tidak valid.', 400);
  }
  await ensureQuotaAccount(db, input.userId, nowMs);

  const existingLedger = await db
    .prepare(`SELECT id FROM transcription_quota_ledger WHERE idempotency_key = ?`)
    .bind(input.idempotencyKey)
    .all<{ id: string }>();
  if (existingLedger.results.length > 0) {
    return ensureQuotaAccount(db, input.userId, nowMs);
  }

  const guardId = `g_grant_${crypto.randomUUID()}`;
  const ledgerId = `led_${crypto.randomUUID()}`;
  const source: EntitlementSource = input.source ?? 'admin';
  const resolvedEndsAtMs =
    input.endsAtMs === undefined
      ? nowMs + getDefaultEntitlementDurationMs(input.planTier)
      : input.endsAtMs;
  const isoNow = new Date(nowMs).toISOString();
  const isoEndsAt = resolvedEndsAtMs === null ? null : new Date(resolvedEndsAtMs).toISOString();

  await db.batch([
    db
      .prepare(
        `UPDATE transcription_quota_account
         SET plan_tier = ?,
             available_seconds = available_seconds + ?,
             version = version + 1,
             updated_at = ?
         WHERE user_id = ?`
      )
      .bind(input.planTier, addSeconds, nowMs, input.userId),
    db
      .prepare(
        `INSERT INTO transcription_tx_guard (guard_id, assert_value)
         VALUES (?, CASE WHEN changes() = 1 THEN 1 ELSE NULL END)`
      )
      .bind(guardId),
    db
      .prepare(
        `INSERT INTO "account_entitlement" (
          "userId", "plan", "status", "source", "startsAt", "endsAt", "createdAt", "updatedAt"
        ) VALUES (?, ?, 'active', ?, ?, ?, ?, ?)
        ON CONFLICT("userId") DO UPDATE SET
          "plan" = excluded."plan",
          "status" = 'active',
          "source" = excluded."source",
          "startsAt" = excluded."startsAt",
          "endsAt" = excluded."endsAt",
          "updatedAt" = excluded."updatedAt"`
      )
      .bind(input.userId, input.planTier, source, isoNow, isoEndsAt, isoNow, isoNow),
    db
      .prepare(
        `INSERT INTO transcription_quota_ledger (
          id, user_id, job_id, idempotency_key, entry_type,
          seconds_delta, balance_after_seconds, created_at
        )
        SELECT ?, user_id, NULL, ?, 'credit_grant', ?, available_seconds, ?
        FROM transcription_quota_account WHERE user_id = ?`
      )
      .bind(ledgerId, input.idempotencyKey, addSeconds, nowMs, input.userId),
    db
      .prepare(`DELETE FROM transcription_tx_guard WHERE guard_id = ?`)
      .bind(guardId),
  ]);

  // Paid entitlement unlocks previously locked preview transcripts for the user.
  await unlockPreviewJobsForPaidUser(db, input.userId, nowMs);
  return ensureQuotaAccount(db, input.userId, nowMs);
}

export async function unlockPreviewJobsForPaidUser(
  db: D1Database,
  userId: string,
  nowMs: number = Date.now()
): Promise<void> {
  await db
    .prepare(
      `UPDATE transcription_job
       SET preview_unlocked = 1, updated_at = ?
       WHERE user_id = ? AND mode = 'preview' AND preview_unlocked = 0`
    )
    .bind(nowMs, userId)
    .run();
}

export interface ReserveJobInput {
  userId: string;
  workspaceId?: string | null;
  recordingId?: string | null;
  idempotencyKey: string;
  requestHash: string;
  fileSha256: string;
  mode: 'preview' | 'paid';
  mimeType: string;
  sizeBytes: number;
  probedDurationSeconds: number;
  previewDailyBudgetLimitUnits?: number;
  previewUnitCost?: number;
  previewKillSwitchOverride?: boolean;
  ipHash?: string | null;
  deviceHash?: string | null;
  maxPreviewsPerIp24h?: number;
  maxPreviewsPerDevice30d?: number;
  ipWindowMs?: number;
  deviceWindowMs?: number;
  nowMs?: number;
}

export interface ReserveJobResult {
  job: TranscriptionJobRow;
  idempotentReplay: boolean;
  deduplicatedByHash: boolean;
}

export async function reserveJobQuotaAtomically(
  db: D1Database,
  input: ReserveJobInput
): Promise<ReserveJobResult> {
  const nowMs = input.nowMs ?? Date.now();
  const budgetDate = getUtcDateKey(nowMs);
  const previewLimit = input.previewDailyBudgetLimitUnits ?? DEFAULT_PREVIEW_DAILY_BUDGET_IDR;
  const previewCost = input.previewUnitCost ?? PREVIEW_POLICY.estimatedCostIdrPerPreview;
  const maxPerIp = input.maxPreviewsPerIp24h ?? PREVIEW_MAX_PER_IP_24H;
  const maxPerDevice = input.maxPreviewsPerDevice30d ?? PREVIEW_MAX_PER_DEVICE_30D;
  const ipWindowMs = input.ipWindowMs ?? PREVIEW_IP_WINDOW_MS;
  const deviceWindowMs = input.deviceWindowMs ?? PREVIEW_DEVICE_WINDOW_MS;
  const ipHash = input.ipHash?.trim() || null;
  const deviceHash = input.deviceHash?.trim() || null;

  // 0. Fail-closed entitlement authorization for paid jobs before dedup/reservation.
  if (input.mode === 'paid') {
    const entitlement = await loadEffectiveEntitlement(db, input.userId, nowMs);
    if (!isPaidEntitlementAuthorized(entitlement)) {
      throw new TranscriptionQuotaError(
        'ENTITLEMENT_REQUIRED',
        'Paket berbayar tidak aktif atau telah berakhir. Aktifkan atau perpanjang paket untuk melanjutkan.',
        403
      );
    }
  }

  // 1. Idempotency check before reserving anything.
  const idemRes = await db
    .prepare(`SELECT * FROM transcription_job WHERE user_id = ? AND idempotency_key = ?`)
    .bind(input.userId, input.idempotencyKey)
    .all<TranscriptionJobRow>();

  if (idemRes.results.length > 0) {
    const existing = idemRes.results[0];
    if (existing.request_hash !== input.requestHash) {
      throw new TranscriptionQuotaError(
        'IDEMPOTENCY_CONFLICT',
        'Idempotency key sudah dipakai untuk permintaan yang berbeda.',
        409
      );
    }
    return { job: existing, idempotentReplay: true, deduplicatedByHash: false };
  }

  // 2. Duplicate file hash deduplication (same user, same file, active or ready job).
  const dupRes = await db
    .prepare(
      `SELECT * FROM transcription_job
       WHERE user_id = ? AND file_sha256 = ? AND mode = ?
         AND status IN ('queued', 'uploading', 'transcribing', 'ready')
       ORDER BY created_at DESC LIMIT 1`
    )
    .bind(input.userId, input.fileSha256, input.mode)
    .all<TranscriptionJobRow>();

  if (dupRes.results.length > 0) {
    return { job: dupRes.results[0], idempotentReplay: false, deduplicatedByHash: true };
  }

  const account = await ensureQuotaAccount(db, input.userId, nowMs);
  if (account.is_suspended === 1) {
    throw new TranscriptionQuotaError(
      'ACCOUNT_SUSPENDED',
      'Akun ditangguhkan sementara dan tidak dapat memulai transkripsi cloud.',
      403
    );
  }

  const jobId = `tjob_${crypto.randomUUID()}`;

  if (input.mode === 'preview') {
    if (input.previewKillSwitchOverride) {
      throw new TranscriptionQuotaError(
        'PREVIEW_BUDGET_PAUSED',
        'Pratinjau gratis sedang dijeda sementara.',
        503
      );
    }
    await ensurePreviewBudgetRow(db, budgetDate, previewLimit, nowMs);
    const guardBudget = `g_pbud_${crypto.randomUUID()}`;
    const guardUser = `g_pusr_${crypto.randomUUID()}`;
    const guardIds: string[] = [guardBudget, guardUser];
    const deviceCutoff = nowMs - deviceWindowMs;
    const ipCutoff = nowMs - ipWindowMs;

    const statements = [
      db
        .prepare(
          `UPDATE preview_budget_daily
           SET spent_units = spent_units + ?, updated_at = ?
           WHERE budget_date = ?
             AND kill_switch_active = 0
             AND (spent_units + ?) <= limit_units`
        )
        .bind(previewCost, nowMs, budgetDate, previewCost),
      db
        .prepare(
          `INSERT INTO transcription_tx_guard (guard_id, assert_value)
           VALUES (?, CASE WHEN changes() = 1 THEN 1 ELSE NULL END)`
        )
        .bind(guardBudget),
    ];

    if (deviceHash) {
      const guardDevice = `g_pdev_${crypto.randomUUID()}`;
      guardIds.push(guardDevice);
      statements.push(
        db
          .prepare(
            `INSERT INTO transcription_tx_guard (guard_id, assert_value)
             VALUES (
               ?,
               CASE WHEN (
                 SELECT COUNT(*) FROM preview_abuse_grant
                 WHERE device_hash = ? AND status = 'active' AND created_at > ?
               ) < ? THEN 1 ELSE NULL END
             )`
          )
          .bind(guardDevice, deviceHash, deviceCutoff, maxPerDevice)
      );
    }

    if (ipHash) {
      const guardIp = `g_pip_${crypto.randomUUID()}`;
      guardIds.push(guardIp);
      statements.push(
        db
          .prepare(
            `INSERT INTO transcription_tx_guard (guard_id, assert_value)
             VALUES (
               ?,
               CASE WHEN (
                 SELECT COUNT(*) FROM preview_abuse_grant
                 WHERE ip_hash = ? AND status = 'active' AND created_at > ?
               ) < ? THEN 1 ELSE NULL END
             )`
          )
          .bind(guardIp, ipHash, ipCutoff, maxPerIp)
      );
    }

    statements.push(
      db
        .prepare(
          `UPDATE transcription_quota_account
           SET preview_used_count = 1,
               active_preview_jobs = 1,
               version = version + 1,
               updated_at = ?
           WHERE user_id = ?
             AND is_suspended = 0
             AND preview_used_count = 0
             AND active_preview_jobs = 0`
        )
        .bind(nowMs, input.userId),
      db
        .prepare(
          `INSERT INTO transcription_tx_guard (guard_id, assert_value)
           VALUES (?, CASE WHEN changes() = 1 THEN 1 ELSE NULL END)`
        )
        .bind(guardUser),
      db
        .prepare(
          `INSERT INTO transcription_job (
            id, user_id, workspace_id, recording_id, idempotency_key, request_hash,
            file_sha256, mode, priority, status, provider, fallback_used, external_job_id,
            mime_type, size_bytes, probed_duration_seconds, reserved_seconds, settled_seconds,
            preview_unlocked, full_transcript_json, provider_deleted_at, provider_deletion_note,
            error_code, retention_expires_at, created_at, updated_at, completed_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'preview', 0, 'queued', NULL, 0, NULL, ?, ?, ?, 0, 0, 0, NULL, NULL, NULL, NULL, NULL, ?, ?, NULL, NULL)`
        )
        .bind(
          jobId,
          input.userId,
          input.workspaceId ?? null,
          input.recordingId ?? null,
          input.idempotencyKey,
          input.requestHash,
          input.fileSha256,
          input.mimeType,
          input.sizeBytes,
          Math.min(input.probedDurationSeconds, PREVIEW_POLICY.transcribeSeconds),
          nowMs,
          nowMs
        )
    );

    if (ipHash || deviceHash) {
      statements.push(
        db
          .prepare(
            `INSERT INTO preview_abuse_grant (
              id, job_id, user_id, ip_hash, device_hash, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`
          )
          .bind(`pab_${crypto.randomUUID()}`, jobId, input.userId, ipHash, deviceHash, nowMs, nowMs)
      );
    }

    const placeholders = guardIds.map(() => '?').join(', ');
    statements.push(
      db
        .prepare(`DELETE FROM transcription_tx_guard WHERE guard_id IN (${placeholders})`)
        .bind(...guardIds)
    );

    try {
      await db.batch(statements);
    } catch {
      // Inspect current authoritative state to return accurate domain error.
      const budgetCheck = await db
        .prepare(`SELECT spent_units, limit_units, kill_switch_active FROM preview_budget_daily WHERE budget_date = ?`)
        .bind(budgetDate)
        .all<{ spent_units: number; limit_units: number; kill_switch_active: number }>();
      const b = budgetCheck.results[0];
      if (!b || b.kill_switch_active === 1 || b.spent_units + previewCost > b.limit_units) {
        throw new TranscriptionQuotaError(
          'PREVIEW_BUDGET_PAUSED',
          'Batas harian pratinjau gratis tercapai atau sedang dijeda.',
          503
        );
      }
      const acctCheck = await ensureQuotaAccount(db, input.userId, nowMs);
      if (acctCheck.is_suspended === 1) {
        throw new TranscriptionQuotaError('ACCOUNT_SUSPENDED', 'Akun ditangguhkan sementara.', 403);
      }
      if (acctCheck.active_preview_jobs >= 1) {
        throw new TranscriptionQuotaError(
          'PREVIEW_CONCURRENCY_LIMIT',
          'Maksimal 1 proses pratinjau berjalan bersamaan.',
          429
        );
      }
      if (acctCheck.preview_used_count >= 1) {
        throw new TranscriptionQuotaError(
          'PREVIEW_ALREADY_USED',
          'Akun ini sudah menggunakan 1x pratinjau gratis.',
          403
        );
      }
      if (deviceHash) {
        const devCheck = await db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM preview_abuse_grant
             WHERE device_hash = ? AND status = 'active' AND created_at > ?`
          )
          .bind(deviceHash, deviceCutoff)
          .all<{ cnt: number }>();
        if (Number(devCheck.results[0]?.cnt ?? 0) >= maxPerDevice) {
          throw new TranscriptionQuotaError(
            'PREVIEW_DEVICE_LIMIT',
            'Perangkat ini sudah menggunakan kuota pratinjau gratis dalam 30 hari terakhir.',
            429
          );
        }
      }
      if (ipHash) {
        const ipCheck = await db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM preview_abuse_grant
             WHERE ip_hash = ? AND status = 'active' AND created_at > ?`
          )
          .bind(ipHash, ipCutoff)
          .all<{ cnt: number }>();
        if (Number(ipCheck.results[0]?.cnt ?? 0) >= maxPerIp) {
          throw new TranscriptionQuotaError(
            'PREVIEW_IP_LIMIT',
            'Batas pratinjau gratis dari jaringan ini tercapai untuk 24 jam terakhir. Coba lagi nanti atau gunakan paket Coba.',
            429
          );
        }
      }
      throw new TranscriptionQuotaError('PREVIEW_BUDGET_PAUSED', 'Gagal mereservasi pratinjau.', 503);
    }
  } else {
    const reserveSeconds = Math.max(1, Math.ceil(input.probedDurationSeconds));
    const guardId = `g_res_${crypto.randomUUID()}`;
    const ledgerId = `led_${crypto.randomUUID()}`;

    try {
      await db.batch([
        db
          .prepare(
            `UPDATE transcription_quota_account
             SET reserved_seconds = reserved_seconds + ?,
                 active_paid_jobs = active_paid_jobs + 1,
                 version = version + 1,
                 updated_at = ?
             WHERE user_id = ?
               AND is_suspended = 0
               AND (available_seconds - reserved_seconds) >= ?`
          )
          .bind(reserveSeconds, nowMs, input.userId, reserveSeconds),
        db
          .prepare(
            `INSERT INTO transcription_tx_guard (guard_id, assert_value)
             VALUES (?, CASE WHEN changes() = 1 THEN 1 ELSE NULL END)`
          )
          .bind(guardId),
        db
          .prepare(
            `INSERT INTO transcription_job (
              id, user_id, workspace_id, recording_id, idempotency_key, request_hash,
              file_sha256, mode, priority, status, provider, fallback_used, external_job_id,
              mime_type, size_bytes, probed_duration_seconds, reserved_seconds, settled_seconds,
              preview_unlocked, full_transcript_json, provider_deleted_at, provider_deletion_note,
              error_code, retention_expires_at, created_at, updated_at, completed_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'paid', 10, 'queued', NULL, 0, NULL, ?, ?, ?, ?, 0, 1, NULL, NULL, NULL, NULL, NULL, ?, ?, NULL, NULL)`
          )
          .bind(
            jobId,
            input.userId,
            input.workspaceId ?? null,
            input.recordingId ?? null,
            input.idempotencyKey,
            input.requestHash,
            input.fileSha256,
            input.mimeType,
            input.sizeBytes,
            input.probedDurationSeconds,
            reserveSeconds,
            nowMs,
            nowMs
          ),
        db
          .prepare(
            `INSERT INTO transcription_quota_ledger (
              id, user_id, job_id, idempotency_key, entry_type,
              seconds_delta, balance_after_seconds, created_at
            )
            SELECT ?, user_id, ?, ?, 'reserve', ?, (available_seconds - reserved_seconds), ?
            FROM transcription_quota_account WHERE user_id = ?`
          )
          .bind(ledgerId, jobId, `reserve:${input.userId}:${input.idempotencyKey}`, -reserveSeconds, nowMs, input.userId),
        db
          .prepare(`DELETE FROM transcription_tx_guard WHERE guard_id = ?`)
          .bind(guardId),
      ]);
    } catch {
      const acctCheck = await ensureQuotaAccount(db, input.userId, nowMs);
      if (acctCheck.is_suspended === 1) {
        throw new TranscriptionQuotaError('ACCOUNT_SUSPENDED', 'Akun ditangguhkan sementara.', 403);
      }
      throw new TranscriptionQuotaError(
        'INSUFFICIENT_QUOTA',
        'Kuota menit tidak cukup untuk durasi rekaman ini.',
        402
      );
    }
  }

  const created = await db
    .prepare(`SELECT * FROM transcription_job WHERE id = ?`)
    .bind(jobId)
    .all<TranscriptionJobRow>();

  return { job: created.results[0], idempotentReplay: false, deduplicatedByHash: false };
}

export async function transitionJobStatus(
  db: D1Database,
  jobId: string,
  userId: string,
  toStatus: TranscriptionJobStatus,
  nowMs: number = Date.now()
): Promise<TranscriptionJobRow> {
  const existingRes = await db
    .prepare(`SELECT * FROM transcription_job WHERE id = ? AND user_id = ?`)
    .bind(jobId, userId)
    .all<TranscriptionJobRow>();
  const existing = existingRes.results[0];
  if (!existing) {
    throw new TranscriptionQuotaError('JOB_NOT_FOUND', 'Tugas transkripsi tidak ditemukan.', 404);
  }
  const allowed = ALLOWED_JOB_TRANSITIONS[existing.status] ?? [];
  if (!allowed.includes(toStatus)) {
    throw new TranscriptionQuotaError(
      'INVALID_JOB_TRANSITION',
      `Transisi status tidak valid dari ${existing.status} ke ${toStatus}.`,
      409
    );
  }
  const guardId = `g_tr_${crypto.randomUUID()}`;
  await db.batch([
    db
      .prepare(
        `UPDATE transcription_job
         SET status = ?, updated_at = ?
         WHERE id = ? AND user_id = ? AND status = ?`
      )
      .bind(toStatus, nowMs, jobId, userId, existing.status),
    db
      .prepare(
        `INSERT INTO transcription_tx_guard (guard_id, assert_value)
         VALUES (?, CASE WHEN changes() = 1 THEN 1 ELSE NULL END)`
      )
      .bind(guardId),
    db
      .prepare(`DELETE FROM transcription_tx_guard WHERE guard_id = ?`)
      .bind(guardId),
  ]);
  const updated = await db
    .prepare(`SELECT * FROM transcription_job WHERE id = ?`)
    .bind(jobId)
    .all<TranscriptionJobRow>();
  return updated.results[0];
}

export async function settleJobQuotaAtomically(
  db: D1Database,
  input: {
    jobId: string;
    userId: string;
    actualDurationSeconds: number;
    provider: CloudTranscriptionProviderId;
    fallbackUsed: boolean;
    externalJobId: string | null;
    transcriptJson: string;
    nowMs?: number;
  }
): Promise<{ job: TranscriptionJobRow; alreadySettled: boolean }> {
  const nowMs = input.nowMs ?? Date.now();
  const jobRes = await db
    .prepare(`SELECT * FROM transcription_job WHERE id = ? AND user_id = ?`)
    .bind(input.jobId, input.userId)
    .all<TranscriptionJobRow>();
  const job = jobRes.results[0];
  if (!job) {
    throw new TranscriptionQuotaError('JOB_NOT_FOUND', 'Tugas transkripsi tidak ditemukan.', 404);
  }
  if (job.status === 'ready') {
    return { job, alreadySettled: true };
  }
  if (!['queued', 'uploading', 'transcribing'].includes(job.status)) {
    throw new TranscriptionQuotaError('JOB_ALREADY_SETTLED', 'Tugas sudah berakhir dan tidak dapat diselesaikan ulang.', 409);
  }
  if (!Number.isFinite(input.actualDurationSeconds) || input.actualDurationSeconds <= 0) {
    throw new TranscriptionQuotaError('INVALID_AMOUNT', 'Durasi aktual transkripsi tidak valid.', 400);
  }

  let retentionExpiresAt = nowMs + DEFAULT_RETENTION_MS;
  if (job.mode === 'paid') {
    const entitlement = await loadEffectiveEntitlement(db, job.user_id, nowMs);
    retentionExpiresAt = nowMs + getRetentionMsForPlan(entitlement.plan);
  }
  const guardId = `g_set_${crypto.randomUUID()}`;

  if (job.mode === 'preview') {
    let truncatedTranscriptJson: string;
    try {
      const parsed = JSON.parse(input.transcriptJson) as CloudTranscript;
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.segments)) {
        throw new Error('invalid transcript shape');
      }
      truncatedTranscriptJson = JSON.stringify(
        truncatePreviewTranscript(parsed, PREVIEW_POLICY.transcribeSeconds)
      );
    } catch {
      throw new TranscriptionQuotaError(
        'INVALID_AMOUNT',
        'Data transkrip pratinjau tidak valid.',
        400
      );
    }

    try {
      await db.batch([
        db
          .prepare(
            `UPDATE transcription_job
             SET status = 'ready',
                 provider = ?,
                 fallback_used = ?,
                 external_job_id = ?,
                 settled_seconds = 0,
                 full_transcript_json = ?,
                 retention_expires_at = ?,
                 completed_at = ?,
                 updated_at = ?
             WHERE id = ? AND user_id = ? AND status IN ('queued', 'uploading', 'transcribing')`
          )
          .bind(
            input.provider,
            input.fallbackUsed ? 1 : 0,
            input.externalJobId,
            truncatedTranscriptJson,
            retentionExpiresAt,
            nowMs,
            nowMs,
            job.id,
            job.user_id
          ),
        db
          .prepare(
            `INSERT INTO transcription_tx_guard (guard_id, assert_value)
             VALUES (?, CASE WHEN changes() = 1 THEN 1 ELSE NULL END)`
          )
          .bind(guardId),
        db
          .prepare(
            `UPDATE transcription_quota_account
             SET active_preview_jobs = MAX(0, active_preview_jobs - 1),
                 version = version + 1,
                 updated_at = ?
             WHERE user_id = ?`
          )
          .bind(nowMs, job.user_id),
        db
          .prepare(`DELETE FROM transcription_tx_guard WHERE guard_id = ?`)
          .bind(guardId),
      ]);
    } catch (err) {
      const refetch = await db
        .prepare(`SELECT * FROM transcription_job WHERE id = ?`)
        .bind(job.id)
        .all<TranscriptionJobRow>();
      if (refetch.results[0]?.status === 'ready') {
        return { job: refetch.results[0], alreadySettled: true };
      }
      throw err;
    }
  } else {
    const requestedSettled = Math.max(1, Math.ceil(input.actualDurationSeconds));
    const overageSeconds = Math.max(0, requestedSettled - job.reserved_seconds);
    const toleranceSeconds = computeSettlementToleranceSeconds(job.reserved_seconds);
    if (overageSeconds > toleranceSeconds) {
      throw new TranscriptionQuotaError(
        'SETTLEMENT_DURATION_MISMATCH',
        `Durasi aktual (${requestedSettled}s) melebihi reservasi (${job.reserved_seconds}s) di luar batas toleransi (${toleranceSeconds}s).`,
        409
      );
    }

    const settledSeconds = requestedSettled;
    const guardAcctId = `g_seta_${crypto.randomUUID()}`;
    const ledgerId = `led_${crypto.randomUUID()}`;

    try {
      await db.batch([
        db
          .prepare(
            `UPDATE transcription_job
             SET status = 'ready',
                 provider = ?,
                 fallback_used = ?,
                 external_job_id = ?,
                 settled_seconds = ?,
                 full_transcript_json = ?,
                 retention_expires_at = ?,
                 completed_at = ?,
                 updated_at = ?
             WHERE id = ? AND user_id = ? AND status IN ('queued', 'uploading', 'transcribing')`
          )
          .bind(
            input.provider,
            input.fallbackUsed ? 1 : 0,
            input.externalJobId,
            settledSeconds,
            input.transcriptJson,
            retentionExpiresAt,
            nowMs,
            nowMs,
            job.id,
            job.user_id
          ),
        db
          .prepare(
            `INSERT INTO transcription_tx_guard (guard_id, assert_value)
             VALUES (?, CASE WHEN changes() = 1 THEN 1 ELSE NULL END)`
          )
          .bind(guardId),
        db
          .prepare(
            `UPDATE transcription_quota_account
             SET available_seconds = available_seconds - ?,
                 reserved_seconds = MAX(0, reserved_seconds - ?),
                 lifetime_used_seconds = lifetime_used_seconds + ?,
                 active_paid_jobs = MAX(0, active_paid_jobs - 1),
                 version = version + 1,
                 updated_at = ?
             WHERE user_id = ?
               AND available_seconds >= ?
               AND (available_seconds - reserved_seconds) >= ?`
          )
          .bind(
            settledSeconds,
            job.reserved_seconds,
            settledSeconds,
            nowMs,
            job.user_id,
            settledSeconds,
            overageSeconds
          ),
        db
          .prepare(
            `INSERT INTO transcription_tx_guard (guard_id, assert_value)
             VALUES (?, CASE WHEN changes() = 1 THEN 1 ELSE NULL END)`
          )
          .bind(guardAcctId),
        db
          .prepare(
            `INSERT INTO transcription_quota_ledger (
              id, user_id, job_id, idempotency_key, entry_type,
              seconds_delta, balance_after_seconds, created_at
            )
            SELECT ?, user_id, ?, ?, 'settle', ?, available_seconds, ?
            FROM transcription_quota_account WHERE user_id = ?`
          )
          .bind(
            ledgerId,
            job.id,
            `settle:${job.id}`,
            job.reserved_seconds - settledSeconds,
            nowMs,
            job.user_id
          ),
        db
          .prepare(`DELETE FROM transcription_tx_guard WHERE guard_id IN (?, ?)`)
          .bind(guardId, guardAcctId),
      ]);
    } catch (err) {
      const refetch = await db
        .prepare(`SELECT * FROM transcription_job WHERE id = ?`)
        .bind(job.id)
        .all<TranscriptionJobRow>();
      if (refetch.results[0]?.status === 'ready') {
        return { job: refetch.results[0], alreadySettled: true };
      }
      if (overageSeconds > 0) {
        const acctCheck = await ensureQuotaAccount(db, job.user_id, nowMs);
        if (
          acctCheck.available_seconds < settledSeconds ||
          acctCheck.available_seconds - acctCheck.reserved_seconds < overageSeconds
        ) {
          throw new TranscriptionQuotaError(
            'SETTLEMENT_INSUFFICIENT_QUOTA',
            `Sisa kuota tidak mencukupi untuk menyelesaikan selisih durasi (${overageSeconds}s).`,
            402
          );
        }
      }
      throw err;
    }
  }

  const updated = await db
    .prepare(`SELECT * FROM transcription_job WHERE id = ?`)
    .bind(job.id)
    .all<TranscriptionJobRow>();
  return { job: updated.results[0], alreadySettled: false };
}

export async function refundJobQuotaAtomically(
  db: D1Database,
  input: {
    jobId: string;
    userId: string;
    errorCode: string;
    previewUnitCost?: number;
    nowMs?: number;
  }
): Promise<{ job: TranscriptionJobRow; alreadyRefunded: boolean }> {
  const nowMs = input.nowMs ?? Date.now();
  const jobRes = await db
    .prepare(`SELECT * FROM transcription_job WHERE id = ? AND user_id = ?`)
    .bind(input.jobId, input.userId)
    .all<TranscriptionJobRow>();
  const job = jobRes.results[0];
  if (!job) {
    throw new TranscriptionQuotaError('JOB_NOT_FOUND', 'Tugas transkripsi tidak ditemukan.', 404);
  }
  if (job.status === 'failed') {
    return { job, alreadyRefunded: true };
  }
  if (!['queued', 'uploading', 'transcribing'].includes(job.status)) {
    throw new TranscriptionQuotaError('JOB_ALREADY_SETTLED', 'Tugas sudah selesai dan tidak dapat direfund.', 409);
  }

  const guardId = `g_ref_${crypto.randomUUID()}`;
  const budgetDate = getUtcDateKey(job.created_at);
  const previewCost = input.previewUnitCost ?? PREVIEW_POLICY.estimatedCostIdrPerPreview;

  try {
    if (job.mode === 'preview') {
      await db.batch([
        db
          .prepare(
            `UPDATE transcription_job
             SET status = 'failed', error_code = ?, updated_at = ?
             WHERE id = ? AND user_id = ? AND status IN ('queued', 'uploading', 'transcribing')`
          )
          .bind(input.errorCode, nowMs, job.id, job.user_id),
        db
          .prepare(
            `INSERT INTO transcription_tx_guard (guard_id, assert_value)
             VALUES (?, CASE WHEN changes() = 1 THEN 1 ELSE NULL END)`
          )
          .bind(guardId),
        db
          .prepare(
            `UPDATE transcription_quota_account
             SET preview_used_count = 0,
                 active_preview_jobs = MAX(0, active_preview_jobs - 1),
                 version = version + 1,
                 updated_at = ?
             WHERE user_id = ?`
          )
          .bind(nowMs, job.user_id),
        db
          .prepare(
            `UPDATE preview_budget_daily
             SET spent_units = MAX(0, spent_units - ?),
                 updated_at = ?
             WHERE budget_date = ?`
          )
          .bind(previewCost, nowMs, budgetDate),
        db
          .prepare(
            `UPDATE preview_abuse_grant
             SET status = 'refunded', updated_at = ?
             WHERE job_id = ? AND status = 'active'`
          )
          .bind(nowMs, job.id),
        db
          .prepare(`DELETE FROM transcription_tx_guard WHERE guard_id = ?`)
          .bind(guardId),
      ]);
    } else {
      const ledgerId = `led_${crypto.randomUUID()}`;
      await db.batch([
        db
          .prepare(
            `UPDATE transcription_job
             SET status = 'failed', error_code = ?, updated_at = ?
             WHERE id = ? AND user_id = ? AND status IN ('queued', 'uploading', 'transcribing')`
          )
          .bind(input.errorCode, nowMs, job.id, job.user_id),
        db
          .prepare(
            `INSERT INTO transcription_tx_guard (guard_id, assert_value)
             VALUES (?, CASE WHEN changes() = 1 THEN 1 ELSE NULL END)`
          )
          .bind(guardId),
        db
          .prepare(
            `UPDATE transcription_quota_account
             SET reserved_seconds = MAX(0, reserved_seconds - ?),
                 active_paid_jobs = MAX(0, active_paid_jobs - 1),
                 version = version + 1,
                 updated_at = ?
             WHERE user_id = ?`
          )
          .bind(job.reserved_seconds, nowMs, job.user_id),
        db
          .prepare(
            `INSERT INTO transcription_quota_ledger (
              id, user_id, job_id, idempotency_key, entry_type,
              seconds_delta, balance_after_seconds, created_at
            )
            SELECT ?, user_id, ?, ?, 'refund', ?, (available_seconds - reserved_seconds), ?
            FROM transcription_quota_account WHERE user_id = ?`
          )
          .bind(ledgerId, job.id, `refund:${job.id}`, job.reserved_seconds, nowMs, job.user_id),
        db
          .prepare(`DELETE FROM transcription_tx_guard WHERE guard_id = ?`)
          .bind(guardId),
      ]);
    }
  } catch {
    const refetch = await db
      .prepare(`SELECT * FROM transcription_job WHERE id = ?`)
      .bind(job.id)
      .all<TranscriptionJobRow>();
    return { job: refetch.results[0], alreadyRefunded: true };
  }

  const updated = await db
    .prepare(`SELECT * FROM transcription_job WHERE id = ?`)
    .bind(job.id)
    .all<TranscriptionJobRow>();
  return { job: updated.results[0], alreadyRefunded: false };
}

export async function getQuotaSummary(
  db: D1Database,
  userId: string,
  nowMs: number = Date.now()
) {
  const account = await ensureQuotaAccount(db, userId, nowMs);
  const entitlement = await loadEffectiveEntitlement(db, userId, nowMs);
  const authorized = isPaidEntitlementAuthorized(entitlement);
  return {
    planTier: entitlement.plan,
    availableSeconds: account.available_seconds,
    reservedSeconds: account.reserved_seconds,
    remainingSpendableSeconds: authorized
      ? Math.max(0, account.available_seconds - account.reserved_seconds)
      : 0,
    lifetimeUsedSeconds: account.lifetime_used_seconds,
    previewUsed: account.preview_used_count >= 1,
    activePreviewJobs: account.active_preview_jobs,
    activePaidJobs: account.active_paid_jobs,
    isSuspended: account.is_suspended === 1,
    retentionGraceUntil: account.retention_grace_until,
    entitlementStatus: entitlement.status,
    entitlementEndsAt: entitlement.endsAt,
  };
}

export async function attachJobR2Reference(
  db: D1Database,
  jobId: string,
  userId: string,
  r2ObjectKey: string,
  uploadSessionId: string,
  nowMs: number = Date.now()
): Promise<void> {
  await db
    .prepare(
      `UPDATE transcription_job
       SET r2_object_key = ?,
           upload_session_id = ?,
           updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .bind(r2ObjectKey, uploadSessionId, nowMs, jobId, userId)
    .run();
}

export async function markJobAsyncSubmitted(
  db: D1Database,
  jobId: string,
  userId: string,
  provider: CloudTranscriptionProviderId,
  externalJobId: string,
  nowMs: number = Date.now()
): Promise<TranscriptionJobRow> {
  await db
    .prepare(
      `UPDATE transcription_job
       SET status = 'transcribing',
           provider = ?,
           external_job_id = ?,
           updated_at = ?
       WHERE id = ? AND user_id = ? AND status IN ('queued', 'uploading', 'transcribing')`
    )
    .bind(provider, externalJobId, nowMs, jobId, userId)
    .run();

  const updated = await db
    .prepare(`SELECT * FROM transcription_job WHERE id = ? AND user_id = ?`)
    .bind(jobId, userId)
    .all<TranscriptionJobRow>();
  if (!updated.results[0]) {
    throw new TranscriptionQuotaError('JOB_NOT_FOUND', 'Tugas transkripsi tidak ditemukan.', 404);
  }
  return updated.results[0];
}
