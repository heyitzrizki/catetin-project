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

export interface WavInspectionResult {
  durationSeconds: number;
  fmtOffset: number;
  fmtSize: number;
  dataOffset: number;
  dataSize: number;
  sampleRate: number;
  byteRate: number;
  blockAlign: number;
}

export interface MpegFrameHeader {
  version: 1 | 2 | 2.5;
  layer: 1 | 2 | 3;
  bitrateKbps: number;
  sampleRate: number;
  padding: 0 | 1;
  channelMode: number;
  samplesPerFrame: number;
  frameLength: number;
}

export interface Mp3InspectionResult {
  durationSeconds: number;
  audioStart: number;
  audioEnd: number;
  audioFrameCount: number;
}

export interface Mp4BoxInfo {
  type: string;
  offset: number;
  headerSize: number;
  payloadOffset: number;
  size: number;
  end: number;
}

export interface Mp4InspectionResult {
  durationSeconds: number;
  isFragmented: boolean;
  audioTrackCount: number;
}

export interface EbmlElementInfo {
  id: number;
  idBytes: number;
  offset: number;
  headerSize: number;
  payloadOffset: number;
  size: number | null; // null = unknown size (0xFF... streaming)
  end: number;
}

export interface WebmInspectionResult {
  durationSeconds: number;
  timestampScale: number;
  hasAudioTrack: boolean;
}

const KNOWN_WAV_METADATA_CHUNKS = new Set([
  'LIST',
  'fact',
  'JUNK',
  'PAD ',
  'id3 ',
  'ID3 ',
  'bext',
  'cue ',
  'smpl',
  'PEAK',
  'iXML',
  'FLLR',
  'DISP',
]);

// Bitrate tables in kbps indexed by bitrateIndex (0..15)
const MPEG1_L1_BITRATES = [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0];
const MPEG1_L2_BITRATES = [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0];
const MPEG1_L3_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MPEG2_L1_BITRATES = [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0];
const MPEG2_L23_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];

const MPEG1_SAMPLE_RATES = [44100, 48000, 32000];
const MPEG2_SAMPLE_RATES = [22050, 24000, 16000];
const MPEG25_SAMPLE_RATES = [11025, 12000, 8000];

export function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || length < 0 || offset + length > bytes.byteLength) return '';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

function readUint64BigEndianSafe(view: DataView, offset: number): number | null {
  if (offset < 0 || offset + 8 > view.byteLength) return null;
  const hi = view.getUint32(offset, false);
  const lo = view.getUint32(offset + 4, false);
  if (hi > 0x001fffff) return null; // Exceeds Number.MAX_SAFE_INTEGER
  return hi * 0x100000000 + lo;
}

function readEbmlUint(bytes: Uint8Array, offset: number, length: number): number | null {
  if (length <= 0 || length > 6 || offset + length > bytes.byteLength) return null;
  let value = 0;
  for (let i = 0; i < length; i++) {
    value = value * 256 + bytes[offset + i];
  }
  return Number.isSafeInteger(value) ? value : null;
}

function readEbmlFloat(bytes: Uint8Array, offset: number, length: number): number | null {
  if (offset + length > bytes.byteLength) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (length === 4) {
    const val = view.getFloat32(offset, false);
    return Number.isFinite(val) ? val : null;
  }
  if (length === 8) {
    const val = view.getFloat64(offset, false);
    return Number.isFinite(val) ? val : null;
  }
  return null;
}

export function readEbmlId(bytes: Uint8Array, offset: number, limit: number): { id: number; length: number } | null {
  if (offset >= limit) return null;
  const first = bytes[offset];
  if (first === 0) return null;
  let length = 0;
  for (let i = 0; i < 4; i++) {
    if ((first & (0x80 >> i)) !== 0) {
      length = i + 1;
      break;
    }
  }
  if (length === 0 || offset + length > limit) return null;
  let id = 0;
  for (let i = 0; i < length; i++) {
    id = id * 256 + bytes[offset + i];
  }
  return { id, length };
}

export function readEbmlSize(
  bytes: Uint8Array,
  offset: number,
  limit: number
): { size: number | null; length: number } | null {
  if (offset >= limit) return null;
  const first = bytes[offset];
  if (first === 0) return null;
  let length = 0;
  let mask = 0;
  for (let i = 0; i < 8; i++) {
    if ((first & (0x80 >> i)) !== 0) {
      length = i + 1;
      mask = (0x80 >> i) - 1;
      break;
    }
  }
  if (length === 0 || offset + length > limit) return null;
  let value = first & mask;
  let allOnes = value === mask;
  for (let i = 1; i < length; i++) {
    const b = bytes[offset + i];
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
    if (!Number.isSafeInteger(value)) return null;
  }
  if (allOnes) return { size: null, length };
  return { size: value, length };
}

export function readEbmlElement(
  bytes: Uint8Array,
  offset: number,
  parentEnd: number
): EbmlElementInfo | null {
  const idInfo = readEbmlId(bytes, offset, parentEnd);
  if (!idInfo) return null;
  const sizeInfo = readEbmlSize(bytes, offset + idInfo.length, parentEnd);
  if (!sizeInfo) return null;
  const headerSize = idInfo.length + sizeInfo.length;
  const payloadOffset = offset + headerSize;
  if (sizeInfo.size === null) {
    return {
      id: idInfo.id,
      idBytes: idInfo.length,
      offset,
      headerSize,
      payloadOffset,
      size: null,
      end: parentEnd,
    };
  }
  const end = payloadOffset + sizeInfo.size;
  if (end > parentEnd) {
    throw new MediaProbeError('INVALID_DURATION', 'Elemen WebM terpotong atau tidak valid.');
  }
  return {
    id: idInfo.id,
    idBytes: idInfo.length,
    offset,
    headerSize,
    payloadOffset,
    size: sizeInfo.size,
    end,
  };
}

