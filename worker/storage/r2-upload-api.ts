import type { Env } from '../env.ts';
import { createAuth } from '../auth.ts';
import { isOriginAllowed, jsonResponse, normalizeOrigin } from '../http.ts';
import {
  ACCEPTED_CLOUD_MIME_TYPES,
  PLAN_MEDIA_CAPS,
  type AcceptedCloudMimeType,
} from '../../src/config/pricing-config.ts';
import {
  EntitlementAuthorizationError,
  isPaidEntitlementAuthorized,
  loadEffectiveEntitlement,
} from '../entitlement.ts';
import { ensureQuotaAccount } from '../transcription/quota-ledger.ts';
import { enqueueR2Cleanup } from '../transcription/deletion-service.ts';
import {
  isR2PresignConfigured,
  presignR2Url,
  type PresignR2UrlInput,
  type PresignedR2UrlResult,
} from './r2-presigner.ts';

export const R2_PART_SIZE_BYTES = 8 * 1024 * 1024; // 8 MiB uniform part size
export const MAX_ACTIVE_UPLOAD_SESSIONS = 3;
export const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const COMPLETION_LEASE_TTL_MS = 60 * 1000;
export const PRESIGNED_PUT_TTL_SECONDS = 900;
export const PRESIGNED_GET_TTL_SECONDS = 900;
export const MAX_SIGN_BATCH_SIZE = 10;

export interface AudioUploadSessionRow {
  id: string;
  user_id: string;
  r2_key: string;
  r2_upload_id: string;
  mime_type: AcceptedCloudMimeType;
  expected_size_bytes: number;
  declared_duration_seconds: number;
  part_size_bytes: number;
  total_parts: number;
  fingerprint_version: string;
  fingerprint_value: string;
  status: 'pending' | 'uploading' | 'completing' | 'ready' | 'aborted' | 'expired' | 'failed';
  completion_lease_token: string | null;
  lease_expires_at: number | null;
  verified_size_bytes: number | null;
  expires_at: number;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
}

interface AudioUploadPartRow {
  session_id: string;
  part_number: number;
  etag: string;
  size_bytes: number;
  created_at: number;
}

export interface UploadApiDependencies {
  now?: () => number;
  presign?: (input: PresignR2UrlInput) => Promise<PresignedR2UrlResult>;
}

function apiJson(data: unknown, status = 200): Response {
  return jsonResponse(data, status, {
    'Cache-Control': 'no-store',
    Vary: 'Cookie, Origin',
  });
}

function normalizeMimeType(raw: unknown): AcceptedCloudMimeType | null {
  if (typeof raw !== 'string') return null;
  const base = raw.split(';')[0].trim().toLowerCase();
  if (base === 'audio/mp3') return 'audio/mpeg';
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  if ((ACCEPTED_CLOUD_MIME_TYPES as readonly string[]).includes(base)) {
    return base as AcceptedCloudMimeType;
  }
  return null;
}

