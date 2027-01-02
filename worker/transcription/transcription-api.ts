import type { Env } from '../env.ts';
import { createAuth } from '../auth.ts';
import { jsonResponse, normalizeOrigin, isOriginAllowed } from '../http.ts';
import type { CloudTranscript, CloudTranscriptionProviderId } from '../../src/lib/cloud-transcript.ts';
import {
  cloudTranscriptToDialogSegments,
  formatSrtTranscript,
  formatWordHtmlTranscript,
  transcriptText,
} from '../../src/lib/transcript.ts';
import {
  AbuseControlError,
  assertNoUrlImport,
  buildPreviewDeviceSetCookieHeader,
  createHttpTurnstileVerifier,
  enforceTurnstileCheck,
  isDisposableEmail,
  MemoryVelocityLimiter,
  parseCookieHeader,
  PREVIEW_DEVICE_COOKIE_NAME,
  signPreviewDeviceToken,
  verifyPreviewDeviceToken,
  type TurnstileVerifier,
  type VelocityLimiter,
} from './abuse-controls.ts';
import {
  AnalyticsValidationError,
  parseFunnelEventPayload,
  recordFunnelEvent,
} from './analytics.ts';
import { AssemblyAIAdapter } from './assemblyai-adapter.ts';
import { deleteTranscriptionJob } from './deletion-service.ts';
import {
  EntitlementAuthorizationError,
  isPaidEntitlementAuthorized,
  loadEffectiveEntitlement,
} from '../entitlement.ts';
import { ElevenLabsScribeAdapter } from './elevenlabs-scribe-adapter.ts';
import { MediaProbeError, probeAudioPayload } from './media-probe.ts';
import { trimAudioForPreview } from './media-trim.ts';
import {
  assertExportAllowed,
  PreviewLockError,
  projectTranscriptForClient,
  truncatePreviewTranscript,
} from './preview-redactor.ts';
import { PLAN_MEDIA_CAPS, PREVIEW_POLICY } from '../../src/config/pricing-config.ts';
import { isR2PresignConfigured, presignR2Url } from '../storage/r2-presigner.ts';
import { PRESIGNED_GET_TTL_SECONDS, type AudioUploadSessionRow } from '../storage/r2-upload-api.ts';
import {
  attachJobR2Reference,
  DEFAULT_PREVIEW_DAILY_BUDGET_IDR,
  ensureQuotaAccount,
  getQuotaSummary,
  markJobAsyncSubmitted,
  refundJobQuotaAtomically,
  reserveJobQuotaAtomically,
  settleJobQuotaAtomically,
  TranscriptionQuotaError,
  transitionJobStatus,
  type TranscriptionJobRow,
} from './quota-ledger.ts';
import { routeCloudTranscription } from './router.ts';
import {
  TranscriptionProviderError,
  type CloudTranscriptionProvider,
  type ZeroContentProviderLog,
} from './types.ts';

export interface TranscriptionApiDependencies {
  providers?: Record<CloudTranscriptionProviderId, CloudTranscriptionProvider>;
  turnstileVerifier?: TurnstileVerifier;
  velocityLimiter?: VelocityLimiter;
  signR2GetUrl?: (objectKey: string) => Promise<string>;
  now?: () => number;
  onLog?: (entry: ZeroContentProviderLog) => void;
}

const defaultVelocityLimiter = new MemoryVelocityLimiter();

function apiJson(data: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const merged = new Headers(extraHeaders);
  merged.set('Cache-Control', 'no-store');
  merged.set('Vary', 'Cookie, Origin');
  return jsonResponse(data, status, merged);
}

