import { isSupportedPcm16Wav, parseWavHeader } from '../transcription/audio-preparation.ts';

export const MAX_COMPRESSED_WAVEFORM_BYTES = 25 * 1024 * 1024;
export const DEFAULT_WAVEFORM_BARS = 96;
const MAX_WAV_SLICE_WINDOW_BYTES = 4096;

function normalizePeaks(rawPeaks: number[]): number[] | null {
  if (rawPeaks.length === 0) return null;
  const maxPeak = rawPeaks.reduce((max, val) => (val > max ? val : max), 0);
  if (maxPeak <= 0) {
    return rawPeaks.map(() => 0.08);
  }
  return rawPeaks.map(val => {
    const normalized = val / maxPeak;
    return Number(Math.max(0.08, Math.min(1, normalized)).toFixed(3));
  });
}

/**
 * Extracts real waveform amplitude peaks directly from audio data without full-file decode
 * for PCM 16-bit WAV files and with a strict size cap for compressed audio.
 * Returns null whenever real peaks cannot be safely derived (never generates fake waveforms).
 */
export async function extractRealAudioWaveformPeaks(
  file: Blob & { name?: string; type?: string },
  barCount = DEFAULT_WAVEFORM_BARS
): Promise<number[] | null> {
  if (!file || file.size <= 0) return null;
  const safeBars = Math.max(8, Math.min(240, Math.floor(barCount || DEFAULT_WAVEFORM_BARS)));
  const name = file.name ?? '';
  const type = file.type ?? '';
  const looksLikeWav = /\.wav$/i.test(name) || /wav/i.test(type);

  // Path 1: Memory-safe windowed sampling directly from PCM 16-bit WAV data chunk
  if (looksLikeWav) {
    try {
      const headerBuffer = await file.slice(0, Math.min(file.size, 4096)).arrayBuffer();
      const header = parseWavHeader(headerBuffer, file.size);
      if (!header || !isSupportedPcm16Wav(header)) return null;

      const totalFrames = Math.floor(header.dataByteLength / header.blockAlign);
      if (totalFrames <= 0) return null;

      const framesPerBar = totalFrames / safeBars;
      const bytesPerSample = 2; // PCM 16-bit
      const rawPeaks: number[] = [];

      for (let i = 0; i < safeBars; i++) {
        const startFrame = Math.floor(i * framesPerBar);
        const rawByteOffset = header.dataOffset + startFrame * header.blockAlign;
        const maxWindowFrames = Math.max(1, Math.floor(MAX_WAV_SLICE_WINDOW_BYTES / header.blockAlign));
        const endFrame = Math.min(totalFrames, Math.max(startFrame + 1, Math.min(Math.floor((i + 1) * framesPerBar), startFrame + maxWindowFrames)));
        const byteLength = Math.min(
          MAX_WAV_SLICE_WINDOW_BYTES,
          Math.max(header.blockAlign, (endFrame - startFrame) * header.blockAlign)
        );
        const chunkEnd = Math.min(file.size, rawByteOffset + byteLength);
        if (rawByteOffset >= chunkEnd) {
          rawPeaks.push(0);
          continue;
        }
        const buf = await file.slice(rawByteOffset, chunkEnd).arrayBuffer();
        const view = new DataView(buf);
        let peak = 0;
        for (let offset = 0; offset + bytesPerSample <= view.byteLength; offset += header.blockAlign) {
          const sample = Math.abs(view.getInt16(offset, true)) / 32768;
          if (sample > peak) peak = sample;
        }
        rawPeaks.push(peak);
      }

      return normalizePeaks(rawPeaks);
    } catch {
      return null;
    }
  }

  // Path 2: Size-capped compressed audio decode via AudioContext
  if (file.size > MAX_COMPRESSED_WAVEFORM_BYTES) return null;
  const AudioCtx =
    typeof globalThis !== 'undefined'
      ? (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ??
        (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;
  if (!AudioCtx) return null;

  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioCtx();
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const channelData = audioBuffer.getChannelData(0);
    if (!channelData || channelData.length === 0) return null;

    const samplesPerBar = channelData.length / safeBars;
    const rawPeaks: number[] = [];
    for (let i = 0; i < safeBars; i++) {
      const start = Math.floor(i * samplesPerBar);
      const end = Math.min(channelData.length, Math.max(start + 1, Math.floor((i + 1) * samplesPerBar)));
      const stride = Math.max(1, Math.floor((end - start) / 1024));
      let peak = 0;
      for (let j = start; j < end; j += stride) {
        const amp = Math.abs(channelData[j]);
        if (amp > peak) peak = amp;
      }
      rawPeaks.push(peak);
    }
    return normalizePeaks(rawPeaks);
  } catch {
    return null;
  } finally {
    if (ctx && typeof ctx.close === 'function') {
      try {
        await ctx.close();
      } catch {
        // Ignore close errors.
      }
    }
  }
}
