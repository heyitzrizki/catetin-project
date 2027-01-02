import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createInterleavingD1Adapter } from '../cloud-model/test-db-helper.ts';
import type { D1Database, Env, R2BucketLike } from '../../worker/env.ts';
import {
  inspectMp3Container,
  inspectMp4Container,
  inspectWavContainer,
  inspectWebmContainer,
  probeAudioPayload,
} from '../../worker/transcription/media-probe.ts';
import { trimAudioForPreview } from '../../worker/transcription/media-trim.ts';
import { truncatePreviewTranscript } from '../../worker/transcription/preview-redactor.ts';
import { grantPaidCredits } from '../../worker/transcription/quota-ledger.ts';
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

function createWavBytes(durationSeconds: number, sampleRate = 8000): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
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
  const frameCount = Math.ceil(durationSeconds / frameDuration);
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
  timescale?: number;
  sampleDurationTicks?: number;
  sampleSize?: number;
  fragmented?: boolean;
}): Uint8Array {
  const timescale = opts.timescale ?? 1000;
  const sampleDelta = opts.sampleDurationTicks ?? 1000; // 1s per sample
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
  writeAscii(hdlr, 8, 'soun');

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
    const moovChildren = [mp4Box('mvhd', mvhd), trak];
    if (opts.fragmented) moovChildren.push(mp4Box('mvex', new Uint8Array(8)));
    return mp4Box('moov', concatBytes(moovChildren));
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

function createWebmBytes(durationSeconds: number, clusterStepSeconds = 5): Uint8Array {
  const docTypeBytes = new TextEncoder().encode('webm');
  const header = ebmlEl(0x1a45dfa3, ebmlEl(0x4282, docTypeBytes));

  const durBytes = new Uint8Array(8);
  new DataView(durBytes.buffer).setFloat64(0, durationSeconds * 1000, false);
  const info = ebmlEl(0x1549a966, concatBytes([ebmlEl(0x2ad7b1, ebmlUint(1_000_000)), ebmlEl(0x4489, durBytes)]));
  const tracks = ebmlEl(0x1654ae6b, ebmlEl(0xae, ebmlEl(0x83, new Uint8Array([2]))));

  const clusters: Uint8Array[] = [];
  for (let t = 0; t <= durationSeconds; t += clusterStepSeconds) {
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

test('trimAudioForPreview physically trims WAV, MP3, M4A, and WebM to <= 180s before upload', () => {
  const wav300 = createWavBytes(300, 8000);
  const wavTrim = trimAudioForPreview(wav300, 'audio/wav', 180);
  assert.equal(wavTrim.trimmed, true);
  assert.ok(wavTrim.bytes.byteLength < wav300.byteLength);
  const wavVerified = inspectWavContainer(wavTrim.bytes);
  assert.ok(wavVerified.durationSeconds <= 180 && wavVerified.durationSeconds >= 179);

  const mp3_360 = createMp3Bytes(360);
  const mp3Trim = trimAudioForPreview(mp3_360, 'audio/mpeg', 180);
  assert.equal(mp3Trim.trimmed, true);
  assert.ok(mp3Trim.bytes.byteLength < mp3_360.byteLength);
  const mp3Verified = inspectMp3Container(mp3Trim.bytes);
  assert.ok(mp3Verified.durationSeconds <= 180 && mp3Verified.durationSeconds >= 179);

  const m4a300 = createMp4Bytes({ durationSeconds: 300 });
  const m4aTrim = trimAudioForPreview(m4a300, 'audio/mp4', 180);
  assert.equal(m4aTrim.trimmed, true);
  assert.ok(m4aTrim.bytes.byteLength < m4a300.byteLength);
  const m4aVerified = inspectMp4Container(m4aTrim.bytes);
  assert.ok(m4aVerified.durationSeconds <= 180 && m4aVerified.durationSeconds >= 179);

  const webm300 = createWebmBytes(300, 5);
  const webmTrim = trimAudioForPreview(webm300, 'audio/webm', 180);
  assert.equal(webmTrim.trimmed, true);
  assert.ok(webmTrim.bytes.byteLength < webm300.byteLength);
  const webmVerified = inspectWebmContainer(webmTrim.bytes);
  assert.ok(webmVerified.durationSeconds <= 180 && webmVerified.durationSeconds >= 175);
});

test('POST /api/transcription/jobs trims direct previews across all 4 formats and rejects fragmented M4A > 180s before calling provider', async () => {
  const cases = [
    { name: 'wav', mime: 'audio/wav', bytes: createWavBytes(300, 8000), inspect: (b: Uint8Array) => inspectWavContainer(b).durationSeconds },
    { name: 'mp3', mime: 'audio/mpeg', bytes: createMp3Bytes(360), inspect: (b: Uint8Array) => inspectMp3Container(b).durationSeconds },
    { name: 'm4a', mime: 'audio/mp4', bytes: createMp4Bytes({ durationSeconds: 300 }), inspect: (b: Uint8Array) => inspectMp4Container(b).durationSeconds },
    { name: 'webm', mime: 'audio/webm', bytes: createWebmBytes(300, 5), inspect: (b: Uint8Array) => inspectWebmContainer(b).durationSeconds },
  ];

  for (const tc of cases) {
    const { sqlite, env } = setupEnv();
    try {
      const cookie = await createSession(sqlite, `u_${tc.name}`, `${tc.name}@example.com`);
      let receivedBytes: Uint8Array | undefined;
      const mockProvider: CloudTranscriptionProvider = {
        id: 'assemblyai-universal-2',
        transcribe: async req => {
          receivedBytes = req.audioBytes;
          return {
            transcript: {
              provider: 'assemblyai-universal-2',
              language: 'id',
              durationSeconds: 180,
              segments: [{ speaker: 'Pembicara 1', startSeconds: 1, endSeconds: 20, text: 'Menit 1 aman.' }],
            },
            externalJobId: `ext_${tc.name}`,
            metrics: { provider: 'assemblyai-universal-2', latencyMs: 5, durationSeconds: 180, estimatedCostUsd: 0.007 },
          };
        },
        deleteExternalArtifact: async () => ({ supported: true, deleted: true }),
      };

      const res = await handleTranscriptionRequest(
        new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
          method: 'POST',
          headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'preview',
            mimeType: tc.mime,
            audioBase64: toBase64(tc.bytes),
            idempotencyKey: `idem_trim_${tc.name}`,
          }),
        }),
        env,
        {
          providers: {
            'elevenlabs-scribe': mockProvider,
            'assemblyai-universal-2': mockProvider,
          },
        }
      );
      assert.equal(res.status, 201, `expected 201 for ${tc.name}`);
      assert.ok(receivedBytes, `provider must receive trimmed bytes for ${tc.name}`);
      assert.ok(receivedBytes!.byteLength < tc.bytes.byteLength, `trimmed bytes must be smaller for ${tc.name}`);
      assert.ok(tc.inspect(receivedBytes!) <= 180, `re-probed duration must be <= 180s for ${tc.name}`);
    } finally {
      sqlite.close();
    }
  }

  // Fragmented M4A > 180s must fail closed before calling provider
  const { sqlite, env } = setupEnv();
  try {
    const cookie = await createSession(sqlite, 'u_frag', 'frag@example.com');
    let providerCalls = 0;
    const mockProvider: CloudTranscriptionProvider = {
      id: 'assemblyai-universal-2',
      transcribe: async () => {
        providerCalls += 1;
        throw new Error('must_not_call');
      },
      deleteExternalArtifact: async () => ({ supported: true, deleted: true }),
    };
    const fragBytes = createMp4Bytes({ durationSeconds: 300, fragmented: true });
    const res = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'preview',
          mimeType: 'audio/mp4',
          audioBase64: toBase64(fragBytes),
          idempotencyKey: 'idem_frag_1',
        }),
      }),
      env,
      {
        providers: {
          'elevenlabs-scribe': mockProvider,
          'assemblyai-universal-2': mockProvider,
        },
      }
    );
    assert.equal(res.status, 400);
    assert.equal(providerCalls, 0);
  } finally {
    sqlite.close();
  }
});

