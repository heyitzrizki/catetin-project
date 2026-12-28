import type {
  CloudTranscript,
  CloudTranscriptSegment,
  TranscriptWord,
} from '../../src/lib/cloud-transcript.ts';
import { normalizeSpeakerLabel } from '../../src/lib/cloud-transcript.ts';
import {
  estimateProviderCostUsd,
  mapHttpStatusToErrorCode,
  TranscriptionProviderError,
  type AsyncPollResult,
  type AsyncSubmitResult,
  type CloudTranscriptionProvider,
  type FetchLike,
  type ProviderDeleteResult,
  type ProviderTranscribeRequest,
  type ProviderTranscribeResult,
} from './types.ts';

export interface AssemblyAIAdapterOptions {
  apiKey: string;
  fetchImpl?: FetchLike;
  baseUrl?: string;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
  defaultTimeoutMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

interface RawAssemblyAIWord {
  text?: unknown;
  start?: unknown;
  end?: unknown;
  confidence?: unknown;
  speaker?: unknown;
}

function msToSeconds(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.round(value) / 1000;
}

function normalizeWords(rawWords: unknown): TranscriptWord[] | undefined {
  if (!Array.isArray(rawWords) || rawWords.length === 0) return undefined;
  const words: TranscriptWord[] = [];
  for (const item of rawWords) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as RawAssemblyAIWord;
    if (typeof obj.text !== 'string' || !obj.text.length) continue;
    const startSeconds = msToSeconds(obj.start);
    const endSeconds = msToSeconds(obj.end);
    if (startSeconds === null || endSeconds === null || endSeconds < startSeconds) continue;
    const entry: TranscriptWord = { text: obj.text, startSeconds, endSeconds };
    if (
      typeof obj.confidence === 'number' &&
      Number.isFinite(obj.confidence) &&
      obj.confidence >= 0 &&
      obj.confidence <= 1
    ) {
      entry.confidence = obj.confidence;
    }
    words.push(entry);
  }
  return words.length > 0 ? words : undefined;
}

export function normalizeAssemblyAIResponse(
  rawPayload: unknown,
  fallbackLanguage = 'id'
): CloudTranscript {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', 'assemblyai-universal-2');
  }
  const payload = rawPayload as Record<string, unknown>;
  const language =
    typeof payload.language_code === 'string' && payload.language_code.trim()
      ? payload.language_code.trim()
      : fallbackLanguage;

  const speakerMap = new Map<string, string>();
  const segments: CloudTranscriptSegment[] = [];

  if (Array.isArray(payload.utterances) && payload.utterances.length > 0) {
    for (const item of payload.utterances) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const utt = item as Record<string, unknown>;
      if (typeof utt.text !== 'string' || !utt.text.trim()) continue;
      const startSeconds = msToSeconds(utt.start);
      const endSeconds = msToSeconds(utt.end);
      if (startSeconds === null || endSeconds === null || endSeconds < startSeconds) continue;

      const segment: CloudTranscriptSegment = {
        speaker: normalizeSpeakerLabel(
          typeof utt.speaker === 'string' || typeof utt.speaker === 'number' ? utt.speaker : 'A',
          speakerMap
        ),
        startSeconds,
        endSeconds,
        text: utt.text.trim(),
      };
      if (
        typeof utt.confidence === 'number' &&
        Number.isFinite(utt.confidence) &&
        utt.confidence >= 0 &&
        utt.confidence <= 1
      ) {
        segment.confidence = utt.confidence;
      }
      const words = normalizeWords(utt.words);
      if (words) {
        segment.words = words;
      }
      segments.push(segment);
    }
  }

  if (segments.length === 0) {
    if (typeof payload.text === 'string' && payload.text.trim()) {
      const words = normalizeWords(payload.words);
      const durationFallback =
        typeof payload.audio_duration === 'number' && Number.isFinite(payload.audio_duration) && payload.audio_duration >= 0
          ? payload.audio_duration
          : words?.[words.length - 1]?.endSeconds ?? 0;
      const segment: CloudTranscriptSegment = {
        speaker: 'Pembicara 1',
        startSeconds: words?.[0]?.startSeconds ?? 0,
        endSeconds: Math.max(words?.[0]?.startSeconds ?? 0, durationFallback),
        text: payload.text.trim(),
      };
      if (
        typeof payload.confidence === 'number' &&
        Number.isFinite(payload.confidence) &&
        payload.confidence >= 0 &&
        payload.confidence <= 1
      ) {
        segment.confidence = payload.confidence;
      }
      if (words) segment.words = words;
      segments.push(segment);
    } else {
      throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', 'assemblyai-universal-2');
    }
  }

  const maxSegmentEnd = segments.reduce((max, s) => Math.max(max, s.endSeconds), 0);
  const durationSeconds =
    typeof payload.audio_duration === 'number' && Number.isFinite(payload.audio_duration) && payload.audio_duration >= 0
      ? payload.audio_duration
      : maxSegmentEnd;

  return {
    provider: 'assemblyai-universal-2',
    language,
    durationSeconds,
    segments,
  };
}

