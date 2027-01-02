import {
  PREVIEW_POLICY,
  type AcceptedCloudMimeType,
} from '../../src/config/pricing-config.ts';
import {
  inspectMp3Container,
  inspectMp4Container,
  inspectWavContainer,
  inspectWebmContainer,
  MediaProbeError,
  parseMpegFrameHeader,
  readAscii,
  readEbmlElement,
  readEbmlSize,
  readMp4Box,
} from './media-probe.ts';

export interface PreviewTrimResult {
  bytes: Uint8Array;
  trimmed: boolean;
  durationSeconds: number;
  originalDurationSeconds: number;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function writeAscii(target: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    target[offset + i] = text.charCodeAt(i);
  }
}

function trimWav(bytes: Uint8Array, maxDurationSeconds: number): PreviewTrimResult {
  const info = inspectWavContainer(bytes);
  if (info.durationSeconds <= maxDurationSeconds) {
    return {
      bytes,
      trimmed: false,
      durationSeconds: info.durationSeconds,
      originalDurationSeconds: info.durationSeconds,
    };
  }

  const maxFrames = Math.floor(maxDurationSeconds * info.sampleRate);
  const keepDataSize = Math.min(info.dataSize, maxFrames * info.blockAlign);
  if (keepDataSize < info.blockAlign) {
    throw new MediaProbeError('INVALID_DURATION', 'Berkas WAV tidak cukup panjang untuk dipotong.');
  }

  const fmtChunkLen = 8 + info.fmtSize + (info.fmtSize % 2);
  const dataChunkPad = keepDataSize % 2;
  const dataChunkLen = 8 + keepDataSize + dataChunkPad;
  const riffSize = 4 + fmtChunkLen + dataChunkLen;
  const out = new Uint8Array(8 + riffSize);
  const view = new DataView(out.buffer);

  writeAscii(out, 0, 'RIFF');
  view.setUint32(4, riffSize, true);
  writeAscii(out, 8, 'WAVE');

  // Copy original fmt chunk verbatim
  out.set(bytes.subarray(info.fmtOffset, info.fmtOffset + 8 + info.fmtSize), 12);

  const dataHeaderOffset = 12 + fmtChunkLen;
  writeAscii(out, dataHeaderOffset, 'data');
  view.setUint32(dataHeaderOffset + 4, keepDataSize, true);
  out.set(bytes.subarray(info.dataOffset, info.dataOffset + keepDataSize), dataHeaderOffset + 8);

  const verified = inspectWavContainer(out);
  if (verified.durationSeconds > maxDurationSeconds) {
    throw new MediaProbeError('INVALID_DURATION', 'Pemotongan WAV melebihi batas pratinjau.');
  }

  return {
    bytes: out,
    trimmed: true,
    durationSeconds: verified.durationSeconds,
    originalDurationSeconds: info.durationSeconds,
  };
}

function trimMp3(bytes: Uint8Array, maxDurationSeconds: number): PreviewTrimResult {
  const info = inspectMp3Container(bytes);
  if (info.durationSeconds <= maxDurationSeconds) {
    return {
      bytes,
      trimmed: false,
      durationSeconds: info.durationSeconds,
      originalDurationSeconds: info.durationSeconds,
    };
  }

  let pos = info.audioStart;
  let accumulatedSec = 0;
  let cutEnd = info.audioStart;

  while (pos < info.audioEnd) {
    const header = parseMpegFrameHeader(bytes, pos);
    if (!header || pos + header.frameLength > info.audioEnd) {
      throw new MediaProbeError('INVALID_DURATION', 'Frame MP3 rusak saat pemotongan pratinjau.');
    }
    const frameDur = header.samplesPerFrame / header.sampleRate;
    if (accumulatedSec + frameDur > maxDurationSeconds) {
      break;
    }
    accumulatedSec += frameDur;
    pos += header.frameLength;
    cutEnd = pos;
  }

  if (cutEnd <= info.audioStart) {
    throw new MediaProbeError('INVALID_DURATION', 'Tidak ada frame MP3 yang muat dalam batas pratinjau.');
  }

  const out = bytes.slice(info.audioStart, cutEnd);
  const verified = inspectMp3Container(out);
  if (verified.durationSeconds > maxDurationSeconds) {
    throw new MediaProbeError('INVALID_DURATION', 'Pemotongan MP3 melebihi batas pratinjau.');
  }

  return {
    bytes: out,
    trimmed: true,
    durationSeconds: verified.durationSeconds,
    originalDurationSeconds: info.durationSeconds,
  };
}

