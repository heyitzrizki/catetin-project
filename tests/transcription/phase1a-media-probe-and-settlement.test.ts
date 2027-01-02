import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createInterleavingD1Adapter } from '../cloud-model/test-db-helper.ts';
import type { D1Database, Env, R2BucketLike } from '../../worker/env.ts';
import { MediaProbeError, probeAudioPayload } from '../../worker/transcription/media-probe.ts';
import {
  grantPaidCredits,
  reserveJobQuotaAtomically,
  settleJobQuotaAtomically,
  TranscriptionQuotaError,
} from '../../worker/transcription/quota-ledger.ts';
import { handleUploadRequest } from '../../worker/storage/r2-upload-api.ts';
import { handleTranscriptionRequest } from '../../worker/transcription/transcription-api.ts';
import type { CloudTranscriptionProvider } from '../../worker/transcription/types.ts';

const TEST_SECRET = 'test-secret-at-least-32-chars-long-1234567890';
const APP_ORIGIN = 'http://localhost:3000';

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function writeAscii(target: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) target[offset + i] = text.charCodeAt(i);
}

function createWavBytes(durationSeconds: number, sampleRate = 8000, bitsPerSample = 16): Uint8Array {
  const numChannels = 1;
  const blockAlign = numChannels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const dataSize = Math.round(durationSeconds * sampleRate) * blockAlign;
  const out = new Uint8Array(44 + dataSize);
  const view = new DataView(out.buffer);
  writeAscii(out, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(out, 8, 'WAVE');
  writeAscii(out, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(out, 36, 'data');
  view.setUint32(40, dataSize, true);
  return out;
}

function createMp3Bytes(durationSeconds: number): Uint8Array {
  // MPEG-2.5 Layer III, 8 kbps, 8000 Hz -> 576 samples/frame (0.072s), 72 bytes/frame
  const frameDuration = 576 / 8000;
  const frameLength = 72;
  const frameCount = Math.floor(durationSeconds / frameDuration);
  const out = new Uint8Array(frameCount * frameLength);
  for (let i = 0; i < frameCount; i++) {
    const off = i * frameLength;
    out[off] = 0xff;
    out[off + 1] = 0xe3;
    out[off + 2] = 0x18;
    out[off + 3] = 0x00;
  }
  return out;
}

function mp4Box(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.byteLength, false);
  writeAscii(out, 4, type);
  out.set(payload, 8);
  return out;
}

function createMp4Bytes(opts: {
  durationSeconds: number;
  handlerType?: 'soun' | 'vide';
  timescale?: number;
  sampleDurationTicks?: number;
  sampleSize?: number;
}): Uint8Array {
  const timescale = opts.timescale ?? 1000;
  const sampleDelta = opts.sampleDurationTicks ?? 1000;
  const sampleSize = opts.sampleSize ?? 4;
  const sampleCount = Math.round((opts.durationSeconds * timescale) / sampleDelta);
  const totalTicks = sampleCount * sampleDelta;

  const ftypPayload = new Uint8Array(12);
  writeAscii(ftypPayload, 0, 'M4A ');
  writeAscii(ftypPayload, 8, 'isom');
  const ftyp = mp4Box('ftyp', ftypPayload);

  const mvhd = new Uint8Array(100);
  const mvhdView = new DataView(mvhd.buffer);
  mvhdView.setUint32(12, timescale, false);
  mvhdView.setUint32(16, totalTicks, false);

  const tkhd = new Uint8Array(84);
  const tkhdView = new DataView(tkhd.buffer);
  tkhdView.setUint32(12, 1, false);
  tkhdView.setUint32(20, totalTicks, false);

  const mdhd = new Uint8Array(24);
  const mdhdView = new DataView(mdhd.buffer);
  mdhdView.setUint32(12, timescale, false);
  mdhdView.setUint32(16, totalTicks, false);

  const hdlr = new Uint8Array(24);
  writeAscii(hdlr, 8, opts.handlerType ?? 'soun');

  const smhd = new Uint8Array(8);
  const dinf = mp4Box('dref', new Uint8Array(12));
  const stsd = new Uint8Array(8);
  new DataView(stsd.buffer).setUint32(4, 1, false);

  const stts = new Uint8Array(16);
  const sttsView = new DataView(stts.buffer);
  sttsView.setUint32(4, 1, false);
  sttsView.setUint32(8, sampleCount, false);
  sttsView.setUint32(12, sampleDelta, false);

  const stsc = new Uint8Array(20);
  const stscView = new DataView(stsc.buffer);
  stscView.setUint32(4, 1, false);
  stscView.setUint32(8, 1, false);
  stscView.setUint32(12, sampleCount, false);
  stscView.setUint32(16, 1, false);

  const stsz = new Uint8Array(12);
  const stszView = new DataView(stsz.buffer);
  stszView.setUint32(4, sampleSize, false);
  stszView.setUint32(8, sampleCount, false);

  const buildMoov = (mdatPayloadOffset: number) => {
    const stco = new Uint8Array(12);
    const stcoView = new DataView(stco.buffer);
    stcoView.setUint32(4, 1, false);
    stcoView.setUint32(8, mdatPayloadOffset, false);

    const stbl = mp4Box(
      'stbl',
      concatBytes([
        mp4Box('stsd', stsd),
        mp4Box('stts', stts),
        mp4Box('stsc', stsc),
        mp4Box('stsz', stsz),
        mp4Box('stco', stco),
      ])
    );
    const minf = mp4Box('minf', concatBytes([mp4Box('smhd', smhd), mp4Box('dinf', dinf), stbl]));
    const mdia = mp4Box('mdia', concatBytes([mp4Box('mdhd', mdhd), mp4Box('hdlr', hdlr), minf]));
    const trak = mp4Box('trak', concatBytes([mp4Box('tkhd', tkhd), mdia]));
    return mp4Box('moov', concatBytes([mp4Box('mvhd', mvhd), trak]));
  };

  const placeholderMoov = buildMoov(0);
  const mdatPayloadOffset = ftyp.byteLength + placeholderMoov.byteLength + 8;
  const finalMoov = buildMoov(mdatPayloadOffset);
  const mdat = mp4Box('mdat', new Uint8Array(sampleCount * sampleSize));
  return concatBytes([ftyp, finalMoov, mdat]);
}

function ebmlId(id: number): Uint8Array {
  if (id <= 0xff) return new Uint8Array([id]);
  if (id <= 0xffff) return new Uint8Array([(id >> 8) & 0xff, id & 0xff]);
  if (id <= 0xffffff) return new Uint8Array([(id >> 16) & 0xff, (id >> 8) & 0xff, id & 0xff]);
  return new Uint8Array([(id >>> 24) & 0xff, (id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff]);
}

function ebmlSize(size: number): Uint8Array {
  for (let len = 1; len <= 8; len++) {
    const maxVal = Math.pow(2, 7 * len) - 2;
    if (size <= maxVal) {
      const out = new Uint8Array(len);
      let rem = size;
      for (let i = len - 1; i >= 0; i--) {
        out[i] = rem & 0xff;
        rem = Math.floor(rem / 256);
      }
      out[0] |= 0x80 >> (len - 1);
      return out;
    }
  }
  throw new Error('ebml size overflow');
}

function ebmlEl(id: number, payload: Uint8Array): Uint8Array {
  return concatBytes([ebmlId(id), ebmlSize(payload.byteLength), payload]);
}

function ebmlUint(value: number): Uint8Array {
  if (value === 0) return new Uint8Array([0]);
  const bytes: number[] = [];
  let n = value;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n = Math.floor(n / 256);
  }
  return new Uint8Array(bytes);
}

function createWebmBytes(opts: {
  durationSeconds: number;
  trackType?: number;
  docType?: string;
  clusterStepSeconds?: number;
}): Uint8Array {
  const docTypeBytes = new TextEncoder().encode(opts.docType ?? 'webm');
  const header = ebmlEl(0x1a45dfa3, ebmlEl(0x4282, docTypeBytes));
  const durBytes = new Uint8Array(8);
  new DataView(durBytes.buffer).setFloat64(0, opts.durationSeconds * 1000, false);
  const info = ebmlEl(0x1549a966, concatBytes([ebmlEl(0x2ad7b1, ebmlUint(1_000_000)), ebmlEl(0x4489, durBytes)]));
  const tracks = ebmlEl(0x1654ae6b, ebmlEl(0xae, ebmlEl(0x83, new Uint8Array([opts.trackType ?? 2]))));
  const step = opts.clusterStepSeconds ?? 60;
  const clusters: Uint8Array[] = [];
  for (let t = 0; t <= opts.durationSeconds; t += step) {
    const simpleBlock = new Uint8Array([0x81, 0x00, 0x00, 0x80, 0x01, 0x02]);
    clusters.push(
      ebmlEl(0x1f43b675, concatBytes([ebmlEl(0xe7, ebmlUint(t * 1000)), ebmlEl(0xa3, simpleBlock)]))
    );
  }
  return concatBytes([header, ebmlEl(0x18538067, concatBytes([info, tracks, ...clusters]))]);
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

function createR2Bucket(entries: Record<string, Uint8Array>): R2BucketLike {
  const map = new Map<string, Uint8Array>(Object.entries(entries));
  return {
    async createMultipartUpload(key) {
      return { key, uploadId: 'u1', async complete() { return { key }; }, async abort() {} };
    },
    resumeMultipartUpload(key, uploadId) {
      return { key, uploadId, async complete() { return { key }; }, async abort() {} };
    },
    async head(key) {
      const b = map.get(key);
      return b ? { key, size: b.byteLength, etag: '"e1"' } : null;
    },
    async get(key) {
      const b = map.get(key);
      if (!b) return null;
      const copy = b.slice();
      return {
        size: copy.byteLength,
        async arrayBuffer() {
          return copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength) as ArrayBuffer;
        },
      };
    },
    async delete() {},
  };
}

function setupEnv(bucket?: R2BucketLike) {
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
    AUDIO_BUCKET: bucket,
    BETTER_AUTH_SECRET: TEST_SECRET,
    GOOGLE_CLIENT_ID: 'g',
    GOOGLE_CLIENT_SECRET: 's',
    APP_ORIGIN,
    CLOUD_TRANSCRIPTION_ENABLED: 'true',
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

test('server-side probing ignores forged declaredDurationSeconds across WAV, MP3, M4A, and WebM and rejects caps/short quota', async () => {
  const mp3_7200 = createMp3Bytes(7200);
  const m4a_7200 = createMp4Bytes({ durationSeconds: 7200 });
  const webm_7200 = createWebmBytes({ durationSeconds: 7200 });
  const wav_7200 = createWavBytes(7200, 8000, 8); // 57.6 MB PCM8 mono

  const pMp3 = await probeAudioPayload({
    bytes: mp3_7200,
    declaredMimeType: 'audio/mpeg',
    declaredDurationSeconds: 1,
    planTier: 'coba',
    mode: 'paid',
  });
  assert.ok(pMp3.probedDurationSeconds >= 7199 && pMp3.probedDurationSeconds <= 7200);

  const pM4a = await probeAudioPayload({
    bytes: m4a_7200,
    declaredMimeType: 'audio/mp4',
    declaredDurationSeconds: 1,
    planTier: 'coba',
    mode: 'paid',
  });
  assert.equal(pM4a.probedDurationSeconds, 7200);

  const pWebm = await probeAudioPayload({
    bytes: webm_7200,
    declaredMimeType: 'audio/webm',
    declaredDurationSeconds: 1,
    planTier: 'coba',
    mode: 'paid',
  });
  assert.equal(pWebm.probedDurationSeconds, 7200);

  const pWav = await probeAudioPayload({
    bytes: wav_7200,
    declaredMimeType: 'audio/wav',
    declaredDurationSeconds: 1,
    planTier: 'coba',
    mode: 'paid',
  });
  assert.equal(pWav.probedDurationSeconds, 7200);

  // Over cap (7201s on coba max 7200s) rejected with 413 DURATION_EXCEEDS_CAP
  await assert.rejects(
    () =>
      probeAudioPayload({
        bytes: createMp4Bytes({ durationSeconds: 7201 }),
        declaredMimeType: 'audio/mp4',
        declaredDurationSeconds: 1,
        planTier: 'coba',
        mode: 'paid',
      }),
    (err: unknown) => err instanceof MediaProbeError && err.code === 'DURATION_EXCEEDS_CAP' && err.httpStatus === 413
  );

  // End-to-end HTTP: 2h M4A declared as 1s rejected 402 when only 60s available, settles 7200s when funded
  const { sqlite, db, env } = setupEnv(createR2Bucket({ 'aud/202612/forged.bin': m4a_7200 }));
  try {
    const cookie = await createSession(sqlite, 'u_probe', 'probe@example.com');
    const nowMs = Date.UTC(2026, 11, 29, 1, 0, 0);
    await grantPaidCredits(db, {
      userId: 'u_probe',
      planTier: 'coba',
      addSeconds: 60,
      idempotencyKey: 'grant_short',
      nowMs,
    });

    let providerCalls = 0;
    const mockScribe: CloudTranscriptionProvider = {
      id: 'elevenlabs-scribe',
      transcribe: async () => {
        providerCalls += 1;
        return {
          transcript: {
            provider: 'elevenlabs-scribe',
            language: 'id',
            durationSeconds: 7200,
            segments: [{ speaker: 'Pembicara 1', startSeconds: 1, endSeconds: 10, text: 'Halo' }],
          },
          externalJobId: null,
          metrics: { provider: 'elevenlabs-scribe', latencyMs: 5, durationSeconds: 7200, estimatedCostUsd: 0.4 },
        };
      },
      deleteExternalArtifact: async () => ({ supported: false, deleted: false }),
    };

    const shortRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'paid',
          mimeType: 'audio/mp4',
          durationSeconds: 1,
          audioBase64: toBase64(m4a_7200),
          idempotencyKey: 'idem_short_m4a',
        }),
      }),
      env,
      {
        providers: { 'elevenlabs-scribe': mockScribe, 'assemblyai-universal-2': mockScribe },
        now: () => nowMs,
      }
    );
    assert.equal(shortRes.status, 402);
    assert.equal(((await shortRes.json()) as any).error, 'INSUFFICIENT_QUOTA');
    assert.equal(providerCalls, 0);

    // R2-backed forged declared_duration_seconds = 1 is also rejected with 402
    sqlite
      .prepare(
        `INSERT INTO audio_upload_session (
          id, user_id, r2_key, r2_upload_id, mime_type,
          expected_size_bytes, declared_duration_seconds, part_size_bytes, total_parts,
          fingerprint_version, fingerprint_value, status,
          verified_size_bytes, expires_at, created_at, updated_at, completed_at
        ) VALUES ('upl_forged', 'u_probe', 'aud/202612/forged.bin', 'u1', 'audio/mp4', ?, 1, 8388608, 1, 'v1', ?, 'ready', ?, ?, ?, ?, ?)`
      )
      .run(m4a_7200.byteLength, 'f'.repeat(64), m4a_7200.byteLength, nowMs + 86400_000, nowMs, nowMs, nowMs);

    const r2ShortRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'paid',
          uploadSessionId: 'upl_forged',
          idempotencyKey: 'idem_r2_forged',
        }),
      }),
      env,
      {
        providers: { 'elevenlabs-scribe': mockScribe, 'assemblyai-universal-2': mockScribe },
        signR2GetUrl: async () => 'https://signed.example.com/forged',
        now: () => nowMs,
      }
    );
    assert.equal(r2ShortRes.status, 402);
    assert.equal(providerCalls, 0);

    // Top up to 8060s total -> reserves and settles full 7200s
    await grantPaidCredits(db, {
      userId: 'u_probe',
      planTier: 'coba',
      addSeconds: 8000,
      idempotencyKey: 'grant_full',
      nowMs,
    });
    const fundedRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'paid',
          mimeType: 'audio/mp4',
          durationSeconds: 1,
          audioBase64: toBase64(m4a_7200),
          idempotencyKey: 'idem_funded_m4a',
        }),
      }),
      env,
      {
        providers: { 'elevenlabs-scribe': mockScribe, 'assemblyai-universal-2': mockScribe },
        now: () => nowMs,
      }
    );
    assert.equal(fundedRes.status, 201);
    const fundedBody = (await fundedRes.json()) as any;
    assert.equal(fundedBody.job.reservedSeconds, 7200);
    assert.equal(fundedBody.job.settledSeconds, 7200);
  } finally {
    sqlite.close();
  }
});