export class AssemblyAIAdapter implements CloudTranscriptionProvider {
  readonly id = 'assemblyai-universal-2' as const;
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;
  private readonly baseUrl: string;
  private readonly pollIntervalMs: number;
  private readonly maxPollAttempts: number;
  private readonly defaultTimeoutMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: AssemblyAIAdapterOptions) {
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.baseUrl = (options.baseUrl ?? 'https://api.assemblyai.com').replace(/\/+$/, '');
    this.pollIntervalMs = options.pollIntervalMs ?? 1500;
    this.maxPollAttempts = options.maxPollAttempts ?? 80;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 120_000;
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  }

  async transcribe(request: ProviderTranscribeRequest): Promise<ProviderTranscribeResult> {
    if (!this.apiKey || !this.apiKey.trim()) {
      throw new TranscriptionProviderError('PROVIDER_AUTH_FAILED', this.id, { retryable: false });
    }
    if (!request.audioBytes && !request.audioUrl) {
      throw new TranscriptionProviderError('PROVIDER_INVALID_REQUEST', this.id, { retryable: false });
    }

    const startedAt = this.now();
    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      let audioUrl = request.audioUrl;
      if (!audioUrl && request.audioBytes) {
        const uploadRes = await this.fetchImpl(`${this.baseUrl}/v2/upload`, {
          method: 'POST',
          headers: {
            authorization: this.apiKey,
            'content-type': 'application/octet-stream',
          },
          body: request.audioBytes.buffer.slice(
            request.audioBytes.byteOffset,
            request.audioBytes.byteOffset + request.audioBytes.byteLength
          ) as ArrayBuffer,
          signal: controller.signal,
        });
        if (!uploadRes.ok) {
          throw new TranscriptionProviderError(mapHttpStatusToErrorCode(uploadRes.status), this.id, {
            httpStatus: uploadRes.status,
          });
        }
        let uploadJson: unknown;
        try {
          uploadJson = await uploadRes.json();
        } catch {
          throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', this.id);
        }
        if (
          !uploadJson ||
          typeof uploadJson !== 'object' ||
          typeof (uploadJson as Record<string, unknown>).upload_url !== 'string'
        ) {
          throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', this.id);
        }
        audioUrl = (uploadJson as Record<string, string>).upload_url;
      }

      const createBody: Record<string, unknown> = {
        audio_url: audioUrl,
        speech_model: 'universal',
        speaker_labels: true,
      };
      if (request.language) {
        createBody.language_code = request.language;
      } else {
        createBody.language_detection = true;
      }
      if (
        typeof request.maxDurationSeconds === 'number' &&
        Number.isFinite(request.maxDurationSeconds) &&
        request.maxDurationSeconds > 0
      ) {
        // Server-side duration cutoff before provider transcription (used to cap preview at 3 minutes).
        createBody.audio_end_at = Math.round(request.maxDurationSeconds * 1000);
      }

      const createRes = await this.fetchImpl(`${this.baseUrl}/v2/transcript`, {
        method: 'POST',
        headers: {
          authorization: this.apiKey,
          'content-type': 'application/json',
        },
        body: JSON.stringify(createBody),
        signal: controller.signal,
      });

      if (!createRes.ok) {
        throw new TranscriptionProviderError(mapHttpStatusToErrorCode(createRes.status), this.id, {
          httpStatus: createRes.status,
        });
      }

      let createJson: unknown;
      try {
        createJson = await createRes.json();
      } catch {
        throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', this.id);
      }
      const jobId =
        createJson && typeof createJson === 'object'
          ? (createJson as Record<string, unknown>).id
          : undefined;
      if (typeof jobId !== 'string' || !jobId.trim()) {
        throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', this.id);
      }

      let finalPayload: Record<string, unknown> | null = null;
      for (let attempt = 0; attempt < this.maxPollAttempts; attempt++) {
        if (controller.signal.aborted) {
          throw new TranscriptionProviderError('PROVIDER_TIMEOUT', this.id);
        }
        const pollRes = await this.fetchImpl(`${this.baseUrl}/v2/transcript/${encodeURIComponent(jobId)}`, {
          method: 'GET',
          headers: { authorization: this.apiKey },
          signal: controller.signal,
        });
        if (!pollRes.ok) {
          throw new TranscriptionProviderError(mapHttpStatusToErrorCode(pollRes.status), this.id, {
            httpStatus: pollRes.status,
          });
        }
        let pollJson: unknown;
        try {
          pollJson = await pollRes.json();
        } catch {
          throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', this.id);
        }
        if (!pollJson || typeof pollJson !== 'object' || Array.isArray(pollJson)) {
          throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', this.id);
        }
        const statusObj = pollJson as Record<string, unknown>;
        if (statusObj.status === 'completed') {
          finalPayload = statusObj;
          break;
        }
        if (statusObj.status === 'error') {
          throw new TranscriptionProviderError('PROVIDER_JOB_FAILED', this.id);
        }
        if (attempt + 1 < this.maxPollAttempts && this.pollIntervalMs > 0) {
          await this.sleep(this.pollIntervalMs);
        }
      }

      if (!finalPayload) {
        throw new TranscriptionProviderError('PROVIDER_TIMEOUT', this.id);
      }

      const transcript = normalizeAssemblyAIResponse(finalPayload, request.language ?? 'id');
      const latencyMs = Math.max(0, this.now() - startedAt);
      const effectiveDuration =
        request.maxDurationSeconds !== undefined
          ? Math.min(transcript.durationSeconds, request.maxDurationSeconds)
          : transcript.durationSeconds;

      return {
        transcript,
        externalJobId: jobId,
        metrics: {
          provider: this.id,
          latencyMs,
          durationSeconds: effectiveDuration,
          estimatedCostUsd: estimateProviderCostUsd(this.id, effectiveDuration),
        },
      };
    } catch (err) {
      if (err instanceof TranscriptionProviderError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new TranscriptionProviderError('PROVIDER_TIMEOUT', this.id);
      }
      throw new TranscriptionProviderError('PROVIDER_NETWORK_ERROR', this.id);
    } finally {
      clearTimeout(timer);
    }
  }

  async submitAsync(request: ProviderTranscribeRequest): Promise<AsyncSubmitResult> {
    if (!this.apiKey || !this.apiKey.trim()) {
      throw new TranscriptionProviderError('PROVIDER_AUTH_FAILED', this.id, { retryable: false });
    }
    if (!request.audioBytes && !request.audioUrl) {
      throw new TranscriptionProviderError('PROVIDER_INVALID_REQUEST', this.id, { retryable: false });
    }

    const timeoutMs = request.timeoutMs ?? 30_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      let audioUrl = request.audioUrl;
      if (!audioUrl && request.audioBytes) {
        const uploadRes = await this.fetchImpl(`${this.baseUrl}/v2/upload`, {
          method: 'POST',
          headers: {
            authorization: this.apiKey,
            'content-type': 'application/octet-stream',
          },
          body: request.audioBytes.buffer.slice(
            request.audioBytes.byteOffset,
            request.audioBytes.byteOffset + request.audioBytes.byteLength
          ) as ArrayBuffer,
          signal: controller.signal,
        });
        if (!uploadRes.ok) {
          throw new TranscriptionProviderError(mapHttpStatusToErrorCode(uploadRes.status), this.id, {
            httpStatus: uploadRes.status,
          });
        }
        let uploadJson: unknown;
        try {
          uploadJson = await uploadRes.json();
        } catch {
          throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', this.id);
        }
        if (
          !uploadJson ||
          typeof uploadJson !== 'object' ||
          typeof (uploadJson as Record<string, unknown>).upload_url !== 'string'
        ) {
          throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', this.id);
        }
        audioUrl = (uploadJson as Record<string, string>).upload_url;
      }

      const createBody: Record<string, unknown> = {
        audio_url: audioUrl,
        speech_model: 'universal',
        speaker_labels: true,
      };
      if (request.language) {
        createBody.language_code = request.language;
      } else {
        createBody.language_detection = true;
      }
      if (
        typeof request.maxDurationSeconds === 'number' &&
        Number.isFinite(request.maxDurationSeconds) &&
        request.maxDurationSeconds > 0
      ) {
        createBody.audio_end_at = Math.round(request.maxDurationSeconds * 1000);
      }

      const createRes = await this.fetchImpl(`${this.baseUrl}/v2/transcript`, {
        method: 'POST',
        headers: {
          authorization: this.apiKey,
          'content-type': 'application/json',
        },
        body: JSON.stringify(createBody),
        signal: controller.signal,
      });
      if (!createRes.ok) {
        throw new TranscriptionProviderError(mapHttpStatusToErrorCode(createRes.status), this.id, {
          httpStatus: createRes.status,
        });
      }
      let createJson: unknown;
      try {
        createJson = await createRes.json();
      } catch {
        throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', this.id);
      }
      const jobId =
        createJson && typeof createJson === 'object'
          ? (createJson as Record<string, unknown>).id
          : undefined;
      if (typeof jobId !== 'string' || !jobId.trim()) {
        throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', this.id);
      }
      return { externalJobId: jobId, provider: this.id };
    } catch (err) {
      if (err instanceof TranscriptionProviderError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new TranscriptionProviderError('PROVIDER_TIMEOUT', this.id);
      }
      throw new TranscriptionProviderError('PROVIDER_NETWORK_ERROR', this.id);
    } finally {
      clearTimeout(timer);
    }
  }

  async pollStatus(
    externalJobId: string,
    options?: { language?: string; maxDurationSeconds?: number }
  ): Promise<AsyncPollResult> {
    if (!this.apiKey || !this.apiKey.trim()) {
      throw new TranscriptionProviderError('PROVIDER_AUTH_FAILED', this.id, { retryable: false });
    }
    if (!externalJobId || !externalJobId.trim()) {
      throw new TranscriptionProviderError('PROVIDER_INVALID_REQUEST', this.id, { retryable: false });
    }

    const startedAt = this.now();
    const pollRes = await this.fetchImpl(
      `${this.baseUrl}/v2/transcript/${encodeURIComponent(externalJobId)}`,
      {
        method: 'GET',
        headers: { authorization: this.apiKey },
      }
    );
    if (!pollRes.ok) {
      throw new TranscriptionProviderError(mapHttpStatusToErrorCode(pollRes.status), this.id, {
        httpStatus: pollRes.status,
      });
    }
    let pollJson: unknown;
    try {
      pollJson = await pollRes.json();
    } catch {
      throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', this.id);
    }
    if (!pollJson || typeof pollJson !== 'object' || Array.isArray(pollJson)) {
      throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', this.id);
    }
    const statusObj = pollJson as Record<string, unknown>;
    if (statusObj.status === 'error') {
      return { status: 'failed', errorCode: 'PROVIDER_JOB_FAILED' };
    }
    if (statusObj.status !== 'completed') {
      return { status: 'processing' };
    }

    const transcript = normalizeAssemblyAIResponse(statusObj, options?.language ?? 'id');
    const latencyMs = Math.max(0, this.now() - startedAt);
    const effectiveDuration =
      options?.maxDurationSeconds !== undefined
        ? Math.min(transcript.durationSeconds, options.maxDurationSeconds)
        : transcript.durationSeconds;

    return {
      status: 'completed',
      result: {
        transcript,
        externalJobId,
        metrics: {
          provider: this.id,
          latencyMs,
          durationSeconds: effectiveDuration,
          estimatedCostUsd: estimateProviderCostUsd(this.id, effectiveDuration),
        },
      },
    };
  }

  async deleteExternalArtifact(externalJobId: string): Promise<ProviderDeleteResult> {
    if (!this.apiKey || !this.apiKey.trim() || !externalJobId.trim()) {
      return {
        supported: true,
        deleted: false,
        limitationNote: 'AssemblyAI deletion skipped because credentials or external job ID were missing.',
      };
    }
    try {
      const res = await this.fetchImpl(
        `${this.baseUrl}/v2/transcript/${encodeURIComponent(externalJobId)}`,
        {
          method: 'DELETE',
          headers: { authorization: this.apiKey },
        }
      );
      return {
        supported: true,
        deleted: res.ok,
        ...(res.ok ? {} : { limitationNote: `AssemblyAI deletion request returned HTTP ${res.status}.` }),
      };
    } catch {
      return {
        supported: true,
        deleted: false,
        limitationNote: 'AssemblyAI deletion request encountered a network error.',
      };
    }
  }
}