function buildMp4Box(type: string, payload: Uint8Array): Uint8Array {
  const size = 8 + payload.byteLength;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, size, false);
  writeAscii(out, 4, type);
  out.set(payload, 8);
  return out;
}

function patchMp4HeaderDuration(rawBox: Uint8Array, newDurationTicks: number): Uint8Array {
  const out = rawBox.slice();
  const view = new DataView(out.buffer);
  const headerSize = view.getUint32(0, false) === 1 ? 16 : 8;
  const version = out[headerSize];
  const safeTicks = Math.max(0, Math.floor(newDurationTicks));
  if (version === 0) {
    const durOffset = rawBox[4] === 0x74 && rawBox[5] === 0x6b /* tkhd */
      ? headerSize + 20
      : headerSize + 16; // mvhd / mdhd
    if (durOffset + 4 > out.byteLength) {
      throw new MediaProbeError('INVALID_DURATION', 'Header durasi v0 MP4/M4A terpotong.');
    }
    view.setUint32(durOffset, Math.min(0xffffffff, safeTicks), false);
    return out;
  }
  if (version === 1) {
    const durOffset = rawBox[4] === 0x74 && rawBox[5] === 0x6b /* tkhd */
      ? headerSize + 28
      : headerSize + 24; // mvhd / mdhd
    if (durOffset + 8 > out.byteLength) {
      throw new MediaProbeError('INVALID_DURATION', 'Header durasi v1 MP4/M4A terpotong.');
    }
    const hi = Math.floor(safeTicks / 0x100000000);
    const lo = safeTicks >>> 0;
    view.setUint32(durOffset, hi, false);
    view.setUint32(durOffset + 4, lo, false);
    return out;
  }
  throw new MediaProbeError('INVALID_DURATION', 'Versi header durasi MP4/M4A tidak didukung.');
}

function readUint64Be(view: DataView, offset: number): number {
  return view.getUint32(offset, false) * 0x100000000 + view.getUint32(offset + 4, false);
}

interface ParsedMp4AudioTrack {
  tkhdBox: Uint8Array;
  hdlrBox: Uint8Array;
  smhdBox: Uint8Array | null;
  dinfBox: Uint8Array | null;
  mdhdBox: Uint8Array;
  stsdBox: Uint8Array;
  mediaTimescale: number;
  keptSampleBytes: Uint8Array;
  keptSttsEntries: Array<{ count: number; delta: number }>;
  uniformSampleSize: number;
  keptSampleSizes: number[];
  keptSampleCount: number;
  trimmedMediaTicks: number;
  extraStblBoxes: Uint8Array[];
}