test('malformed/forged headers and video containers/tracks fail closed', async () => {
  // Forged WAV byteRate
  const badRateWav = createWavBytes(2);
  new DataView(badRateWav.buffer).setUint32(28, 999999, true);
  await assert.rejects(
    () => probeAudioPayload({ bytes: badRateWav, declaredMimeType: 'audio/wav', planTier: 'coba', mode: 'paid' }),
    (err: unknown) => err instanceof MediaProbeError && err.code === 'INVALID_DURATION'
  );

  // Forged WAV trailing bytes past RIFF size
  const validWav = createWavBytes(2);
  const trailingWav = concatBytes([validWav, new Uint8Array(2048)]);
  await assert.rejects(
    () => probeAudioPayload({ bytes: trailingWav, declaredMimeType: 'audio/wav', planTier: 'coba', mode: 'paid' }),
    (err: unknown) => err instanceof MediaProbeError && err.code === 'INVALID_DURATION'
  );

  // Truncated WAV header
  await assert.rejects(
    () => probeAudioPayload({ bytes: validWav.subarray(0, 20), declaredMimeType: 'audio/wav', planTier: 'coba', mode: 'paid' }),
    (err: unknown) => err instanceof MediaProbeError
  );

  // Truncated MP3 frame
  const mp3 = createMp3Bytes(2);
  await assert.rejects(
    () => probeAudioPayload({ bytes: mp3.subarray(0, mp3.byteLength - 10), declaredMimeType: 'audio/mpeg', planTier: 'coba', mode: 'paid' }),
    (err: unknown) => err instanceof MediaProbeError && err.code === 'INVALID_DURATION'
  );

  // Video MIME types rejected
  await assert.rejects(
    () => probeAudioPayload({ bytes: createWebmBytes({ durationSeconds: 2 }), declaredMimeType: 'video/webm', planTier: 'coba', mode: 'paid' }),
    (err: unknown) => err instanceof MediaProbeError && err.code === 'UNSUPPORTED_FORMAT'
  );
  await assert.rejects(
    () => probeAudioPayload({ bytes: createMp4Bytes({ durationSeconds: 2 }), declaredMimeType: 'video/mp4', planTier: 'coba', mode: 'paid' }),
    (err: unknown) => err instanceof MediaProbeError && err.code === 'UNSUPPORTED_FORMAT'
  );

  // MP4 with vide track rejected
  await assert.rejects(
    () => probeAudioPayload({ bytes: createMp4Bytes({ durationSeconds: 2, handlerType: 'vide' }), declaredMimeType: 'audio/mp4', planTier: 'coba', mode: 'paid' }),
    (err: unknown) => err instanceof MediaProbeError && err.code === 'UNSUPPORTED_FORMAT'
  );

  // WebM with TrackType = 1 (video) rejected & Matroska docType rejected
  await assert.rejects(
    () => probeAudioPayload({ bytes: createWebmBytes({ durationSeconds: 2, trackType: 1 }), declaredMimeType: 'audio/webm', planTier: 'coba', mode: 'paid' }),
    (err: unknown) => err instanceof MediaProbeError && err.code === 'UNSUPPORTED_FORMAT'
  );
  await assert.rejects(
    () => probeAudioPayload({ bytes: createWebmBytes({ durationSeconds: 2, docType: 'matroska' }), declaredMimeType: 'audio/webm', planTier: 'coba', mode: 'paid' }),
    (err: unknown) => err instanceof MediaProbeError && err.code === 'UNSUPPORTED_FORMAT'
  );

  // R2 initiate rejects video/webm
  const { sqlite, env } = setupEnv(createR2Bucket({}));
  try {
    const cookie = await createSession(sqlite, 'u_vid', 'vid@example.com');
    const res = await handleUploadRequest(
      new Request(`${APP_ORIGIN}/api/uploads/initiate`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mimeType: 'video/webm',
          sizeBytes: 1024,
          durationSeconds: 10,
          fingerprintVersion: 'v1',
          fingerprintValue: 'a'.repeat(64),
          mode: 'preview',
        }),
      }),
      env
    );
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as any).error, 'UNSUPPORTED_FORMAT');
  } finally {
    sqlite.close();
  }
});

