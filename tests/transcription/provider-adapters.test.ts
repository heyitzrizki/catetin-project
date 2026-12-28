import assert from 'node:assert/strict';
import test from 'node:test';
import { ElevenLabsScribeAdapter } from '../../worker/transcription/elevenlabs-scribe-adapter.ts';
import { AssemblyAIAdapter } from '../../worker/transcription/assemblyai-adapter.ts';
import { routeCloudTranscription } from '../../worker/transcription/router.ts';
import {
  TranscriptionProviderError,
  type ZeroContentProviderLog,
} from '../../worker/transcription/types.ts';

test('ElevenLabs Scribe normalizes diarized segments with word timestamps and missing confidence', async () => {
  const SECRET_TEXT = 'Rahasia wawancara sensitif';
  const FAKE_KEY = 'xi_test_secret_key_never_log';
  const adapter = new ElevenLabsScribeAdapter({
    apiKey: FAKE_KEY,
    fetchImpl: async (url, init) => {
      assert.equal(String(url), 'https://api.elevenlabs.io/v1/speech-to-text');
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers['xi-api-key'], FAKE_KEY);
      return new Response(
        JSON.stringify({
          language_code: 'ind',
          audio_duration: 12.5,
          words: [
            { text: 'Halo', start: 0.5, end: 1.0, type: 'word', speaker_id: 'speaker_0', logprob: -0.1 },
            { text: ' ', start: 1.0, end: 1.1, type: 'spacing', speaker_id: 'speaker_0' },
            { text: 'dunia.', start: 1.1, end: 1.8, type: 'word', speaker_id: 'speaker_0', confidence: 0.92 },
            { text: '(tertawa)', start: 1.9, end: 2.2, type: 'audio_event', speaker_id: 'speaker_0' },
            { text: SECRET_TEXT, start: 3.0, end: 5.5, type: 'word', speaker_id: 'speaker_1' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });

  const res = await adapter.transcribe({
    requestId: 'req_1',
    mode: 'paid',
    audioBytes: new Uint8Array([1, 2, 3, 4]),
    mimeType: 'audio/wav',
    language: 'id',
  });

  assert.equal(res.transcript.provider, 'elevenlabs-scribe');
  assert.equal(res.transcript.language, 'ind');
  assert.equal(res.transcript.durationSeconds, 12.5);
  assert.equal(res.transcript.segments.length, 2);
  assert.equal(res.transcript.segments[0].speaker, 'Pembicara 1');
  assert.equal(res.transcript.segments[0].text, 'Halo dunia.');
  assert.equal(res.transcript.segments[0].words?.length, 2);
  assert.ok((res.transcript.segments[0].confidence ?? 0) > 0.8);
  assert.equal(res.transcript.segments[1].speaker, 'Pembicara 2');
  assert.equal(res.transcript.segments[1].text, SECRET_TEXT);
  assert.equal(res.transcript.segments[1].confidence, undefined);

  // Honest deletion limitation report
  const del = await adapter.deleteExternalArtifact('none');
  assert.equal(del.supported, false);
  assert.equal(del.deleted, false);
  assert.ok(del.limitationNote?.includes('transient'));
});

test('AssemblyAI uploads bytes, enforces audio_end_at preview cap, polls, normalizes utterances, and deletes artifact', async () => {
  const FAKE_KEY = 'aai_test_secret_key_never_log';
  const calls: Array<{ method: string; url: string; body?: string }> = [];
  let pollCount = 0;

  const adapter = new AssemblyAIAdapter({
    apiKey: FAKE_KEY,
    pollIntervalMs: 0,
    sleep: async () => {},
    fetchImpl: async (url, init) => {
      const urlStr = String(url);
      const method = init?.method ?? 'GET';
      calls.push({
        method,
        url: urlStr,
        body: typeof init?.body === 'string' ? init.body : undefined,
      });

      if (urlStr.endsWith('/v2/upload')) {
        return new Response(JSON.stringify({ upload_url: 'https://cdn.assemblyai.com/upload/abc' }), { status: 200 });
      }
      if (urlStr.endsWith('/v2/transcript') && method === 'POST') {
        const parsed = JSON.parse(String(init?.body));
        assert.equal(parsed.speech_model, 'universal');
        assert.equal(parsed.speaker_labels, true);
        assert.equal(parsed.audio_end_at, 180000);
        return new Response(JSON.stringify({ id: 'job_aai_123', status: 'queued' }), { status: 200 });
      }
      if (urlStr.endsWith('/v2/transcript/job_aai_123') && method === 'GET') {
        pollCount += 1;
        if (pollCount === 1) {
          return new Response(JSON.stringify({ id: 'job_aai_123', status: 'processing' }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            id: 'job_aai_123',
            status: 'completed',
            language_code: 'id',
            audio_duration: 180,
            utterances: [
              {
                speaker: 'A',
                start: 1000,
                end: 4500,
                text: 'Selamat datang di diskusi.',
                confidence: 0.91,
                words: [{ text: 'Selamat', start: 1000, end: 1800, confidence: 0.91 }],
              },
              {
                speaker: 'B',
                start: 62000,
                end: 68000,
                text: 'Terima kasih atas waktunya.',
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (urlStr.endsWith('/v2/transcript/job_aai_123') && method === 'DELETE') {
        return new Response(JSON.stringify({ id: 'job_aai_123', status: 'completed' }), { status: 200 });
      }
      return new Response('unexpected', { status: 500 });
    },
  });

  const res = await adapter.transcribe({
    requestId: 'req_prev',
    mode: 'preview',
    audioBytes: new Uint8Array([9, 8, 7]),
    mimeType: 'audio/mp3',
    maxDurationSeconds: 180,
  });

  assert.equal(res.externalJobId, 'job_aai_123');
  assert.equal(res.transcript.provider, 'assemblyai-universal-2');
  assert.equal(res.transcript.segments.length, 2);
  assert.equal(res.transcript.segments[0].speaker, 'Pembicara 1');
  assert.equal(res.transcript.segments[0].startSeconds, 1);
  assert.equal(res.transcript.segments[0].endSeconds, 4.5);
  assert.equal(res.transcript.segments[1].speaker, 'Pembicara 2');
  assert.equal(res.transcript.segments[1].confidence, undefined);

  const del = await adapter.deleteExternalArtifact('job_aai_123');
  assert.equal(del.supported, true);
  assert.equal(del.deleted, true);
  assert.ok(calls.some(c => c.method === 'DELETE' && c.url.endsWith('/v2/transcript/job_aai_123')));
});

test('adapter maps auth, rate limit, server error, malformed JSON, and timeout without leaking content or keys', async () => {
  const SECRET_BODY = 'SUPER_PRIVATE_TRANSCRIPT_TEXT_XYZ';
  const FAKE_KEY = 'xi_super_secret';

  const makeAdapter = (fetchImpl: any, defaultTimeoutMs = 50) =>
    new ElevenLabsScribeAdapter({ apiKey: FAKE_KEY, fetchImpl, defaultTimeoutMs });

  const cases: Array<{ status: number; body: string; expectedCode: string }> = [
    { status: 401, body: SECRET_BODY, expectedCode: 'PROVIDER_AUTH_FAILED' },
    { status: 429, body: SECRET_BODY, expectedCode: 'PROVIDER_RATE_LIMITED' },
    { status: 503, body: SECRET_BODY, expectedCode: 'PROVIDER_UNAVAILABLE' },
    { status: 200, body: '{not valid json ' + SECRET_BODY, expectedCode: 'PROVIDER_MALFORMED_RESPONSE' },
  ];

  for (const c of cases) {
    const adapter = makeAdapter(async () => new Response(c.body, { status: c.status }));
    await assert.rejects(
      () => adapter.transcribe({ requestId: 'r', mode: 'paid', audioBytes: new Uint8Array([1]), mimeType: 'audio/wav' }),
      (err: unknown) => {
        assert.ok(err instanceof TranscriptionProviderError);
        assert.equal(err.code, c.expectedCode);
        assert.equal(err.message.includes(SECRET_BODY), false);
        assert.equal(err.message.includes(FAKE_KEY), false);
        return true;
      }
    );
  }

  // Timeout case
  const slowAdapter = makeAdapter(
    (_url: unknown, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const e = new Error('aborted');
          e.name = 'AbortError';
          reject(e);
        });
      }),
    20
  );
  await assert.rejects(
    () => slowAdapter.transcribe({ requestId: 'r_to', mode: 'paid', audioBytes: new Uint8Array([1]), mimeType: 'audio/wav' }),
    (err: unknown) => err instanceof TranscriptionProviderError && err.code === 'PROVIDER_TIMEOUT'
  );
});

test('router enforces preview-only AssemblyAI, Scribe-first paid, single fallback, and zero-content logs', async () => {
  const logs: ZeroContentProviderLog[] = [];
  let scribeCalls = 0;
  let aaiCalls = 0;
  let aaiMaxDur: number | undefined;
  let scribeShouldFail = false;
  const SECRET_TEXT = 'KALIMAT_RAHASIA_PENGGUNA';

  const providers = {
    'elevenlabs-scribe': {
      id: 'elevenlabs-scribe' as const,
      transcribe: async () => {
        scribeCalls += 1;
        if (scribeShouldFail) {
          throw new TranscriptionProviderError('PROVIDER_UNAVAILABLE', 'elevenlabs-scribe');
        }
        return {
          transcript: {
            provider: 'elevenlabs-scribe' as const,
            language: 'id',
            durationSeconds: 60,
            segments: [{ speaker: 'Pembicara 1', startSeconds: 0, endSeconds: 10, text: SECRET_TEXT }],
          },
          externalJobId: null,
          metrics: { provider: 'elevenlabs-scribe' as const, latencyMs: 50, durationSeconds: 60, estimatedCostUsd: 0.0036 },
        };
      },
      deleteExternalArtifact: async () => ({ supported: false, deleted: false }),
    },
    'assemblyai-universal-2': {
      id: 'assemblyai-universal-2' as const,
      transcribe: async (req: any) => {
        aaiCalls += 1;
        aaiMaxDur = req.maxDurationSeconds;
        return {
          transcript: {
            provider: 'assemblyai-universal-2' as const,
            language: 'id',
            durationSeconds: 180,
            segments: [{ speaker: 'Pembicara 1', startSeconds: 0, endSeconds: 10, text: SECRET_TEXT }],
          },
          externalJobId: 'aai_job_1',
          metrics: { provider: 'assemblyai-universal-2' as const, latencyMs: 80, durationSeconds: 180, estimatedCostUsd: 0.0075 },
        };
      },
      deleteExternalArtifact: async () => ({ supported: true, deleted: true }),
    },
  };

  // 1. Preview calls AssemblyAI ONLY, capped at 180s
  const prevRes = await routeCloudTranscription(
    { requestId: 'req_p', mode: 'preview', audioBytes: new Uint8Array([1]), mimeType: 'audio/mp3', maxDurationSeconds: 900 },
    { providers, onLog: entry => logs.push(entry) }
  );
  assert.equal(prevRes.transcript.provider, 'assemblyai-universal-2');
  assert.equal(scribeCalls, 0);
  assert.equal(aaiCalls, 1);
  assert.equal(aaiMaxDur, 180);

  // 2. Paid job uses Scribe only when Scribe succeeds
  scribeCalls = 0;
  aaiCalls = 0;
  const paidOk = await routeCloudTranscription(
    { requestId: 'req_paid_1', mode: 'paid', audioBytes: new Uint8Array([1]), mimeType: 'audio/mp3' },
    { providers, onLog: entry => logs.push(entry) }
  );
  assert.equal(paidOk.transcript.provider, 'elevenlabs-scribe');
  assert.equal(paidOk.fallbackUsed, false);
  assert.equal(paidOk.attempts, 1);
  assert.equal(scribeCalls, 1);
  assert.equal(aaiCalls, 0);

  // 3. Paid job falls back once to AssemblyAI when Scribe fails
  scribeCalls = 0;
  aaiCalls = 0;
  scribeShouldFail = true;
  const paidFallback = await routeCloudTranscription(
    { requestId: 'req_paid_2', mode: 'paid', audioBytes: new Uint8Array([1]), mimeType: 'audio/mp3' },
    { providers, onLog: entry => logs.push(entry) }
  );
  assert.equal(paidFallback.transcript.provider, 'assemblyai-universal-2');
  assert.equal(paidFallback.fallbackUsed, true);
  assert.equal(paidFallback.attempts, 2);
  assert.equal(scribeCalls, 1);
  assert.equal(aaiCalls, 1);

  // 4. Verify zero-content logs
  const serializedLogs = JSON.stringify(logs);
  assert.equal(serializedLogs.includes(SECRET_TEXT), false);
});
