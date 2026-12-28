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
  type CloudTranscriptionProvider,
  type FetchLike,
  type ProviderDeleteResult,
  type ProviderTranscribeRequest,
  type ProviderTranscribeResult,
} from './types.ts';

export interface ElevenLabsScribeAdapterOptions {
  apiKey: string;
  fetchImpl?: FetchLike;
  baseUrl?: string;
  defaultTimeoutMs?: number;
  now?: () => number;
}

interface RawScribeWord {
  text?: unknown;
  start?: unknown;
  end?: unknown;
  type?: unknown;
  speaker_id?: unknown;
  confidence?: unknown;
  logprob?: unknown;
}

function resolveWordConfidence(raw: RawScribeWord): number | undefined {
  if (
    typeof raw.confidence === 'number' &&
    Number.isFinite(raw.confidence) &&
    raw.confidence >= 0 &&
    raw.confidence <= 1
  ) {
    return raw.confidence;
  }
  if (typeof raw.logprob === 'number' && Number.isFinite(raw.logprob) && raw.logprob <= 0) {
    const prob = Math.exp(raw.logprob);
    if (Number.isFinite(prob)) {
      return Math.max(0, Math.min(1, Math.round(prob * 10000) / 10000));
    }
  }
  return undefined;
}

function joinSegmentText(tokens: string[]): string {
  return tokens
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeElevenLabsScribeResponse(
  rawPayload: unknown,
  fallbackLanguage = 'id'
): CloudTranscript {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', 'elevenlabs-scribe');
  }
  const payload = rawPayload as Record<string, unknown>;
  const language =
    typeof payload.language_code === 'string' && payload.language_code.trim()
      ? payload.language_code.trim()
      : fallbackLanguage;

  const rawWords = payload.words;
  const speakerMap = new Map<string, string>();
  const segments: CloudTranscriptSegment[] = [];

  if (Array.isArray(rawWords) && rawWords.length > 0) {
    let currentSpeaker: string | null = null;
    let currentStart = 0;
    let currentEnd = 0;
    let currentTokens: string[] = [];
    let currentWords: TranscriptWord[] = [];

    const flush = () => {
      const text = joinSegmentText(currentTokens);
      if (!text || !currentSpeaker) return;
      const scored = currentWords.filter(w => typeof w.confidence === 'number');
      const avgConfidence =
        scored.length > 0
          ? Math.round(
              (scored.reduce((acc, w) => acc + (w.confidence ?? 0), 0) / scored.length) * 10000
            ) / 10000
          : undefined;

      const segment: CloudTranscriptSegment = {
        speaker: currentSpeaker,
        startSeconds: Math.max(0, currentStart),
        endSeconds: Math.max(currentStart, currentEnd),
        text,
      };
      if (avgConfidence !== undefined) {
        segment.confidence = avgConfidence;
      }
      if (currentWords.length > 0) {
        segment.words = currentWords;
      }
      segments.push(segment);
      currentTokens = [];
      currentWords = [];
    };

    for (const item of rawWords) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const wordObj = item as RawScribeWord;
      const tokenType = typeof wordObj.type === 'string' ? wordObj.type : 'word';
      if (tokenType === 'audio_event') continue;

      const rawText = typeof wordObj.text === 'string' ? wordObj.text : '';
      if (!rawText) continue;

      const start =
        typeof wordObj.start === 'number' && Number.isFinite(wordObj.start) && wordObj.start >= 0
          ? wordObj.start
          : currentEnd;
      const end =
        typeof wordObj.end === 'number' && Number.isFinite(wordObj.end) && wordObj.end >= start
          ? wordObj.end
          : start;

      const speaker = normalizeSpeakerLabel(
        typeof wordObj.speaker_id === 'string' || typeof wordObj.speaker_id === 'number'
          ? wordObj.speaker_id
          : 'speaker_0',
        speakerMap
      );

      if (tokenType === 'spacing') {
        if (currentSpeaker === speaker && currentTokens.length > 0) {
          currentTokens.push(rawText);
        }
        continue;
      }

      if (currentSpeaker !== null && speaker !== currentSpeaker) {
        flush();
      }
      if (currentTokens.length === 0) {
        currentSpeaker = speaker;
        currentStart = start;
      }
      currentEnd = Math.max(currentEnd, end);

      const needsSpace =
        currentTokens.length > 0 &&
        !/\s$/.test(currentTokens[currentTokens.length - 1]) &&
        !/^[.,!?;:)\]]/.test(rawText);
      if (needsSpace) {
        currentTokens.push(' ');
      }
      currentTokens.push(rawText);

      const wordEntry: TranscriptWord = {
        text: rawText,
        startSeconds: start,
        endSeconds: end,
      };
      const conf = resolveWordConfidence(wordObj);
      if (conf !== undefined) {
        wordEntry.confidence = conf;
      }
      currentWords.push(wordEntry);
    }
    flush();
  } else if (typeof payload.text === 'string' && payload.text.trim()) {
    const duration =
      typeof payload.audio_duration === 'number' && Number.isFinite(payload.audio_duration) && payload.audio_duration >= 0
        ? payload.audio_duration
        : 0;
    segments.push({
      speaker: 'Pembicara 1',
      startSeconds: 0,
      endSeconds: duration,
      text: payload.text.trim(),
    });
  } else {
    throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', 'elevenlabs-scribe');
  }

  const maxSegmentEnd = segments.reduce((max, s) => Math.max(max, s.endSeconds), 0);
  const durationSeconds =
    typeof payload.audio_duration === 'number' && Number.isFinite(payload.audio_duration) && payload.audio_duration >= 0
      ? payload.audio_duration
      : maxSegmentEnd;

  return {
    provider: 'elevenlabs-scribe',
    language,
    durationSeconds,
    segments,
  };
}

