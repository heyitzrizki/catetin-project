import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createInterleavingD1Adapter } from '../cloud-model/test-db-helper.ts';
import type { D1Database } from '../../worker/env.ts';
import {
  FUNNEL_EVENT_NAMES,
  parseFunnelEventPayload,
  recordFunnelEvent,
} from '../../worker/transcription/analytics.ts';
import {
  applyEntitlementLossGracePeriod,
  deleteTranscriptionJob,
  GRACE_PERIOD_MS,
  purgeExpiredTranscriptionJobs,
} from '../../worker/transcription/deletion-service.ts';
import {
  assertPaymentMethodAllowedForTier,
  createDisabledPaymentBoundary,
  PaymentMethodNotAllowedError,
  PaymentNotActivatedError,
} from '../../worker/transcription/payment-boundary.ts';
import {
  DEFAULT_RETENTION_MS,
  grantPaidCredits,
  PRO_RETENTION_MS,
  reserveJobQuotaAtomically,
  settleJobQuotaAtomically,
} from '../../worker/transcription/quota-ledger.ts';

function createDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  for (const file of [
    '0001_better_auth.sql',
    '0002_account_usage.sql',
    '0003_account_entitlement.sql',
    '0004_cloud_workspace_data_model.sql',
    '0005_cloud_transcription_and_quota.sql',
    '0006_billing_entitlement_and_r2_upload.sql',
  ]) {
    sqlite.exec(fs.readFileSync(path.resolve(process.cwd(), 'migrations', file), 'utf8'));
  }
  const db = createInterleavingD1Adapter(sqlite) as unknown as D1Database;
  return { sqlite, db };
}

function seedUser(sqlite: DatabaseSync, id: string, email: string) {
  const now = new Date().toISOString();
  sqlite
    .prepare('INSERT INTO "user" ("id", "name", "email", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, ?)')
    .run(id, 'User', email, now, now);
}

test('analytics accepts exact 10 funnel events, rejects private fields, and hashes user IDs', async () => {
  const { sqlite, db } = createDb();
  try {
    const email = 'private.user@example.com';
    const userId = 'u_secret_id_123';
    const nowMs = Date.UTC(2026, 11, 28, 6, 0, 0);

    for (const eventName of FUNNEL_EVENT_NAMES) {
      const parsed = parseFunnelEventPayload({ eventName, planTier: 'coba', provider: 'assemblyai-universal-2' });
      await recordFunnelEvent(db, { userId, ...parsed, nowMs });
    }

    const rows = sqlite.prepare('SELECT * FROM funnel_analytics_event').all() as any[];
    assert.equal(rows.length, 10);
    const dumped = JSON.stringify(rows);
    assert.equal(dumped.includes(userId), false, 'Raw userId must not be stored in analytics');
    assert.equal(dumped.includes(email), false, 'Email must not be stored in analytics');

    // Reject content/PII keys strictly
    for (const bad of [
      { eventName: 'preview_started', filename: 'rahasia.mp3' },
      { eventName: 'preview_completed', transcriptText: 'isi transkrip' },
      { eventName: 'transcript_exported', title: 'Judul wawancara' },
      { eventName: 'unlock_clicked', speaker: 'Pak Budi' },
      { eventName: 'checkout_started', query: 'kata kunci' },
      { eventName: 'not_a_real_event' },
    ]) {
      assert.throws(() => parseFunnelEventPayload(bad));
    }
  } finally {
    sqlite.close();
  }
});