test('R2-backed preview > 180s sends trimmed audioBytes instead of signed R2 URL to AssemblyAI', async () => {
  const m4a300 = createMp4Bytes({ durationSeconds: 300 });
  const r2Key = 'aud/202612/long-preview.bin';
  const bucket: R2BucketLike = {
    async createMultipartUpload(key) {
      return { key, uploadId: 'u1', async complete() { return { key }; }, async abort() {} };
    },
    resumeMultipartUpload(key, uploadId) {
      return { key, uploadId, async complete() { return { key }; }, async abort() {} };
    },
    async head(key) {
      return key === r2Key ? { key, size: m4a300.byteLength, etag: '"e1"' } : null;
    },
    async get(key) {
      if (key !== r2Key) return null;
      const copy = m4a300.slice();
      return {
        size: copy.byteLength,
        async arrayBuffer() {
          return copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength) as ArrayBuffer;
        },
      };
    },
    async delete() {},
  };

  const { sqlite, env } = setupEnv(bucket);
  try {
    const cookie = await createSession(sqlite, 'u_r2_prev', 'r2prev@example.com');
    const nowMs = Date.UTC(2026, 11, 29, 2, 0, 0);
    sqlite
      .prepare(
        `INSERT INTO audio_upload_session (
          id, user_id, r2_key, r2_upload_id, mime_type,
          expected_size_bytes, declared_duration_seconds, part_size_bytes, total_parts,
          fingerprint_version, fingerprint_value, status,
          verified_size_bytes, expires_at, created_at, updated_at, completed_at
        ) VALUES ('upl_long_prev', 'u_r2_prev', ?, 'u1', 'audio/mp4', ?, 1, 8388608, 1, 'v1', ?, 'ready', ?, ?, ?, ?, ?)`
      )
      .run(r2Key, m4a300.byteLength, 'd'.repeat(64), m4a300.byteLength, nowMs + 86400_000, nowMs, nowMs, nowMs);

    let receivedUrl: string | undefined;
    let receivedBytes: Uint8Array | undefined;
    const mockProvider: CloudTranscriptionProvider = {
      id: 'assemblyai-universal-2',
      transcribe: async req => {
        receivedUrl = req.audioUrl;
        receivedBytes = req.audioBytes;
        return {
          transcript: {
            provider: 'assemblyai-universal-2',
            language: 'id',
            durationSeconds: 180,
            segments: [{ speaker: 'Pembicara 1', startSeconds: 1, endSeconds: 15, text: 'Aman' }],
          },
          externalJobId: 'ext_r2_prev',
          metrics: { provider: 'assemblyai-universal-2', latencyMs: 5, durationSeconds: 180, estimatedCostUsd: 0.007 },
        };
      },
      deleteExternalArtifact: async () => ({ supported: true, deleted: true }),
    };

    const res = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'preview',
          uploadSessionId: 'upl_long_prev',
          idempotencyKey: 'idem_r2_prev_1',
        }),
      }),
      env,
      {
        providers: {
          'elevenlabs-scribe': mockProvider,
          'assemblyai-universal-2': mockProvider,
        },
        signR2GetUrl: async () => 'https://signed.example.com/should-not-be-used',
        now: () => nowMs,
      }
    );
    assert.equal(res.status, 201);
    assert.equal(receivedUrl, undefined, 'Signed R2 URL must never be sent for > 180s preview');
    assert.ok(receivedBytes && receivedBytes.byteLength < m4a300.byteLength);
    assert.ok(inspectMp4Container(receivedBytes!).durationSeconds <= 180);
  } finally {
    sqlite.close();
  }
});