function trimMp4AudioTrack(
  bytes: Uint8Array,
  trakStart: number,
  trakEnd: number,
  maxDurationSeconds: number
): ParsedMp4AudioTrack {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let tkhdBox: Uint8Array | null = null;
  let mdhdBox: Uint8Array | null = null;
  let hdlrBox: Uint8Array | null = null;
  let smhdBox: Uint8Array | null = null;
  let dinfBox: Uint8Array | null = null;
  let stsdBox: Uint8Array | null = null;
  let mediaTimescale = 0;

  const sttsEntries: Array<{ count: number; delta: number }> = [];
  const stscEntries: Array<{ firstChunk: number; samplesPerChunk: number }> = [];
  let uniformSampleSize = 0;
  let totalSampleCount = 0;
  const sampleSizes: number[] = [];
  const chunkOffsets: number[] = [];
  const extraStblBoxes: Uint8Array[] = [];

  let tCursor = trakStart;
  while (tCursor < trakEnd) {
    const tChild = readMp4Box(bytes, tCursor, trakEnd);
    if (tChild.type === 'tkhd') {
      tkhdBox = bytes.slice(tChild.offset, tChild.end);
    } else if (tChild.type === 'mdia') {
      let mdCursor = tChild.payloadOffset;
      while (mdCursor < tChild.end) {
        const mdChild = readMp4Box(bytes, mdCursor, tChild.end);
        if (mdChild.type === 'mdhd') {
          mdhdBox = bytes.slice(mdChild.offset, mdChild.end);
          const version = bytes[mdChild.payloadOffset];
          mediaTimescale =
            version === 1
              ? view.getUint32(mdChild.payloadOffset + 20, false)
              : view.getUint32(mdChild.payloadOffset + 12, false);
        } else if (mdChild.type === 'hdlr') {
          hdlrBox = bytes.slice(mdChild.offset, mdChild.end);
        } else if (mdChild.type === 'minf') {
          let minfCursor = mdChild.payloadOffset;
          while (minfCursor < mdChild.end) {
            const minfChild = readMp4Box(bytes, minfCursor, mdChild.end);
            if (minfChild.type === 'smhd') {
              smhdBox = bytes.slice(minfChild.offset, minfChild.end);
            } else if (minfChild.type === 'dinf') {
              dinfBox = bytes.slice(minfChild.offset, minfChild.end);
            } else if (minfChild.type === 'stbl') {
              let sCursor = minfChild.payloadOffset;
              while (sCursor < minfChild.end) {
                const sChild = readMp4Box(bytes, sCursor, minfChild.end);
                if (sChild.type === 'stsd') {
                  stsdBox = bytes.slice(sChild.offset, sChild.end);
                } else if (sChild.type === 'stts') {
                  const count = view.getUint32(sChild.payloadOffset + 4, false);
                  for (let i = 0; i < count; i++) {
                    const off = sChild.payloadOffset + 8 + i * 8;
                    sttsEntries.push({
                      count: view.getUint32(off, false),
                      delta: view.getUint32(off + 4, false),
                    });
                  }
                } else if (sChild.type === 'stsc') {
                  const count = view.getUint32(sChild.payloadOffset + 4, false);
                  for (let i = 0; i < count; i++) {
                    const off = sChild.payloadOffset + 8 + i * 12;
                    stscEntries.push({
                      firstChunk: view.getUint32(off, false),
                      samplesPerChunk: view.getUint32(off + 4, false),
                    });
                  }
                } else if (sChild.type === 'stsz') {
                  uniformSampleSize = view.getUint32(sChild.payloadOffset + 4, false);
                  totalSampleCount = view.getUint32(sChild.payloadOffset + 8, false);
                  if (uniformSampleSize === 0) {
                    for (let i = 0; i < totalSampleCount; i++) {
                      sampleSizes.push(view.getUint32(sChild.payloadOffset + 12 + i * 4, false));
                    }
                  }
                } else if (sChild.type === 'stco') {
                  const count = view.getUint32(sChild.payloadOffset + 4, false);
                  for (let i = 0; i < count; i++) {
                    chunkOffsets.push(view.getUint32(sChild.payloadOffset + 8 + i * 4, false));
                  }
                } else if (sChild.type === 'co64') {
                  const count = view.getUint32(sChild.payloadOffset + 4, false);
                  for (let i = 0; i < count; i++) {
                    chunkOffsets.push(readUint64Be(view, sChild.payloadOffset + 8 + i * 8));
                  }
                } else if (sChild.type !== 'stss' && sChild.type !== 'ctts') {
                  extraStblBoxes.push(bytes.slice(sChild.offset, sChild.end));
                }
                sCursor = sChild.end;
              }
            }
            minfCursor = minfChild.end;
          }
        }
        mdCursor = mdChild.end;
      }
    }
    tCursor = tChild.end;
  }

  if (
    !tkhdBox ||
    !mdhdBox ||
    !hdlrBox ||
    !stsdBox ||
    mediaTimescale <= 0 ||
    sttsEntries.length === 0 ||
    stscEntries.length === 0 ||
    chunkOffsets.length === 0 ||
    totalSampleCount === 0
  ) {
    throw new MediaProbeError(
      'INVALID_DURATION',
      'Berkas M4A tidak memiliki tabel sample lengkap untuk dipotong aman.'
    );
  }

  // Keep only samples whose end fits strictly within maxDurationSeconds
  const maxMediaTicks = Math.floor(maxDurationSeconds * mediaTimescale);
  let keptSampleCount = 0;
  let trimmedMediaTicks = 0;
  const keptSttsEntries: Array<{ count: number; delta: number }> = [];

  for (const entry of sttsEntries) {
    if (entry.delta <= 0) {
      throw new MediaProbeError('INVALID_DURATION', 'Delta durasi stts M4A tidak valid.');
    }
    const remainingTicks = maxMediaTicks - trimmedMediaTicks;
    if (remainingTicks < entry.delta) break;
    const fitCount = Math.min(
      entry.count,
      totalSampleCount - keptSampleCount,
      Math.floor(remainingTicks / entry.delta)
    );
    if (fitCount <= 0) break;
    keptSttsEntries.push({ count: fitCount, delta: entry.delta });
    keptSampleCount += fitCount;
    trimmedMediaTicks += fitCount * entry.delta;
    if (fitCount < entry.count) break;
  }

  if (keptSampleCount === 0 || trimmedMediaTicks <= 0) {
    throw new MediaProbeError('INVALID_DURATION', 'Tidak ada sample M4A dalam batas pratinjau.');
  }

  // Collect raw bytes for samples [0 .. keptSampleCount - 1]
  const sampleChunks: Uint8Array[] = [];
  const keptSampleSizes: number[] = [];
  let sampleIdx = 0;
  for (let chunkIdx = 0; chunkIdx < chunkOffsets.length && sampleIdx < keptSampleCount; chunkIdx++) {
    const chunkNum = chunkIdx + 1;
    let samplesPerChunk = stscEntries[0].samplesPerChunk;
    for (const sc of stscEntries) {
      if (sc.firstChunk <= chunkNum) samplesPerChunk = sc.samplesPerChunk;
      else break;
    }
    let sampleOffset = chunkOffsets[chunkIdx];
    for (let s = 0; s < samplesPerChunk && sampleIdx < keptSampleCount; s++) {
      const sz = uniformSampleSize > 0 ? uniformSampleSize : sampleSizes[sampleIdx];
      if (sampleOffset < 0 || sampleOffset + sz > bytes.byteLength) {
        throw new MediaProbeError('INVALID_DURATION', 'Offset sample M4A melampaui berkas.');
      }
      sampleChunks.push(bytes.subarray(sampleOffset, sampleOffset + sz));
      if (uniformSampleSize === 0) keptSampleSizes.push(sz);
      sampleOffset += sz;
      sampleIdx += 1;
    }
  }

  if (sampleIdx < keptSampleCount) {
    throw new MediaProbeError('INVALID_DURATION', 'Tabel chunk M4A tidak cukup untuk memotong pratinjau.');
  }

  return {
    tkhdBox,
    hdlrBox,
    smhdBox,
    dinfBox,
    mdhdBox,
    stsdBox,
    mediaTimescale,
    keptSampleBytes: concatBytes(sampleChunks),
    keptSttsEntries,
    uniformSampleSize,
    keptSampleSizes,
    keptSampleCount,
    trimmedMediaTicks,
    extraStblBoxes,
  };
}

