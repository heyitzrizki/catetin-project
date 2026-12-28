import type { D1Database, R2BucketLike } from '../env.ts';
import type { CloudTranscriptionProviderId } from '../../src/lib/cloud-transcript.ts';
import { CLOUD_PRIVACY_POLICY } from '../../src/config/pricing-config.ts';
import type { CloudTranscriptionProvider } from './types.ts';
import {
  ensureQuotaAccount,
  TranscriptionQuotaError,
  type TranscriptionJobRow,
} from './quota-ledger.ts';

export const GRACE_PERIOD_MS = CLOUD_PRIVACY_POLICY.paidGracePeriodDays * 24 * 60 * 60 * 1000;
export const DEFAULT_PURGE_BATCH_LIMIT = 50;
export const MAX_PURGE_BATCH_LIMIT = 200;
export const MAX_CLEANUP_OUTBOX_ATTEMPTS = 8;

export interface JobDeletionOutcome {
  jobId: string;
  status: 'deleted' | 'expired';
  providerDeletionSupported: boolean;
  providerDeleted: boolean;
  providerDeletionNote: string | null;
  r2Deleted?: boolean;
  r2CleanupQueued?: boolean;
}

export interface R2CleanupEnqueueInput {
  r2Key: string;
  r2UploadId?: string | null;
  action: 'delete_object' | 'abort_multipart';
  lastErrorCode?: string | null;
  nowMs?: number;
}

export async function enqueueR2Cleanup(
  db: D1Database,
  input: R2CleanupEnqueueInput
): Promise<boolean> {
  const nowMs = input.nowMs ?? Date.now();
  try {
    await db
      .prepare(
        `INSERT INTO audio_cleanup_outbox (
          id, r2_key, r2_upload_id, action, status, attempt_count,
          next_retry_at, last_error_code, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?)`
      )
      .bind(
        `cln_${crypto.randomUUID()}`,
        input.r2Key,
        input.r2UploadId ?? null,
        input.action,
        nowMs,
        input.lastErrorCode ?? null,
        nowMs,
        nowMs
      )
      .run();
    return true;
  } catch {
    // Migration 0006 may not be applied yet in 0005-only environments.
    return false;
  }
}

async function deleteR2ObjectWithOutbox(
  db: D1Database,
  r2Bucket: R2BucketLike | undefined,
  r2Key: string | null | undefined,
  nowMs: number
): Promise<{ r2Deleted: boolean; r2CleanupQueued: boolean }> {
  if (!r2Key || !r2Bucket) {
    return { r2Deleted: false, r2CleanupQueued: false };
  }
  try {
    await r2Bucket.delete(r2Key);
    return { r2Deleted: true, r2CleanupQueued: false };
  } catch {
    const queued = await enqueueR2Cleanup(db, {
      r2Key,
      action: 'delete_object',
      lastErrorCode: 'R2_DELETE_FAILED',
      nowMs,
    });
    return { r2Deleted: false, r2CleanupQueued: queued };
  }
}

