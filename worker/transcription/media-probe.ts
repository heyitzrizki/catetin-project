import {
  ACCEPTED_CLOUD_MIME_TYPES,
  PLAN_MEDIA_CAPS,
  type AcceptedCloudMimeType,
  type PlanTier,
} from '../../src/config/pricing-config.ts';

export class MediaProbeError extends Error {
  readonly code:
    | 'EMPTY_AUDIO'
    | 'UNSUPPORTED_FORMAT'
    | 'MIME_MISMATCH'
    | 'FILE_TOO_LARGE'
    | 'INVALID_DURATION'
    | 'DURATION_EXCEEDS_CAP';
  readonly httpStatus: number;

  constructor(code: MediaProbeError['code'], message: string, httpStatus = 400) {
    super(message);
    this.name = 'MediaProbeError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface ProbedAudioResult {
  mimeType: AcceptedCloudMimeType;
  sizeBytes: number;
  probedDurationSeconds: number;
  fileSha256: string;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  if (offset + length > bytes.byteLength) return '';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

function detectContainerMime(bytes: Uint8Array): AcceptedCloudMimeType | null {
  if (bytes.byteLength >= 12) {
    if (readAscii(bytes, 0, 4) === 'RIFF' && readAscii(bytes, 8, 4) === 'WAVE') {
      return 'audio/wav';
    }
    if (readAscii(bytes, 4, 4) === 'ftyp') {
      return 'audio/mp4';
    }
  }
  if (bytes.byteLength >= 4) {
    // WebM EBML header: 1A 45 DF A3
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
      return 'audio/webm';
    }
  }
  if (bytes.byteLength >= 3 && readAscii(bytes, 0, 3) === 'ID3') {
    return 'audio/mpeg';
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
    return 'audio/mpeg';
  }
  return null;
}

function normalizeDeclaredMime(raw: string): AcceptedCloudMimeType | null {
  const base = raw.split(';')[0].trim().toLowerCase();
  if (base === 'audio/mp3') return 'audio/mpeg';
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  if (base === 'video/webm') return 'audio/webm';
  if ((ACCEPTED_CLOUD_MIME_TYPES as readonly string[]).includes(base)) {
    return base as AcceptedCloudMimeType;
  }
  return null;
}

/**
 * Parses PCM WAV header chunks to compute exact audio duration server-side.
 * Returns null if header chunks are truncated or invalid.
 */
function probeWavDurationSeconds(bytes: Uint8Array): number | null {
  if (bytes.byteLength < 44) return null;
  if (readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WAVE') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let offset = 12;
  let byteRate = 0;
  let dataSize = 0;
  let foundFmt = false;
  let foundData = false;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = readAscii(bytes, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadOffset = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 16 && payloadOffset + 16 <= bytes.byteLength) {
      byteRate = view.getUint32(payloadOffset + 8, true);
      foundFmt = byteRate > 0;
    } else if (chunkId === 'data') {
      dataSize = chunkSize;
      foundData = dataSize > 0;
      break;
    }

    offset = payloadOffset + chunkSize + (chunkSize % 2);
  }

  if (!foundFmt || !foundData || byteRate <= 0 || dataSize <= 0) return null;
  return Math.round((dataSize / byteRate) * 1000) / 1000;
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const sliced = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  const digest = await crypto.subtle.digest('SHA-256', sliced);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function probeAudioPayload(input: {
  bytes: Uint8Array;
  declaredMimeType: string;
  declaredDurationSeconds?: number;
  planTier: PlanTier;
  mode: 'preview' | 'paid';
}): Promise<ProbedAudioResult> {
  const { bytes, declaredMimeType, declaredDurationSeconds, planTier, mode } = input;
  if (!bytes || bytes.byteLength === 0) {
    throw new MediaProbeError('EMPTY_AUDIO', 'Berkas audio kosong.');
  }

  const normalizedDeclared = normalizeDeclaredMime(declaredMimeType);
  if (!normalizedDeclared) {
    throw new MediaProbeError('UNSUPPORTED_FORMAT', 'Format audio tidak didukung.');
  }

  const detected = detectContainerMime(bytes);
  if (!detected) {
    throw new MediaProbeError('UNSUPPORTED_FORMAT', 'Header berkas audio tidak dikenali atau rusak.');
  }

  if (detected !== normalizedDeclared) {
    throw new MediaProbeError(
      'MIME_MISMATCH',
      'Tipe MIME yang dikirim tidak cocok dengan isi header berkas audio.'
    );
  }

  const capKey: PlanTier | 'preview' = mode === 'preview' ? 'preview' : planTier;
  const caps = PLAN_MEDIA_CAPS[capKey];
  if (bytes.byteLength > caps.maxFileBytes) {
    throw new MediaProbeError('FILE_TOO_LARGE', 'Ukuran berkas melebihi batas paket.', 413);
  }

  let probedDurationSeconds: number | null = null;
  if (detected === 'audio/wav') {
    probedDurationSeconds = probeWavDurationSeconds(bytes);
    if (probedDurationSeconds === null) {
      throw new MediaProbeError('INVALID_DURATION', 'Durasi header WAV tidak dapat diverifikasi.');
    }
  } else {
    if (
      typeof declaredDurationSeconds === 'number' &&
      Number.isFinite(declaredDurationSeconds) &&
      declaredDurationSeconds > 0
    ) {
      probedDurationSeconds = declaredDurationSeconds;
    } else {
      throw new MediaProbeError(
        'INVALID_DURATION',
        'Durasi audio terkompresi wajib disertakan dan valid.'
      );
    }
  }

  if (probedDurationSeconds > caps.maxDurationSeconds) {
    throw new MediaProbeError(
      'DURATION_EXCEEDS_CAP',
      'Durasi audio melebihi batas paket.',
      413
    );
  }

  const fileSha256 = await computeSha256Hex(bytes);
  return {
    mimeType: detected,
    sizeBytes: bytes.byteLength,
    probedDurationSeconds,
    fileSha256,
  };
}