function buildTrackBox(track: ParsedMp4AudioTrack, movieTimescale: number, chunkOffsetInFile: number): Uint8Array {
  // stts
  const sttsPayload = new Uint8Array(8 + track.keptSttsEntries.length * 8);
  const sttsView = new DataView(sttsPayload.buffer);
  sttsView.setUint32(4, track.keptSttsEntries.length, false);
  track.keptSttsEntries.forEach((e, i) => {
    sttsView.setUint32(8 + i * 8, e.count, false);
    sttsView.setUint32(12 + i * 8, e.delta, false);
  });

  // stsc (single contiguous chunk holding all kept samples)
  const stscPayload = new Uint8Array(20);
  const stscView = new DataView(stscPayload.buffer);
  stscView.setUint32(4, 1, false);
  stscView.setUint32(8, 1, false);
  stscView.setUint32(12, track.keptSampleCount, false);
  stscView.setUint32(16, 1, false);

  // stsz
  const stszPayload = new Uint8Array(
    12 + (track.uniformSampleSize > 0 ? 0 : track.keptSampleSizes.length * 4)
  );
  const stszView = new DataView(stszPayload.buffer);
  stszView.setUint32(4, track.uniformSampleSize, false);
  stszView.setUint32(8, track.keptSampleCount, false);
  if (track.uniformSampleSize === 0) {
    track.keptSampleSizes.forEach((sz, i) => stszView.setUint32(12 + i * 4, sz, false));
  }

  // stco (single 32-bit chunk offset; preview <= 100 MiB always fits uint32)
  const stcoPayload = new Uint8Array(12);
  const stcoView = new DataView(stcoPayload.buffer);
  stcoView.setUint32(4, 1, false);
  stcoView.setUint32(8, chunkOffsetInFile, false);

  const stbl = buildMp4Box(
    'stbl',
    concatBytes([
      track.stsdBox,
      buildMp4Box('stts', sttsPayload),
      buildMp4Box('stsc', stscPayload),
      buildMp4Box('stsz', stszPayload),
      buildMp4Box('stco', stcoPayload),
      ...track.extraStblBoxes,
    ])
  );

  const minfParts: Uint8Array[] = [];
  if (track.smhdBox) minfParts.push(track.smhdBox);
  if (track.dinfBox) minfParts.push(track.dinfBox);
  minfParts.push(stbl);
  const minf = buildMp4Box('minf', concatBytes(minfParts));

  const mdhdPatched = patchMp4HeaderDuration(track.mdhdBox, track.trimmedMediaTicks);
  const mdia = buildMp4Box('mdia', concatBytes([mdhdPatched, track.hdlrBox, minf]));

  const tkhdDurationTicks = Math.floor(
    (track.trimmedMediaTicks / track.mediaTimescale) * movieTimescale
  );
  const tkhdPatched = patchMp4HeaderDuration(track.tkhdBox, tkhdDurationTicks);

  return buildMp4Box('trak', concatBytes([tkhdPatched, mdia]));
}

