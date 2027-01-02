import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createInterleavingD1Adapter } from '../cloud-model/test-db-helper.ts';
import type { D1Database } from '../../worker/env.ts';
import { resolveEffectiveEntitlement } from '../../worker/entitlement.ts';
import {
  ensureQuotaAccount,
  grantPaidCredits,
  refundJobQuotaAtomically,
  reserveJobQuotaAtomically,
  settleJobQuotaAtomically,
  TranscriptionQuotaError,
  transitionJobStatus,
  getQuotaSummary,
} from '../../worker/transcription/quota-ledger.ts';
import { createDisabledPaymentBoundary, PaymentNotActivatedError } from '../../worker/transcription/payment-boundary.ts';

function createMigratedDbWith0005(): { sqlite: DatabaseSync; db: D1Database } {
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
    .run(id, 'Test User', email, now, now);
}

test('migration 0005 runs cleanly after 0001-0004 and enforces concurrent quota reservation without overspend', async () => {
  const { sqlite, db } = createMigratedDbWith0005();
  try {
    seedUser(sqlite, 'u_race', 'race@example.com');
    const nowMs = Date.UTC(2026, 11, 28, 1, 0, 0);
    await grantPaidCredits(db, {
      userId: 'u_race',
      planTier: 'coba',
      addSeconds: 120,
      idempotencyKey: 'grant_u_race_1',
      nowMs,
    });

    // Two concurrent reservations of 80s each against 120s available: only ONE may succeed.
    const results = await Promise.allSettled([
      reserveJobQuotaAtomically(db, {
        userId: 'u_race',
        idempotencyKey: 'idem_race_a',
        requestHash: 'hash_a',
        fileSha256: 'sha_a',
        mode: 'paid',
        mimeType: 'audio/wav',
        sizeBytes: 1000,
        probedDurationSeconds: 80,
        nowMs,
      }),
      reserveJobQuotaAtomically(db, {
        userId: 'u_race',
        idempotencyKey: 'idem_race_b',
        requestHash: 'hash_b',
        fileSha256: 'sha_b',
        mode: 'paid',
        mimeType: 'audio/wav',
        sizeBytes: 1000,
        probedDurationSeconds: 80,
        nowMs,
      }),
    ]);

    const fulfilled = results.filter(r => r.status === 'fulfilled');
    const rejected = results.filter(r => r.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.ok(rejected[0].reason instanceof TranscriptionQuotaError);
    assert.equal(rejected[0].reason.code, 'INSUFFICIENT_QUOTA');

    const summary = await getQuotaSummary(db, 'u_race', nowMs);
    assert.equal(summary.availableSeconds, 120);
    assert.equal(summary.reservedSeconds, 80);
    assert.equal(summary.remainingSpendableSeconds, 40);
    assert.equal(summary.activePaidJobs, 1);
  } finally {
    sqlite.close();
  }
});

test('idempotency replay, conflict (409), duplicate file hash deduplication, settle actual duration, and idempotent guards', async () => {
  const { sqlite, db } = createMigratedDbWith0005();
  try {
    seedUser(sqlite, 'u_idem', 'idem@example.com');
    const nowMs = Date.UTC(2026, 11, 28, 2, 0, 0);
    await grantPaidCredits(db, {
      userId: 'u_idem',
      planTier: 'plus',
      addSeconds: 600,
      idempotencyKey: 'grant_u_idem',
      nowMs,
    });

    const first = await reserveJobQuotaAtomically(db, {
      userId: 'u_idem',
      idempotencyKey: 'idem_1',
      requestHash: 'req_hash_1',
      fileSha256: 'file_sha_1',
      mode: 'paid',
      mimeType: 'audio/mpeg',
      sizeBytes: 5000,
      probedDurationSeconds: 100,
      nowMs,
    });
    assert.equal(first.idempotentReplay, false);
    assert.equal(first.deduplicatedByHash, false);

    // Same idempotency key + same hash -> replay, zero extra charge
    const replay = await reserveJobQuotaAtomically(db, {
      userId: 'u_idem',
      idempotencyKey: 'idem_1',
      requestHash: 'req_hash_1',
      fileSha256: 'file_sha_1',
      mode: 'paid',
      mimeType: 'audio/mpeg',
      sizeBytes: 5000,
      probedDurationSeconds: 100,
      nowMs,
    });
    assert.equal(replay.idempotentReplay, true);
    assert.equal(replay.job.id, first.job.id);

    // Same idempotency key + different hash -> 409 IDEMPOTENCY_CONFLICT
    await assert.rejects(
      () =>
        reserveJobQuotaAtomically(db, {
          userId: 'u_idem',
          idempotencyKey: 'idem_1',
          requestHash: 'req_hash_DIFFERENT',
          fileSha256: 'file_sha_other',
          mode: 'paid',
          mimeType: 'audio/mpeg',
          sizeBytes: 5000,
          probedDurationSeconds: 100,
          nowMs,
        }),
      (err: unknown) => err instanceof TranscriptionQuotaError && err.code === 'IDEMPOTENCY_CONFLICT'
    );

    // Different idempotency key + same file hash -> deduplicated without double reserve
    const dup = await reserveJobQuotaAtomically(db, {
      userId: 'u_idem',
      idempotencyKey: 'idem_2',
      requestHash: 'req_hash_2',
      fileSha256: 'file_sha_1',
      mode: 'paid',
      mimeType: 'audio/mpeg',
      sizeBytes: 5000,
      probedDurationSeconds: 100,
      nowMs,
    });
    assert.equal(dup.deduplicatedByHash, true);
    assert.equal(dup.job.id, first.job.id);

    // Transition queued -> transcribing -> settle against actual 65s duration (reserving 100s)
    await transitionJobStatus(db, first.job.id, 'u_idem', 'transcribing', nowMs);
    const settled1 = await settleJobQuotaAtomically(db, {
      jobId: first.job.id,
      userId: 'u_idem',
      actualDurationSeconds: 65,
      provider: 'elevenlabs-scribe',
      fallbackUsed: false,
      externalJobId: null,
      transcriptJson: JSON.stringify({ provider: 'elevenlabs-scribe', language: 'id', durationSeconds: 65, segments: [] }),
      nowMs,
    });
    assert.equal(settled1.alreadySettled, false);

    // Calling settle again must be strictly idempotent (no double charge)
    const settled2 = await settleJobQuotaAtomically(db, {
      jobId: first.job.id,
      userId: 'u_idem',
      actualDurationSeconds: 65,
      provider: 'elevenlabs-scribe',
      fallbackUsed: false,
      externalJobId: null,
      transcriptJson: '{}',
      nowMs,
    });
    assert.equal(settled2.alreadySettled, true);

    const summary = await getQuotaSummary(db, 'u_idem', nowMs);
    assert.equal(summary.availableSeconds, 535); // 600 - 65
    assert.equal(summary.reservedSeconds, 0);
    assert.equal(summary.lifetimeUsedSeconds, 65);
    assert.equal(summary.activePaidJobs, 0);
  } finally {
    sqlite.close();
  }
});

test('provider failure refunds paid reservation and restores preview eligibility idempotently', async () => {
  const { sqlite, db } = createMigratedDbWith0005();
  try {
    seedUser(sqlite, 'u_ref', 'ref@example.com');
    const nowMs = Date.UTC(2026, 11, 28, 3, 0, 0);

    // 1. Failed preview restores preview_used_count to 0 and refunds preview daily budget
    const prev = await reserveJobQuotaAtomically(db, {
      userId: 'u_ref',
      idempotencyKey: 'prev_fail_1',
      requestHash: 'ph_1',
      fileSha256: 'ps_1',
      mode: 'preview',
      mimeType: 'audio/wav',
      sizeBytes: 1000,
      probedDurationSeconds: 180,
      nowMs,
    });
    assert.equal((await getQuotaSummary(db, 'u_ref', nowMs)).previewUsed, true);

    const refPrev1 = await refundJobQuotaAtomically(db, {
      jobId: prev.job.id,
      userId: 'u_ref',
      errorCode: 'PROVIDER_TIMEOUT',
      nowMs,
    });
    assert.equal(refPrev1.alreadyRefunded, false);

    // Second refund is strictly idempotent
    const refPrev2 = await refundJobQuotaAtomically(db, {
      jobId: prev.job.id,
      userId: 'u_ref',
      errorCode: 'PROVIDER_TIMEOUT',
      nowMs,
    });
    assert.equal(refPrev2.alreadyRefunded, true);

    assert.equal((await getQuotaSummary(db, 'u_ref', nowMs)).previewUsed, false);
    const budgetRow = sqlite.prepare('SELECT spent_units FROM preview_budget_daily').get() as { spent_units: number };
    assert.equal(budgetRow.spent_units, 0);

    // 2. Failed paid job releases reserved_seconds
    await grantPaidCredits(db, {
      userId: 'u_ref',
      planTier: 'coba',
      addSeconds: 200,
      idempotencyKey: 'grant_ref',
      nowMs,
    });
    const paid = await reserveJobQuotaAtomically(db, {
      userId: 'u_ref',
      idempotencyKey: 'paid_fail_1',
      requestHash: 'pah_1',
      fileSha256: 'pas_1',
      mode: 'paid',
      mimeType: 'audio/wav',
      sizeBytes: 1000,
      probedDurationSeconds: 90,
      nowMs,
    });
    assert.equal((await getQuotaSummary(db, 'u_ref', nowMs)).reservedSeconds, 90);

    await refundJobQuotaAtomically(db, {
      jobId: paid.job.id,
      userId: 'u_ref',
      errorCode: 'PROVIDER_UNAVAILABLE',
      nowMs,
    });
    const afterRefund = await getQuotaSummary(db, 'u_ref', nowMs);
    assert.equal(afterRefund.availableSeconds, 200);
    assert.equal(afterRefund.reservedSeconds, 0);
    assert.equal(afterRefund.activePaidJobs, 0);
  } finally {
    sqlite.close();
  }
});

test('malformed entitlement rows fail closed and payment boundary stays disabled', async () => {
  const res = resolveEffectiveEntitlement({
    userId: 'u_x',
    plan: 'pro',
    status: 'active',
    source: 'unknown_source',
    startsAt: 'invalid-date',
  });
  assert.equal(res.plan, 'free');
  assert.equal(res.status, 'none');

  const payment = createDisabledPaymentBoundary();
  assert.equal(payment.enabled, false);
  await assert.rejects(
    () => payment.createCheckout({ userId: 'u_x', planTier: 'coba', idempotencyKey: 'chk_1' }),
    (err: unknown) => err instanceof PaymentNotActivatedError && err.httpStatus === 503
  );
});