export function readMp4Box(bytes: Uint8Array, offset: number, parentEnd: number): Mp4BoxInfo {
  if (offset + 8 > parentEnd) {
    throw new MediaProbeError('INVALID_DURATION', 'Header kotak MP4/M4A terpotong.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size32 = view.getUint32(offset, false);
  const type = readAscii(bytes, offset + 4, 4);
  if (!type) {
    throw new MediaProbeError('INVALID_DURATION', 'Tipe kotak MP4/M4A tidak valid.');
  }

  let headerSize = 8;
  let size = size32;
  if (size32 === 1) {
    if (offset + 16 > parentEnd) {
      throw new MediaProbeError('INVALID_DURATION', 'Header ukuran 64-bit MP4/M4A terpotong.');
    }
    const large = readUint64BigEndianSafe(view, offset + 8);
    if (large === null || large < 16) {
      throw new MediaProbeError('INVALID_DURATION', 'Ukuran 64-bit MP4/M4A tidak valid.');
    }
    headerSize = 16;
    size = large;
  } else if (size32 === 0) {
    size = parentEnd - offset;
  } else if (size32 < 8) {
    throw new MediaProbeError('INVALID_DURATION', 'Ukuran kotak MP4/M4A tidak valid.');
  }

  const end = offset + size;
  if (end > parentEnd || end <= offset) {
    throw new MediaProbeError('INVALID_DURATION', 'Isi kotak MP4/M4A terpotong atau melampaui berkas.');
  }

  return {
    type,
    offset,
    headerSize,
    payloadOffset: offset + headerSize,
    size,
    end,
  };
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
  if ((ACCEPTED_CLOUD_MIME_TYPES as readonly string[]).includes(base)) {
    return base as AcceptedCloudMimeType;
  }
  return null;
}

/**
 * Validates RIFF/WAVE container structure, chunk consistency, and computes duration
 * from actual verified audio payload bytes.
 */
export function inspectWavContainer(bytes: Uint8Array): WavInspectionResult {
  if (bytes.byteLength < 44) {
    throw new MediaProbeError('INVALID_DURATION', 'Berkas WAV terlalu pendek atau header terpotong.');
  }
  if (readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WAVE') {
    throw new MediaProbeError('INVALID_DURATION', 'Header RIFF/WAVE tidak valid.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffSize = view.getUint32(4, true);
  if (riffSize < 36) {
    throw new MediaProbeError('INVALID_DURATION', 'Ukuran header RIFF WAV tidak valid.');
  }
  const riffEnd = riffSize + 8;
  if (riffEnd > bytes.byteLength) {
    throw new MediaProbeError('INVALID_DURATION', 'Berkas WAV terpotong dibanding ukuran header RIFF.');
  }
  if (bytes.byteLength - riffEnd > 1024) {
    throw new MediaProbeError(
      'INVALID_DURATION',
      'Berkas WAV memiliki data tambahan tak terverifikasi di luar header RIFF.'
    );
  }

  let offset = 12;
  let fmtOffset = -1;
  let fmtSize = 0;
  let dataOffset = -1;
  let dataSize = 0;
  let sampleRate = 0;
  let byteRate = 0;
  let blockAlign = 0;
  let foundFmt = false;
  let foundData = false;

  while (offset < riffEnd) {
    if (offset + 8 > riffEnd) {
      throw new MediaProbeError('INVALID_DURATION', 'Chunk WAV terpotong di dalam header.');
    }
    const chunkId = readAscii(bytes, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadOffset = offset + 8;
    const chunkEnd = payloadOffset + chunkSize;

    if (chunkEnd > riffEnd) {
      throw new MediaProbeError('INVALID_DURATION', 'Isi chunk WAV terpotong atau melebihi batas RIFF.');
    }

    if (chunkId === 'fmt ') {
      if (foundFmt || chunkSize < 16) {
        throw new MediaProbeError('INVALID_DURATION', 'Chunk fmt WAV tidak valid atau duplikat.');
      }
      const audioFormat = view.getUint16(payloadOffset, true);
      const numChannels = view.getUint16(payloadOffset + 2, true);
      sampleRate = view.getUint32(payloadOffset + 4, true);
      byteRate = view.getUint32(payloadOffset + 8, true);
      blockAlign = view.getUint16(payloadOffset + 12, true);
      const bitsPerSample = view.getUint16(payloadOffset + 14, true);

      const allowedFormats = new Set([1, 3, 6, 7, 0xfffe]);
      if (
        !allowedFormats.has(audioFormat) ||
        numChannels < 1 ||
        numChannels > 8 ||
        sampleRate < 8000 ||
        sampleRate > 192000 ||
        byteRate <= 0 ||
        blockAlign <= 0 ||
        bitsPerSample <= 0
      ) {
        throw new MediaProbeError('INVALID_DURATION', 'Parameter format audio WAV tidak valid.');
      }

      if (audioFormat === 0xfffe) {
        if (chunkSize < 40) {
          throw new MediaProbeError('INVALID_DURATION', 'Chunk fmt extensible WAV terpotong.');
        }
        const expectedBlockAlign = numChannels * (bitsPerSample / 8);
        if (
          !Number.isInteger(expectedBlockAlign) ||
          blockAlign !== expectedBlockAlign ||
          byteRate !== sampleRate * blockAlign
        ) {
          throw new MediaProbeError('INVALID_DURATION', 'Header byteRate/blockAlign WAV tidak konsisten.');
        }
      } else {
        if (bitsPerSample % 8 !== 0) {
          throw new MediaProbeError('INVALID_DURATION', 'Bit depth WAV tidak valid.');
        }
        const expectedBlockAlign = numChannels * (bitsPerSample / 8);
        if (blockAlign !== expectedBlockAlign || byteRate !== sampleRate * blockAlign) {
          throw new MediaProbeError('INVALID_DURATION', 'Header byteRate/blockAlign WAV tidak konsisten.');
        }
      }

      fmtOffset = offset;
      fmtSize = chunkSize;
      foundFmt = true;
    } else if (chunkId === 'data') {
      if (foundData) {
        throw new MediaProbeError('INVALID_DURATION', 'Chunk data WAV duplikat tidak didukung.');
      }
      if (chunkSize <= 0) {
        throw new MediaProbeError('INVALID_DURATION', 'Chunk data WAV kosong.');
      }
      dataOffset = payloadOffset;
      dataSize = chunkSize;
      foundData = true;
    } else if (!KNOWN_WAV_METADATA_CHUNKS.has(chunkId) && chunkSize > 65536) {
      throw new MediaProbeError(
        'INVALID_DURATION',
        'Berkas WAV memuat chunk tidak dikenal berukuran besar.'
      );
    }

    offset = chunkEnd + (chunkSize % 2);
  }

  if (!foundFmt || !foundData || byteRate <= 0 || blockAlign <= 0 || dataSize < blockAlign) {
    throw new MediaProbeError('INVALID_DURATION', 'Durasi header WAV tidak dapat diverifikasi.');
  }

  return {
    durationSeconds: Math.round((dataSize / byteRate) * 1000) / 1000,
    fmtOffset,
    fmtSize,
    dataOffset,
    dataSize,
    sampleRate,
    byteRate,
    blockAlign,
  };
}

export function parseMpegFrameHeader(bytes: Uint8Array, offset: number): MpegFrameHeader | null {
  if (offset < 0 || offset + 4 > bytes.byteLength) return null;
  const b0 = bytes[offset];
  const b1 = bytes[offset + 1];
  const b2 = bytes[offset + 2];
  const b3 = bytes[offset + 3];

  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return null;

  const versionBits = (b1 >> 3) & 0x03;
  if (versionBits === 1) return null; // reserved
  const version: 1 | 2 | 2.5 = versionBits === 3 ? 1 : versionBits === 2 ? 2 : 2.5;

  const layerBits = (b1 >> 1) & 0x03;
  if (layerBits === 0) return null; // reserved
  const layer: 1 | 2 | 3 = layerBits === 3 ? 1 : layerBits === 2 ? 2 : 3;

  const bitrateIdx = (b2 >> 4) & 0x0f;
  if (bitrateIdx === 0 || bitrateIdx === 15) return null;

  let bitrateKbps = 0;
  if (version === 1) {
    bitrateKbps =
      layer === 1
        ? MPEG1_L1_BITRATES[bitrateIdx]
        : layer === 2
          ? MPEG1_L2_BITRATES[bitrateIdx]
          : MPEG1_L3_BITRATES[bitrateIdx];
  } else {
    bitrateKbps = layer === 1 ? MPEG2_L1_BITRATES[bitrateIdx] : MPEG2_L23_BITRATES[bitrateIdx];
  }
  if (!bitrateKbps) return null;

  const sampleRateIdx = (b2 >> 2) & 0x03;
  if (sampleRateIdx === 3) return null;
  const sampleRate =
    version === 1
      ? MPEG1_SAMPLE_RATES[sampleRateIdx]
      : version === 2
        ? MPEG2_SAMPLE_RATES[sampleRateIdx]
        : MPEG25_SAMPLE_RATES[sampleRateIdx];
  if (!sampleRate) return null;

  const padding = ((b2 >> 1) & 0x01) as 0 | 1;
  const channelMode = (b3 >> 6) & 0x03;

  const samplesPerFrame = layer === 1 ? 384 : layer === 2 || version === 1 ? 1152 : 576;
  const bitrateBps = bitrateKbps * 1000;
  const frameLength =
    layer === 1
      ? Math.floor(((12 * bitrateBps) / sampleRate + padding) * 4)
      : Math.floor(((layer === 2 || version === 1 ? 144 : 72) * bitrateBps) / sampleRate + padding);

  if (frameLength < 4) return null;

  return {
    version,
    layer,
    bitrateKbps,
    sampleRate,
    padding,
    channelMode,
    samplesPerFrame,
    frameLength,
  };
}

function isMpegMetadataFrame(bytes: Uint8Array, offset: number, header: MpegFrameHeader): boolean {
  const frameEnd = offset + header.frameLength;
  const sideInfoSize =
    header.version === 1
      ? header.channelMode === 3
        ? 17
        : 32
      : header.channelMode === 3
        ? 9
        : 17;
  const xingOffset = offset + 4 + sideInfoSize;
  if (xingOffset + 4 <= frameEnd && xingOffset + 4 <= bytes.byteLength) {
    const tag = readAscii(bytes, xingOffset, 4);
    if (tag === 'Xing' || tag === 'Info') return true;
  }
  const vbriOffset = offset + 36;
  if (vbriOffset + 4 <= frameEnd && vbriOffset + 4 <= bytes.byteLength) {
    if (readAscii(bytes, vbriOffset, 4) === 'VBRI') return true;
  }
  return false;
}

/**
 * Walks all MPEG audio frames in O(1) memory to compute exact verified MP3 duration.
 * Never trusts Xing/VBRI duration headers or client-declared duration.
 */
export function inspectMp3Container(bytes: Uint8Array): Mp3InspectionResult {
  let audioStart = 0;
  let audioEnd = bytes.byteLength;

  // Skip ID3v2 header if present
  if (bytes.byteLength >= 3 && readAscii(bytes, 0, 3) === 'ID3') {
    if (bytes.byteLength < 10) {
      throw new MediaProbeError('INVALID_DURATION', 'Header ID3v2 MP3 terpotong.');
    }
    const flags = bytes[5];
    const s0 = bytes[6];
    const s1 = bytes[7];
    const s2 = bytes[8];
    const s3 = bytes[9];
    if ((s0 & 0x80) !== 0 || (s1 & 0x80) !== 0 || (s2 & 0x80) !== 0 || (s3 & 0x80) !== 0) {
      throw new MediaProbeError('INVALID_DURATION', 'Ukuran header ID3v2 MP3 tidak valid.');
    }
    const tagBodySize = (s0 << 21) | (s1 << 14) | (s2 << 7) | s3;
    const footerSize = (flags & 0x10) !== 0 ? 10 : 0;
    audioStart = 10 + tagBodySize + footerSize;
    if (audioStart >= audioEnd) {
      throw new MediaProbeError('INVALID_DURATION', 'Berkas MP3 tidak memuat frame audio setelah ID3v2.');
    }
  }

  // Strip optional trailing ID3v1 tag (128 bytes)
  if (audioEnd - audioStart >= 128 && readAscii(bytes, audioEnd - 128, 3) === 'TAG') {
    audioEnd -= 128;
  }

  // Strip optional trailing APEv2 tag
  if (audioEnd - audioStart >= 32 && readAscii(bytes, audioEnd - 32, 8) === 'APETAGEX') {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const apeSize = view.getUint32(audioEnd - 20, true);
    const apeFlags = view.getUint32(audioEnd - 12, true);
    const hasHeader = (apeFlags & 0x80000000) !== 0;
    const totalApeBytes = apeSize + (hasHeader ? 32 : 0);
    if (totalApeBytes >= 32 && audioEnd - totalApeBytes >= audioStart) {
      audioEnd -= totalApeBytes;
    }
  }

  // Scan up to 4096 bytes for first valid MPEG sync
  const scanLimit = Math.min(audioEnd, audioStart + 4096);
  let startPos = -1;
  for (let i = audioStart; i + 4 <= scanLimit; i++) {
    const h = parseMpegFrameHeader(bytes, i);
    if (!h) continue;
    const nextPos = i + h.frameLength;
    if (nextPos > audioEnd) continue;
    if (nextPos + 4 <= audioEnd && !parseMpegFrameHeader(bytes, nextPos)) continue;
    startPos = i;
    break;
  }

  if (startPos < 0) {
    throw new MediaProbeError('INVALID_DURATION', 'Tidak ditemukan frame audio MP3 yang valid.');
  }

  let pos = startPos;
  let frameIndex = 0;
  let audioFrameCount = 0;
  let firstAudioFrameOffset = startPos;
  let totalDurationSeconds = 0;

  while (pos < audioEnd) {
    const header = parseMpegFrameHeader(bytes, pos);
    if (!header) {
      const remaining = audioEnd - pos;
      if (remaining <= 16) {
        let allZero = true;
        for (let j = pos; j < audioEnd; j++) {
          if (bytes[j] !== 0) {
            allZero = false;
            break;
          }
        }
        if (allZero) break;
      }
      throw new MediaProbeError('INVALID_DURATION', 'Stream frame MP3 rusak atau terpotong.');
    }

    if (pos + header.frameLength > audioEnd) {
      throw new MediaProbeError('INVALID_DURATION', 'Frame terakhir MP3 terpotong.');
    }

    if (frameIndex === 0 && isMpegMetadataFrame(bytes, pos, header)) {
      firstAudioFrameOffset = pos + header.frameLength;
    } else {
      audioFrameCount += 1;
      totalDurationSeconds += header.samplesPerFrame / header.sampleRate;
    }

    pos += header.frameLength;
    frameIndex += 1;
  }

  if (audioFrameCount === 0 || totalDurationSeconds <= 0 || !Number.isFinite(totalDurationSeconds)) {
    throw new MediaProbeError('INVALID_DURATION', 'Durasi stream MP3 tidak dapat diverifikasi.');
  }

  return {
    durationSeconds: Math.round(totalDurationSeconds * 1000) / 1000,
    audioStart: firstAudioFrameOffset,
    audioEnd: pos,
    audioFrameCount,
  };
}

function parseMp4HeaderDuration(
  bytes: Uint8Array,
  box: Mp4BoxInfo
): { timescale: number; duration: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (box.payloadOffset + 4 > box.end) {
    throw new MediaProbeError('INVALID_DURATION', `Kotak ${box.type} MP4/M4A terpotong.`);
  }
  const version = bytes[box.payloadOffset];
  if (version === 0) {
    if (box.payloadOffset + 20 > box.end) {
      throw new MediaProbeError('INVALID_DURATION', `Kotak ${box.type} v0 MP4/M4A terpotong.`);
    }
    const timescale = view.getUint32(box.payloadOffset + 12, false);
    const duration = view.getUint32(box.payloadOffset + 16, false);
    return { timescale, duration };
  }
  if (version === 1) {
    if (box.payloadOffset + 32 > box.end) {
      throw new MediaProbeError('INVALID_DURATION', `Kotak ${box.type} v1 MP4/M4A terpotong.`);
    }
    const timescale = view.getUint32(box.payloadOffset + 20, false);
    const duration = readUint64BigEndianSafe(view, box.payloadOffset + 24);
    if (duration === null) {
      throw new MediaProbeError('INVALID_DURATION', `Durasi ${box.type} MP4/M4A tidak valid.`);
    }
    return { timescale, duration };
  }
  throw new MediaProbeError('INVALID_DURATION', `Versi kotak ${box.type} MP4/M4A tidak didukung.`);
}

function verifyMp4TrackStbl(
  bytes: Uint8Array,
  stblBox: Mp4BoxInfo,
  mediaTimescale: number
): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sttsDurationSec = 0;
  let sampleSizes: number[] | null = null;
  let uniformSampleSize = 0;
  let sampleCountFromStsz = 0;
  let chunkOffsets: number[] | null = null;
  const stscEntries: Array<{ firstChunk: number; samplesPerChunk: number }> = [];

  let cursor = stblBox.payloadOffset;
  while (cursor < stblBox.end) {
    const child = readMp4Box(bytes, cursor, stblBox.end);
    if (child.type === 'stts') {
      if (child.payloadOffset + 8 > child.end) {
        throw new MediaProbeError('INVALID_DURATION', 'Kotak stts MP4/M4A terpotong.');
      }
      const entryCount = view.getUint32(child.payloadOffset + 4, false);
      if (child.payloadOffset + 8 + entryCount * 8 > child.end) {
        throw new MediaProbeError('INVALID_DURATION', 'Entri stts MP4/M4A terpotong.');
      }
      let totalTicks = 0;
      for (let i = 0; i < entryCount; i++) {
        const entryOff = child.payloadOffset + 8 + i * 8;
        const count = view.getUint32(entryOff, false);
        const delta = view.getUint32(entryOff + 4, false);
        totalTicks += count * delta;
      }
      if (mediaTimescale > 0 && totalTicks > 0) {
        sttsDurationSec = totalTicks / mediaTimescale;
      }
    } else if (child.type === 'stsz') {
      if (child.payloadOffset + 12 > child.end) {
        throw new MediaProbeError('INVALID_DURATION', 'Kotak stsz MP4/M4A terpotong.');
      }
      uniformSampleSize = view.getUint32(child.payloadOffset + 4, false);
      sampleCountFromStsz = view.getUint32(child.payloadOffset + 8, false);
      if (uniformSampleSize === 0) {
        if (child.payloadOffset + 12 + sampleCountFromStsz * 4 > child.end) {
          throw new MediaProbeError('INVALID_DURATION', 'Entri stsz MP4/M4A terpotong.');
        }
        sampleSizes = [];
        for (let i = 0; i < sampleCountFromStsz; i++) {
          sampleSizes.push(view.getUint32(child.payloadOffset + 12 + i * 4, false));
        }
      }
    } else if (child.type === 'stco') {
      if (child.payloadOffset + 8 > child.end) {
        throw new MediaProbeError('INVALID_DURATION', 'Kotak stco MP4/M4A terpotong.');
      }
      const entryCount = view.getUint32(child.payloadOffset + 4, false);
      if (child.payloadOffset + 8 + entryCount * 4 > child.end) {
        throw new MediaProbeError('INVALID_DURATION', 'Entri stco MP4/M4A terpotong.');
      }
      chunkOffsets = [];
      for (let i = 0; i < entryCount; i++) {
        chunkOffsets.push(view.getUint32(child.payloadOffset + 8 + i * 4, false));
      }
    } else if (child.type === 'co64') {
      if (child.payloadOffset + 8 > child.end) {
        throw new MediaProbeError('INVALID_DURATION', 'Kotak co64 MP4/M4A terpotong.');
      }
      const entryCount = view.getUint32(child.payloadOffset + 4, false);
      if (child.payloadOffset + 8 + entryCount * 8 > child.end) {
        throw new MediaProbeError('INVALID_DURATION', 'Entri co64 MP4/M4A terpotong.');
      }
      chunkOffsets = [];
      for (let i = 0; i < entryCount; i++) {
        const off = readUint64BigEndianSafe(view, child.payloadOffset + 8 + i * 8);
        if (off === null) {
          throw new MediaProbeError('INVALID_DURATION', 'Offset co64 MP4/M4A tidak valid.');
        }
        chunkOffsets.push(off);
      }
    } else if (child.type === 'stsc') {
      if (child.payloadOffset + 8 > child.end) {
        throw new MediaProbeError('INVALID_DURATION', 'Kotak stsc MP4/M4A terpotong.');
      }
      const entryCount = view.getUint32(child.payloadOffset + 4, false);
      if (child.payloadOffset + 8 + entryCount * 12 > child.end) {
        throw new MediaProbeError('INVALID_DURATION', 'Entri stsc MP4/M4A terpotong.');
      }
      for (let i = 0; i < entryCount; i++) {
        const entryOff = child.payloadOffset + 8 + i * 12;
        stscEntries.push({
          firstChunk: view.getUint32(entryOff, false),
          samplesPerChunk: view.getUint32(entryOff + 4, false),
        });
      }
    }
    cursor = child.end;
  }

  // Verify chunk offsets and sample byte ranges stay within file bounds (detect truncated mdat).
  if (chunkOffsets && sampleCountFromStsz > 0) {
    if (chunkOffsets.length === 0) {
      throw new MediaProbeError('INVALID_DURATION', 'Tabel chunk MP4/M4A kosong.');
    }
    for (const off of chunkOffsets) {
      if (off < 0 || off >= bytes.byteLength) {
        throw new MediaProbeError('INVALID_DURATION', 'Offset chunk MP4/M4A melampaui ukuran berkas.');
      }
    }

    if (stscEntries.length > 0) {
      let sampleIdx = 0;
      for (let chunkIdx = 0; chunkIdx < chunkOffsets.length && sampleIdx < sampleCountFromStsz; chunkIdx++) {
        const chunkNum = chunkIdx + 1;
        let samplesPerChunk = stscEntries[0].samplesPerChunk;
        for (const entry of stscEntries) {
          if (entry.firstChunk <= chunkNum) {
            samplesPerChunk = entry.samplesPerChunk;
          } else {
            break;
          }
        }
        let chunkEnd = chunkOffsets[chunkIdx];
        for (let s = 0; s < samplesPerChunk && sampleIdx < sampleCountFromStsz; s++) {
          const sz = sampleSizes ? sampleSizes[sampleIdx] : uniformSampleSize;
          chunkEnd += sz;
          sampleIdx += 1;
        }
        if (chunkEnd > bytes.byteLength) {
          throw new MediaProbeError('INVALID_DURATION', 'Data sample mdat MP4/M4A terpotong.');
        }
      }
      if (sampleIdx < sampleCountFromStsz) {
        throw new MediaProbeError('INVALID_DURATION', 'Tabel chunk stsc MP4/M4A tidak mencakup seluruh sample.');
      }
    } else {
      let totalSampleBytes = 0;
      if (sampleSizes) {
        for (const sz of sampleSizes) totalSampleBytes += sz;
      } else {
        totalSampleBytes = uniformSampleSize * sampleCountFromStsz;
      }
      const firstOff = chunkOffsets[0];
      if (firstOff + totalSampleBytes > bytes.byteLength) {
        throw new MediaProbeError('INVALID_DURATION', 'Data sample MP4/M4A melampaui ukuran berkas.');
      }
    }
  }

  return sttsDurationSec;
}

/**
 * Parses ISO BMFF (MP4/M4A) boxes server-side, rejects video tracks, validates mdat/table bounds,
 * and computes duration from mvhd, mdhd, stts, and moof/trun when present.
 */
export function inspectMp4Container(bytes: Uint8Array): Mp4InspectionResult {
  if (bytes.byteLength < 24) {
    throw new MediaProbeError('INVALID_DURATION', 'Berkas MP4/M4A terlalu pendek.');
  }

  const firstBox = readMp4Box(bytes, 0, bytes.byteLength);
  if (firstBox.type !== 'ftyp') {
    throw new MediaProbeError('INVALID_DURATION', 'Berkas MP4/M4A harus diawali kotak ftyp.');
  }

  let hasMoov = false;
  let hasNonEmptyMdat = false;
  let isFragmented = false;
  let mvhdDurationSec = 0;
  let maxTrackMdhdDurationSec = 0;
  let maxTrackSttsDurationSec = 0;
  let audioTrackCount = 0;
  const trackTimescales = new Map<number, number>();
  let fragmentDurationSec = 0;

  let cursor = 0;
  while (cursor < bytes.byteLength) {
    const box = readMp4Box(bytes, cursor, bytes.byteLength);
    if (box.type === 'moov') {
      if (hasMoov) {
        throw new MediaProbeError('INVALID_DURATION', 'Berkas MP4/M4A memiliki lebih dari satu kotak moov.');
      }
      hasMoov = true;
      let mCursor = box.payloadOffset;
      while (mCursor < box.end) {
        const child = readMp4Box(bytes, mCursor, box.end);
        if (child.type === 'mvhd') {
          const mvhd = parseMp4HeaderDuration(bytes, child);
          if (mvhd && mvhd.timescale > 0 && mvhd.duration > 0) {
            mvhdDurationSec = Math.max(mvhdDurationSec, mvhd.duration / mvhd.timescale);
          }
        } else if (child.type === 'mvex') {
          isFragmented = true;
        } else if (child.type === 'trak') {
          let trackId = 0;
          let handlerType = '';
          let mediaTimescale = 0;
          let mediaDuration = 0;
          let sttsDurationSec = 0;

          let tCursor = child.payloadOffset;
          while (tCursor < child.end) {
            const tChild = readMp4Box(bytes, tCursor, child.end);
            if (tChild.type === 'tkhd') {
              const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
              const version = bytes[tChild.payloadOffset];
              const idOffset = version === 1 ? tChild.payloadOffset + 20 : tChild.payloadOffset + 12;
              if (idOffset + 4 <= tChild.end) {
                trackId = view.getUint32(idOffset, false);
              }
            } else if (tChild.type === 'mdia') {
              let mdCursor = tChild.payloadOffset;
              while (mdCursor < tChild.end) {
                const mdChild = readMp4Box(bytes, mdCursor, tChild.end);
                if (mdChild.type === 'mdhd') {
                  const mdhd = parseMp4HeaderDuration(bytes, mdChild);
                  if (mdhd) {
                    mediaTimescale = mdhd.timescale;
                    mediaDuration = mdhd.duration;
                  }
                } else if (mdChild.type === 'hdlr') {
                  if (mdChild.payloadOffset + 12 > mdChild.end) {
                    throw new MediaProbeError('INVALID_DURATION', 'Kotak hdlr MP4/M4A terpotong.');
                  }
                  handlerType = readAscii(bytes, mdChild.payloadOffset + 8, 4);
                } else if (mdChild.type === 'minf') {
                  let minfCursor = mdChild.payloadOffset;
                  while (minfCursor < mdChild.end) {
                    const minfChild = readMp4Box(bytes, minfCursor, mdChild.end);
                    if (minfChild.type === 'stbl') {
                      sttsDurationSec = Math.max(
                        sttsDurationSec,
                        verifyMp4TrackStbl(bytes, minfChild, mediaTimescale)
                      );
                    }
                    minfCursor = minfChild.end;
                  }
                }
                mdCursor = mdChild.end;
              }
            }
            tCursor = tChild.end;
          }

          if (handlerType === 'vide') {
            throw new MediaProbeError(
              'UNSUPPORTED_FORMAT',
              'Berkas video tidak diizinkan. Unggah berkas audio saja.'
            );
          }
          if (handlerType === 'soun') {
            audioTrackCount += 1;
            if (trackId > 0 && mediaTimescale > 0) {
              trackTimescales.set(trackId, mediaTimescale);
            }
            if (mediaTimescale > 0 && mediaDuration > 0) {
              maxTrackMdhdDurationSec = Math.max(
                maxTrackMdhdDurationSec,
                mediaDuration / mediaTimescale
              );
            }
            maxTrackSttsDurationSec = Math.max(maxTrackSttsDurationSec, sttsDurationSec);
          }
        }
        mCursor = child.end;
      }
    } else if (box.type === 'mdat') {
      if (box.end > box.payloadOffset) {
        hasNonEmptyMdat = true;
      }
    } else if (box.type === 'moof') {
      isFragmented = true;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let moofCursor = box.payloadOffset;
      while (moofCursor < box.end) {
        const mChild = readMp4Box(bytes, moofCursor, box.end);
        if (mChild.type === 'traf') {
          let trafTrackId = 0;
          let defaultSampleDuration = 0;
          let trafDurationTicks = 0;
          let trCursor = mChild.payloadOffset;
          while (trCursor < mChild.end) {
            const trChild = readMp4Box(bytes, trCursor, mChild.end);
            if (trChild.type === 'tfhd' && trChild.payloadOffset + 8 <= trChild.end) {
              const flags =
                (bytes[trChild.payloadOffset + 1] << 16) |
                (bytes[trChild.payloadOffset + 2] << 8) |
                bytes[trChild.payloadOffset + 3];
              trafTrackId = view.getUint32(trChild.payloadOffset + 4, false);
              let off = trChild.payloadOffset + 8;
              if (flags & 0x000001) off += 8; // base-data-offset
              if (flags & 0x000002) off += 4; // sample-description-index
              if ((flags & 0x000008) && off + 4 <= trChild.end) {
                defaultSampleDuration = view.getUint32(off, false);
              }
            } else if (trChild.type === 'trun' && trChild.payloadOffset + 8 <= trChild.end) {
              const flags =
                (bytes[trChild.payloadOffset + 1] << 16) |
                (bytes[trChild.payloadOffset + 2] << 8) |
                bytes[trChild.payloadOffset + 3];
              const sampleCount = view.getUint32(trChild.payloadOffset + 4, false);
              let off = trChild.payloadOffset + 8;
              if (flags & 0x000001) off += 4; // data-offset
              if (flags & 0x000004) off += 4; // first-sample-flags
              const hasDur = (flags & 0x000100) !== 0;
              const hasSize = (flags & 0x000200) !== 0;
              const hasFlags = (flags & 0x000400) !== 0;
              const hasCto = (flags & 0x000800) !== 0;
              for (let s = 0; s < sampleCount; s++) {
                if (hasDur) {
                  if (off + 4 > trChild.end) break;
                  trafDurationTicks += view.getUint32(off, false);
                  off += 4;
                } else {
                  trafDurationTicks += defaultSampleDuration;
                }
                if (hasSize) off += 4;
                if (hasFlags) off += 4;
                if (hasCto) off += 4;
              }
            }
            trCursor = trChild.end;
          }
          const ts = trackTimescales.get(trafTrackId) ?? 0;
          if (ts > 0 && trafDurationTicks > 0) {
            fragmentDurationSec += trafDurationTicks / ts;
          }
        }
        moofCursor = mChild.end;
      }
    }
    cursor = box.end;
  }

  if (!hasMoov || !hasNonEmptyMdat) {
    throw new MediaProbeError('INVALID_DURATION', 'Kotak moov atau mdat MP4/M4A tidak lengkap.');
  }
  if (audioTrackCount < 1) {
    throw new MediaProbeError('UNSUPPORTED_FORMAT', 'Berkas MP4/M4A tidak memiliki track audio.');
  }

  const probedDurationSeconds = Math.max(
    mvhdDurationSec,
    maxTrackMdhdDurationSec,
    maxTrackSttsDurationSec,
    fragmentDurationSec
  );
  if (!Number.isFinite(probedDurationSeconds) || probedDurationSeconds <= 0) {
    throw new MediaProbeError('INVALID_DURATION', 'Durasi MP4/M4A tidak dapat diverifikasi.');
  }

  return {
    durationSeconds: Math.round(probedDurationSeconds * 1000) / 1000,
    isFragmented,
    audioTrackCount,
  };
}

/**
 * Parses EBML/WebM container server-side, verifies DocType=webm, rejects video tracks,
 * and computes duration from both Info.Duration and actual Cluster/Block timestamps.
 */
export function inspectWebmContainer(bytes: Uint8Array): WebmInspectionResult {
  if (bytes.byteLength < 16) {
    throw new MediaProbeError('INVALID_DURATION', 'Berkas WebM terlalu pendek.');
  }

  const ebmlHeader = readEbmlElement(bytes, 0, bytes.byteLength);
  if (!ebmlHeader || ebmlHeader.id !== 0x1a45dfa3 || ebmlHeader.size === null) {
    throw new MediaProbeError('INVALID_DURATION', 'Header EBML WebM tidak valid.');
  }

  let docType = '';
  let hCursor = ebmlHeader.payloadOffset;
  while (hCursor < ebmlHeader.end) {
    const child = readEbmlElement(bytes, hCursor, ebmlHeader.end);
    if (!child) {
      throw new MediaProbeError('INVALID_DURATION', 'Metadata header EBML tidak valid.');
    }
    if (child.id === 0x4282 && child.size !== null) {
      docType = readAscii(bytes, child.payloadOffset, child.size).replace(/\0+$/, '').toLowerCase();
    }
    hCursor = child.end;
  }
  if (docType !== 'webm') {
    throw new MediaProbeError('UNSUPPORTED_FORMAT', 'Hanya kontainer audio WebM yang diizinkan.');
  }

  let foundSegment = false;
  let timestampScale = 1_000_000;
  let infoDurationTicks = 0;
  let hasAudioTrack = false;
  let maxClusterEndTicks = 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let topCursor = ebmlHeader.end;
  while (topCursor < bytes.byteLength) {
    const seg = readEbmlElement(bytes, topCursor, bytes.byteLength);
    if (!seg) {
      throw new MediaProbeError('INVALID_DURATION', 'Struktur segmen WebM rusak.');
    }
    if (seg.id === 0x18538067) {
      foundSegment = true;
      let sCursor = seg.payloadOffset;
      while (sCursor < seg.end) {
        const el = readEbmlElement(bytes, sCursor, seg.end);
        if (!el) {
          throw new MediaProbeError('INVALID_DURATION', 'Elemen segmen WebM tidak valid.');
        }

        if (el.id === 0x1549a966) {
          // Info
          let iCursor = el.payloadOffset;
          while (iCursor < el.end) {
            const ic = readEbmlElement(bytes, iCursor, el.end);
            if (!ic) {
              throw new MediaProbeError('INVALID_DURATION', 'Elemen Info WebM tidak valid.');
            }
            if (ic.id === 0x2ad7b1 && ic.size !== null) {
              const scale = readEbmlUint(bytes, ic.payloadOffset, ic.size);
              if (scale === null || scale <= 0) {
                throw new MediaProbeError('INVALID_DURATION', 'TimestampScale WebM tidak valid.');
              }
              timestampScale = scale;
            } else if (ic.id === 0x4489 && ic.size !== null) {
              const dur = readEbmlFloat(bytes, ic.payloadOffset, ic.size);
              if (dur !== null && dur > 0) {
                infoDurationTicks = dur;
              }
            }
            iCursor = ic.end;
          }
        } else if (el.id === 0x1654ae6b) {
          // Tracks
          let tCursor = el.payloadOffset;
          while (tCursor < el.end) {
            const entry = readEbmlElement(bytes, tCursor, el.end);
            if (!entry) {
              throw new MediaProbeError('INVALID_DURATION', 'Elemen TrackEntry WebM tidak valid.');
            }
            if (entry.id === 0xae) {
              let eCursor = entry.payloadOffset;
              while (eCursor < entry.end) {
                const field = readEbmlElement(bytes, eCursor, entry.end);
                if (!field) {
                  throw new MediaProbeError('INVALID_DURATION', 'Field TrackEntry WebM tidak valid.');
                }
                if (field.id === 0x83 && field.size !== null) {
                  const trackType = readEbmlUint(bytes, field.payloadOffset, field.size);
                  if (trackType === 1) {
                    throw new MediaProbeError(
                      'UNSUPPORTED_FORMAT',
                      'Berkas video WebM tidak diizinkan. Unggah audio saja.'
                    );
                  }
                  if (trackType === 2) {
                    hasAudioTrack = true;
                  }
                }
                eCursor = field.end;
              }
            }
            tCursor = entry.end;
          }
        } else if (el.id === 0x1f43b675) {
          // Cluster
          let clusterTimestamp = 0;
          let cCursor = el.payloadOffset;
          while (cCursor < el.end) {
            const cc = readEbmlElement(bytes, cCursor, el.end);
            if (!cc) {
              throw new MediaProbeError('INVALID_DURATION', 'Elemen Cluster WebM tidak valid.');
            }
            if (cc.id === 0xe7 && cc.size !== null) {
              const ts = readEbmlUint(bytes, cc.payloadOffset, cc.size);
              if (ts !== null && ts >= 0) clusterTimestamp = ts;
            } else if (cc.id === 0xa3 && cc.size !== null) {
              // SimpleBlock: trackNum VINT + int16BE relative timestamp + flags + data
              const tn = readEbmlSize(bytes, cc.payloadOffset, cc.end);
              if (!tn || cc.payloadOffset + tn.length + 3 > cc.end) {
                throw new MediaProbeError('INVALID_DURATION', 'SimpleBlock WebM terpotong.');
              }
              const relTs = view.getInt16(cc.payloadOffset + tn.length, false);
              const blockEnd = Math.max(0, clusterTimestamp + relTs);
              if (blockEnd > maxClusterEndTicks) maxClusterEndTicks = blockEnd;
            } else if (cc.id === 0xa0) {
              // BlockGroup: optional Block + BlockDuration
              let blockTs: number | null = null;
              let blockDuration = 0;
              let bgCursor = cc.payloadOffset;
              while (bgCursor < cc.end) {
                const bg = readEbmlElement(bytes, bgCursor, cc.end);
                if (!bg) {
                  throw new MediaProbeError('INVALID_DURATION', 'BlockGroup WebM tidak valid.');
                }
                if (bg.id === 0xa1 && bg.size !== null) {
                  const tn = readEbmlSize(bytes, bg.payloadOffset, bg.end);
                  if (!tn || bg.payloadOffset + tn.length + 3 > bg.end) {
                    throw new MediaProbeError('INVALID_DURATION', 'Block WebM terpotong.');
                  }
                  const relTs = view.getInt16(bg.payloadOffset + tn.length, false);
                  blockTs = Math.max(0, clusterTimestamp + relTs);
                } else if (bg.id === 0x9b && bg.size !== null) {
                  const bd = readEbmlUint(bytes, bg.payloadOffset, bg.size);
                  if (bd !== null && bd >= 0) blockDuration = bd;
                }
                bgCursor = bg.end;
              }
              if (blockTs !== null) {
                const endTicks = blockTs + blockDuration;
                if (endTicks > maxClusterEndTicks) maxClusterEndTicks = endTicks;
              }
            }
            cCursor = cc.end;
          }
        }

        sCursor = el.end;
      }
    }
    topCursor = seg.end;
  }

  if (!foundSegment) {
    throw new MediaProbeError('INVALID_DURATION', 'Segmen WebM tidak ditemukan.');
  }
  if (!hasAudioTrack) {
    throw new MediaProbeError('UNSUPPORTED_FORMAT', 'Berkas WebM tidak memiliki track audio.');
  }

  const infoDurationSec = infoDurationTicks > 0 ? (infoDurationTicks * timestampScale) / 1e9 : 0;
  const clusterDurationSec =
    maxClusterEndTicks > 0 ? (maxClusterEndTicks * timestampScale) / 1e9 : 0;
  const probedDurationSeconds = Math.max(infoDurationSec, clusterDurationSec);

  if (!Number.isFinite(probedDurationSeconds) || probedDurationSeconds <= 0) {
    throw new MediaProbeError('INVALID_DURATION', 'Durasi WebM tidak dapat diverifikasi.');
  }

  return {
    durationSeconds: Math.round(probedDurationSeconds * 1000) / 1000,
    timestampScale,
    hasAudioTrack,
  };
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
  const { bytes, declaredMimeType, planTier, mode } = input;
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

  // NEVER trust client-declared duration; always inspect actual bytes/container server-side.
  let probedDurationSeconds: number;
  if (detected === 'audio/wav') {
    probedDurationSeconds = inspectWavContainer(bytes).durationSeconds;
  } else if (detected === 'audio/mpeg') {
    probedDurationSeconds = inspectMp3Container(bytes).durationSeconds;
  } else if (detected === 'audio/mp4') {
    probedDurationSeconds = inspectMp4Container(bytes).durationSeconds;
  } else {
    probedDurationSeconds = inspectWebmContainer(bytes).durationSeconds;
  }

  if (!Number.isFinite(probedDurationSeconds) || probedDurationSeconds <= 0) {
    throw new MediaProbeError('INVALID_DURATION', 'Durasi audio tidak dapat diverifikasi.');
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