test('stored D1 preview transcript never contains text past 180s and export enforces lock + 180s ceiling', async () => {
  const PAST_180_SECRET = 'SECRET_BEYOND_180_SECONDS_MUST_VANISH';
  const STRADDLE_180_BAD = 'STRADDLE_PAST_180_MUST_VANISH';
  const STRADDLE_NO_WORDS = 'STRADDLE_NO_WORDS_MUST_DROP';
  const MIN_2_SECRET = 'SECRET_MINUTE_TWO_LOCKED';

  // Direct unit check on truncatePreviewTranscript
  const truncated = truncatePreviewTranscript(
    {
      provider: 'assemblyai-universal-2',
      language: 'id',
      durationSeconds: 320,
      segments: [
        { speaker: 'Pembicara 1', startSeconds: 5, endSeconds: 20, text: 'Awal.' },
        {
          speaker: 'Pembicara 2',
          startSeconds: 178,
          endSeconds: 183,
          text: `sebelum ${STRADDLE_180_BAD}`,
          words: [
            { text: 'sebelum', startSeconds: 178, endSeconds: 179.5 },
            { text: STRADDLE_180_BAD, startSeconds: 180.1, endSeconds: 182.5 },
          ],
        },
        { speaker: 'Pembicara 1', startSeconds: 179, endSeconds: 185, text: STRADDLE_NO_WORDS },
        { speaker: 'Pembicara 2', startSeconds: 181, endSeconds: 250, text: PAST_180_SECRET },
      ],
    },
    180
  );
  assert.ok(truncated.durationSeconds <= 180);
  const dump = JSON.stringify(truncated);
  assert.equal(dump.includes(PAST_180_SECRET), false);
  assert.equal(dump.includes(STRADDLE_180_BAD), false);
  assert.equal(dump.includes(STRADDLE_NO_WORDS), false);
  assert.ok(dump.includes('sebelum'));

  // Full HTTP flow: sync POST + unlock + export
  const { sqlite, db, env } = setupEnv();
  try {
    const cookie = await createSession(sqlite, 'u_trunc', 'trunc@example.com');
    const nowMs = Date.UTC(2026, 11, 29, 3, 0, 0);
    const mockProvider: CloudTranscriptionProvider = {
      id: 'assemblyai-universal-2',
      transcribe: async () => ({
        transcript: {
          provider: 'assemblyai-universal-2',
          language: 'id',
          durationSeconds: 300,
          segments: [
            { speaker: 'Pembicara 1', startSeconds: 2, endSeconds: 30, text: 'Menit satu aman.' },
            { speaker: 'Pembicara 2', startSeconds: 70, endSeconds: 120, text: MIN_2_SECRET },
            { speaker: 'Pembicara 1', startSeconds: 180, endSeconds: 240, text: PAST_180_SECRET },
          ],
        },
        externalJobId: 'ext_trunc_1',
        metrics: { provider: 'assemblyai-universal-2', latencyMs: 5, durationSeconds: 300, estimatedCostUsd: 0.01 },
      }),
      deleteExternalArtifact: async () => ({ supported: true, deleted: true }),
    };

    const postRes = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'preview',
          mimeType: 'audio/wav',
          audioBase64: toBase64(createWavBytes(200, 8000)),
          idempotencyKey: 'idem_trunc_http',
        }),
      }),
      env,
      {
        providers: {
          'elevenlabs-scribe': mockProvider,
          'assemblyai-universal-2': mockProvider,
        },
        now: () => nowMs,
      }
    );
    assert.equal(postRes.status, 201);
    const postText = await postRes.text();
    assert.equal(postText.includes(MIN_2_SECRET), false);
    assert.equal(postText.includes(PAST_180_SECRET), false);
    const jobId = JSON.parse(postText).job.id as string;

    // Verify D1 stored JSON has zero text past 180s
    const row = sqlite
      .prepare('SELECT full_transcript_json FROM transcription_job WHERE id = ?')
      .get(jobId) as { full_transcript_json: string };
    assert.equal(row.full_transcript_json.includes(PAST_180_SECRET), false);
    const stored = JSON.parse(row.full_transcript_json);
    assert.ok(stored.durationSeconds <= 180);

    // Locked preview export rejected with 403 PREVIEW_EXPORT_LOCKED
    const lockedExport = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs/${jobId}/export?format=txt`, {
        method: 'GET',
        headers: { Cookie: cookie },
      }),
      env,
      { now: () => nowMs }
    );
    assert.equal(lockedExport.status, 403);
    assert.equal(((await lockedExport.json()) as any).error, 'PREVIEW_EXPORT_LOCKED');

    // Grant active entitlement -> unlocks minute 2-3 export, still truncates any stale >180s DB content
    const polluted = JSON.stringify({
      provider: 'assemblyai-universal-2',
      language: 'id',
      durationSeconds: 300,
      segments: [
        { speaker: 'Pembicara 1', startSeconds: 2, endSeconds: 30, text: 'Menit satu aman.' },
        { speaker: 'Pembicara 2', startSeconds: 70, endSeconds: 120, text: MIN_2_SECRET },
        { speaker: 'Pembicara 1', startSeconds: 190, endSeconds: 240, text: PAST_180_SECRET },
      ],
    });
    sqlite.prepare('UPDATE transcription_job SET full_transcript_json = ? WHERE id = ?').run(polluted, jobId);

    await grantPaidCredits(db, {
      userId: 'u_trunc',
      planTier: 'coba',
      addSeconds: 6000,
      idempotencyKey: 'grant_trunc_unlock',
      source: 'midtrans',
      nowMs,
    });

    const unlockedExport = await handleTranscriptionRequest(
      new Request(`${APP_ORIGIN}/api/transcription/jobs/${jobId}/export?format=txt`, {
        method: 'GET',
        headers: { Cookie: cookie },
      }),
      env,
      { now: () => nowMs }
    );
    assert.equal(unlockedExport.status, 200);
    const exportedText = await unlockedExport.text();
    assert.ok(exportedText.includes(MIN_2_SECRET));
    assert.equal(exportedText.includes(PAST_180_SECRET), false);
  } finally {
    sqlite.close();
  }
});