export async function deleteTranscriptionJob(
  db: D1Database,
  input: {
    jobId: string;
    userId: string;
    providers?: Partial<Record<CloudTranscriptionProviderId, CloudTranscriptionProvider>>;
    r2Bucket?: R2BucketLike;
    nowMs?: number;
  }
): Promise<JobDeletionOutcome> {
  const nowMs = input.nowMs ?? Date.now();
  const res = await db
    .prepare(`SELECT * FROM transcription_job WHERE id = ? AND user_id = ?`)
    .bind(input.jobId, input.userId)
    .all<TranscriptionJobRow>();
  const job = res.results[0];
  if (!job) {
    throw new TranscriptionQuotaError('JOB_NOT_FOUND', 'Tugas transkripsi tidak ditemukan.', 404);
  }

  let providerDeletionSupported = false;
  let providerDeleted = false;
  let providerDeletionNote: string | null = null;
  let providerDeletedAt: number | null = null;

  if (job.provider && input.providers?.[job.provider]) {
    const adapter = input.providers[job.provider]!;
    const result = await adapter.deleteExternalArtifact(job.external_job_id ?? '');
    providerDeletionSupported = result.supported;
    providerDeleted = result.deleted;
    providerDeletionNote = result.limitationNote ?? null;
    if (result.deleted) {
      providerDeletedAt = nowMs;
    }
  } else if (job.provider === 'elevenlabs-scribe') {
    providerDeletionSupported = false;
    providerDeleted = false;
    providerDeletionNote =
      'ElevenLabs synchronous Speech-to-Text does not expose stored transcript deletion; audio is processed transiently.';
  }

  const r2Result = await deleteR2ObjectWithOutbox(
    db,
    input.r2Bucket,
    job.r2_object_key,
    nowMs
  );

  await db
    .prepare(
      `UPDATE transcription_job
       SET status = 'deleted',
           full_transcript_json = NULL,
           provider_deleted_at = ?,
           provider_deletion_note = ?,
           deleted_at = ?,
           updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .bind(providerDeletedAt, providerDeletionNote, nowMs, nowMs, job.id, job.user_id)
    .run();

  return {
    jobId: job.id,
    status: 'deleted',
    providerDeletionSupported,
    providerDeleted,
    providerDeletionNote,
    ...(job.r2_object_key
      ? { r2Deleted: r2Result.r2Deleted, r2CleanupQueued: r2Result.r2CleanupQueued }
      : {}),
  };
}

/**
 * Grants a 30-day retention grace period after paid entitlement expiration before purging jobs.
 */
export async function applyEntitlementLossGracePeriod(
  db: D1Database,
  userId: string,
  entitlementEndedAtMs: number,
  nowMs: number = Date.now()
): Promise<number> {
  await ensureQuotaAccount(db, userId, nowMs);
  const graceUntil = entitlementEndedAtMs + GRACE_PERIOD_MS;

  await db.batch([
    db
      .prepare(
        `UPDATE transcription_quota_account
         SET retention_grace_until = ?, version = version + 1, updated_at = ?
         WHERE user_id = ?`
      )
      .bind(graceUntil, nowMs, userId),
    db
      .prepare(
        `UPDATE transcription_job
         SET retention_expires_at = ?, updated_at = ?
         WHERE user_id = ?
           AND status = 'ready'
           AND (retention_expires_at IS NULL OR retention_expires_at < ?)`
      )
      .bind(graceUntil, nowMs, userId, graceUntil),
  ]);

  return graceUntil;
}

/**
 * Sweeps transcription jobs whose retention deadline has passed in bounded batches,
 * wiping stored transcript text, deleting R2 objects when bound (with outbox fallback),
 * and attempting provider-side deletion where supported.
 */
export async function purgeExpiredTranscriptionJobs(
  db: D1Database,
  providers?: Partial<Record<CloudTranscriptionProviderId, CloudTranscriptionProvider>>,
  nowMs: number = Date.now(),
  batchLimit: number = DEFAULT_PURGE_BATCH_LIMIT,
  r2Bucket?: R2BucketLike
): Promise<JobDeletionOutcome[]> {
  const effectiveLimit = Math.min(
    MAX_PURGE_BATCH_LIMIT,
    Math.max(1, Math.floor(Number.isFinite(batchLimit) ? batchLimit : DEFAULT_PURGE_BATCH_LIMIT))
  );
  const expiredRes = await db
    .prepare(
      `SELECT * FROM transcription_job
       WHERE status = 'ready'
         AND retention_expires_at IS NOT NULL
         AND retention_expires_at <= ?
       ORDER BY retention_expires_at ASC
       LIMIT ?`
    )
    .bind(nowMs, effectiveLimit)
    .all<TranscriptionJobRow>();

  const outcomes: JobDeletionOutcome[] = [];

  for (const job of expiredRes.results) {
    let providerDeletionSupported = false;
    let providerDeleted = false;
    let providerDeletionNote: string | null = null;
    let providerDeletedAt: number | null = null;

    if (job.provider && providers?.[job.provider]) {
      const result = await providers[job.provider]!.deleteExternalArtifact(job.external_job_id ?? '');
      providerDeletionSupported = result.supported;
      providerDeleted = result.deleted;
      providerDeletionNote = result.limitationNote ?? null;
      if (result.deleted) {
        providerDeletedAt = nowMs;
      }
    } else if (job.provider === 'elevenlabs-scribe') {
      providerDeletionNote =
        'ElevenLabs synchronous Speech-to-Text does not expose stored transcript deletion; audio is processed transiently.';
    }

    const r2Result = await deleteR2ObjectWithOutbox(
      db,
      r2Bucket,
      job.r2_object_key,
      nowMs
    );

    await db
      .prepare(
        `UPDATE transcription_job
         SET status = 'expired',
             full_transcript_json = NULL,
             provider_deleted_at = ?,
             provider_deletion_note = ?,
             deleted_at = ?,
             updated_at = ?
         WHERE id = ? AND status = 'ready'`
      )
      .bind(providerDeletedAt, providerDeletionNote, nowMs, nowMs, job.id)
      .run();

    outcomes.push({
      jobId: job.id,
      status: 'expired',
      providerDeletionSupported,
      providerDeleted,
      providerDeletionNote,
      ...(job.r2_object_key
        ? { r2Deleted: r2Result.r2Deleted, r2CleanupQueued: r2Result.r2CleanupQueued }
        : {}),
    });
  }

  return outcomes;
}

interface StaleUploadSessionRow {
  id: string;
  r2_key: string;
  r2_upload_id: string;
}

/**
 * Recovers stale completing upload leases back to uploading and expires
 * abandoned pending/uploading sessions past their 24h deadline.
 */
export async function expireStaleUploadSessions(
  db: D1Database,
  r2Bucket?: R2BucketLike,
  nowMs: number = Date.now(),
  batchLimit: number = DEFAULT_PURGE_BATCH_LIMIT
): Promise<{ expiredCount: number; recoveredLeases: number }> {
  const effectiveLimit = Math.min(
    MAX_PURGE_BATCH_LIMIT,
    Math.max(1, Math.floor(Number.isFinite(batchLimit) ? batchLimit : DEFAULT_PURGE_BATCH_LIMIT))
  );

  let recoveredLeases = 0;
  let expiredCount = 0;

  try {
    const staleLeaseRes = await db
      .prepare(
        `SELECT id FROM audio_upload_session
         WHERE status = 'completing'
           AND lease_expires_at IS NOT NULL
           AND lease_expires_at <= ?
         ORDER BY lease_expires_at ASC
         LIMIT ?`
      )
      .bind(nowMs, effectiveLimit)
      .all<{ id: string }>();

    for (const row of staleLeaseRes.results) {
      await db
        .prepare(
          `UPDATE audio_upload_session
           SET status = 'uploading',
               completion_lease_token = NULL,
               lease_expires_at = NULL,
               updated_at = ?
           WHERE id = ? AND status = 'completing' AND lease_expires_at <= ?`
        )
        .bind(nowMs, row.id, nowMs)
        .run();
      recoveredLeases++;
    }

    const expiredRes = await db
      .prepare(
        `SELECT id, r2_key, r2_upload_id FROM audio_upload_session
         WHERE status IN ('pending', 'uploading')
           AND expires_at <= ?
         ORDER BY expires_at ASC
         LIMIT ?`
      )
      .bind(nowMs, effectiveLimit)
      .all<StaleUploadSessionRow>();

    for (const session of expiredRes.results) {
      if (r2Bucket) {
        try {
          await r2Bucket.resumeMultipartUpload(session.r2_key, session.r2_upload_id).abort();
        } catch {
          await enqueueR2Cleanup(db, {
            r2Key: session.r2_key,
            r2UploadId: session.r2_upload_id,
            action: 'abort_multipart',
            lastErrorCode: 'R2_ABORT_FAILED',
            nowMs,
          });
        }
      }

      await db
        .prepare(
          `UPDATE audio_upload_session
           SET status = 'expired',
               completion_lease_token = NULL,
               lease_expires_at = NULL,
               updated_at = ?
           WHERE id = ? AND status IN ('pending', 'uploading')`
        )
        .bind(nowMs, session.id)
        .run();
      expiredCount++;
    }
  } catch {
    // Migration 0006 upload tables may not exist yet in 0005-only environments.
    return { expiredCount: 0, recoveredLeases: 0 };
  }

  return { expiredCount, recoveredLeases };
}

interface CleanupOutboxRow {
  id: string;
  r2_key: string;
  r2_upload_id: string | null;
  action: 'delete_object' | 'abort_multipart';
  attempt_count: number;
}

/**
 * Drains due R2 cleanup outbox items with exponential backoff retries.
 */
export async function processCleanupOutbox(
  db: D1Database,
  r2Bucket?: R2BucketLike,
  nowMs: number = Date.now(),
  batchLimit: number = DEFAULT_PURGE_BATCH_LIMIT
): Promise<{ processed: number; completed: number; rescheduled: number; failed: number }> {
  if (!r2Bucket) {
    return { processed: 0, completed: 0, rescheduled: 0, failed: 0 };
  }

  const effectiveLimit = Math.min(
    MAX_PURGE_BATCH_LIMIT,
    Math.max(1, Math.floor(Number.isFinite(batchLimit) ? batchLimit : DEFAULT_PURGE_BATCH_LIMIT))
  );

  let rows: CleanupOutboxRow[];
  try {
    const res = await db
      .prepare(
        `SELECT id, r2_key, r2_upload_id, action, attempt_count
         FROM audio_cleanup_outbox
         WHERE status = 'pending' AND next_retry_at <= ?
         ORDER BY next_retry_at ASC
         LIMIT ?`
      )
      .bind(nowMs, effectiveLimit)
      .all<CleanupOutboxRow>();
    rows = res.results;
  } catch {
    return { processed: 0, completed: 0, rescheduled: 0, failed: 0 };
  }

  let completed = 0;
  let rescheduled = 0;
  let failed = 0;

  for (const item of rows) {
    try {
      if (item.action === 'delete_object') {
        await r2Bucket.delete(item.r2_key);
      } else if (item.action === 'abort_multipart' && item.r2_upload_id) {
        await r2Bucket.resumeMultipartUpload(item.r2_key, item.r2_upload_id).abort();
      }
      await db
        .prepare(
          `UPDATE audio_cleanup_outbox
           SET status = 'completed',
               attempt_count = attempt_count + 1,
               last_error_code = NULL,
               updated_at = ?
           WHERE id = ?`
        )
        .bind(nowMs, item.id)
        .run();
      completed++;
    } catch {
      const nextAttempt = item.attempt_count + 1;
      if (nextAttempt >= MAX_CLEANUP_OUTBOX_ATTEMPTS) {
        await db
          .prepare(
            `UPDATE audio_cleanup_outbox
             SET status = 'failed',
                 attempt_count = ?,
                 last_error_code = 'R2_CLEANUP_MAX_RETRIES',
                 updated_at = ?
             WHERE id = ?`
          )
          .bind(nextAttempt, nowMs, item.id)
          .run();
        failed++;
      } else {
        const delayMs = Math.min(24 * 60 * 60 * 1000, 60_000 * Math.pow(2, nextAttempt));
        await db
          .prepare(
            `UPDATE audio_cleanup_outbox
             SET attempt_count = ?,
                 next_retry_at = ?,
                 last_error_code = 'R2_CLEANUP_RETRY',
                 updated_at = ?
             WHERE id = ?`
          )
          .bind(nextAttempt, nowMs + delayMs, nowMs, item.id)
          .run();
        rescheduled++;
      }
    }
  }

  return {
    processed: rows.length,
    completed,
    rescheduled,
    failed,
  };
}