test('job deletion wipes transcript, calls AssemblyAI DELETE, records honest ElevenLabs note, and honors 30-day retention & grace period', async () => {
  const { sqlite, db } = createDb();
  try {
    seedUser(sqlite, 'u_del', 'del@example.com');
    const nowMs = Date.UTC(2026, 11, 28, 6, 0, 0);
    const aaiDeletedIds: string[] = [];

    const providers = {
      'assemblyai-universal-2': {
        id: 'assemblyai-universal-2' as const,
        transcribe: async () => {
          throw new Error('unused');
        },
        deleteExternalArtifact: async (extId: string) => {
          aaiDeletedIds.push(extId);
          return { supported: true, deleted: true };
        },
      },
      'elevenlabs-scribe': {
        id: 'elevenlabs-scribe' as const,
        transcribe: async () => {
          throw new Error('unused');
        },
        deleteExternalArtifact: async () => ({
          supported: false,
          deleted: false,
          limitationNote: 'ElevenLabs synchronous endpoint is transient only.',
        }),
      },
    };

    await grantPaidCredits(db, { userId: 'u_del', planTier: 'plus', addSeconds: 1000, idempotencyKey: 'g_del', nowMs });

    // 1. AssemblyAI job deletion
    const j1 = await reserveJobQuotaAtomically(db, {
      userId: 'u_del',
      idempotencyKey: 'j1',
      requestHash: 'h1',
      fileSha256: 's1',
      mode: 'paid',
      mimeType: 'audio/wav',
      sizeBytes: 1000,
      probedDurationSeconds: 60,
      nowMs,
    });
    await settleJobQuotaAtomically(db, {
      jobId: j1.job.id,
      userId: 'u_del',
      actualDurationSeconds: 60,
      provider: 'assemblyai-universal-2',
      fallbackUsed: false,
      externalJobId: 'aai_ext_99',
      transcriptJson: JSON.stringify({ provider: 'assemblyai-universal-2', language: 'id', durationSeconds: 60, segments: [{ speaker: 'Pembicara 1', startSeconds: 0, endSeconds: 10, text: 'RAHASIA_HAPUS' }] }),
      nowMs,
    });

    const delOutcome1 = await deleteTranscriptionJob(db, { jobId: j1.job.id, userId: 'u_del', providers, nowMs });
    assert.equal(delOutcome1.status, 'deleted');
    assert.equal(delOutcome1.providerDeletionSupported, true);
    assert.equal(delOutcome1.providerDeleted, true);
    assert.deepEqual(aaiDeletedIds, ['aai_ext_99']);

    const row1 = sqlite.prepare('SELECT status, full_transcript_json FROM transcription_job WHERE id = ?').get(j1.job.id) as any;
    assert.equal(row1.status, 'deleted');
    assert.equal(row1.full_transcript_json, null);

    // 2. ElevenLabs job deletion honestly reports limitation
    const j2 = await reserveJobQuotaAtomically(db, {
      userId: 'u_del',
      idempotencyKey: 'j2',
      requestHash: 'h2',
      fileSha256: 's2',
      mode: 'paid',
      mimeType: 'audio/wav',
      sizeBytes: 1000,
      probedDurationSeconds: 60,
      nowMs,
    });
    await settleJobQuotaAtomically(db, {
      jobId: j2.job.id,
      userId: 'u_del',
      actualDurationSeconds: 60,
      provider: 'elevenlabs-scribe',
      fallbackUsed: false,
      externalJobId: null,
      transcriptJson: JSON.stringify({ provider: 'elevenlabs-scribe', language: 'id', durationSeconds: 60, segments: [{ speaker: 'Pembicara 1', startSeconds: 0, endSeconds: 10, text: 'RAHASIA_SCRIBE' }] }),
      nowMs,
    });

    const delOutcome2 = await deleteTranscriptionJob(db, { jobId: j2.job.id, userId: 'u_del', providers, nowMs });
    assert.equal(delOutcome2.providerDeletionSupported, false);
    assert.equal(delOutcome2.providerDeleted, false);
    assert.ok(delOutcome2.providerDeletionNote?.includes('transient'));

    // 3. Default 30-day retention + 30-day grace period on entitlement loss + sweep
    const j3 = await reserveJobQuotaAtomically(db, {
      userId: 'u_del',
      idempotencyKey: 'j3',
      requestHash: 'h3',
      fileSha256: 's3',
      mode: 'paid',
      mimeType: 'audio/wav',
      sizeBytes: 1000,
      probedDurationSeconds: 60,
      nowMs,
    });
    const settled3 = await settleJobQuotaAtomically(db, {
      jobId: j3.job.id,
      userId: 'u_del',
      actualDurationSeconds: 60,
      provider: 'elevenlabs-scribe',
      fallbackUsed: false,
      externalJobId: null,
      transcriptJson: JSON.stringify({ provider: 'elevenlabs-scribe', language: 'id', durationSeconds: 60, segments: [] }),
      nowMs,
    });
    assert.equal(settled3.job.retention_expires_at, nowMs + DEFAULT_RETENTION_MS);

    const endedAt = nowMs + 10 * 24 * 60 * 60 * 1000;
    const graceUntil = await applyEntitlementLossGracePeriod(db, 'u_del', endedAt, endedAt);
    assert.equal(graceUntil, endedAt + GRACE_PERIOD_MS);

    // Before grace ends -> NOT purged
    const earlySweep = await purgeExpiredTranscriptionJobs(db, providers, graceUntil - 1000);
    assert.equal(earlySweep.length, 0);

    // After grace ends -> purged
    const lateSweep = await purgeExpiredTranscriptionJobs(db, providers, graceUntil + 1000);
    assert.equal(lateSweep.length, 1);
    assert.equal(lateSweep[0].jobId, j3.job.id);
    assert.equal(lateSweep[0].status, 'expired');

    const row3 = sqlite.prepare('SELECT status, full_transcript_json FROM transcription_job WHERE id = ?').get(j3.job.id) as any;
    assert.equal(row3.status, 'expired');
    assert.equal(row3.full_transcript_json, null);
  } finally {
    sqlite.close();
  }
});

