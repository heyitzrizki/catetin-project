import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createInterleavingD1Adapter } from '../cloud-model/test-db-helper.ts';
import type { D1Database, Env, R2BucketLike } from '../../worker/env.ts';
import worker from '../../worker/index.ts';
import { presignR2Url } from '../../worker/storage/r2-presigner.ts';
import { handleUploadRequest, R2_PART_SIZE_BYTES } from '../../worker/storage/r2-upload-api.ts';
import { handleTranscriptionRequest } from '../../worker/transcription/transcription-api.ts';
import type { CloudTranscriptionProvider } from '../../worker/transcription/types.ts';

const TEST_SECRET = 'test-secret-at-least-32-chars-long-1234567890';
const APP_ORIGIN = 'http://localhost:3000';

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

function createMockR2Bucket() {
  const objects = new Map<string, { size: number; bytes?: Uint8Array }>();
  const abortedUploads: Array<{ key: string; uploadId: string }> = [];
  const deletedKeys: string[] = [];
  let failNextDelete = false;
  let forceHeadSize: number | null = null;
  let uploadSeq = 0;

  const bucket: R2BucketLike = {
    async createMultipartUpload(key: string) {
      uploadSeq++;
      const uploadId = `up+${uploadSeq}/id=a b`;
      return {
        key,
        uploadId,
        async complete(parts) {
          const total = parts.length > 0 ? (parts.length - 1) * R2_PART_SIZE_BYTES + 2 * 1024 * 1024 : 0;
          objects.set(key, { size: forceHeadSize ?? total });
          return { key };
        },
        async abort() {
          abortedUploads.push({ key, uploadId });
        },
      };
    },
    resumeMultipartUpload(key: string, uploadId: string) {
      return {
        key,
        uploadId,
        async complete(parts) {
          const total = parts.length > 0 ? (parts.length - 1) * R2_PART_SIZE_BYTES + 2 * 1024 * 1024 : 0;
          objects.set(key, { size: forceHeadSize ?? total });
          return { key };
        },
        async abort() {
          abortedUploads.push({ key, uploadId });
        },
      };
    },
    async head(key: string) {
      const obj = objects.get(key);
      if (!obj) return null;
      return { key, size: obj.size, etag: '"mock-etag"' };
    },
    async get(key: string) {
      const obj = objects.get(key);
      if (!obj || !obj.bytes) return null;
      const copy = obj.bytes.slice();
      return {
        size: copy.byteLength,
        async arrayBuffer() {
          return copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength) as ArrayBuffer;
        },
      };
    },
    async delete(keys: string | string[]) {
      if (failNextDelete) {
        failNextDelete = false;
        throw new Error('simulated_r2_delete_failure');
      }
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        deletedKeys.push(k);
        objects.delete(k);
      }
    },
  };

  return {
    bucket,
    objects,
    abortedUploads,
    deletedKeys,
    setFailNextDelete(val: boolean) {
      failNextDelete = val;
    },
    setForceHeadSize(val: number | null) {
      forceHeadSize = val;
    },
  };
}

