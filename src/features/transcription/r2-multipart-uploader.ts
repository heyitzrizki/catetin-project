export const R2_PART_SIZE_BYTES = 8 * 1024 * 1024; // 8 MiB uniform slicing
const SAMPLE_SLICE_BYTES = 64 * 1024;
const MAX_CONCURRENT_PARTS = 3;
const MAX_PART_RETRIES = 3;

export interface UploadSessionDto {
  id: string;
  mimeType: string;
  expectedSizeBytes: number;
  declaredDurationSeconds: number;
  partSizeBytes: number;
  totalParts: number;
  fingerprintVersion: string;
  fingerprintValue: string;
  status: 'pending' | 'uploading' | 'completing' | 'ready' | 'aborted' | 'expired' | 'failed';
  verifiedSizeBytes: number | null;
  expiresAt: number;
}

export interface UploadedPartDto {
  partNumber: number;
  etag: string;
  sizeBytes: number;
}

export interface PartUrlDto {
  partNumber: number;
  url: string;
  expiresAt: number;
}

export interface MultipartUploadProgress {
  phase: 'hashing' | 'initiating' | 'uploading' | 'completing' | 'ready';
  uploadedBytes: number;
  totalBytes: number;
  completedParts: number;
  totalParts: number;
  percent: number;
}

export interface UploadFileToR2Options {
  file: Blob;
  mimeType?: string;
  durationSeconds: number;
  mode: 'preview' | 'paid';
  resumeSessionId?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onProgress?: (progress: MultipartUploadProgress) => void;
}

function normalizeClientMime(raw: string): string {
  const base = raw.split(';')[0].trim().toLowerCase();
  if (base === 'audio/mp3') return 'audio/mpeg';
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  if (base === 'video/webm') return 'audio/webm';
  return base;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Computes versioned sampled SHA-256 fingerprint (v1) using up to 3x 64 KiB slices
 * (start, middle, end) combined with file size and normalized MIME type.
 */
export async function computeSampledFileFingerprintV1(
  file: Blob,
  mimeOverride?: string
): Promise<string> {
  const size = file.size;
  const mime = normalizeClientMime(mimeOverride || file.type || 'application/octet-stream');
  const encoder = new TextEncoder();
  const headerBytes = encoder.encode(`v1|${size}|${mime}|`);

  const ranges: Array<[number, number]> = [];
  if (size <= SAMPLE_SLICE_BYTES * 3) {
    ranges.push([0, size]);
  } else {
    const midStart = Math.max(0, Math.floor((size - SAMPLE_SLICE_BYTES) / 2));
    ranges.push([0, SAMPLE_SLICE_BYTES]);
    ranges.push([midStart, midStart + SAMPLE_SLICE_BYTES]);
    ranges.push([size - SAMPLE_SLICE_BYTES, size]);
  }

  const chunks: Uint8Array[] = [headerBytes];
  let totalLength = headerBytes.byteLength;
  for (const [start, end] of ranges) {
    const buf = new Uint8Array(await file.slice(start, end).arrayBuffer());
    chunks.push(buf);
    totalLength += buf.byteLength;
  }

  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const digest = await crypto.subtle.digest('SHA-256', combined as BufferSource);
  return bytesToHex(new Uint8Array(digest));
}

export async function verifyFileMatchesUploadSession(
  file: Blob,
  session: Pick<UploadSessionDto, 'expectedSizeBytes' | 'mimeType' | 'fingerprintValue'>,
  mimeOverride?: string
): Promise<boolean> {
  const normalizedMime = normalizeClientMime(mimeOverride || file.type || '');
  if (file.size !== session.expectedSizeBytes) return false;
  if (normalizedMime !== normalizeClientMime(session.mimeType)) return false;
  const fp = await computeSampledFileFingerprintV1(file, normalizedMime);
  return fp === session.fingerprintValue.toLowerCase();
}

function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (signal) {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException('Upload aborted', 'AbortError'));
      };
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }
  });
}

