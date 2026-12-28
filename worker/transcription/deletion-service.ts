import type { D1Database } from '../env.ts';
import type { CloudTranscriptionProviderId } from '../../src/lib/cloud-transcript.ts';
import { CLOUD_PRIVACY_POLICY } from '../../src/config/pricing-config.ts';
import type { CloudTranscriptionProvider } from './types.ts';
import {
  ensureQuotaAccount,
  TranscriptionQuotaError,
  type TranscriptionJobRow,
} from './quota-ledger.ts';

export const GRACE_PERIOD_MS = CLOUD_PRIVACY_POLICY.paidGracePeriodDays * 24 * 60 * 60 * 1000;

export interface JobDeletionOutcome {
  jobId: string;
  status: 'deleted' | 'expired';
  providerDeletionSupported: boolean;
  providerDeleted: boolean;
  providerDeletionNote: string | null;
}

export async function deleteTranscriptionJob(
  db: D1Database,
  input: {
    jobId: string;
    userId: string;
    providers?: Partial<Record<CloudTranscriptionProviderId, CloudTranscriptionProvider>>;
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

export const DEFAULT_PURGE_BATCH_LIMIT = 50;
export const MAX_PURGE_BATCH_LIMIT = 200;

/**
 * Sweeps transcription jobs whose retention deadline has passed in bounded batches,
 * wiping stored transcript text and attempting provider-side deletion where supported.
 */
export async function purgeExpiredTranscriptionJobs(
  db: D1Database,
  providers?: Partial<Record<CloudTranscriptionProviderId, CloudTranscriptionProvider>>,
  nowMs: number = Date.now(),
  batchLimit: number = DEFAULT_PURGE_BATCH_LIMIT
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
    });
  }

  return outcomes;
}