function setupDb() {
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

async function createSessionCookie(sqlite: DatabaseSync, userId: string, email: string): Promise<string> {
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

test('migration 0006 widens account_entitlement CHECK to coba, plus, pro while rejecting free', () => {
  const { sqlite } = setupDb();
  try {
    const now = new Date().toISOString();
    sqlite
      .prepare('INSERT INTO "user" ("id", "name", "email", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, ?)')
      .run('u_m6', 'Rizki', 'rizki@example.com', now, now);

    for (const plan of ['coba', 'plus', 'pro']) {
      sqlite.prepare('DELETE FROM "account_entitlement" WHERE "userId" = ?').run('u_m6');
      sqlite
        .prepare(
          'INSERT INTO "account_entitlement" ("userId", "plan", "status", "source", "startsAt", "endsAt", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, ?, NULL, ?, ?)'
        )
        .run('u_m6', plan, 'active', 'midtrans', now, now, now);
      const row = sqlite.prepare('SELECT "plan" FROM "account_entitlement" WHERE "userId" = ?').get('u_m6') as { plan: string };
      assert.equal(row.plan, plan);
    }

    assert.throws(() => {
      sqlite
        .prepare(
          'INSERT INTO "account_entitlement" ("userId", "plan", "status", "source", "startsAt", "endsAt", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, ?, NULL, ?, ?)'
        )
        .run('u_m6', 'free', 'active', 'midtrans', now, now, now);
    }, /CHECK constraint failed/i);
  } finally {
    sqlite.close();
  }
});

test('presignR2Url encodes special uploadId characters (+, /, =, space) exactly once without double-encoding', async () => {
  const result = await presignR2Url({
    accountId: 'acc123',
    bucketName: 'workspace-audio-prod',
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'SECRETEXAMPLE',
    method: 'PUT',
    objectKey: 'aud/202612/opaque-key.bin',
    queryParams: {
      partNumber: '1',
      uploadId: 'ab+cd/ef=gh ij',
    },
    expiresInSeconds: 900,
    now: new Date('2026-12-28T06:00:00Z'),
  });

  assert.ok(result.url.startsWith('https://acc123.r2.cloudflarestorage.com/workspace-audio-prod/aud/202612/opaque-key.bin?'));
  assert.ok(result.url.includes('uploadId=ab%2Bcd%2Fef%3Dgh%20ij'), 'Special chars must be RFC3986 encoded once');
  assert.equal(result.url.includes('%252B'), false, 'Must not double-encode +');
  assert.equal(result.url.includes('%252F'), false, 'Must not double-encode /');
  assert.equal(result.url.includes('%253D'), false, 'Must not double-encode =');
  assert.ok(result.url.includes('X-Amz-Algorithm=AWS4-HMAC-SHA256'));
  assert.ok(result.url.includes('X-Amz-Signature='));
});

test('R2 multipart upload API enforces disabled 503, 8 MiB part validation, fenced complete, session cap 3, and abort', async () => {
  const { sqlite, db } = setupDb();
  const r2 = createMockR2Bucket();
  try {
    const cookie = await createSessionCookie(sqlite, 'u_r2', 'r2@example.com');

    // Fail-closed 503 when R2 bindings/credentials are absent
    const disabledEnv: Env = {
      ASSETS: { fetch: async () => new Response('ok') },
      DB: db,
      BETTER_AUTH_SECRET: TEST_SECRET,
      GOOGLE_CLIENT_ID: 'g',
      GOOGLE_CLIENT_SECRET: 's',
      APP_ORIGIN,
    };
    const disabledRes = await handleUploadRequest(
      new Request(`${APP_ORIGIN}/api/uploads/initiate`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
      disabledEnv
    );
    assert.equal(disabledRes.status, 503);

    const env: Env = {
      ...disabledEnv,
      AUDIO_BUCKET: r2.bucket,
      R2_ACCOUNT_ID: 'acc',
      R2_BUCKET_NAME: 'workspace-audio-prod',
      R2_ACCESS_KEY_ID: 'ak',
      R2_SECRET_ACCESS_KEY: 'sk',
    };

    const totalSize = R2_PART_SIZE_BYTES + 2 * 1024 * 1024; // 10 MiB = 2 parts
    const fp = 'a'.repeat(64);
    const initRes = await handleUploadRequest(
      new Request(`${APP_ORIGIN}/api/uploads/initiate`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mimeType: 'audio/mpeg',
          sizeBytes: totalSize,
          durationSeconds: 300,
          fingerprintVersion: 'v1',
          fingerprintValue: fp,
          mode: 'preview',
        }),
      }),
      env
    );
    assert.equal(initRes.status, 201);
    const initData = (await initRes.json()) as any;
    const sessionId = initData.session.id;
    assert.equal(initData.session.totalParts, 2);
    assert.equal(initData.partUrls.length, 2);

    // Non-trailing part size mismatch rejected
    const badAckRes = await handleUploadRequest(
      new Request(`${APP_ORIGIN}/api/uploads/${sessionId}/parts/ack`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ partNumber: 1, etag: '"e1"', sizeBytes: 1024 }),
      }),
      env
    );
    assert.equal(badAckRes.status, 400);

    // Valid part ACKs
    const ack1 = await handleUploadRequest(
      new Request(`${APP_ORIGIN}/api/uploads/${sessionId}/parts/ack`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ partNumber: 1, etag: '"e1"', sizeBytes: R2_PART_SIZE_BYTES }),
      }),
      env
    );
    assert.equal(ack1.status, 200);

    const ack2 = await handleUploadRequest(
      new Request(`${APP_ORIGIN}/api/uploads/${sessionId}/parts/ack`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ partNumber: 2, etag: '"e2"', sizeBytes: 2 * 1024 * 1024 }),
      }),
      env
    );
    assert.equal(ack2.status, 200);

    // Refresh sign batch
    const signRes = await handleUploadRequest(
      new Request(`${APP_ORIGIN}/api/uploads/${sessionId}/parts/sign`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ partNumbers: [1, 2] }),
      }),
      env
    );
    assert.equal(signRes.status, 200);

    // Complete upload with HEAD size verification
    const completeRes = await handleUploadRequest(
      new Request(`${APP_ORIGIN}/api/uploads/${sessionId}/complete`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
      env
    );
    assert.equal(completeRes.status, 200);
    const completeData = (await completeRes.json()) as any;
    assert.equal(completeData.session.status, 'ready');
    assert.equal(completeData.session.verifiedSizeBytes, totalSize);

    // Active session cap = 3
    const extraIds: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await handleUploadRequest(
        new Request(`${APP_ORIGIN}/api/uploads/initiate`, {
          method: 'POST',
          headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mimeType: 'audio/mpeg',
            sizeBytes: totalSize,
            durationSeconds: 300,
            fingerprintVersion: 'v1',
            fingerprintValue: String(i + 1).repeat(64),
            mode: 'preview',
          }),
        }),
        env
      );
      assert.equal(r.status, 201);
      extraIds.push(((await r.json()) as any).session.id);
    }

    const fourthRes = await handleUploadRequest(
      new Request(`${APP_ORIGIN}/api/uploads/initiate`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mimeType: 'audio/mpeg',
          sizeBytes: totalSize,
          durationSeconds: 300,
          fingerprintVersion: 'v1',
          fingerprintValue: '9'.repeat(64),
          mode: 'preview',
        }),
      }),
      env
    );
    assert.equal(fourthRes.status, 429);

    // Abort frees a slot
    const abortRes = await handleUploadRequest(
      new Request(`${APP_ORIGIN}/api/uploads/${extraIds[0]}`, {
        method: 'DELETE',
        headers: { Origin: APP_ORIGIN, Cookie: cookie },
      }),
      env
    );
    assert.equal(abortRes.status, 200);
    assert.equal(r2.abortedUploads.length, 1);
  } finally {
    sqlite.close();
  }
});