function trimMp4(bytes: Uint8Array, maxDurationSeconds: number): PreviewTrimResult {
  const info = inspectMp4Container(bytes);
  if (info.durationSeconds <= maxDurationSeconds) {
    return {
      bytes,
      trimmed: false,
      durationSeconds: info.durationSeconds,
      originalDurationSeconds: info.durationSeconds,
    };
  }
  if (info.isFragmented) {
    throw new MediaProbeError(
      'INVALID_DURATION',
      'Berkas M4A tidak dapat dipotong aman untuk pratinjau 3 menit.'
    );
  }

  let ftypBox: Uint8Array | null = null;
  let mvhdBox: Uint8Array | null = null;
  let movieTimescale = 0;
  const tracks: ParsedMp4AudioTrack[] = [];

  let cursor = 0;
  while (cursor < bytes.byteLength) {
    const box = readMp4Box(bytes, cursor, bytes.byteLength);
    if (box.type === 'ftyp') {
      ftypBox = bytes.slice(box.offset, box.end);
    } else if (box.type === 'moov') {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let mCursor = box.payloadOffset;
      while (mCursor < box.end) {
        const child = readMp4Box(bytes, mCursor, box.end);
        if (child.type === 'mvhd') {
          mvhdBox = bytes.slice(child.offset, child.end);
          const version = bytes[child.payloadOffset];
          movieTimescale =
            version === 1
              ? view.getUint32(child.payloadOffset + 20, false)
              : view.getUint32(child.payloadOffset + 12, false);
        } else if (child.type === 'trak') {
          tracks.push(trimMp4AudioTrack(bytes, child.payloadOffset, child.end, maxDurationSeconds));
        }
        mCursor = child.end;
      }
    }
    cursor = box.end;
  }

  if (!ftypBox || !mvhdBox || movieTimescale <= 0 || tracks.length === 0) {
    throw new MediaProbeError('INVALID_DURATION', 'Berkas M4A tidak dapat dipotong aman untuk pratinjau 3 menit.');
  }

  const maxTrimmedSec = Math.max(
    ...tracks.map(t => t.trimmedMediaTicks / t.mediaTimescale)
  );
  const patchedMvhd = patchMp4HeaderDuration(
    mvhdBox,
    Math.floor(maxTrimmedSec * movieTimescale)
  );

  // Pass 1: measure moov size with placeholder chunk offsets
  const placeholderTraks = tracks.map(t => buildTrackBox(t, movieTimescale, 0));
  const placeholderMoov = buildMp4Box('moov', concatBytes([patchedMvhd, ...placeholderTraks]));
  const mdatPayloadOffset = ftypBox.byteLength + placeholderMoov.byteLength + 8;

  // Pass 2: rebuild moov with exact byte offsets pointing into the new mdat
  let runningOffset = mdatPayloadOffset;
  const finalTraks: Uint8Array[] = [];
  const mdatParts: Uint8Array[] = [];
  for (const t of tracks) {
    finalTraks.push(buildTrackBox(t, movieTimescale, runningOffset));
    mdatParts.push(t.keptSampleBytes);
    runningOffset += t.keptSampleBytes.byteLength;
  }
  const finalMoov = buildMp4Box('moov', concatBytes([patchedMvhd, ...finalTraks]));
  const finalMdat = buildMp4Box('mdat', concatBytes(mdatParts));
  const out = concatBytes([ftypBox, finalMoov, finalMdat]);

  const verified = inspectMp4Container(out);
  if (verified.durationSeconds > maxDurationSeconds) {
    throw new MediaProbeError('INVALID_DURATION', 'Pemotongan M4A melebihi batas pratinjau.');
  }

  return {
    bytes: out,
    trimmed: true,
    durationSeconds: verified.durationSeconds,
    originalDurationSeconds: info.durationSeconds,
  };
}

