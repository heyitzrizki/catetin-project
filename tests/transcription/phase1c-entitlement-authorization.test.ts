import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createInterleavingD1Adapter } from '../cloud-model/test-db-helper.ts';
import type { D1Database, Env, R2BucketLike } from '../../worker/env.ts';
import {
  COBA_ENTITLEMENT_DURATION_MS,
  SUBSCRIPTION_ENTITLEMENT_DURATION_MS,
} from '../../worker/entitlement.ts';
import {
  computeMidtransSignatureHex,
  handleBillingRequest,
} from '../../worker/billing/midtrans-billing.ts';
import { handleUploadRequest } from '../../worker/storage/r2-upload-api.ts';
import {
  DEFAULT_RETENTION_MS,
  getQuotaSummary,
  grantPaidCredits,
  PRO_RETENTION_MS,
  reserveJobQuotaAtomically,
  settleJobQuotaAtomically,
} from '../../worker/transcription/quota-ledger.ts';
import { handleTranscriptionRequest } from '../../worker/transcription/transcription-api.ts';
import type { CloudTranscriptionProvider } from '../../worker/transcription/types.ts';

const TEST_SECRET = 'test-secret-at-least-32-chars-long-1234567890';
const MIDTRANS_SERVER_KEY = 'SB-Mid-server-TESTKEY123';
const APP_ORIGIN = 'http://localhost:3000';

function createWavBytes(durationSeconds: number, sampleRate = 8000): Uint8Array {
  const blockAlign = 2;
  const byteRate = sampleRate * blockAlign;
  const dataSize = Math.round(durationSeconds * sampleRate) * blockAlign;
  const out = new Uint8Array(44 + dataSize);
  const view = new DataView(out.buffer);
  const ascii = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, dataSize, true);
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

async function signCookieValue(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
  const b64 = btoa(String.fromCharCode(...new Uint8Array(sig)));
  return encodeURIComponent(`${value}.${b64}`);
}

function createMockR2(): R2BucketLike {
  return {
    async createMultipartUpload(key) {
      return { key, uploadId: 'u1', async complete() { return { key }; }, async abort() {} };
    },
    resumeMultipartUpload(key, uploadId) {
      return { key, uploadId, async complete() { return { key }; }, async abort() {} };
    },
    async head() {
      return null;
    },
    async get() {
      return null;
    },
    async delete() {},
  };
}

function setupEnv() {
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
  const env: Env = {
    ASSETS: { fetch: async () => new Response('ok') },
    DB: db,
    AUDIO_BUCKET: createMockR2(),
    BETTER_AUTH_SECRET: TEST_SECRET,
    GOOGLE_CLIENT_ID: 'g',
    GOOGLE_CLIENT_SECRET: 's',
    APP_ORIGIN,
    CLOUD_TRANSCRIPTION_ENABLED: 'true',
    PAYMENT_ENABLED: 'true',
    MIDTRANS_SERVER_KEY,
    R2_ACCOUNT_ID: 'acc',
    R2_BUCKET_NAME: 'bucket',
    R2_ACCESS_KEY_ID: 'ak',
    R2_SECRET_ACCESS_KEY: 'sk',
  };
  return { sqlite, db, env };
}

async function createSession(sqlite: DatabaseSync, userId: string, email: string) {
  const now = new Date().toISOString();
  sqlite
    .prepare('INSERT INTO "user" ("id", "name", "email", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, ?)')
    .run(userId, 'User', email, now, now);
  const token = `tok_${userId}_${Math.random().toString(36).slice(2)}`;
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  sqlite
    .prepare('INSERT INTO "session" ("id", "expiresAt", "token", "createdAt", "updatedAt", "userId") VALUES (?, ?, ?, ?, ?, ?)')
    .run(`sess_${userId}`, expiresAt, token, now, now, userId);
  const signed = await signCookieValue(token, TEST_SECRET);
  return `better-auth.session_token=${signed}`;
}

function makeProviders(durationSeconds = 2, onCall?: () => void): Record<'elevenlabs-scribe' | 'assemblyai-universal-2', CloudTranscriptionProvider> {
  const make = (id: 'elevenlabs-scribe' | 'assemblyai-universal-2'): CloudTranscriptionProvider => ({
    id,
    transcribe: async () => {
      onCall?.();
      return {
        transcript: {
          provider: id,
          language: 'id',
          durationSeconds,
          segments: [
            { speaker: 'Pembicara 1', startSeconds: 1, endSeconds: 10, text: 'Menit satu terbaca.' },
            { speaker: 'Pembicara 2', startSeconds: 70, endSeconds: 90, text: 'SECRET_MINUTE_TWO_ENTITLEMENT' },
          ],
        },
        externalJobId: `ext_${id}`,
        metrics: { provider: id, latencyMs: 5, durationSeconds, estimatedCostUsd: 0.005 },
      };
    },
    deleteExternalArtifact: async () => ({ supported: true, deleted: true }),
  });
  return {
    'elevenlabs-scribe': make('elevenlabs-scribe'),
    'assemblyai-universal-2': make('assemblyai-universal-2'),
  };
}

