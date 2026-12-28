import type { CloudTranscriptionProviderId } from '../../src/lib/cloud-transcript.ts';
import {
  TranscriptionProviderError,
  type CloudTranscriptionProvider,
  type ProviderTranscribeRequest,
  type ProviderTranscribeResult,
  type ZeroContentProviderLog,
} from './types.ts';

export const PREVIEW_MAX_TRANSCRIBE_SECONDS = 180;

export interface CloudTranscriptionRouterOptions {
  providers: Record<CloudTranscriptionProviderId, CloudTranscriptionProvider>;
  paidPrimaryProvider?: CloudTranscriptionProviderId;
  onLog?: (entry: ZeroContentProviderLog) => void;
}

export interface RoutedTranscriptionResult extends ProviderTranscribeResult {
  fallbackUsed: boolean;
  attempts: number;
}

/**
 * Routes cloud transcription jobs cleanly:
 * - Free preview: AssemblyAI Universal-2 ONLY, capped to 180 seconds.
 * - Paid job: primary provider (default ElevenLabs Scribe); on failure before a usable
 *   result, retries exactly once on AssemblyAI Universal-2 under the same requestId.
 * - Never executes both providers in parallel.
 */
export async function routeCloudTranscription(
  request: ProviderTranscribeRequest,
  options: CloudTranscriptionRouterOptions
): Promise<RoutedTranscriptionResult> {
  const emit = options.onLog ?? (() => {});

  if (request.mode === 'preview') {
    const provider = options.providers['assemblyai-universal-2'];
    const cappedRequest: ProviderTranscribeRequest = {
      ...request,
      maxDurationSeconds: Math.min(
        request.maxDurationSeconds ?? PREVIEW_MAX_TRANSCRIBE_SECONDS,
        PREVIEW_MAX_TRANSCRIBE_SECONDS
      ),
    };
    emit({
      event: 'provider_attempt_started',
      requestId: request.requestId,
      mode: 'preview',
      provider: provider.id,
      attempt: 1,
      fallbackUsed: false,
    });
    try {
      const result = await provider.transcribe(cappedRequest);
      emit({
        event: 'provider_attempt_succeeded',
        requestId: request.requestId,
        mode: 'preview',
        provider: provider.id,
        attempt: 1,
        fallbackUsed: false,
        latencyMs: result.metrics.latencyMs,
        durationSeconds: result.metrics.durationSeconds,
        estimatedCostUsd: result.metrics.estimatedCostUsd,
      });
      return {
        ...result,
        fallbackUsed: false,
        attempts: 1,
      };
    } catch (err) {
      const errorCode =
        err instanceof TranscriptionProviderError ? err.code : 'PROVIDER_NETWORK_ERROR';
      emit({
        event: 'provider_attempt_failed',
        requestId: request.requestId,
        mode: 'preview',
        provider: provider.id,
        attempt: 1,
        fallbackUsed: false,
        errorCode,
      });
      throw err instanceof TranscriptionProviderError
        ? err
        : new TranscriptionProviderError(errorCode, provider.id);
    }
  }

  const primaryId: CloudTranscriptionProviderId =
    options.paidPrimaryProvider ?? 'elevenlabs-scribe';
  const fallbackId: CloudTranscriptionProviderId = 'assemblyai-universal-2';
  const primary = options.providers[primaryId];

  emit({
    event: 'provider_attempt_started',
    requestId: request.requestId,
    mode: 'paid',
    provider: primary.id,
    attempt: 1,
    fallbackUsed: false,
  });

  try {
    const result = await primary.transcribe(request);
    emit({
      event: 'provider_attempt_succeeded',
      requestId: request.requestId,
      mode: 'paid',
      provider: primary.id,
      attempt: 1,
      fallbackUsed: false,
      latencyMs: result.metrics.latencyMs,
      durationSeconds: result.metrics.durationSeconds,
      estimatedCostUsd: result.metrics.estimatedCostUsd,
    });
    return {
      ...result,
      fallbackUsed: false,
      attempts: 1,
    };
  } catch (err) {
    const primaryError =
      err instanceof TranscriptionProviderError
        ? err
        : new TranscriptionProviderError('PROVIDER_NETWORK_ERROR', primary.id);

    emit({
      event: 'provider_attempt_failed',
      requestId: request.requestId,
      mode: 'paid',
      provider: primary.id,
      attempt: 1,
      fallbackUsed: false,
      errorCode: primaryError.code,
    });

    // If primary is already AssemblyAI or error is non-retryable invalid input, do not double-run.
    if (primaryId === fallbackId || primaryError.code === 'PROVIDER_INVALID_REQUEST') {
      throw primaryError;
    }

    const fallback = options.providers[fallbackId];
    emit({
      event: 'provider_fallback_triggered',
      requestId: request.requestId,
      mode: 'paid',
      provider: fallback.id,
      attempt: 2,
      fallbackUsed: true,
      errorCode: primaryError.code,
    });
    emit({
      event: 'provider_attempt_started',
      requestId: request.requestId,
      mode: 'paid',
      provider: fallback.id,
      attempt: 2,
      fallbackUsed: true,
    });

    try {
      const fallbackResult = await fallback.transcribe(request);
      emit({
        event: 'provider_attempt_succeeded',
        requestId: request.requestId,
        mode: 'paid',
        provider: fallback.id,
        attempt: 2,
        fallbackUsed: true,
        latencyMs: fallbackResult.metrics.latencyMs,
        durationSeconds: fallbackResult.metrics.durationSeconds,
        estimatedCostUsd: fallbackResult.metrics.estimatedCostUsd,
      });
      return {
        ...fallbackResult,
        fallbackUsed: true,
        attempts: 2,
      };
    } catch (fallbackErr) {
      const fallbackError =
        fallbackErr instanceof TranscriptionProviderError
          ? fallbackErr
          : new TranscriptionProviderError('PROVIDER_NETWORK_ERROR', fallback.id);
      emit({
        event: 'provider_attempt_failed',
        requestId: request.requestId,
        mode: 'paid',
        provider: fallback.id,
        attempt: 2,
        fallbackUsed: true,
        errorCode: fallbackError.code,
      });
      throw fallbackError;
    }
  }
}
