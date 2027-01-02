import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createInterleavingD1Adapter } from '../cloud-model/test-db-helper.ts';
import type { D1Database, Env } from '../../worker/env.ts';
import { handleTranscriptionRequest } from '../../worker/transcription/transcription-api.ts';
import { MemoryVelocityLimiter } from '../../worker/transcription/abuse-controls.ts';
import {
  grantPaidCredits,
  setPreviewKillSwitch,
  suspendAccount,
  getUtcDateKey,
} from '../../worker/transcription/quota-ledger.ts';
import { projectTranscriptForClient } from '../../worker/transcription/preview-redactor.ts';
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

function createWavBytes(durationSeconds: number, sampleRate = 8000): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const dataSize = Math.max(2, Math.round(durationSeconds * byteRate));
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, numChannels * (bitsPerSample / 8), true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);
  return new Uint8Array(buffer);
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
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
    BETTER_AUTH_SECRET: TEST_SECRET,
    GOOGLE_CLIENT_ID: 'test-id',
    GOOGLE_CLIENT_SECRET: 'test-secret',
    APP_ORIGIN,
    CLOUD_TRANSCRIPTION_ENABLED: 'true',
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

const SECRET_MIN_2 = 'SECRET_MINUTE_TWO_PHRASE_NEVER_LEAK';
const SECRET_MIN_3 = 'SECRET_MINUTE_THREE_PHRASE_NEVER_LEAK';
const SECRET_STRADDLE = 'SECRET_POST_60_STRADDLE_TEXT';

function makeMockProviders(): Record<'elevenlabs-scribe' | 'assemblyai-universal-2', CloudTranscriptionProvider> {
  return {
    'elevenlabs-scribe': {
      id: 'elevenlabs-scribe',
      transcribe: async () => ({
        transcript: {
          provider: 'elevenlabs-scribe',
          language: 'id',
          durationSeconds: 2,
          segments: [
            { speaker: 'Pembicara 1', startSeconds: 5, endSeconds: 20, text: 'Teks berbayar Scribe.' },
          ],
        },
        externalJobId: null,
        metrics: { provider: 'elevenlabs-scribe', latencyMs: 10, durationSeconds: 2, estimatedCostUsd: 0.011 },
      }),
      deleteExternalArtifact: async () => ({ supported: false, deleted: false, limitationNote: 'transient only' }),
    },
    'assemblyai-universal-2': {
      id: 'assemblyai-universal-2',
      transcribe: async () => ({
        transcript: {
          provider: 'assemblyai-universal-2',
          language: 'id',
          durationSeconds: 180,
          segments: [
            { speaker: 'Pembicara 1', startSeconds: 5, endSeconds: 30, text: 'Menit pertama terbaca jelas.' },
            { speaker: 'Pembicara 2', startSeconds: 55, endSeconds: 70, text: `Awal sebelum 60 ${SECRET_STRADDLE}` },
            { speaker: 'Pembicara 1', startSeconds: 75, endSeconds: 115, text: SECRET_MIN_2 },
            { speaker: 'Pembicara 2', startSeconds: 130, endSeconds: 175, text: SECRET_MIN_3 },
          ],
        },
        externalJobId: 'aai_prev_1',
        metrics: { provider: 'assemblyai-universal-2', latencyMs: 12, durationSeconds: 180, estimatedCostUsd: 0.0075 },
      }),
      deleteExternalArtifact: async () => ({ supported: true, deleted: true }),
    },
  };
}