export class ElevenLabsScribeAdapter implements CloudTranscriptionProvider {
  readonly id = 'elevenlabs-scribe' as const;
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;
  private readonly baseUrl: string;
  private readonly defaultTimeoutMs: number;
  private readonly now: () => number;

  constructor(options: ElevenLabsScribeAdapterOptions) {
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.baseUrl = (options.baseUrl ?? 'https://api.elevenlabs.io').replace(/\/+$/, '');
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 120_000;
    this.now = options.now ?? (() => Date.now());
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
      const form = new FormData();
      form.append('model_id', 'scribe_v1');
      form.append('diarize', 'true');
      form.append('timestamps_granularity', 'word');
      if (request.language) {
        form.append('language_code', request.language);
      }
      if (request.audioBytes) {
        const sliced = request.audioBytes.buffer.slice(
          request.audioBytes.byteOffset,
          request.audioBytes.byteOffset + request.audioBytes.byteLength
        ) as ArrayBuffer;
        const blob = new Blob([sliced], {
          type: request.mimeType || 'audio/mpeg',
        });
        // Opaque neutral filename prevents leaking user filenames to third parties.
        form.append('file', blob, 'audio-input');
      } else if (request.audioUrl) {
        form.append('cloud_storage_url', request.audioUrl);
      }

      const res = await this.fetchImpl(`${this.baseUrl}/v1/speech-to-text`, {
        method: 'POST',
        headers: {
          'xi-api-key': this.apiKey,
        },
        body: form,
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new TranscriptionProviderError(mapHttpStatusToErrorCode(res.status), this.id, {
          httpStatus: res.status,
        });
      }

      let payload: unknown;
      try {
        payload = await res.json();
      } catch {
        throw new TranscriptionProviderError('PROVIDER_MALFORMED_RESPONSE', this.id);
      }

      const transcript = normalizeElevenLabsScribeResponse(payload, request.language ?? 'id');
      const latencyMs = Math.max(0, this.now() - startedAt);
      const effectiveDuration =
        request.maxDurationSeconds !== undefined
          ? Math.min(transcript.durationSeconds, request.maxDurationSeconds)
          : transcript.durationSeconds;

      return {
        transcript,
        externalJobId: null,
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

  async deleteExternalArtifact(_externalJobId: string): Promise<ProviderDeleteResult> {
    return {
      supported: false,
      deleted: false,
      limitationNote:
        'ElevenLabs synchronous Speech-to-Text does not provide a stored transcript deletion endpoint; audio is submitted for transient inference only.',
    };
  }
}