function decodeBase64ToBytes(base64: string): Uint8Array | null {
  try {
    const clean = base64.replace(/^data:[^;]+;base64,/, '').trim();
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

function buildDefaultProviders(
  env: Env
): Record<CloudTranscriptionProviderId, CloudTranscriptionProvider> {
  return {
    'elevenlabs-scribe': new ElevenLabsScribeAdapter({
      apiKey: env.ELEVENLABS_API_KEY ?? '',
    }),
    'assemblyai-universal-2': new AssemblyAIAdapter({
      apiKey: env.ASSEMBLYAI_API_KEY ?? '',
    }),
  };
}

function parseJobResponse(
  job: TranscriptionJobRow,
  options: { entitlementAuthorized: boolean }
) {
  const effectivePreviewUnlocked =
    job.mode === 'preview'
      ? job.preview_unlocked === 1 && options.entitlementAuthorized
      : job.preview_unlocked === 1;
  let transcript: ReturnType<typeof projectTranscriptForClient> | null = null;
  if (job.status === 'ready' && job.full_transcript_json) {
    try {
      const parsed = JSON.parse(job.full_transcript_json) as CloudTranscript;
      transcript = projectTranscriptForClient(parsed, {
        mode: job.mode,
        isUnlocked: effectivePreviewUnlocked,
      });
    } catch {
      transcript = null;
    }
  }

  return {
    id: job.id,
    workspaceId: job.workspace_id ?? null,
    recordingId: job.recording_id ?? null,
    mode: job.mode,
    status: job.status,
    provider: job.provider,
    fallbackUsed: job.fallback_used === 1,
    mimeType: job.mime_type,
    sizeBytes: job.size_bytes,
    probedDurationSeconds: job.probed_duration_seconds,
    reservedSeconds: job.reserved_seconds,
    settledSeconds: job.settled_seconds,
    previewUnlocked: effectivePreviewUnlocked,
    errorCode: job.error_code,
    retentionExpiresAt: job.retention_expires_at,
    providerDeletedAt: job.provider_deleted_at,
    providerDeletionNote: job.provider_deletion_note,
    createdAt: job.created_at,
    completedAt: job.completed_at,
    transcript,
  };
}

function mapErrorResponse(err: unknown): Response {
  if (err instanceof EntitlementAuthorizationError) {
    return apiJson({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof AbuseControlError) {
    return apiJson({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof MediaProbeError) {
    return apiJson({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof TranscriptionQuotaError) {
    return apiJson({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof PreviewLockError) {
    return apiJson({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof AnalyticsValidationError) {
    return apiJson({ error: err.code, message: err.message }, err.httpStatus);
  }
  if (err instanceof TranscriptionProviderError) {
    const status = err.code === 'PROVIDER_RATE_LIMITED' ? 429 : err.code === 'PROVIDER_TIMEOUT' ? 504 : 502;
    return apiJson({ error: err.code, message: 'Layanan transkripsi sementara tidak tersedia.' }, status);
  }
  return apiJson({ error: 'internal_error', message: 'Terjadi kesalahan internal.' }, 500);
}

export async function handleTranscriptionRequest(
  request: Request,
  env: Env,
  deps?: TranscriptionApiDependencies
): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const nowMs = deps?.now ? deps.now() : Date.now();
  const canonical = normalizeOrigin(env.APP_ORIGIN || 'http://localhost:3000');

  // Public, secret-free runtime feature discovery
  if (pathname === '/api/transcription/config') {
    if (request.method !== 'GET') return apiJson({ error: 'method_not_allowed' }, 405);
    const cloudEnabled = Boolean(deps?.providers) || env.CLOUD_TRANSCRIPTION_ENABLED === 'true';
    const previewAvailable = cloudEnabled && env.PREVIEW_KILL_SWITCH !== 'true';
    const r2UploadEnabled = Boolean(
      env.AUDIO_BUCKET && (deps?.signR2GetUrl || isR2PresignConfigured(env))
    );
    const paymentEnabled =
      env.PAYMENT_ENABLED === 'true' && Boolean(env.MIDTRANS_SERVER_KEY?.trim());
    return apiJson({
      cloudEnabled,
      previewAvailable,
      r2UploadEnabled,
      turnstileSiteKey: env.TURNSTILE_SITE_KEY?.trim() || null,
      paymentEnabled,
    });
  }

  if (request.method === 'POST' || request.method === 'DELETE') {
    const origin = request.headers.get('Origin');
    if (!origin || !isOriginAllowed(origin, canonical)) {
      return apiJson({ error: 'untrusted_origin' }, 403);
    }
  }

  let sessionResult;
  try {
    const auth = createAuth(env);
    sessionResult = await auth.api.getSession({ headers: request.headers });
  } catch {
    return apiJson({ error: 'auth_error' }, 500);
  }

  if (!sessionResult?.user?.id) {
    return apiJson({ error: 'unauthorized' }, 401);
  }

  const userId = sessionResult.user.id;
  const userEmail = sessionResult.user.email ?? '';
  const limiter = deps?.velocityLimiter ?? defaultVelocityLimiter;
  const entitlement = await loadEffectiveEntitlement(env.DB, userId, nowMs);
  const entitlementAuthorized = isPaidEntitlementAuthorized(entitlement);

  try {
    // GET /api/transcription/quota
    if (pathname === '/api/transcription/quota') {
      if (request.method !== 'GET') return apiJson({ error: 'method_not_allowed' }, 405);
      const quota = await getQuotaSummary(env.DB, userId, nowMs);
      return apiJson({ quota });
    }

    // POST /api/transcription/analytics
    if (pathname === '/api/transcription/analytics') {
      if (request.method !== 'POST') return apiJson({ error: 'method_not_allowed' }, 405);
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return apiJson({ error: 'invalid_json' }, 400);
      }
      const parsed = parseFunnelEventPayload(body);
      await recordFunnelEvent(env.DB, {
        userId,
        eventName: parsed.eventName,
        planTier: parsed.planTier,
        provider: parsed.provider,
        nowMs,
      });
      return apiJson({ ok: true, eventName: parsed.eventName }, 201);
    }

    // GET or POST /api/transcription/jobs
    if (pathname === '/api/transcription/jobs') {
      if (request.method === 'GET') {
        const listRes = await env.DB.prepare(
          `SELECT id, user_id, workspace_id, recording_id, mode, status, provider, fallback_used, mime_type, size_bytes,
                  probed_duration_seconds, reserved_seconds, settled_seconds, preview_unlocked,
                  error_code, retention_expires_at, provider_deleted_at, provider_deletion_note,
                  created_at, updated_at, completed_at, deleted_at
           FROM transcription_job
           WHERE user_id = ? AND status != 'deleted'
           ORDER BY created_at DESC
           LIMIT 50`
        )
          .bind(userId)
          .all<TranscriptionJobRow>();
        return apiJson({
          jobs: listRes.results.map(row =>
            parseJobResponse({ ...row, full_transcript_json: null }, { entitlementAuthorized })
          ),
        });
      }
      if (request.method !== 'POST') return apiJson({ error: 'method_not_allowed' }, 405);

      const contentType = (request.headers.get('content-type') || '').toLowerCase();
      let modeRaw: unknown;
      let mimeTypeRaw = '';
      let durationRaw: number | undefined;
      let languageRaw: string | undefined;
      let idempotencyKeyRaw = '';
      let turnstileToken: string | null = request.headers.get('x-turnstile-token');
      let deviceId: string | null = request.headers.get('x-device-id');
      let workspaceId: string | null = null;
      let recordingId: string | null = null;
      let audioBytes: Uint8Array | null = null;
      let uploadSessionId: string | null = null;
      let requestAsync = false;

      if (contentType.includes('multipart/form-data')) {
        const form = await request.formData();
        const rawEntries: Record<string, unknown> = {};
        for (const [key, val] of form.entries()) {
          if (typeof val === 'string') rawEntries[key] = val;
        }
        assertNoUrlImport(rawEntries);
        modeRaw = form.get('mode');
        languageRaw = typeof form.get('language') === 'string' ? String(form.get('language')) : undefined;
        idempotencyKeyRaw = typeof form.get('idempotencyKey') === 'string' ? String(form.get('idempotencyKey')).trim() : '';
        if (!turnstileToken && typeof form.get('turnstileToken') === 'string') {
          turnstileToken = String(form.get('turnstileToken'));
        }
        if (!deviceId && typeof form.get('deviceId') === 'string') {
          deviceId = String(form.get('deviceId'));
        }
        if (typeof form.get('workspaceId') === 'string') workspaceId = String(form.get('workspaceId'));
        if (typeof form.get('recordingId') === 'string') recordingId = String(form.get('recordingId'));
        const durStr = form.get('durationSeconds');
        if (typeof durStr === 'string' && durStr.trim()) {
          durationRaw = Number(durStr);
        }
        const fileEntry = form.get('file');
        if (fileEntry && typeof fileEntry !== 'string') {
          mimeTypeRaw = fileEntry.type || String(form.get('mimeType') || '');
          audioBytes = new Uint8Array(await fileEntry.arrayBuffer());
        }
      } else {
        let jsonBody: unknown;
        try {
          jsonBody = await request.json();
        } catch {
          return apiJson({ error: 'invalid_json' }, 400);
        }
        if (!jsonBody || typeof jsonBody !== 'object' || Array.isArray(jsonBody)) {
          return apiJson({ error: 'invalid_payload' }, 400);
        }
        const body = jsonBody as Record<string, unknown>;
        assertNoUrlImport(body);
        modeRaw = body.mode;
        mimeTypeRaw = typeof body.mimeType === 'string' ? body.mimeType : '';
        durationRaw =
          typeof body.durationSeconds === 'number' ? body.durationSeconds : undefined;
        languageRaw = typeof body.language === 'string' ? body.language : undefined;
        idempotencyKeyRaw =
          typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
        if (!turnstileToken && typeof body.turnstileToken === 'string') {
          turnstileToken = body.turnstileToken;
        }
        if (!deviceId && typeof body.deviceId === 'string') {
          deviceId = body.deviceId;
        }
        if (typeof body.workspaceId === 'string') workspaceId = body.workspaceId;
        if (typeof body.recordingId === 'string') recordingId = body.recordingId;
        if (typeof body.audioBase64 === 'string') {
          audioBytes = decodeBase64ToBytes(body.audioBase64);
        }
        if (typeof body.uploadSessionId === 'string' && body.uploadSessionId.trim()) {
          uploadSessionId = body.uploadSessionId.trim();
        }
        if (body.async === true) {
          requestAsync = true;
        }
      }

      const mode: 'preview' | 'paid' = modeRaw === 'paid' ? 'paid' : modeRaw === 'preview' ? 'preview' : (() => {
        throw new MediaProbeError('UNSUPPORTED_FORMAT', 'Mode transkripsi harus preview atau paid.');
      })();

      if (!idempotencyKeyRaw || idempotencyKeyRaw.length > 128) {
        return apiJson({ error: 'invalid_idempotency_key', message: 'idempotencyKey wajib diisi.' }, 400);
      }
      if (!audioBytes && !uploadSessionId) {
        throw new MediaProbeError('EMPTY_AUDIO', 'Berkas audio wajib dikirim.');
      }

      // 1. Account suspension and paid entitlement check
      const acct = await ensureQuotaAccount(env.DB, userId, nowMs);
      if (acct.is_suspended === 1) {
        throw new AbuseControlError('ACCOUNT_SUSPENDED', 'Akun ditangguhkan sementara.', 403);
      }
      if (mode === 'paid' && !entitlementAuthorized) {
        throw new EntitlementAuthorizationError();
      }

      // 2. Disposable email check for free preview
      if (mode === 'preview' && isDisposableEmail(userEmail)) {
        throw new AbuseControlError(
          'DISPOSABLE_EMAIL_BLOCKED',
          'Email sementara tidak diizinkan untuk pratinjau gratis.',
          403
        );
      }

      // 3. Turnstile check (fail closed when configured or verifier injected for preview)
      const turnstileRequired =
        mode === 'preview' && Boolean(env.TURNSTILE_SECRET_KEY || deps?.turnstileVerifier);
      const turnstileVerifier =
        deps?.turnstileVerifier ??
        (env.TURNSTILE_SECRET_KEY ? createHttpTurnstileVerifier(env.TURNSTILE_SECRET_KEY) : undefined);
      const remoteIp = request.headers.get('cf-connecting-ip') || null;
      await enforceTurnstileCheck({
        token: turnstileToken,
        verifier: turnstileVerifier,
        required: turnstileRequired,
        remoteIp,
      });

      // 4. Shared-NAT-aware velocity limits
      const ipKey = remoteIp ? await sha256Hex(`ip:${remoteIp}`) : null;
      const vel = limiter.checkAndConsume({ userId, deviceId, ipKey, mode, nowMs });
      if (!vel.allowed) {
        throw new AbuseControlError(
          'RATE_LIMITED',
          'Terlalu banyak permintaan dalam waktu singkat. Coba lagi nanti.',
          429
        );
      }

      // 5. Server feature gate before reserving quota or calling external providers
      const cloudEnabled = Boolean(deps?.providers) || env.CLOUD_TRANSCRIPTION_ENABLED === 'true';
      if (!cloudEnabled) {
        return apiJson(
          { error: 'CLOUD_TRANSCRIPTION_DISABLED', message: 'Transkripsi cloud belum diaktifkan.' },
          503
        );
      }

      // 6. Resolve audio metadata by probing real server-side bytes (direct or R2)
      let probed: {
        mimeType: 'audio/wav' | 'audio/mpeg' | 'audio/mp4' | 'audio/webm';
        sizeBytes: number;
        probedDurationSeconds: number;
        fileSha256: string;
      };
      let r2Session: AudioUploadSessionRow | null = null;
      let signedAudioUrl: string | undefined;
      let outboundAudioBytes: Uint8Array | undefined;

      if (uploadSessionId) {
        if (!deps?.signR2GetUrl && !isR2PresignConfigured(env)) {
          return apiJson(
            {
              error: 'R2_UPLOAD_DISABLED',
              message: 'Unggahan langsung ke penyimpanan cloud belum diaktifkan.',
            },
            503
          );
        }
        const sessRes = await env.DB.prepare(
          `SELECT * FROM audio_upload_session WHERE id = ? AND user_id = ?`
        )
          .bind(uploadSessionId, userId)
          .all<AudioUploadSessionRow>();
        const found = sessRes.results[0];
        if (!found) {
          return apiJson({ error: 'UPLOAD_SESSION_NOT_FOUND', message: 'Sesi unggahan tidak ditemukan.' }, 404);
        }
        if (found.status !== 'ready') {
          return apiJson({ error: 'UPLOAD_NOT_READY', message: 'Unggahan audio belum selesai diverifikasi.' }, 409);
        }
        const capKey = mode === 'preview' ? 'preview' : entitlement.plan;
        const cap = PLAN_MEDIA_CAPS[capKey];
        if ((found.verified_size_bytes ?? found.expected_size_bytes) > cap.maxFileBytes) {
          throw new MediaProbeError('FILE_TOO_LARGE', 'Ukuran berkas melebihi batas paket saat ini.', 413);
        }
        const r2Object = env.AUDIO_BUCKET?.get ? await env.AUDIO_BUCKET.get(found.r2_key) : null;
        if (!r2Object) {
          throw new MediaProbeError(
            'INVALID_DURATION',
            'Berkas audio pada penyimpanan cloud tidak ditemukan atau tidak dapat diverifikasi.',
            422
          );
        }
        const r2Bytes = new Uint8Array(await r2Object.arrayBuffer());
        probed = await probeAudioPayload({
          bytes: r2Bytes,
          declaredMimeType: found.mime_type,
          planTier: entitlement.plan,
          mode,
        });
        r2Session = found;

        if (mode === 'preview' && probed.probedDurationSeconds > PREVIEW_POLICY.transcribeSeconds) {
          const trimmed = trimAudioForPreview(
            r2Bytes,
            probed.mimeType,
            PREVIEW_POLICY.transcribeSeconds
          );
          outboundAudioBytes = trimmed.bytes;
          signedAudioUrl = undefined;
        } else if (deps?.signR2GetUrl) {
          signedAudioUrl = await deps.signR2GetUrl(found.r2_key);
        } else {
          const signed = await presignR2Url({
            accountId: env.R2_ACCOUNT_ID ?? '',
            bucketName: env.R2_BUCKET_NAME ?? '',
            accessKeyId: env.R2_ACCESS_KEY_ID ?? '',
            secretAccessKey: env.R2_SECRET_ACCESS_KEY ?? '',
            method: 'GET',
            objectKey: found.r2_key,
            expiresInSeconds: PRESIGNED_GET_TTL_SECONDS,
            now: new Date(nowMs),
          });
          signedAudioUrl = signed.url;
        }
      } else {
        probed = await probeAudioPayload({
          bytes: audioBytes!,
          declaredMimeType: mimeTypeRaw,
          declaredDurationSeconds: durationRaw,
          planTier: entitlement.plan,
          mode,
        });
        if (mode === 'preview') {
          const trimmed = trimAudioForPreview(
            audioBytes!,
            probed.mimeType,
            PREVIEW_POLICY.transcribeSeconds
          );
          outboundAudioBytes = trimmed.bytes;
        } else {
          outboundAudioBytes = audioBytes!;
        }
      }

      const requestHash = await sha256Hex(
        JSON.stringify({ mode, mimeType: probed.mimeType, sha: probed.fileSha256, lang: languageRaw ?? 'id' })
      );

      // 7. Signed preview device cookie & persistent hashes (for preview mode only)
      let previewDeviceHash: string | null = null;
      let previewSetCookie: string | null = null;
      if (mode === 'preview') {
        const cookieSecret = env.BETTER_AUTH_SECRET || '';
        const cookies = parseCookieHeader(request.headers.get('Cookie'));
        const rawDeviceCookie = cookies.get(PREVIEW_DEVICE_COOKIE_NAME);
        let deviceToken = rawDeviceCookie
          ? await verifyPreviewDeviceToken(rawDeviceCookie, cookieSecret)
          : null;
        if (!deviceToken) {
          deviceToken = crypto.randomUUID();
          if (cookieSecret) {
            const signed = await signPreviewDeviceToken(deviceToken, cookieSecret);
            previewSetCookie = buildPreviewDeviceSetCookieHeader(
              signed,
              canonical.startsWith('https://')
            );
          }
        }
        previewDeviceHash = await sha256Hex(`preview-device:${deviceToken}`);
      }
      const previewResponseHeaders = previewSetCookie
        ? new Headers({ 'Set-Cookie': previewSetCookie })
        : undefined;

      // 8. Atomic quota reservation (with idempotency, dedup, kill switch, concurrency, IP/device locks)
      const envBudget = env.PREVIEW_DAILY_BUDGET_IDR ? Number(env.PREVIEW_DAILY_BUDGET_IDR) : undefined;
      const previewDailyBudgetLimitUnits =
        envBudget !== undefined && Number.isFinite(envBudget) && envBudget >= 0
          ? envBudget
          : DEFAULT_PREVIEW_DAILY_BUDGET_IDR;
      const previewKillSwitchOverride = env.PREVIEW_KILL_SWITCH === 'true';

      const reserved = await reserveJobQuotaAtomically(env.DB, {
        userId,
        workspaceId,
        recordingId,
        idempotencyKey: idempotencyKeyRaw,
        requestHash,
        fileSha256: probed.fileSha256,
        mode,
        mimeType: probed.mimeType,
        sizeBytes: probed.sizeBytes,
        probedDurationSeconds: probed.probedDurationSeconds,
        previewDailyBudgetLimitUnits,
        previewKillSwitchOverride,
        ipHash: mode === 'preview' ? ipKey : null,
        deviceHash: previewDeviceHash,
        nowMs,
      });

      if (reserved.idempotentReplay || reserved.deduplicatedByHash) {
        return apiJson(
          {
            job: parseJobResponse(reserved.job, { entitlementAuthorized }),
            idempotentReplay: reserved.idempotentReplay,
            deduplicatedByHash: reserved.deduplicatedByHash,
          },
          200,
          previewResponseHeaders
        );
      }

      if (r2Session) {
        await attachJobR2Reference(
          env.DB,
          reserved.job.id,
          userId,
          r2Session.r2_key,
          r2Session.id,
          nowMs
        );
      }

      if (mode === 'preview') {
        await recordFunnelEvent(env.DB, {
          userId,
          eventName: 'preview_started',
          planTier: entitlement.plan,
          provider: 'assemblyai-universal-2',
          nowMs,
        });
      }

      const providers = deps?.providers ?? buildDefaultProviders(env);

      try {
        await transitionJobStatus(env.DB, reserved.job.id, userId, 'transcribing', nowMs);

        const providerRequest = {
          requestId: reserved.job.id,
          mode,
          ...(signedAudioUrl ? { audioUrl: signedAudioUrl } : { audioBytes: outboundAudioBytes }),
          mimeType: probed.mimeType,
          language: languageRaw ?? 'id',
          maxDurationSeconds: mode === 'preview' ? PREVIEW_POLICY.transcribeSeconds : undefined,
        };

        const asyncProvider =
          mode === 'preview'
            ? providers['assemblyai-universal-2']
            : providers['elevenlabs-scribe'].submitAsync
              ? providers['elevenlabs-scribe']
              : providers['assemblyai-universal-2'];

        if (requestAsync && asyncProvider.submitAsync) {
          const submitted = await asyncProvider.submitAsync(providerRequest);
          const updatedJob = await markJobAsyncSubmitted(
            env.DB,
            reserved.job.id,
            userId,
            submitted.provider,
            submitted.externalJobId,
            nowMs
          );
          return apiJson(
            {
              job: parseJobResponse(updatedJob, { entitlementAuthorized }),
              async: true,
              idempotentReplay: false,
              deduplicatedByHash: false,
            },
            202,
            previewResponseHeaders
          );
        }

        const routed = await routeCloudTranscription(providerRequest, {
          providers,
          onLog: deps?.onLog,
        });

        const transcriptToStore =
          mode === 'preview'
            ? truncatePreviewTranscript(routed.transcript, PREVIEW_POLICY.transcribeSeconds)
            : routed.transcript;

        const settled = await settleJobQuotaAtomically(env.DB, {
          jobId: reserved.job.id,
          userId,
          actualDurationSeconds:
            routed.metrics.durationSeconds ||
            routed.transcript.durationSeconds ||
            probed.probedDurationSeconds,
          provider: routed.transcript.provider,
          fallbackUsed: routed.fallbackUsed,
          externalJobId: routed.externalJobId,
          transcriptJson: JSON.stringify(transcriptToStore),
          nowMs,
        });

        if (mode === 'preview') {
          await recordFunnelEvent(env.DB, {
            userId,
            eventName: 'preview_completed',
            planTier: entitlement.plan,
            provider: routed.transcript.provider,
            nowMs,
          });
        }

        return apiJson(
          {
            job: parseJobResponse(settled.job, { entitlementAuthorized }),
            idempotentReplay: false,
            deduplicatedByHash: false,
          },
          201,
          previewResponseHeaders
        );
      } catch (providerErr) {
        const errorCode =
          providerErr instanceof TranscriptionProviderError ||
          providerErr instanceof TranscriptionQuotaError
            ? providerErr.code
            : 'PROVIDER_NETWORK_ERROR';
        await refundJobQuotaAtomically(env.DB, {
          jobId: reserved.job.id,
          userId,
          errorCode,
          nowMs,
        });
        if (mode === 'preview') {
          await recordFunnelEvent(env.DB, {
            userId,
            eventName: 'preview_failed',
            planTier: entitlement.plan,
            provider: 'assemblyai-universal-2',
            nowMs,
          });
        }
        throw providerErr;
      }
    }

    // Export route: GET /api/transcription/jobs/:jobId/export?format=txt|srt|doc
    const exportMatch = pathname.match(/^\/api\/transcription\/jobs\/([^/]+)\/export$/);
    if (exportMatch) {
      if (request.method !== 'GET') return apiJson({ error: 'method_not_allowed' }, 405);
      const jobId = decodeURIComponent(exportMatch[1]);
      const res = await env.DB.prepare(`SELECT * FROM transcription_job WHERE id = ? AND user_id = ?`)
        .bind(jobId, userId)
        .all<TranscriptionJobRow>();
      const job = res.results[0];
      if (!job) return apiJson({ error: 'JOB_NOT_FOUND' }, 404);

      assertExportAllowed(job, { entitlementAuthorized });

      if (job.status !== 'ready' || !job.full_transcript_json) {
        return apiJson({ error: 'TRANSCRIPT_NOT_READY' }, 409);
      }

      const formatParam = (url.searchParams.get('format') || 'txt').toLowerCase();
      if (formatParam !== 'txt' && formatParam !== 'srt' && formatParam !== 'doc') {
        return apiJson({ error: 'INVALID_EXPORT_FORMAT' }, 400);
      }

      const parsedRaw = JSON.parse(job.full_transcript_json) as CloudTranscript;
      const parsed =
        job.mode === 'preview'
          ? truncatePreviewTranscript(parsedRaw, PREVIEW_POLICY.transcribeSeconds)
          : parsedRaw;
      const segments = cloudTranscriptToDialogSegments(parsed);
      let bodyText = transcriptText(segments, {});
      let contentType = 'text/plain; charset=utf-8';
      if (formatParam === 'srt') {
        bodyText = formatSrtTranscript({ durationSec: parsed.durationSeconds }, segments, {});
        contentType = 'text/plain; charset=utf-8';
      } else if (formatParam === 'doc') {
        bodyText = formatWordHtmlTranscript({ title: 'Transkrip' }, segments, {});
        contentType = 'application/msword; charset=utf-8';
      }

      await recordFunnelEvent(env.DB, {
        userId,
        eventName: 'transcript_exported',
        planTier: entitlement.plan,
        provider: job.provider ?? undefined,
        nowMs,
      });

      return new Response(bodyText, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Disposition': `attachment; filename="transcript.${formatParam}"`,
          'Cache-Control': 'no-store',
          Vary: 'Cookie, Origin',
        },
      });
    }

    // Single job routes: GET or DELETE /api/transcription/jobs/:jobId
    const jobMatch = pathname.match(/^\/api\/transcription\/jobs\/([^/]+)$/);
    if (jobMatch) {
      const jobId = decodeURIComponent(jobMatch[1]);
      if (request.method === 'GET') {
        const res = await env.DB.prepare(`SELECT * FROM transcription_job WHERE id = ? AND user_id = ?`)
          .bind(jobId, userId)
          .all<TranscriptionJobRow>();
        let job = res.results[0];
        if (!job) return apiJson({ error: 'JOB_NOT_FOUND' }, 404);

        const canPollProvider = Boolean(
          job.status === 'transcribing' &&
            job.external_job_id &&
            job.provider &&
            (deps?.providers?.[job.provider]?.pollStatus ||
              (job.provider === 'assemblyai-universal-2' && env.ASSEMBLYAI_API_KEY?.trim()))
        );

        if (canPollProvider && job.provider && job.external_job_id) {
          const providers = deps?.providers ?? buildDefaultProviders(env);
          const adapter = providers[job.provider];
          if (adapter?.pollStatus) {
            const pollResult = await adapter.pollStatus(job.external_job_id, {
              language: 'id',
              maxDurationSeconds: job.mode === 'preview' ? PREVIEW_POLICY.transcribeSeconds : undefined,
            });
            if (pollResult.status === 'completed') {
              const transcriptToStore =
                job.mode === 'preview'
                  ? truncatePreviewTranscript(pollResult.result.transcript, PREVIEW_POLICY.transcribeSeconds)
                  : pollResult.result.transcript;
              try {
                const settled = await settleJobQuotaAtomically(env.DB, {
                  jobId: job.id,
                  userId,
                  actualDurationSeconds:
                    pollResult.result.metrics.durationSeconds ||
                    pollResult.result.transcript.durationSeconds ||
                    job.probed_duration_seconds,
                  provider: pollResult.result.transcript.provider,
                  fallbackUsed: job.fallback_used === 1,
                  externalJobId: pollResult.result.externalJobId,
                  transcriptJson: JSON.stringify(transcriptToStore),
                  nowMs,
                });
                job = settled.job;
              } catch (settleErr) {
                if (settleErr instanceof TranscriptionQuotaError) {
                  await refundJobQuotaAtomically(env.DB, {
                    jobId: job.id,
                    userId,
                    errorCode: settleErr.code,
                    nowMs,
                  });
                }
                throw settleErr;
              }
              if (job.mode === 'preview') {
                await recordFunnelEvent(env.DB, {
                  userId,
                  eventName: 'preview_completed',
                  planTier: entitlement.plan,
                  provider: pollResult.result.transcript.provider,
                  nowMs,
                });
              }
            } else if (pollResult.status === 'failed') {
              const refunded = await refundJobQuotaAtomically(env.DB, {
                jobId: job.id,
                userId,
                errorCode: pollResult.errorCode,
                nowMs,
              });
              job = refunded.job;
              if (job.mode === 'preview') {
                await recordFunnelEvent(env.DB, {
                  userId,
                  eventName: 'preview_failed',
                  planTier: entitlement.plan,
                  provider: job.provider ?? undefined,
                  nowMs,
                });
              }
            }
          }
        }

        return apiJson({ job: parseJobResponse(job, { entitlementAuthorized }) });
      }
      if (request.method === 'DELETE') {
        const providers = deps?.providers ?? buildDefaultProviders(env);
        const outcome = await deleteTranscriptionJob(env.DB, {
          jobId,
          userId,
          providers,
          r2Bucket: env.AUDIO_BUCKET,
          nowMs,
        });
        return apiJson({ deleted: true, outcome });
      }
      return apiJson({ error: 'method_not_allowed' }, 405);
    }

    return apiJson({ error: 'not_found' }, 404);
  } catch (err) {
    return mapErrorResponse(err);
  }
}