test('settlement rejects mismatch past tolerance (409) in ledger, sync POST, and async poll GET, and enforces overage balance', async () => {
  const { sqlite, db, env } = setupEnv();
  try {
    const cookie = await createSession(sqlite, 'u_settle', 'settle@example.com');
    const nowMs = Date.UTC(2026, 11, 29, 2, 0, 0);
    await grantPaidCredits(db, {
      userId: 'u_settle',
      planTier: 'coba',
      addSeconds: 100,
      idempotencyKey: 'grant_settle_1',
      nowMs,
    });

    // 1. Direct ledger: reserved 10s, actual 7200s -> 409 SETTLEMENT_DURATION_MISMATCH
    const r1 = await reserveJobQuotaAtomically(db, {
      userId: 'u_settle',
      idempotencyKey: 'idem_ledger_mm',
      requestHash: 'h_mm',
      fileSha256: 's_mm',
      mode: 'paid',
      mimeType: 'audio/wav',
      sizeBytes: 100,
      probedDurationSeconds: 10,
      nowMs,
    });
    await assert.rejects(
      () =>
        settleJobQuotaAtomically(db, {
          jobId: r1.job.id,
          userId: 'u_settle',
          actualDurationSeconds: 7200,
          provider: 'elevenlabs-scribe',
          fallbackUsed: false,
          externalJobId: null,
          transcriptJson: '{}',
          nowMs,
        }),
      (err: unknown) => err instanceof TranscriptionQuotaError && err.code === 'SETTLEMENT_DURATION_MISMATCH' && err.httpStatus === 409
    );
    const jobAfterMm = sqlite.prepare('SELECT status FROM transcription_job WHERE id = ?').get(r1.job.id) as { status: string };
    assert.notEqual(jobAfterMm.status, 'ready');

    // Clean up reservation for next checks
    sqlite.prepare("UPDATE transcription_job SET status = 'failed' WHERE id = ?").run(r1.job.id);
    sqlite.prepare('UPDATE transcription_quota_account SET reserved_seconds = 0, active_paid_jobs = 0 WHERE user_id = ?').run('u_settle');

    // 2. Small overage within tolerance (100s reserved -> 103s actual) with only 100s available -> 402 SETTLEMENT_INSUFFICIENT_QUOTA
    const r2 = await reserveJobQuotaAtomically(db, {
      userId: 'u_settle',
      idempotencyKey: 'idem_ov_short',
      requestHash: 'h_ov',
      fileSha256: 's_ov',
      mode: 'paid',
      mimeType: 'audio/wav',
      sizeBytes: 100,
      probedDurationSeconds: 100,
      nowMs,
    });
    await assert.rejects(
      () =>
        settleJobQuotaAtomically(db, {
          jobId: r2.job.id,
          userId: 'u_settle',
          actualDurationSeconds: 103,
          provider: 'elevenlabs-scribe',
          fallbackUsed: false,
          externalJobId: null,
          transcriptJson: '{}',
          nowMs,
        }),
      (err: unknown) => err instanceof TranscriptionQuotaError && err.code === 'SETTLEMENT_INSUFFICIENT_QUOTA' && err.httpStatus === 402
    );

    // Top up 5s (total 105s available) -> settles full 103s (balance = 2s, ledger delta = -3)
    await grantPaidCredits(db, {
      userId: 'u_settle',
      planTier: 'coba',
      addSeconds: 5,
      idempotencyKey: 'grant_settle_topup',
      nowMs,
    });
    const okSettle = await settleJobQuotaAtomically(db, {
      jobId: r2.job.id,
      userId: 'u_settle',
      actualDurationSeconds: 103,
      provider: 'elevenlabs-scribe',
      fallbackUsed: false,
      externalJobId: null,
      transcriptJson: '{}',
      nowMs,
    });
    assert.equal(okSettle.job.settled_seconds, 103);
    const acct = sqlite.prepare('SELECT available_seconds, reserved_seconds FROM transcription_quota_account WHERE user_id = ?').get('u_settle') as { available_seconds: number; reserved_seconds: number };
    assert.equal(acct.available_seconds, 2);
    assert.equal(acct.reserved_seconds, 0);
    const ledgerRow = sqlite.prepare('SELECT seconds_delta FROM transcription_quota_ledger WHERE idempotency_key = ?').get(`settle:${r2.job.id}`) as { seconds_delta: number };
    assert.equal(ledgerRow.seconds_delta, -3);

    // 3. Sync POST mismatch -> 409 SETTLEMENT_DURATION_MISMATCH + job failed & reserved released
    await grantPaidCredits(db, {
      userId: 'u_settle',
      planTier: 'coba',
      addSeconds: 100,
      idempotencyKey: 'grant_sync_mm',
      nowMs,
    });
    const mismatchProvider: CloudTranscriptionProvider = {
      id: 'elevenlabs-scribe',
      transcribe: async () => ({
        transcript: { provider: 'elevenlabs-scribe', language: 'id', durationSeconds: 7200, segments: [] },
        externalJobId: null,
        metrics: { provider: 'elevenlabs-scribe', latencyMs: 5, durationSeconds: 7200, estimatedCostUsd: 0.4 },
      }),
      submitAsync: async () => ({ externalJobId: 'ext_mm_async', provider: 'elevenlabs-scribe' }),
      pollStatus: async () => ({
        status: 'completed',
        result: {
          externalJobId: 'ext_mm_async',
          transcript: { provider: 'elevenlabs-scribe', language: 'id', durationSeconds: 7200, segments: [] },
          metrics: { provider: 'elevenlabs-scribe', latencyMs: 5, durationSeconds: 7200, estimatedCostUsd: 0.4 },
        },
      }),
      deleteExternalArtifact: async () => ({ supported: true, deleted: true }),
    };
    const deps = {
      providers: { 'elevenlabs-scribe': mismatchProvider, 'assemblyai-universal-2': mismatchProvider },
      now: () => nowMs,
    };

    const syncRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'paid',
          mimeType: 'audio/wav',
          audioBase64: toBase64(createWavBytes(10)),
          idempotencyKey: 'idem_sync_mm',
        }),
      }),
      env,
      deps
    );
    assert.equal(syncRes.status, 409);
    assert.equal(((await syncRes.json()) as any).error, 'SETTLEMENT_DURATION_MISMATCH');
    const syncJob = sqlite.prepare("SELECT status, error_code FROM transcription_job WHERE idempotency_key = 'idem_sync_mm'").get() as { status: string; error_code: string };
    assert.equal(syncJob.status, 'failed');
    assert.equal(syncJob.error_code, 'SETTLEMENT_DURATION_MISMATCH');

    // 4. Async poll GET mismatch -> 409 SETTLEMENT_DURATION_MISMATCH + job failed & reserved released
    const asyncSub = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'paid',
          mimeType: 'audio/wav',
          audioBase64: toBase64(createWavBytes(10)),
          idempotencyKey: 'idem_async_mm',
          async: true,
        }),
      }),
      env,
      deps
    );
    assert.equal(asyncSub.status, 202);
    const asyncJobId = ((await asyncSub.json()) as any).job.id as string;

    const pollRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs/${asyncJobId}`, {
        method: 'GET',
        headers: { Cookie: cookie },
      }),
      env,
      deps
    );
    assert.equal(pollRes.status, 409);
    assert.equal(((await pollRes.json()) as any).error, 'SETTLEMENT_DURATION_MISMATCH');
    const asyncJobRow = sqlite.prepare('SELECT status, error_code FROM transcription_job WHERE id = ?').get(asyncJobId) as { status: string; error_code: string };
    assert.equal(asyncJobRow.status, 'failed');
    assert.equal(asyncJobRow.error_code, 'SETTLEMENT_DURATION_MISMATCH');

    const finalAcct = sqlite.prepare('SELECT available_seconds, reserved_seconds FROM transcription_quota_account WHERE user_id = ?').get('u_settle') as { available_seconds: number; reserved_seconds: number };
    assert.equal(finalAcct.available_seconds, 102);
    assert.equal(finalAcct.reserved_seconds, 0);
  } finally {
    sqlite.close();
  }
});
