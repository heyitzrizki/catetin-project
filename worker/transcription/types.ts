import type {
  CloudTranscript,
  CloudTranscriptionProviderId,
} from '../../src/lib/cloud-transcript.ts';

export type TranscriptionMode = 'preview' | 'paid';

export type ProviderErrorCode =
  | 'PROVIDER_AUTH_FAILED'
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_TIMEOUT'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_INVALID_REQUEST'
  | 'PROVIDER_MALFORMED_RESPONSE'
  | 'PROVIDER_JOB_FAILED'
  | 'PROVIDER_NETWORK_ERROR';

export class TranscriptionProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly provider: CloudTranscriptionProviderId;
  readonly retryable: boolean;
  readonly httpStatus?: number;

  constructor(
    code: ProviderErrorCode,
    provider: CloudTranscriptionProviderId,
    options?: { retryable?: boolean; httpStatus?: number }
  ) {
    // Strictly content-free error message: never includes audio, transcript text, or credentials.
    super(`Transcription provider error (${provider}: ${code})`);
    this.name = 'TranscriptionProviderError';
    this.code = code;
    this.provider = provider;
    this.retryable = options?.retryable ?? (
      code === 'PROVIDER_RATE_LIMITED' ||
      code === 'PROVIDER_TIMEOUT' ||
      code === 'PROVIDER_UNAVAILABLE' ||
      code === 'PROVIDER_NETWORK_ERROR' ||
      code === 'PROVIDER_JOB_FAILED' ||
      code === 'PROVIDER_MALFORMED_RESPONSE'
    );
    this.httpStatus = options?.httpStatus;
  }
}

export interface ProviderTranscribeRequest {
  requestId: string;
  mode: TranscriptionMode;
  audioBytes?: Uint8Array;
  audioUrl?: string;
  mimeType: string;
  language?: string;
  /** Server-side hard limit for preview (180 seconds max) or plan cap. */
  maxDurationSeconds?: number;
  timeoutMs?: number;
}

export interface ProviderExecutionMetrics {
  provider: CloudTranscriptionProviderId;
  latencyMs: number;
  durationSeconds: number;
  estimatedCostUsd: number;
}

export interface ProviderTranscribeResult {
  transcript: CloudTranscript;
  externalJobId: string | null;
  metrics: ProviderExecutionMetrics;
}

export interface ProviderDeleteResult {
  supported: boolean;
  deleted: boolean;
  limitationNote?: string;
}

export interface ZeroContentProviderLog {
  event:
    | 'provider_attempt_started'
    | 'provider_attempt_succeeded'
    | 'provider_attempt_failed'
    | 'provider_fallback_triggered';
  requestId: string;
  mode: TranscriptionMode;
  provider: CloudTranscriptionProviderId;
  attempt: number;
  fallbackUsed: boolean;
  latencyMs?: number;
  durationSeconds?: number;
  estimatedCostUsd?: number;
  errorCode?: ProviderErrorCode;
}

export interface AsyncSubmitResult {
  externalJobId: string;
  provider: CloudTranscriptionProviderId;
}

export type AsyncPollResult =
  | { status: 'processing' }
  | { status: 'completed'; result: ProviderTranscribeResult }
  | { status: 'failed'; errorCode: ProviderErrorCode };

export interface CloudTranscriptionProvider {
  readonly id: CloudTranscriptionProviderId;
  transcribe(request: ProviderTranscribeRequest): Promise<ProviderTranscribeResult>;
  submitAsync?(request: ProviderTranscribeRequest): Promise<AsyncSubmitResult>;
  pollStatus?(
    externalJobId: string,
    options?: { language?: string; maxDurationSeconds?: number }
  ): Promise<AsyncPollResult>;
  deleteExternalArtifact(externalJobId: string): Promise<ProviderDeleteResult>;
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

// Planning cost rates per audio hour (USD) for internal observability estimates only.
export const PROVIDER_COST_USD_PER_HOUR: Record<CloudTranscriptionProviderId, number> = {
  'elevenlabs-scribe': 0.22,
  'assemblyai-universal-2': 0.15,
};

export function estimateProviderCostUsd(
  provider: CloudTranscriptionProviderId,
  durationSeconds: number
): number {
  const safeSeconds = Math.max(0, Number.isFinite(durationSeconds) ? durationSeconds : 0);
  const cost = (safeSeconds / 3600) * PROVIDER_COST_USD_PER_HOUR[provider];
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export function mapHttpStatusToErrorCode(status: number): ProviderErrorCode {
  if (status === 401 || status === 403) return 'PROVIDER_AUTH_FAILED';
  if (status === 429) return 'PROVIDER_RATE_LIMITED';
  if (status === 408 || status === 504) return 'PROVIDER_TIMEOUT';
  if (status >= 500) return 'PROVIDER_UNAVAILABLE';
  return 'PROVIDER_INVALID_REQUEST';
}