function serializeSession(row: AudioUploadSessionRow) {
  return {
    id: row.id,
    mimeType: row.mime_type,
    expectedSizeBytes: row.expected_size_bytes,
    declaredDurationSeconds: row.declared_duration_seconds,
    partSizeBytes: row.part_size_bytes,
    totalParts: row.total_parts,
    fingerprintVersion: row.fingerprint_version,
    fingerprintValue: row.fingerprint_value,
    status: row.status,
    verifiedSizeBytes: row.verified_size_bytes,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

function buildOpaqueR2Key(nowMs: number): string {
  const iso = new Date(nowMs).toISOString();
  const yyyymm = `${iso.slice(0, 4)}${iso.slice(5, 7)}`;
  return `aud/${yyyymm}/${crypto.randomUUID()}.bin`;
}

function expectedSizeForPart(
  totalSizeBytes: number,
  partSizeBytes: number,
  totalParts: number,
  partNumber: number
): number {
  if (partNumber < totalParts) return partSizeBytes;
  return totalSizeBytes - (totalParts - 1) * partSizeBytes;
}

async function signPartBatch(
  env: Env,
  presignFn: (input: PresignR2UrlInput) => Promise<PresignedR2UrlResult>,
  session: Pick<AudioUploadSessionRow, 'r2_key' | 'r2_upload_id'>,
  partNumbers: number[],
  nowMs: number
) {
  const results = await Promise.all(
    partNumbers.map(async partNumber => {
      const signed = await presignFn({
        accountId: env.R2_ACCOUNT_ID ?? '',
        bucketName: env.R2_BUCKET_NAME ?? '',
        accessKeyId: env.R2_ACCESS_KEY_ID ?? '',
        secretAccessKey: env.R2_SECRET_ACCESS_KEY ?? '',
        method: 'PUT',
        objectKey: session.r2_key,
        queryParams: {
          partNumber: String(partNumber),
          uploadId: session.r2_upload_id,
        },
        expiresInSeconds: PRESIGNED_PUT_TTL_SECONDS,
        now: new Date(nowMs),
      });
      return {
        partNumber,
        url: signed.url,
        expiresAt: signed.expiresAt,
      };
    })
  );
  return results;
}

export async function handleUploadRequest(
  request: Request,
  env: Env,
  deps?: UploadApiDependencies
): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const nowMs = deps?.now ? deps.now() : Date.now();
  const canonical = normalizeOrigin(env.APP_ORIGIN || 'http://localhost:3000');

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
  const presignFn = deps?.presign ?? presignR2Url;

  if (!env.AUDIO_BUCKET || (!deps?.presign && !isR2PresignConfigured(env))) {
    return apiJson(
      {
        error: 'R2_UPLOAD_DISABLED',
        message: 'Unggahan langsung ke penyimpanan cloud belum diaktifkan.',
      },
      503
    );
  }

  try {
    // POST /api/uploads/initiate
    if (pathname === '/api/uploads/initiate') {
      if (request.method !== 'POST') return apiJson({ error: 'method_not_allowed' }, 405);

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return apiJson({ error: 'invalid_json' }, 400);
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return apiJson({ error: 'invalid_payload' }, 400);
      }
      const payload = body as Record<string, unknown>;

      const mimeType = normalizeMimeType(payload.mimeType);
      if (!mimeType) {
        return apiJson({ error: 'UNSUPPORTED_FORMAT', message: 'Format audio belum didukung.' }, 400);
      }
      const sizeBytes =
        typeof payload.sizeBytes === 'number' && Number.isFinite(payload.sizeBytes)
          ? Math.floor(payload.sizeBytes)
          : 0;
      const durationSeconds =
        typeof payload.durationSeconds === 'number' && Number.isFinite(payload.durationSeconds)
          ? payload.durationSeconds
          : 0;
      const fingerprintVersion = payload.fingerprintVersion ?? 'v1';
      const fingerprintValue =
        typeof payload.fingerprintValue === 'string' ? payload.fingerprintValue.trim() : '';
      const mode = payload.mode === 'paid' ? 'paid' : 'preview';

      if (sizeBytes <= 0) {
        return apiJson({ error: 'INVALID_SIZE', message: 'Ukuran berkas harus lebih dari 0.' }, 400);
      }
      if (durationSeconds <= 0) {
        return apiJson({ error: 'INVALID_DURATION', message: 'Durasi audio tidak valid.' }, 400);
      }
      if (fingerprintVersion !== 'v1' || !/^[a-f0-9]{64}$/i.test(fingerprintValue)) {
        return apiJson(
          { error: 'INVALID_FINGERPRINT', message: 'Sidik jari berkas v1 tidak valid.' },
          400
        );
      }

      const acct = await ensureQuotaAccount(env.DB, userId, nowMs);
      if (acct.is_suspended === 1) {
        return apiJson({ error: 'ACCOUNT_SUSPENDED', message: 'Akun ditangguhkan sementara.' }, 403);
      }

      const entitlement = await loadEffectiveEntitlement(env.DB, userId, nowMs);
      if (mode === 'paid' && !isPaidEntitlementAuthorized(entitlement)) {
        const authErr = new EntitlementAuthorizationError();
        return apiJson({ error: authErr.code, message: authErr.message }, authErr.httpStatus);
      }

      const capKey = mode === 'preview' ? 'preview' : entitlement.plan;
      const mediaCap = PLAN_MEDIA_CAPS[capKey];
      if (sizeBytes > mediaCap.maxFileBytes) {
        return apiJson(
          { error: 'FILE_TOO_LARGE', message: 'Ukuran berkas melebihi batas paket saat ini.' },
          413
        );
      }
      if (durationSeconds > mediaCap.maxDurationSeconds) {
        return apiJson(
          { error: 'DURATION_EXCEEDS_CAP', message: 'Durasi audio melebihi batas paket saat ini.' },
          400
        );
      }

      const activeCountRes = await env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM audio_upload_session
         WHERE user_id = ?
           AND status IN ('pending', 'uploading', 'completing')
           AND expires_at > ?`
      )
        .bind(userId, nowMs)
        .all<{ cnt: number }>();
      const activeCount = Number(activeCountRes.results[0]?.cnt ?? 0);
      if (activeCount >= MAX_ACTIVE_UPLOAD_SESSIONS) {
        return apiJson(
          {
            error: 'UPLOAD_SESSION_CAP_REACHED',
            message: 'Maksimal 3 sesi unggahan aktif bersamaan. Selesaikan atau batalkan sesi sebelumnya.',
          },
          429
        );
      }

      const totalParts = Math.ceil(sizeBytes / R2_PART_SIZE_BYTES);
      if (totalParts < 1 || totalParts > 10000) {
        return apiJson({ error: 'INVALID_PART_COUNT', message: 'Jumlah bagian unggahan tidak valid.' }, 400);
      }

      const sessionId = `upl_${crypto.randomUUID()}`;
      const r2Key = buildOpaqueR2Key(nowMs);
      const multipart = await env.AUDIO_BUCKET.createMultipartUpload(r2Key, {
        httpMetadata: { contentType: mimeType },
      });

      const expiresAt = nowMs + UPLOAD_SESSION_TTL_MS;
      await env.DB.prepare(
        `INSERT INTO audio_upload_session (
          id, user_id, r2_key, r2_upload_id, mime_type,
          expected_size_bytes, declared_duration_seconds, part_size_bytes, total_parts,
          fingerprint_version, fingerprint_value, status,
          completion_lease_token, lease_expires_at, verified_size_bytes,
          expires_at, created_at, updated_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'v1', ?, 'pending', NULL, NULL, NULL, ?, ?, ?, NULL)`
      )
        .bind(
          sessionId,
          userId,
          r2Key,
          multipart.uploadId,
          mimeType,
          sizeBytes,
          durationSeconds,
          R2_PART_SIZE_BYTES,
          totalParts,
          fingerprintValue.toLowerCase(),
          expiresAt,
          nowMs,
          nowMs
        )
        .run();

      const initialParts: number[] = [];
      const initialCount = Math.min(totalParts, 5);
      for (let p = 1; p <= initialCount; p++) initialParts.push(p);
      const partUrls = await signPartBatch(
        env,
        presignFn,
        { r2_key: r2Key, r2_upload_id: multipart.uploadId },
        initialParts,
        nowMs
      );

      const sessionRes = await env.DB.prepare(
        `SELECT * FROM audio_upload_session WHERE id = ? AND user_id = ?`
      )
        .bind(sessionId, userId)
        .all<AudioUploadSessionRow>();

      return apiJson(
        {
          session: serializeSession(sessionRes.results[0]),
          partUrls,
        },
        201
      );
    }

    // POST /api/uploads/:sessionId/parts/sign
    const signMatch = pathname.match(/^\/api\/uploads\/([^/]+)\/parts\/sign$/);
    if (signMatch) {
      if (request.method !== 'POST') return apiJson({ error: 'method_not_allowed' }, 405);
      const sessionId = decodeURIComponent(signMatch[1]);
      const sessionRes = await env.DB.prepare(
        `SELECT * FROM audio_upload_session WHERE id = ? AND user_id = ?`
      )
        .bind(sessionId, userId)
        .all<AudioUploadSessionRow>();
      const session = sessionRes.results[0];
      if (!session) return apiJson({ error: 'UPLOAD_SESSION_NOT_FOUND' }, 404);
      if (session.expires_at <= nowMs || !['pending', 'uploading'].includes(session.status)) {
        return apiJson({ error: 'UPLOAD_SESSION_NOT_WRITABLE' }, 409);
      }

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return apiJson({ error: 'invalid_json' }, 400);
      }
      const rawParts =
        body && typeof body === 'object' ? (body as Record<string, unknown>).partNumbers : null;
      if (!Array.isArray(rawParts) || rawParts.length === 0 || rawParts.length > MAX_SIGN_BATCH_SIZE) {
        return apiJson({ error: 'INVALID_PART_NUMBERS' }, 400);
      }
      const uniqueParts = Array.from(
        new Set(
          rawParts.map(n => (typeof n === 'number' && Number.isInteger(n) ? n : -1))
        )
      );
      if (uniqueParts.some(p => p < 1 || p > session.total_parts)) {
        return apiJson({ error: 'INVALID_PART_NUMBERS' }, 400);
      }

      if (session.status === 'pending') {
        await env.DB.prepare(
          `UPDATE audio_upload_session SET status = 'uploading', updated_at = ?
           WHERE id = ? AND user_id = ? AND status = 'pending'`
        )
          .bind(nowMs, session.id, userId)
          .run();
      }

      const partUrls = await signPartBatch(env, presignFn, session, uniqueParts, nowMs);
      return apiJson({ partUrls });
    }

    // POST /api/uploads/:sessionId/parts/ack
    const ackMatch = pathname.match(/^\/api\/uploads\/([^/]+)\/parts\/ack$/);
    if (ackMatch) {
      if (request.method !== 'POST') return apiJson({ error: 'method_not_allowed' }, 405);
      const sessionId = decodeURIComponent(ackMatch[1]);
      const sessionRes = await env.DB.prepare(
        `SELECT * FROM audio_upload_session WHERE id = ? AND user_id = ?`
      )
        .bind(sessionId, userId)
        .all<AudioUploadSessionRow>();
      const session = sessionRes.results[0];
      if (!session) return apiJson({ error: 'UPLOAD_SESSION_NOT_FOUND' }, 404);
      if (session.expires_at <= nowMs || !['pending', 'uploading'].includes(session.status)) {
        return apiJson({ error: 'UPLOAD_SESSION_NOT_WRITABLE' }, 409);
      }

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return apiJson({ error: 'invalid_json' }, 400);
      }
      const payload = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
      const partNumber =
        typeof payload.partNumber === 'number' && Number.isInteger(payload.partNumber)
          ? payload.partNumber
          : -1;
      const etag = typeof payload.etag === 'string' ? payload.etag.trim() : '';
      const sizeBytes =
        typeof payload.sizeBytes === 'number' && Number.isInteger(payload.sizeBytes)
          ? payload.sizeBytes
          : -1;

      if (partNumber < 1 || partNumber > session.total_parts) {
        return apiJson({ error: 'INVALID_PART_NUMBER' }, 400);
      }
      if (!etag || etag.length > 256) {
        return apiJson({ error: 'INVALID_ETAG' }, 400);
      }
      const requiredSize = expectedSizeForPart(
        session.expected_size_bytes,
        session.part_size_bytes,
        session.total_parts,
        partNumber
      );
      if (sizeBytes !== requiredSize) {
        return apiJson(
          {
            error: 'INVALID_PART_SIZE',
            message: `Ukuran bagian ${partNumber} harus tepat ${requiredSize} byte.`,
          },
          400
        );
      }

      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO audio_upload_part (session_id, part_number, etag, size_bytes, created_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(session_id, part_number) DO UPDATE
           SET etag = excluded.etag, size_bytes = excluded.size_bytes`
        ).bind(session.id, partNumber, etag, sizeBytes, nowMs),
        env.DB.prepare(
          `UPDATE audio_upload_session
           SET status = CASE WHEN status = 'pending' THEN 'uploading' ELSE status END,
               updated_at = ?
           WHERE id = ? AND user_id = ?`
        ).bind(nowMs, session.id, userId),
      ]);

      return apiJson({ ok: true, partNumber, etag, sizeBytes });
    }

    // POST /api/uploads/:sessionId/complete
    const completeMatch = pathname.match(/^\/api\/uploads\/([^/]+)\/complete$/);
    if (completeMatch) {
      if (request.method !== 'POST') return apiJson({ error: 'method_not_allowed' }, 405);
      const sessionId = decodeURIComponent(completeMatch[1]);
      const sessionRes = await env.DB.prepare(
        `SELECT * FROM audio_upload_session WHERE id = ? AND user_id = ?`
      )
        .bind(sessionId, userId)
        .all<AudioUploadSessionRow>();
      const session = sessionRes.results[0];
      if (!session) return apiJson({ error: 'UPLOAD_SESSION_NOT_FOUND' }, 404);
      if (session.status === 'ready') {
        return apiJson({ session: serializeSession(session), idempotent: true });
      }
      if (['aborted', 'expired', 'failed'].includes(session.status) || session.expires_at <= nowMs) {
        return apiJson({ error: 'UPLOAD_SESSION_CLOSED' }, 409);
      }

      const leaseToken = `lease_${crypto.randomUUID()}`;
      const leaseExpiresAt = nowMs + COMPLETION_LEASE_TTL_MS;
      await env.DB.prepare(
        `UPDATE audio_upload_session
         SET status = 'completing',
             completion_lease_token = ?,
             lease_expires_at = ?,
             updated_at = ?
         WHERE id = ? AND user_id = ?
           AND (status IN ('pending', 'uploading') OR (status = 'completing' AND lease_expires_at <= ?))`
      )
        .bind(leaseToken, leaseExpiresAt, nowMs, session.id, userId, nowMs)
        .run();

      const leaseCheckRes = await env.DB.prepare(
        `SELECT * FROM audio_upload_session WHERE id = ? AND user_id = ?`
      )
        .bind(session.id, userId)
        .all<AudioUploadSessionRow>();
      const leased = leaseCheckRes.results[0];
      if (!leased || leased.completion_lease_token !== leaseToken) {
        return apiJson({ error: 'UPLOAD_COMPLETION_IN_PROGRESS' }, 409);
      }

      const releaseLease = async () => {
        await env.DB.prepare(
          `UPDATE audio_upload_session
           SET status = 'uploading',
               completion_lease_token = NULL,
               lease_expires_at = NULL,
               updated_at = ?
           WHERE id = ? AND user_id = ? AND completion_lease_token = ?`
        )
          .bind(nowMs, session.id, userId, leaseToken)
          .run();
      };

      const partsRes = await env.DB.prepare(
        `SELECT * FROM audio_upload_part
         WHERE session_id = ?
         ORDER BY part_number ASC`
      )
        .bind(session.id)
        .all<AudioUploadPartRow>();
      const parts = partsRes.results;

      if (parts.length !== session.total_parts) {
        await releaseLease();
        return apiJson({ error: 'INCOMPLETE_UPLOAD_PARTS' }, 400);
      }
      let totalPartBytes = 0;
      for (let i = 0; i < parts.length; i++) {
        const expectedPartNumber = i + 1;
        const part = parts[i];
        const expectedBytes = expectedSizeForPart(
          session.expected_size_bytes,
          session.part_size_bytes,
          session.total_parts,
          expectedPartNumber
        );
        if (part.part_number !== expectedPartNumber || part.size_bytes !== expectedBytes) {
          await releaseLease();
          return apiJson({ error: 'INCOMPLETE_UPLOAD_PARTS' }, 400);
        }
        totalPartBytes += part.size_bytes;
      }
      if (totalPartBytes !== session.expected_size_bytes) {
        await releaseLease();
        return apiJson({ error: 'INCOMPLETE_UPLOAD_PARTS' }, 400);
      }

      try {
        await env.AUDIO_BUCKET.resumeMultipartUpload(session.r2_key, session.r2_upload_id).complete(
          parts.map(p => ({ partNumber: p.part_number, etag: p.etag }))
        );
      } catch {
        await releaseLease();
        return apiJson({ error: 'R2_COMPLETE_FAILED' }, 502);
      }

      const head = await env.AUDIO_BUCKET.head(session.r2_key);
      if (!head || head.size !== session.expected_size_bytes) {
        await enqueueR2Cleanup(env.DB, {
          r2Key: session.r2_key,
          action: 'delete_object',
          lastErrorCode: 'R2_SIZE_MISMATCH',
          nowMs,
        });
        await env.DB.prepare(
          `UPDATE audio_upload_session
           SET status = 'failed',
               completion_lease_token = NULL,
               lease_expires_at = NULL,
               updated_at = ?
           WHERE id = ? AND user_id = ? AND completion_lease_token = ?`
        )
          .bind(nowMs, session.id, userId, leaseToken)
          .run();
        return apiJson({ error: 'R2_SIZE_MISMATCH' }, 422);
      }

      await env.DB.prepare(
        `UPDATE audio_upload_session
         SET status = 'ready',
             verified_size_bytes = ?,
             completion_lease_token = NULL,
             lease_expires_at = NULL,
             completed_at = ?,
             updated_at = ?
         WHERE id = ? AND user_id = ? AND completion_lease_token = ?`
      )
        .bind(head.size, nowMs, nowMs, session.id, userId, leaseToken)
        .run();

      const finalRes = await env.DB.prepare(
        `SELECT * FROM audio_upload_session WHERE id = ? AND user_id = ?`
      )
        .bind(session.id, userId)
        .all<AudioUploadSessionRow>();

      return apiJson({ session: serializeSession(finalRes.results[0]) });
    }

    // GET or DELETE /api/uploads/:sessionId
    const sessionMatch = pathname.match(/^\/api\/uploads\/([^/]+)$/);
    if (sessionMatch) {
      const sessionId = decodeURIComponent(sessionMatch[1]);
      const sessionRes = await env.DB.prepare(
        `SELECT * FROM audio_upload_session WHERE id = ? AND user_id = ?`
      )
        .bind(sessionId, userId)
        .all<AudioUploadSessionRow>();
      const session = sessionRes.results[0];
      if (!session) return apiJson({ error: 'UPLOAD_SESSION_NOT_FOUND' }, 404);

      if (request.method === 'GET') {
        const partsRes = await env.DB.prepare(
          `SELECT part_number, etag, size_bytes FROM audio_upload_part
           WHERE session_id = ?
           ORDER BY part_number ASC`
        )
          .bind(session.id)
          .all<{ part_number: number; etag: string; size_bytes: number }>();

        return apiJson({
          session: serializeSession(session),
          uploadedParts: partsRes.results.map(p => ({
            partNumber: p.part_number,
            etag: p.etag,
            sizeBytes: p.size_bytes,
          })),
        });
      }

      if (request.method === 'DELETE') {
        if (session.status === 'aborted') {
          return apiJson({ aborted: true, idempotent: true });
        }
        if (session.status === 'ready') {
          return apiJson({ error: 'UPLOAD_ALREADY_READY' }, 409);
        }

        try {
          await env.AUDIO_BUCKET.resumeMultipartUpload(session.r2_key, session.r2_upload_id).abort();
        } catch {
          await enqueueR2Cleanup(env.DB, {
            r2Key: session.r2_key,
            r2UploadId: session.r2_upload_id,
            action: 'abort_multipart',
            lastErrorCode: 'R2_ABORT_FAILED',
            nowMs,
          });
        }

        await env.DB.prepare(
          `UPDATE audio_upload_session
           SET status = 'aborted',
               completion_lease_token = NULL,
               lease_expires_at = NULL,
               updated_at = ?
           WHERE id = ? AND user_id = ?`
        )
          .bind(nowMs, session.id, userId)
          .run();

        return apiJson({ aborted: true });
      }

      return apiJson({ error: 'method_not_allowed' }, 405);
    }

    return apiJson({ error: 'not_found' }, 404);
  } catch {
    return apiJson({ error: 'internal_error', message: 'Terjadi kesalahan unggahan.' }, 500);
  }
}