test('R2-backed async transcription job submits 202, polls to settle, lists metadata, deletes R2 object with outbox fallback, and cron sweeps', async () => {
  const { sqlite, db } = setupDb();
  const r2 = createMockR2Bucket();
  try {
    const cookie = await createSessionCookie(sqlite, 'u_async', 'async@example.com');
    const nowMs = Date.UTC(2026, 11, 28, 6, 0, 0);
    const env: Env = {
      ASSETS: { fetch: async () => new Response('ok') },
      DB: db,
      AUDIO_BUCKET: r2.bucket,
      BETTER_AUTH_SECRET: TEST_SECRET,
      GOOGLE_CLIENT_ID: 'g',
      GOOGLE_CLIENT_SECRET: 's',
      APP_ORIGIN,
      CLOUD_TRANSCRIPTION_ENABLED: 'true',
      R2_ACCOUNT_ID: 'acc',
      R2_BUCKET_NAME: 'workspace-audio-prod',
      R2_ACCESS_KEY_ID: 'ak',
      R2_SECRET_ACCESS_KEY: 'sk',
    };

    // Public config discovery leaks no secrets
    const cfgRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/config`, { method: 'GET' }),
      env
    );
    assert.equal(cfgRes.status, 200);
    const cfgText = await cfgRes.text();
    const cfg = JSON.parse(cfgText) as any;
    assert.equal(cfg.cloudEnabled, true);
    assert.equal(cfg.r2UploadEnabled, true);
    assert.equal(cfgText.includes(TEST_SECRET), false);

    // Seed a ready upload session directly with valid 120s MP3 frames (32 kbps, 32 kHz -> 144 B/frame, 0.036 s/frame)
    const sessionId = 'upl_ready_1';
    const r2Key = 'aud/202612/ready-file.bin';
    const frameCount = Math.floor(120 / (1152 / 32000)); // 3333 frames = 119.988s
    const mp3Bytes = new Uint8Array(frameCount * 144);
    for (let i = 0; i < frameCount; i++) {
      const off = i * 144;
      mp3Bytes[off] = 0xff;
      mp3Bytes[off + 1] = 0xfb;
      mp3Bytes[off + 2] = 0x18;
      mp3Bytes[off + 3] = 0x00;
    }
    r2.objects.set(r2Key, { size: mp3Bytes.byteLength, bytes: mp3Bytes });
    sqlite
      .prepare(
        `INSERT INTO audio_upload_session (
          id, user_id, r2_key, r2_upload_id, mime_type,
          expected_size_bytes, declared_duration_seconds, part_size_bytes, total_parts,
          fingerprint_version, fingerprint_value, status,
          verified_size_bytes, expires_at, created_at, updated_at, completed_at
        ) VALUES (?, ?, ?, 'u1', 'audio/mpeg', ?, 120, 8388608, 1, 'v1', ?, 'ready', ?, ?, ?, ?, ?)`
      )
      .run(
        sessionId,
        'u_async',
        r2Key,
        mp3Bytes.byteLength,
        'b'.repeat(64),
        mp3Bytes.byteLength,
        nowMs + 86400_000,
        nowMs,
        nowMs,
        nowMs
      );

    let pollCount = 0;
    let receivedAudioUrl = '';
    const mockAai: CloudTranscriptionProvider = {
      id: 'assemblyai-universal-2',
      async transcribe() {
        throw new Error('should_use_async');
      },
      async submitAsync(req) {
        receivedAudioUrl = req.audioUrl ?? '';
        return { externalJobId: 'ext_async_1', provider: 'assemblyai-universal-2' };
      },
      async pollStatus() {
        pollCount++;
        if (pollCount === 1) return { status: 'processing' };
        return {
          status: 'completed',
          result: {
            externalJobId: 'ext_async_1',
            transcript: {
              provider: 'assemblyai-universal-2',
              language: 'id',
              durationSeconds: 120,
              segments: [
                { speaker: 'Pembicara 1', startSeconds: 0, endSeconds: 30, text: 'Halo dunia' },
                { speaker: 'Pembicara 2', startSeconds: 70, endSeconds: 120, text: 'Teks terkunci' },
              ],
            },
            metrics: {
              provider: 'assemblyai-universal-2',
              latencyMs: 50,
              durationSeconds: 120,
              estimatedCostUsd: 0.005,
            },
          },
        };
      },
      async deleteExternalArtifact() {
        return { supported: true, deleted: true };
      },
    };
    const deps = {
      providers: {
        'elevenlabs-scribe': mockAai,
        'assemblyai-universal-2': mockAai,
      },
      now: () => nowMs,
    };

    // Submit async R2-backed preview job -> 202
    const submitRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'preview',
          idempotencyKey: 'idem_async_1',
          uploadSessionId: sessionId,
          recordingId: 'rec_linked_42',
          workspaceId: 'proj_linked_7',
          async: true,
        }),
      }),
      env,
      deps
    );
    assert.equal(submitRes.status, 202);
    assert.ok(receivedAudioUrl.includes('X-Amz-Signature='), 'Provider should receive signed R2 GET URL');
    const submittedJob = ((await submitRes.json()) as any).job;
    const jobId = submittedJob.id;
    assert.equal(submittedJob.recordingId, 'rec_linked_42');
    assert.equal(submittedJob.workspaceId, 'proj_linked_7');

    // First poll -> still processing
    const poll1 = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs/${jobId}`, {
        method: 'GET',
        headers: { Cookie: cookie },
      }),
      env,
      deps
    );
    assert.equal(poll1.status, 200);
    assert.equal(((await poll1.json()) as any).job.status, 'transcribing');

    // Second poll -> settled ready
    const poll2 = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs/${jobId}`, {
        method: 'GET',
        headers: { Cookie: cookie },
      }),
      env,
      deps
    );
    assert.equal(poll2.status, 200);
    const settledJob = ((await poll2.json()) as any).job;
    assert.equal(settledJob.status, 'ready');
    assert.equal(settledJob.recordingId, 'rec_linked_42');
    assert.equal(settledJob.workspaceId, 'proj_linked_7');
    assert.ok(settledJob.transcript);

    // List jobs metadata excludes transcript blob and includes linkage IDs
    const listRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'GET',
        headers: { Cookie: cookie },
      }),
      env,
      deps
    );
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as any;
    assert.equal(listBody.jobs.length, 1);
    assert.equal(listBody.jobs[0].transcript, null);
    assert.equal(listBody.jobs[0].recordingId, 'rec_linked_42');
    assert.equal(listBody.jobs[0].workspaceId, 'proj_linked_7');

    // Force R2 delete failure -> queued in outbox, then drained by worker.scheduled()
    r2.setFailNextDelete(true);
    const delRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs/${jobId}`, {
        method: 'DELETE',
        headers: { Origin: APP_ORIGIN, Cookie: cookie },
      }),
      env,
      deps
    );
    assert.equal(delRes.status, 200);
    const delData = (await delRes.json()) as any;
    assert.equal(delData.outcome.r2Deleted, false);
    assert.equal(delData.outcome.r2CleanupQueued, true);

    // Seed stale upload session past expires_at and stale completing lease
    sqlite
      .prepare(
        `INSERT INTO audio_upload_session (
          id, user_id, r2_key, r2_upload_id, mime_type,
          expected_size_bytes, declared_duration_seconds, part_size_bytes, total_parts,
          fingerprint_version, fingerprint_value, status,
          completion_lease_token, lease_expires_at,
          expires_at, created_at, updated_at
        ) VALUES ('upl_stale_lease', 'u_async', 'aud/202612/k2.bin', 'u2', 'audio/mpeg', 1000, 10, 8388608, 1, 'v1', ?, 'completing', 'lt1', ?, ?, ?, ?)`
      )
      .run('c'.repeat(64), nowMs - 1000, nowMs + 100_000, nowMs, nowMs);

    sqlite
      .prepare(
        `INSERT INTO audio_upload_session (
          id, user_id, r2_key, r2_upload_id, mime_type,
          expected_size_bytes, declared_duration_seconds, part_size_bytes, total_parts,
          fingerprint_version, fingerprint_value, status,
          expires_at, created_at, updated_at
        ) VALUES ('upl_expired', 'u_async', 'aud/202612/k3.bin', 'u3', 'audio/mpeg', 1000, 10, 8388608, 1, 'v1', ?, 'uploading', ?, ?, ?)`
      )
      .run('d'.repeat(64), nowMs - 5000, nowMs - 90_000, nowMs - 90_000);

    // Run scheduled cron sweep
    const waitPromises: Promise<unknown>[] = [];
    await worker.scheduled(
      { scheduledTime: nowMs, cron: '0 */6 * * *' },
      env,
      { waitUntil: p => { waitPromises.push(p); }, passThroughOnException: () => {} }
    );
    await Promise.all(waitPromises);

    const outboxRow = sqlite
      .prepare('SELECT status FROM audio_cleanup_outbox LIMIT 1')
      .get() as { status: string };
    assert.equal(outboxRow.status, 'completed');
    assert.ok(r2.deletedKeys.includes(r2Key));

    const leaseRow = sqlite
      .prepare("SELECT status FROM audio_upload_session WHERE id = 'upl_stale_lease'")
      .get() as { status: string };
    assert.equal(leaseRow.status, 'uploading');

    const expRow = sqlite
      .prepare("SELECT status FROM audio_upload_session WHERE id = 'upl_expired'")
      .get() as { status: string };
    assert.equal(expRow.status, 'expired');
  } finally {
    sqlite.close();
  }
});