test('server-side preview locking removes minute 2, minute 3, and straddling text from API payloads and blocks export until paid unlock', async () => {
  const { sqlite, db, env } = setupEnv();
  try {
    const cookie = await createSession(sqlite, 'u_prev', 'user@example.com');
    const providers = makeMockProviders();
    const wavB64 = toBase64(createWavBytes(4)); // small valid WAV header
    const nowMs = Date.UTC(2026, 11, 28, 4, 0, 0);

    // 1. Unauthenticated request blocked with 401
    const guestRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/quota`),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(guestRes.status, 401);

    // 2. Preview job succeeds and NEVER leaks minute 2/3 or straddling text
    const createRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: APP_ORIGIN,
          Cookie: cookie,
        },
        body: JSON.stringify({
          mode: 'preview',
          mimeType: 'audio/wav',
          audioBase64: wavB64,
          idempotencyKey: 'prev_job_1',
        }),
      }),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(createRes.status, 201);
    const createText = await createRes.text();
    assert.equal(createText.includes(SECRET_MIN_2), false);
    assert.equal(createText.includes(SECRET_MIN_3), false);
    assert.equal(createText.includes(SECRET_STRADDLE), false);

    const createdJson = JSON.parse(createText);
    const jobId = createdJson.job.id as string;
    assert.equal(createdJson.job.transcript.previewState, 'preview_locked');
    assert.equal(createdJson.job.transcript.exportAllowed, false);
    assert.equal(createdJson.job.transcript.segments[0].text, 'Menit pertama terbaca jelas.');
    // Speaker labels & timestamps remain visible for locked segments
    const lockedSegs = createdJson.job.transcript.segments.filter((s: any) => s.locked === true);
    assert.equal(lockedSegs.length, 3);
    assert.equal(lockedSegs[1].speaker, 'Pembicara 1');
    assert.equal(lockedSegs[1].startSeconds, 75);
    assert.equal(lockedSegs[1].text, '');

    // 3. GET job endpoint also never leaks locked text
    const getRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs/${jobId}`, {
        headers: { Cookie: cookie },
      }),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(getRes.status, 200);
    const getText = await getRes.text();
    assert.equal(getText.includes(SECRET_MIN_2), false);
    assert.equal(getText.includes(SECRET_MIN_3), false);
    assert.equal(getText.includes(SECRET_STRADDLE), false);

    // 4. Export endpoint hard-blocks locked preview with 403
    const exportLockedRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs/${jobId}/export?format=txt`, {
        headers: { Cookie: cookie },
      }),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(exportLockedRes.status, 403);
    assert.equal((await exportLockedRes.json()).error, 'PREVIEW_EXPORT_LOCKED');

    // 5. Second preview attempt on same account is blocked (1 preview per account)
    const wavB64Other = toBase64(createWavBytes(5));
    const secondPrevRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: APP_ORIGIN,
          Cookie: cookie,
        },
        body: JSON.stringify({
          mode: 'preview',
          mimeType: 'audio/wav',
          audioBase64: wavB64Other,
          idempotencyKey: 'prev_job_2',
        }),
      }),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(secondPrevRes.status, 403);
    assert.equal((await secondPrevRes.json()).error, 'PREVIEW_ALREADY_USED');

    // 6. Grant paid Coba top-up -> unlocks preview transcript & export!
    await grantPaidCredits(db, {
      userId: 'u_prev',
      planTier: 'coba',
      addSeconds: 6000,
      idempotencyKey: 'coba_unlock_1',
      nowMs,
    });
    const unlockedGetRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs/${jobId}`, {
        headers: { Cookie: cookie },
      }),
      env,
      { providers, now: () => nowMs }
    );
    const unlockedText = await unlockedGetRes.text();
    assert.equal(unlockedGetRes.status, 200);
    assert.ok(unlockedText.includes(SECRET_MIN_2));
    assert.ok(unlockedText.includes(SECRET_MIN_3));

    const exportOkRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs/${jobId}/export?format=srt`, {
        headers: { Cookie: cookie },
      }),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(exportOkRes.status, 200);
    assert.ok((await exportOkRes.text()).includes(SECRET_MIN_2));
  } finally {
    sqlite.close();
  }
});

test('preview straddling segment WITH words keeps only words ending <= 60s and locks the rest', () => {
  const projected = projectTranscriptForClient(
    {
      provider: 'assemblyai-universal-2',
      language: 'id',
      durationSeconds: 120,
      segments: [
        {
          speaker: 'Pembicara 1',
          startSeconds: 58,
          endSeconds: 63,
          text: 'Aman menit satu RAHSIA_LEWAT_60',
          words: [
            { text: 'Aman', startSeconds: 58, endSeconds: 59 },
            { text: 'menit', startSeconds: 59, endSeconds: 59.5 },
            { text: 'satu', startSeconds: 59.5, endSeconds: 60 },
            { text: 'RAHSIA_LEWAT_60', startSeconds: 60.2, endSeconds: 63 },
          ],
        },
      ],
    },
    { mode: 'preview', isUnlocked: false }
  );
  const serialized = JSON.stringify(projected);
  assert.ok(serialized.includes('Aman menit satu'));
  assert.equal(serialized.includes('RAHSIA_LEWAT_60'), false);
  assert.equal(projected.lockedSegmentCount, 1);
});

test('abuse controls: disposable email, Turnstile, URL import, spoofed MIME, suspension, velocity limiter, and kill switch vs paid jobs', async () => {
  const { sqlite, db, env } = setupEnv();
  try {
    const providers = makeMockProviders();
    const nowMs = Date.UTC(2026, 11, 28, 5, 0, 0);
    const wavB64 = toBase64(createWavBytes(2));

    // 1. Disposable email blocked on preview
    const dispCookie = await createSession(sqlite, 'u_disp', 'bot@mailinator.com');
    const dispRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: APP_ORIGIN, Cookie: dispCookie },
        body: JSON.stringify({ mode: 'preview', mimeType: 'audio/wav', audioBase64: wavB64, idempotencyKey: 'd1' }),
      }),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(dispRes.status, 403);
    assert.equal((await dispRes.json()).error, 'DISPOSABLE_EMAIL_BLOCKED');

    // 2. Turnstile failure blocked (fail-closed)
    const cleanCookie = await createSession(sqlite, 'u_clean', 'real@campus.ac.id');
    const turnFailRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: APP_ORIGIN, Cookie: cleanCookie },
        body: JSON.stringify({
          mode: 'preview',
          mimeType: 'audio/wav',
          audioBase64: wavB64,
          idempotencyKey: 't1',
          turnstileToken: 'bad-token',
        }),
      }),
      env,
      {
        providers,
        turnstileVerifier: { verify: async () => ({ success: false }) },
        now: () => nowMs,
      }
    );
    assert.equal(turnFailRes.status, 403);
    assert.equal((await turnFailRes.json()).error, 'TURNSTILE_FAILED');

    // 3. URL import rejected
    const urlImportRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: APP_ORIGIN, Cookie: cleanCookie },
        body: JSON.stringify({
          mode: 'preview',
          mimeType: 'audio/wav',
          audioUrl: 'https://evil.example/a.wav',
          idempotencyKey: 'u1',
        }),
      }),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(urlImportRes.status, 400);
    assert.equal((await urlImportRes.json()).error, 'URL_IMPORT_NOT_ALLOWED');

    // 4. Spoofed MIME rejected by magic-byte probing
    const spoofRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: APP_ORIGIN, Cookie: cleanCookie },
        body: JSON.stringify({
          mode: 'preview',
          mimeType: 'audio/wav',
          audioBase64: toBase64(new TextEncoder().encode('not a real wav file at all')),
          idempotencyKey: 's1',
        }),
      }),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(spoofRes.status, 400);
    assert.equal((await spoofRes.json()).error, 'UNSUPPORTED_FORMAT');

    // 5. Velocity limiter blocks burst on user/device while allowing higher shared-NAT IP
    const limiter = new MemoryVelocityLimiter({ maxPerUserPreview: 1, maxPerDevice: 2, maxPerIpSharedNat: 10 });
    assert.equal(limiter.checkAndConsume({ userId: 'a', deviceId: 'dev1', ipKey: 'ip1', mode: 'preview', nowMs }).allowed, true);
    assert.equal(limiter.checkAndConsume({ userId: 'a', deviceId: 'dev1', ipKey: 'ip1', mode: 'preview', nowMs }).allowed, false);
    // Different user behind same shared NAT IP is still allowed
    assert.equal(limiter.checkAndConsume({ userId: 'b', deviceId: 'dev2', ipKey: 'ip1', mode: 'preview', nowMs }).allowed, true);

    // 6. Suspended account blocked
    const suspCookie = await createSession(sqlite, 'u_susp', 'susp@example.com');
    await suspendAccount(db, 'u_susp', true, 'anomalous_activity', nowMs);
    const suspRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: APP_ORIGIN, Cookie: suspCookie },
        body: JSON.stringify({ mode: 'preview', mimeType: 'audio/wav', audioBase64: wavB64, idempotencyKey: 'sus1' }),
      }),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(suspRes.status, 403);
    assert.equal((await suspRes.json()).error, 'ACCOUNT_SUSPENDED');

    // 7. Global daily preview kill switch blocks new previews WITHOUT breaking paid jobs
    await setPreviewKillSwitch(db, getUtcDateKey(nowMs), true, 1000, nowMs);
    const killedPrevRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: APP_ORIGIN, Cookie: cleanCookie },
        body: JSON.stringify({ mode: 'preview', mimeType: 'audio/wav', audioBase64: wavB64, idempotencyKey: 'ks_prev' }),
      }),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(killedPrevRes.status, 503);
    assert.equal((await killedPrevRes.json()).error, 'PREVIEW_BUDGET_PAUSED');

    const paidCookie = await createSession(sqlite, 'u_paid', 'paid@example.com');
    await grantPaidCredits(db, { userId: 'u_paid', planTier: 'pro', addSeconds: 1000, idempotencyKey: 'g_paid', nowMs });
    const paidRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: APP_ORIGIN, Cookie: paidCookie },
        body: JSON.stringify({ mode: 'paid', mimeType: 'audio/wav', audioBase64: wavB64, idempotencyKey: 'ks_paid' }),
      }),
      env,
      { providers, now: () => nowMs }
    );
    assert.equal(paidRes.status, 201);
    assert.equal((await paidRes.json()).job.provider, 'elevenlabs-scribe');
  } finally {
    sqlite.close();
  }
});

function extractSetCookiePair(res: Response, name: string): { header: string; pair: string } | null {
  const all = typeof (res.headers as any).getSetCookie === 'function'
    ? (res.headers as any).getSetCookie() as string[]
    : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')!] : []);
  for (const header of all) {
    if (header.startsWith(`${name}=`)) {
      return { header, pair: header.split(';')[0] };
    }
  }
  return null;
}

test('persistent D1 preview locks enforce 30-day device cookie, tamper rejection, 24h IP cap, and refund on provider failure', async () => {
  const { sqlite, env } = setupEnv();
  try {
    const providers = makeMockProviders();
    const baseMs = Date.UTC(2026, 11, 28, 8, 0, 0);
    const wavB64 = toBase64(createWavBytes(2));
    const DAY_MS = 24 * 60 * 60 * 1000;

    // 1. First preview on Account 1 / IP-A mints signed HttpOnly catetin_preview_device cookie
    const u1 = await createSession(sqlite, 'u_dev_1', 'dev1@campus.ac.id');
    const r1 = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: APP_ORIGIN,
          Cookie: u1,
          'cf-connecting-ip': '203.0.113.10',
        },
        body: JSON.stringify({ mode: 'preview', mimeType: 'audio/wav', audioBase64: wavB64, idempotencyKey: 'ipd_1' }),
      }),
      env,
      { providers, now: () => baseMs }
    );
    assert.equal(r1.status, 201);
    const issued = extractSetCookiePair(r1, 'catetin_preview_device');
    assert.ok(issued, 'First preview must set catetin_preview_device cookie');
    assert.ok(issued.header.includes('HttpOnly'));
    assert.ok(issued.header.includes('SameSite=Lax'));

    // 2. Second brand-new account reusing same device cookie is blocked (429 PREVIEW_DEVICE_LIMIT)
    const u2 = await createSession(sqlite, 'u_dev_2', 'dev2@campus.ac.id');
    const r2Blocked = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: APP_ORIGIN,
          Cookie: `${u2}; ${issued.pair}`,
          'cf-connecting-ip': '203.0.113.20',
        },
        body: JSON.stringify({ mode: 'preview', mimeType: 'audio/wav', audioBase64: wavB64, idempotencyKey: 'ipd_2_blk' }),
      }),
      env,
      { providers, now: () => baseMs + 1000 }
    );
    assert.equal(r2Blocked.status, 429);
    assert.equal((await r2Blocked.json()).error, 'PREVIEW_DEVICE_LIMIT');

    // 3. After 30 days + 1ms, same device cookie works on a fresh account
    const r2After30d = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: APP_ORIGIN,
          Cookie: `${u2}; ${issued.pair}`,
          'cf-connecting-ip': '203.0.113.20',
        },
        body: JSON.stringify({ mode: 'preview', mimeType: 'audio/wav', audioBase64: wavB64, idempotencyKey: 'ipd_2_ok' }),
      }),
      env,
      { providers, now: () => baseMs + 30 * DAY_MS + 1 }
    );
    assert.equal(r2After30d.status, 201);

    // 4. Tampered cookie is ignored and replaced with a freshly signed cookie
    const u3 = await createSession(sqlite, 'u_dev_3', 'dev3@campus.ac.id');
    const r3Tampered = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: APP_ORIGIN,
          Cookie: `${u3}; catetin_preview_device=forgedtokenvalue123456.bad_sig_not_valid`,
          'cf-connecting-ip': '203.0.113.30',
        },
        body: JSON.stringify({ mode: 'preview', mimeType: 'audio/wav', audioBase64: wavB64, idempotencyKey: 'ipd_3_tamp' }),
      }),
      env,
      { providers, now: () => baseMs + 2000 }
    );
    assert.equal(r3Tampered.status, 201);
    const reissued = extractSetCookiePair(r3Tampered, 'catetin_preview_device');
    assert.ok(reissued, 'Tampered cookie must trigger reissue of a new signed cookie');
    assert.notEqual(reissued.pair, 'catetin_preview_device=forgedtokenvalue123456.bad_sig_not_valid');

    // 5. Shared IP allows 3 distinct accounts/devices in 24h (u1 already used 1 on 203.0.113.10), blocks 4th, allows after 24h + 1ms
    const sharedIp = '203.0.113.10';
    for (const n of [4, 5]) {
      const ck = await createSession(sqlite, `u_ip_${n}`, `ip${n}@campus.ac.id`);
      const res = await handleTranscriptionRequest(
        new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: APP_ORIGIN,
            Cookie: ck,
            'cf-connecting-ip': sharedIp,
          },
          body: JSON.stringify({ mode: 'preview', mimeType: 'audio/wav', audioBase64: wavB64, idempotencyKey: `ip_ok_${n}` }),
        }),
        env,
        { providers, now: () => baseMs + n * 1000 }
      );
      assert.equal(res.status, 201, `Account ${n} on shared IP should be allowed within 3/24h cap`);
    }

    const uIp6 = await createSession(sqlite, 'u_ip_6', 'ip6@campus.ac.id');
    const rIpBlocked = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: APP_ORIGIN,
          Cookie: uIp6,
          'cf-connecting-ip': sharedIp,
        },
        body: JSON.stringify({ mode: 'preview', mimeType: 'audio/wav', audioBase64: wavB64, idempotencyKey: 'ip_blk_6' }),
      }),
      env,
      { providers, now: () => baseMs + 6000 }
    );
    assert.equal(rIpBlocked.status, 429);
    assert.equal((await rIpBlocked.json()).error, 'PREVIEW_IP_LIMIT');

    // After 24h + 1ms past the latest grant on sharedIp (actually 24h + 1ms past u1 at baseMs is enough to free 1 slot!)
    const rIpReset = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: APP_ORIGIN,
          Cookie: uIp6,
          'cf-connecting-ip': sharedIp,
        },
        body: JSON.stringify({ mode: 'preview', mimeType: 'audio/wav', audioBase64: wavB64, idempotencyKey: 'ip_reset_6' }),
      }),
      env,
      { providers, now: () => baseMs + DAY_MS + 1 }
    );
    assert.equal(rIpReset.status, 201);

    // 6. Provider failure refunds preview_abuse_grant so device & IP caps are NOT consumed
    const failingProviders = {
      ...providers,
      'assemblyai-universal-2': {
        ...providers['assemblyai-universal-2'],
        transcribe: async () => {
          throw new Error('simulated provider outage');
        },
      },
    };
    const uFail = await createSession(sqlite, 'u_ip_fail', 'fail@campus.ac.id');
    const failIp = '203.0.113.99';
    const rFail = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: APP_ORIGIN,
          Cookie: `${uFail}; ${reissued.pair}`,
          'cf-connecting-ip': failIp,
        },
        body: JSON.stringify({ mode: 'preview', mimeType: 'audio/wav', audioBase64: wavB64, idempotencyKey: 'fail_1' }),
      }),
      env,
      { providers: failingProviders, now: () => baseMs + 31 * DAY_MS }
    );
    assert.equal(rFail.status, 502);

    const grantRow = sqlite
      .prepare('SELECT status FROM preview_abuse_grant WHERE user_id = ?')
      .get('u_ip_fail') as { status: string } | undefined;
    assert.equal(grantRow?.status, 'refunded');

    // Retrying with same account + same device cookie + same IP succeeds once provider recovers
    const rRetry = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: APP_ORIGIN,
          Cookie: `${uFail}; ${reissued.pair}`,
          'cf-connecting-ip': failIp,
        },
        body: JSON.stringify({ mode: 'preview', mimeType: 'audio/wav', audioBase64: wavB64, idempotencyKey: 'fail_retry_2' }),
      }),
      env,
      { providers, now: () => baseMs + 31 * DAY_MS + 1000 }
    );
    assert.equal(rRetry.status, 201);
  } finally {
    sqlite.close();
  }
});