function encodeEbmlId(id: number): Uint8Array {
  if (id <= 0xff) return new Uint8Array([id]);
  if (id <= 0xffff) return new Uint8Array([(id >> 8) & 0xff, id & 0xff]);
  if (id <= 0xffffff) return new Uint8Array([(id >> 16) & 0xff, (id >> 8) & 0xff, id & 0xff]);
  return new Uint8Array([
    (id >>> 24) & 0xff,
    (id >>> 16) & 0xff,
    (id >>> 8) & 0xff,
    id & 0xff,
  ]);
}

function encodeEbmlSize(size: number): Uint8Array {
  if (size < 0 || !Number.isSafeInteger(size)) {
    throw new MediaProbeError('INVALID_DURATION', 'Ukuran elemen WebM tidak valid.');
  }
  for (let len = 1; len <= 8; len++) {
    const maxVal = Math.pow(2, 7 * len) - 2; // reserve all-1s for unknown size
    if (size <= maxVal) {
      const out = new Uint8Array(len);
      let remaining = size;
      for (let i = len - 1; i >= 0; i--) {
        out[i] = remaining & 0xff;
        remaining = Math.floor(remaining / 256);
      }
      out[0] |= 0x80 >> (len - 1);
      return out;
    }
  }
  throw new MediaProbeError('INVALID_DURATION', 'Ukuran elemen WebM melampaui batas encoding.');
}