test('pro tier jobs settle with 90-day retention and purgeExpiredTranscriptionJobs enforces bounded oldest-first batches', async () => {
  const { sqlite, db } = createDb();
  try {
    seedUser(sqlite, 'u_pro_ret', 'proret@example.com');
    const nowMs = Date.UTC(2026, 11, 28, 6, 0, 0);
    await grantPaidCredits(db, { userId: 'u_pro_ret', planTier: 'pro', addSeconds: 5000, idempotencyKey: 'g_pro_ret', nowMs });

    const jobIds: string[] = [];
    for (let i = 0; i < 5; i++) {
      const createdAt = nowMs + i * 1000;
      const res = await reserveJobQuotaAtomically(db, {
        userId: 'u_pro_ret',
        idempotencyKey: `pro_j_${i}`,
        requestHash: `pro_h_${i}`,
        fileSha256: `pro_s_${i}`,
        mode: 'paid',
        mimeType: 'audio/wav',
        sizeBytes: 1000,
        probedDurationSeconds: 60,
        nowMs: createdAt,
      });
      const settled = await settleJobQuotaAtomically(db, {
        jobId: res.job.id,
        userId: 'u_pro_ret',
        actualDurationSeconds: 60,
        provider: 'elevenlabs-scribe',
        fallbackUsed: false,
        externalJobId: null,
        transcriptJson: JSON.stringify({ provider: 'elevenlabs-scribe', language: 'id', durationSeconds: 60, segments: [] }),
        nowMs: createdAt,
      });
      assert.equal(settled.job.retention_expires_at, createdAt + PRO_RETENTION_MS);
      jobIds.push(res.job.id);
    }

    const sweepAt = nowMs + PRO_RETENTION_MS + 10_000;
    const batch1 = await purgeExpiredTranscriptionJobs(db, undefined, sweepAt, 2);
    assert.deepEqual(batch1.map((o) => o.jobId), jobIds.slice(0, 2));

    const batch2 = await purgeExpiredTranscriptionJobs(db, undefined, sweepAt, 2);
    assert.deepEqual(batch2.map((o) => o.jobId), jobIds.slice(2, 4));

    const batch3 = await purgeExpiredTranscriptionJobs(db, undefined, sweepAt, 2);
    assert.deepEqual(batch3.map((o) => o.jobId), jobIds.slice(4, 5));

    const batch4 = await purgeExpiredTranscriptionJobs(db, undefined, sweepAt, 2);
    assert.equal(batch4.length, 0);
  } finally {
    sqlite.close();
  }
});

test('payment boundary blocks flat-fee Virtual Account on Coba Rp10.000 while keeping payments disabled', async () => {
  assert.throws(
    () => assertPaymentMethodAllowedForTier('coba', 'virtual_account'),
    (err: unknown) => err instanceof PaymentMethodNotAllowedError && err.httpStatus === 400
  );
  assert.doesNotThrow(() => assertPaymentMethodAllowedForTier('coba', 'qris'));
  assert.doesNotThrow(() => assertPaymentMethodAllowedForTier('coba', 'ewallet'));
  assert.doesNotThrow(() => assertPaymentMethodAllowedForTier('plus', 'virtual_account'));
  assert.doesNotThrow(() => assertPaymentMethodAllowedForTier('pro', 'virtual_account'));

  const boundary = createDisabledPaymentBoundary();
  assert.equal(boundary.enabled, false);
  await assert.rejects(
    () => boundary.createCheckout({ userId: 'u_pay', planTier: 'coba', idempotencyKey: 'k1', paymentMethod: 'virtual_account' }),
    (err: unknown) => err instanceof PaymentMethodNotAllowedError && err.httpStatus === 400
  );
  await assert.rejects(
    () => boundary.createCheckout({ userId: 'u_pay', planTier: 'coba', idempotencyKey: 'k2', paymentMethod: 'qris' }),
    (err: unknown) => err instanceof PaymentNotActivatedError && err.httpStatus === 503
  );
  await assert.rejects(
    () => boundary.createCheckout({ userId: 'u_pay', planTier: 'pro', idempotencyKey: 'k3', paymentMethod: 'virtual_account' }),
    (err: unknown) => err instanceof PaymentNotActivatedError && err.httpStatus === 503
  );
});