test('expired and missing entitlement fail closed with 403 ENTITLEMENT_REQUIRED despite leftover balance', async () => {
  const { sqlite, db, env } = setupEnv();
  try {
    const cookie = await createSession(sqlite, 'u_exp', 'exp@example.com');
    const nowMs = Date.UTC(2026, 11, 29, 4, 0, 0);
    let providerCalls = 0;
    const providers = makeProviders(2, () => {
      providerCalls += 1;
    });

    // 1. Seed quota account balance WITHOUT an account_entitlement row -> fail closed
    sqlite
      .prepare(
        `INSERT INTO transcription_quota_account (
          user_id, plan_tier, available_seconds, reserved_seconds, lifetime_used_seconds,
          preview_used_count, active_preview_jobs, active_paid_jobs, is_suspended,
          suspension_reason, retention_grace_until, version, created_at, updated_at
        ) VALUES ('u_exp', 'pro', 6000, 0, 0, 0, 0, 0, 0, NULL, NULL, 1, ?, ?)`
      )
      .run(nowMs, nowMs);

    const missingQuota = await getQuotaSummary(db, 'u_exp', nowMs);
    assert.equal(missingQuota.planTier, 'free');
    assert.equal(missingQuota.remainingSpendableSeconds, 0);

    const missingPaidRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'paid',
          mimeType: 'audio/wav',
          audioBase64: toBase64(createWavBytes(2)),
          idempotencyKey: 'idem_missing_ent',
        }),
      }),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(missingPaidRes.status, 403);
    assert.equal(((await missingPaidRes.json()) as any).error, 'ENTITLEMENT_REQUIRED');
    assert.equal(providerCalls, 0);

    const missingUploadRes = await handleUploadRequest(
      new Request(`${APP_ORIGIN}/api/uploads/initiate`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mimeType: 'audio/mpeg',
          sizeBytes: 1024 * 1024,
          durationSeconds: 120,
          fingerprintVersion: 'v1',
          fingerprintValue: 'a'.repeat(64),
          mode: 'paid',
        }),
      }),
      env,
      { now: () => nowMs }
    );
    assert.equal(missingUploadRes.status, 403);
    assert.equal(((await missingUploadRes.json()) as any).error, 'ENTITLEMENT_REQUIRED');

    // 2. Create preview, then grant active Pro entitlement, then let it expire
    const prevRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'preview',
          mimeType: 'audio/wav',
          audioBase64: toBase64(createWavBytes(2)),
          idempotencyKey: 'idem_prev_exp',
        }),
      }),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(prevRes.status, 201);
    const previewJobId = ((await prevRes.json()) as any).job.id as string;

    await grantPaidCredits(db, {
      userId: 'u_exp',
      planTier: 'pro',
      addSeconds: 6000,
      idempotencyKey: 'grant_exp_pro',
      source: 'midtrans',
      endsAtMs: nowMs + 1000,
      nowMs,
    });

    const afterExpiryMs = nowMs + 5000;
    const expQuota = await getQuotaSummary(db, 'u_exp', afterExpiryMs);
    assert.equal(expQuota.planTier, 'free');
    assert.equal(expQuota.entitlementStatus, 'expired');
    assert.equal(expQuota.remainingSpendableSeconds, 0);

    providerCalls = 0;
    const expPaidRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'paid',
          mimeType: 'audio/wav',
          audioBase64: toBase64(createWavBytes(2)),
          idempotencyKey: 'idem_after_exp',
        }),
      }),
      env,
      { providers, now: () => afterExpiryMs }
    );
    assert.equal(expPaidRes.status, 403);
    assert.equal(((await expPaidRes.json()) as any).error, 'ENTITLEMENT_REQUIRED');
    assert.equal(providerCalls, 0);

    const expUploadRes = await handleUploadRequest(
      new Request(`${APP_ORIGIN}/api/uploads/initiate`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mimeType: 'audio/mpeg',
          sizeBytes: 1024 * 1024,
          durationSeconds: 120,
          fingerprintVersion: 'v1',
          fingerprintValue: 'b'.repeat(64),
          mode: 'paid',
        }),
      }),
      env,
      { now: () => afterExpiryMs }
    );
    assert.equal(expUploadRes.status, 403);
    assert.equal(((await expUploadRes.json()) as any).error, 'ENTITLEMENT_REQUIRED');

    // Previously unlocked preview is re-locked and blocked from export after expiry
    const getPrevAfterExp = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs/${previewJobId}`, {
        method: 'GET',
        headers: { Cookie: cookie },
      }),
      env,
      { now: () => afterExpiryMs }
    );
    assert.equal(getPrevAfterExp.status, 200);
    const getPrevText = await getPrevAfterExp.text();
    assert.equal(getPrevText.includes('SECRET_MINUTE_TWO_ENTITLEMENT'), false);
    assert.equal(JSON.parse(getPrevText).job.previewUnlocked, false);

    const expExportRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs/${previewJobId}/export?format=txt`, {
        method: 'GET',
        headers: { Cookie: cookie },
      }),
      env,
      { now: () => afterExpiryMs }
    );
    assert.equal(expExportRes.status, 403);
    assert.equal(((await expExportRes.json()) as any).error, 'ENTITLEMENT_REQUIRED');
  } finally {
    sqlite.close();
  }
});