function buildEbmlElement(id: number, payload: Uint8Array): Uint8Array {
  return concatBytes([encodeEbmlId(id), encodeEbmlSize(payload.byteLength), payload]);
}

function encodeEbmlUint(value: number): Uint8Array {
  const safe = Math.max(0, Math.floor(value));
  if (safe === 0) return new Uint8Array([0]);
  const bytes: number[] = [];
  let n = safe;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n = Math.floor(n / 256);
  }
  return new Uint8Array(bytes);
}

function readUint(bytes: Uint8Array, offset: number, length: number): number {
  let v = 0;
  for (let i = 0; i < length; i++) v = v * 256 + bytes[offset + i];
  return v;
}

function trimWebm(bytes: Uint8Array, maxDurationSeconds: number): PreviewTrimResult {
  const info = inspectWebmContainer(bytes);
  if (info.durationSeconds <= maxDurationSeconds) {
    return {
      bytes,
      trimmed: false,
      durationSeconds: info.durationSeconds,
      originalDurationSeconds: info.durationSeconds,
    };
  }

  const ebmlHeader = readEbmlElement(bytes, 0, bytes.byteLength);
  if (!ebmlHeader) {
    throw new MediaProbeError('INVALID_DURATION', 'Header EBML WebM tidak valid.');
  }
  const ebmlHeaderBytes = bytes.slice(ebmlHeader.offset, ebmlHeader.end);

  const maxTicks = Math.floor((maxDurationSeconds * 1e9) / info.timestampScale);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let tracksBytes: Uint8Array | null = null;
  const keptClusters: Uint8Array[] = [];
  let maxKeptEndTicks = 0;

  let topCursor = ebmlHeader.end;
  while (topCursor < bytes.byteLength) {
    const seg = readEbmlElement(bytes, topCursor, bytes.byteLength);
    if (!seg) break;
    if (seg.id === 0x18538067) {
      let sCursor = seg.payloadOffset;
      while (sCursor < seg.end) {
        const el = readEbmlElement(bytes, sCursor, seg.end);
        if (!el) break;

        if (el.id === 0x1654ae6b) {
          tracksBytes = bytes.slice(el.offset, el.end);
        } else if (el.id === 0x1f43b675) {
          let clusterTs = 0;
          let tsElement: Uint8Array | null = null;
          const keptChildren: Uint8Array[] = [];
          let stopReading = false;

          let cCursor = el.payloadOffset;
          while (cCursor < el.end) {
            const cc = readEbmlElement(bytes, cCursor, el.end);
            if (!cc) break;
            if (cc.id === 0xe7 && cc.size !== null) {
              clusterTs = readUint(bytes, cc.payloadOffset, cc.size);
              if (clusterTs >= maxTicks) {
                stopReading = true;
                break;
              }
              tsElement = bytes.slice(cc.offset, cc.end);
            } else if (cc.id === 0xa3 && cc.size !== null) {
              const tn = readEbmlSize(bytes, cc.payloadOffset, cc.end);
              if (!tn || cc.payloadOffset + tn.length + 3 > cc.end) {
                throw new MediaProbeError('INVALID_DURATION', 'SimpleBlock WebM terpotong saat trim.');
              }
              const relTs = view.getInt16(cc.payloadOffset + tn.length, false);
              const blockTs = Math.max(0, clusterTs + relTs);
              if (blockTs >= maxTicks) {
                stopReading = true;
                break;
              }
              keptChildren.push(bytes.slice(cc.offset, cc.end));
              if (blockTs > maxKeptEndTicks) maxKeptEndTicks = blockTs;
            } else if (cc.id === 0xa0) {
              let blockTs: number | null = null;
              let blockDuration = 0;
              let bgCursor = cc.payloadOffset;
              while (bgCursor < cc.end) {
                const bg = readEbmlElement(bytes, bgCursor, cc.end);
                if (!bg) break;
                if (bg.id === 0xa1 && bg.size !== null) {
                  const tn = readEbmlSize(bytes, bg.payloadOffset, bg.end);
                  if (tn && bg.payloadOffset + tn.length + 3 <= bg.end) {
                    const relTs = view.getInt16(bg.payloadOffset + tn.length, false);
                    blockTs = Math.max(0, clusterTs + relTs);
                  }
                } else if (bg.id === 0x9b && bg.size !== null) {
                  blockDuration = readUint(bytes, bg.payloadOffset, bg.size);
                }
                bgCursor = bg.end;
              }
              if (blockTs !== null) {
                const endTicks = blockTs + blockDuration;
                if (blockTs >= maxTicks || endTicks > maxTicks) {
                  stopReading = true;
                  break;
                }
                keptChildren.push(bytes.slice(cc.offset, cc.end));
                if (endTicks > maxKeptEndTicks) maxKeptEndTicks = endTicks;
              }
            }
            cCursor = cc.end;
          }

          if (keptChildren.length > 0) {
            const parts = tsElement ? [tsElement, ...keptChildren] : keptChildren;
            keptClusters.push(buildEbmlElement(0x1f43b675, concatBytes(parts)));
          }
          if (stopReading) break;
        }
        sCursor = el.end;
      }
    }
    topCursor = seg.end;
  }

  if (!tracksBytes || keptClusters.length === 0 || maxKeptEndTicks <= 0) {
    throw new MediaProbeError(
      'INVALID_DURATION',
      'Berkas WebM tidak dapat dipotong aman untuk pratinjau 3 menit.'
    );
  }

  const trimmedTicks = Math.min(maxTicks, maxKeptEndTicks);
  const durBytes = new Uint8Array(8);
  new DataView(durBytes.buffer).setFloat64(0, trimmedTicks, false);
  const infoElement = buildEbmlElement(
    0x1549a966,
    concatBytes([
      buildEbmlElement(0x2ad7b1, encodeEbmlUint(info.timestampScale)),
      buildEbmlElement(0x4489, durBytes),
    ])
  );

  const segmentElement = buildEbmlElement(
    0x18538067,
    concatBytes([infoElement, tracksBytes, ...keptClusters])
  );
  const out = concatBytes([ebmlHeaderBytes, segmentElement]);

  const verified = inspectWebmContainer(out);
  if (verified.durationSeconds > maxDurationSeconds) {
    throw new MediaProbeError('INVALID_DURATION', 'Pemotongan WebM melebihi batas pratinjau.');
  }

  return {
    bytes: out,
    trimmed: true,
    durationSeconds: verified.durationSeconds,
    originalDurationSeconds: info.durationSeconds,
  };
}