export async function uploadFileToR2Multipart(
  options: UploadFileToR2Options
): Promise<UploadSessionDto> {
  const fetchFn = options.fetchImpl ?? fetch;
  const mimeType = normalizeClientMime(options.mimeType || options.file.type || 'audio/mpeg');
  const totalBytes = options.file.size;

  options.onProgress?.({
    phase: 'hashing',
    uploadedBytes: 0,
    totalBytes,
    completedParts: 0,
    totalParts: Math.max(1, Math.ceil(totalBytes / R2_PART_SIZE_BYTES)),
    percent: 0,
  });

  const fingerprintValue = await computeSampledFileFingerprintV1(options.file, mimeType);
  let session: UploadSessionDto;
  const uploadedPartsMap = new Map<number, UploadedPartDto>();
  const urlCache = new Map<number, PartUrlDto>();

  if (options.resumeSessionId) {
    const res = await fetchFn(`/api/uploads/${encodeURIComponent(options.resumeSessionId)}`, {
      credentials: 'include',
      signal: options.signal,
    });
    if (!res.ok) {
      throw new Error('UPLOAD_RESUME_NOT_FOUND');
    }
    const data = (await res.json()) as {
      session: UploadSessionDto;
      uploadedParts: UploadedPartDto[];
    };
    const matches = await verifyFileMatchesUploadSession(options.file, data.session, mimeType);
    if (!matches) {
      throw new Error('UPLOAD_FILE_MISMATCH');
    }
    session = data.session;
    for (const part of data.uploadedParts ?? []) {
      uploadedPartsMap.set(part.partNumber, part);
    }
  } else {
    options.onProgress?.({
      phase: 'initiating',
      uploadedBytes: 0,
      totalBytes,
      completedParts: 0,
      totalParts: Math.max(1, Math.ceil(totalBytes / R2_PART_SIZE_BYTES)),
      percent: 0,
    });

    const res = await fetchFn('/api/uploads/initiate', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mimeType,
        sizeBytes: totalBytes,
        durationSeconds: options.durationSeconds,
        fingerprintVersion: 'v1',
        fingerprintValue,
        mode: options.mode,
      }),
      signal: options.signal,
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || 'UPLOAD_INITIATE_FAILED');
    }
    const data = (await res.json()) as {
      session: UploadSessionDto;
      partUrls: PartUrlDto[];
    };
    session = data.session;
    for (const item of data.partUrls ?? []) {
      urlCache.set(item.partNumber, item);
    }
  }

  if (session.status === 'ready') {
    options.onProgress?.({
      phase: 'ready',
      uploadedBytes: totalBytes,
      totalBytes,
      completedParts: session.totalParts,
      totalParts: session.totalParts,
      percent: 100,
    });
    return session;
  }

  const pendingParts: number[] = [];
  let uploadedBytes = 0;
  for (let p = 1; p <= session.totalParts; p++) {
    const existing = uploadedPartsMap.get(p);
    if (existing) {
      uploadedBytes += existing.sizeBytes;
    } else {
      pendingParts.push(p);
    }
  }

  const emitUploading = () => {
    options.onProgress?.({
      phase: 'uploading',
      uploadedBytes,
      totalBytes,
      completedParts: uploadedPartsMap.size,
      totalParts: session.totalParts,
      percent: totalBytes > 0 ? Math.min(99, Math.round((uploadedBytes / totalBytes) * 100)) : 0,
    });
  };
  emitUploading();

  const ensurePartUrl = async (partNumber: number, forceRefresh = false): Promise<string> => {
    const cached = urlCache.get(partNumber);
    if (!forceRefresh && cached && cached.expiresAt > Date.now() + 30_000) {
      return cached.url;
    }
    const res = await fetchFn(`/api/uploads/${encodeURIComponent(session.id)}/parts/sign`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ partNumbers: [partNumber] }),
      signal: options.signal,
    });
    if (!res.ok) {
      throw new Error('UPLOAD_SIGN_FAILED');
    }
    const data = (await res.json()) as { partUrls: PartUrlDto[] };
    const signed = data.partUrls.find(item => item.partNumber === partNumber);
    if (!signed) throw new Error('UPLOAD_SIGN_FAILED');
    urlCache.set(partNumber, signed);
    return signed.url;
  };

  let cursor = 0;
  const worker = async () => {
    while (cursor < pendingParts.length) {
      const idx = cursor++;
      const partNumber = pendingParts[idx];
      const start = (partNumber - 1) * session.partSizeBytes;
      const end = Math.min(totalBytes, start + session.partSizeBytes);
      const blobSlice = options.file.slice(start, end);
      const partSize = end - start;

      let lastError: unknown = null;
      for (let attempt = 0; attempt < MAX_PART_RETRIES; attempt++) {
        if (options.signal?.aborted) {
          throw new DOMException('Upload aborted', 'AbortError');
        }
        try {
          const putUrl = await ensurePartUrl(partNumber, attempt > 0);
          const putRes = await fetchFn(putUrl, {
            method: 'PUT',
            body: blobSlice,
            signal: options.signal,
          });
          if (!putRes.ok) {
            throw new Error(`PART_PUT_HTTP_${putRes.status}`);
          }
          const etag = putRes.headers.get('etag') || putRes.headers.get('ETag') || '';
          if (!etag.trim()) {
            throw new Error('MISSING_PART_ETAG');
          }
          const ackRes = await fetchFn(`/api/uploads/${encodeURIComponent(session.id)}/parts/ack`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ partNumber, etag: etag.trim(), sizeBytes: partSize }),
            signal: options.signal,
          });
          if (!ackRes.ok) {
            throw new Error('UPLOAD_ACK_FAILED');
          }
          uploadedPartsMap.set(partNumber, { partNumber, etag: etag.trim(), sizeBytes: partSize });
          uploadedBytes += partSize;
          emitUploading();
          lastError = null;
          break;
        } catch (err) {
          lastError = err;
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          if (attempt + 1 < MAX_PART_RETRIES) {
            await waitMs(400 * Math.pow(2, attempt), options.signal);
          }
        }
      }
      if (lastError) {
        throw lastError instanceof Error ? lastError : new Error('UPLOAD_PART_FAILED');
      }
    }
  };

  const concurrency = Math.min(MAX_CONCURRENT_PARTS, Math.max(1, pendingParts.length));
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  options.onProgress?.({
    phase: 'completing',
    uploadedBytes: totalBytes,
    totalBytes,
    completedParts: session.totalParts,
    totalParts: session.totalParts,
    percent: 99,
  });

  const completeRes = await fetchFn(`/api/uploads/${encodeURIComponent(session.id)}/complete`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
    signal: options.signal,
  });
  if (!completeRes.ok) {
    const errData = (await completeRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errData.error || 'UPLOAD_COMPLETE_FAILED');
  }
  const completeData = (await completeRes.json()) as { session: UploadSessionDto };

  options.onProgress?.({
    phase: 'ready',
    uploadedBytes: totalBytes,
    totalBytes,
    completedParts: session.totalParts,
    totalParts: session.totalParts,
    percent: 100,
  });
  return completeData.session;
}