test('Midtrans settlement sets finite endsAt for coba/plus/pro and chargeback revokes entitlement immediately', async () => {
  const { sqlite, db, env } = setupEnv();
  try {
    const cookie = await createSession(sqlite, 'u_mid', 'mid@example.com');
    const nowMs = Date.UTC(2026, 11, 29, 5, 0, 0);

    const tiers: Array<{ plan: 'coba' | 'plus' | 'pro'; amount: number; minutes: number; expectedMs: number }> = [
      { plan: 'coba', amount: 10000, minutes: 100, expectedMs: COBA_ENTITLEMENT_DURATION_MS },
      { plan: 'plus', amount: 59000, minutes: 600, expectedMs: SUBSCRIPTION_ENTITLEMENT_DURATION_MS },
      { plan: 'pro', amount: 119000, minutes: 1500, expectedMs: SUBSCRIPTION_ENTITLEMENT_DURATION_MS },
    ];

    for (const tc of tiers) {
      const orderId = `CTN-TEST-${tc.plan.toUpperCase()}`;
      sqlite
        .prepare(
          `INSERT INTO payment_order (
            id, user_id, order_id, idempotency_key, plan_tier,
            amount_idr, minutes_granted, payment_method, status,
            created_at, updated_at
          ) VALUES (?, 'u_mid', ?, ?, ?, ?, ?, 'qris', 'pending', ?, ?)`
        )
        .run(`ord_${tc.plan}`, orderId, `idem_${tc.plan}`, tc.plan, tc.amount, tc.minutes, nowMs, nowMs);

      const grossAmount = `${tc.amount}.00`;
      const sig = await computeMidtransSignatureHex(orderId, '200', grossAmount, MIDTRANS_SERVER_KEY);
      const res = await handleBillingRequest(
        new Request(`${APP_ORIGIN}/api/billing/midtrans/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            order_id: orderId,
            status_code: '200',
            gross_amount: grossAmount,
            signature_key: sig,
            transaction_status: 'settlement',
          }),
        }),
        env,
        { now: () => nowMs }
      );
      assert.equal(res.status, 200);
      const ent = sqlite
        .prepare('SELECT "plan", "status", "endsAt" FROM "account_entitlement" WHERE "userId" = ?')
        .get('u_mid') as { plan: string; status: string; endsAt: string | null };
      assert.equal(ent.plan, tc.plan);
      assert.equal(ent.status, 'active');
      assert.ok(ent.endsAt, `endsAt must be finite for ${tc.plan}`);
      assert.equal(new Date(ent.endsAt!).getTime(), nowMs + tc.expectedMs);
    }

    // Reserve an in-flight Pro paid job BEFORE chargeback to verify retention drops to 30d after revocation
    const reserved = await reserveJobQuotaAtomically(db, {
      userId: 'u_mid',
      idempotencyKey: 'idem_inflight_pro',
      requestHash: 'hash_inflight',
      fileSha256: 'sha_inflight',
      mode: 'paid',
      mimeType: 'audio/wav',
      sizeBytes: 1000,
      probedDurationSeconds: 10,
      nowMs,
    });

    // Midtrans chargeback on the Pro order revokes entitlement immediately
    const cbSig = await computeMidtransSignatureHex('CTN-TEST-PRO', '200', '119000.00', MIDTRANS_SERVER_KEY);
    const cbRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/midtrans/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: 'CTN-TEST-PRO',
          status_code: '200',
          gross_amount: '119000.00',
          signature_key: cbSig,
          transaction_status: 'chargeback',
        }),
      }),
      env,
      { now: () => nowMs + 1000 }
    );
    assert.equal(cbRes.status, 200);
    assert.equal(((await cbRes.json()) as any).status, 'revoked');

    const revokedQuota = await getQuotaSummary(db, 'u_mid', nowMs + 1000);
    assert.equal(revokedQuota.planTier, 'free');
    assert.equal(revokedQuota.entitlementStatus, 'revoked');
    assert.equal(revokedQuota.remainingSpendableSeconds, 0);

    // Settling the in-flight job after revocation assigns 30-day retention, NOT Pro 90-day retention
    const settledAfterRevoke = await settleJobQuotaAtomically(db, {
      jobId: reserved.job.id,
      userId: 'u_mid',
      actualDurationSeconds: 10,
      provider: 'elevenlabs-scribe',
      fallbackUsed: false,
      externalJobId: null,
      transcriptJson: JSON.stringify({
        provider: 'elevenlabs-scribe',
        language: 'id',
        durationSeconds: 10,
        segments: [{ speaker: 'Pembicara 1', startSeconds: 1, endSeconds: 5, text: 'Ok' }],
      }),
      nowMs: nowMs + 1000,
    });
    assert.equal(settledAfterRevoke.job.retention_expires_at, nowMs + 1000 + DEFAULT_RETENTION_MS);

    // Export of that paid job is now blocked with 403 ENTITLEMENT_REQUIRED
    const exportAfterRevoke = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs/${reserved.job.id}/export?format=txt`, {
        method: 'GET',
        headers: { Cookie: cookie },
      }),
      env,
      { now: () => nowMs + 1000 }
    );
    assert.equal(exportAfterRevoke.status, 403);
    assert.equal(((await exportAfterRevoke.json()) as any).error, 'ENTITLEMENT_REQUIRED');
  } finally {
    sqlite.close();
  }
});

test('active and valid in-window grace Pro entitlements authorize paid jobs, 90-day retention, and unlocked preview export', async () => {
  const { sqlite, db, env } = setupEnv();
  try {
    const cookie = await createSession(sqlite, 'u_grace', 'grace@example.com');
    const nowMs = Date.UTC(2026, 11, 29, 6, 0, 0);
    const providers = makeProviders(2);

    // Create preview first
    const prevRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'preview',
          mimeType: 'audio/wav',
          audioBase64: toBase64(createWavBytes(2)),
          idempotencyKey: 'idem_prev_grace',
        }),
      }),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(prevRes.status, 201);
    const prevJobId = ((await prevRes.json()) as any).job.id as string;

    // Grant Pro, then move entitlement into active in-window grace
    await grantPaidCredits(db, {
      userId: 'u_grace',
      planTier: 'pro',
      addSeconds: 6000,
      idempotencyKey: 'grant_grace_pro',
      source: 'midtrans',
      endsAtMs: nowMs + 7 * 24 * 3600 * 1000,
      nowMs,
    });
    sqlite
      .prepare('UPDATE "account_entitlement" SET "status" = \'grace\' WHERE "userId" = ?')
      .run('u_grace');

    const graceQuota = await getQuotaSummary(db, 'u_grace', nowMs);
    assert.equal(graceQuota.planTier, 'pro');
    assert.equal(graceQuota.entitlementStatus, 'grace');
    assert.equal(graceQuota.remainingSpendableSeconds, 6000);

    // Paid job succeeds with Pro 90-day retention
    const paidRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'paid',
          mimeType: 'audio/wav',
          audioBase64: toBase64(createWavBytes(2)),
          idempotencyKey: 'idem_paid_grace',
        }),
      }),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(paidRes.status, 201);
    const paidJob = ((await paidRes.json()) as any).job;
    assert.equal(paidJob.retentionExpiresAt, nowMs + PRO_RETENTION_MS);

    // Unlocked preview read & export succeed during grace
    const exportRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs/${prevJobId}/export?format=txt`, {
        method: 'GET',
        headers: { Cookie: cookie },
      }),
      env,
      { now: () => nowMs }
    );
    assert.equal(exportRes.status, 200);
    assert.ok((await exportRes.text()).includes('SECRET_MINUTE_TWO_ENTITLEMENT'));
  } finally {
    sqlite.close();
  }
});