/**
 * Physically trims audio bytes to <= maxDurationSeconds BEFORE uploading to any external provider.
 * Ensures preview audio never sends content beyond the 3-minute preview window.
 */
export function trimAudioForPreview(
  bytes: Uint8Array,
  mimeType: AcceptedCloudMimeType,
  maxDurationSeconds: number = PREVIEW_POLICY.transcribeSeconds
): PreviewTrimResult {
  if (!Number.isFinite(maxDurationSeconds) || maxDurationSeconds <= 0) {
    throw new MediaProbeError('INVALID_DURATION', 'Batas durasi pratinjau tidak valid.');
  }

  let result: PreviewTrimResult;
  if (mimeType === 'audio/wav') {
    result = trimWav(bytes, maxDurationSeconds);
  } else if (mimeType === 'audio/mpeg') {
    result = trimMp3(bytes, maxDurationSeconds);
  } else if (mimeType === 'audio/mp4') {
    result = trimMp4(bytes, maxDurationSeconds);
  } else {
    result = trimWebm(bytes, maxDurationSeconds);
  }

  if (result.bytes.byteLength === 0 || result.durationSeconds > maxDurationSeconds) {
    throw new MediaProbeError('INVALID_DURATION', 'Hasil pemotongan pratinjau tidak valid.');
  }
  return result;
}
