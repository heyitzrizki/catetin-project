export type CloudTranscriptionProviderId = 'elevenlabs-scribe' | 'assemblyai-universal-2';

export type TranscriptSourceProvider = CloudTranscriptionProviderId | 'local-whisper' | 'manual';

export const ALLOWED_TRANSCRIPT_PROVIDERS: readonly TranscriptSourceProvider[] = [
  'elevenlabs-scribe',
  'assemblyai-universal-2',
  'local-whisper',
  'manual',
] as const;

export interface TranscriptWord {
  text: string;
  startSeconds: number;
  endSeconds: number;
  confidence?: number;
}

export interface CloudTranscriptSegment {
  speaker: string;
  startSeconds: number;
  endSeconds: number;
  text: string;
  confidence?: number;
  words?: TranscriptWord[];
}

export interface CloudTranscript {
  provider: CloudTranscriptionProviderId;
  language: string;
  durationSeconds: number;
  segments: CloudTranscriptSegment[];
}

export type TranscriptPreviewState = 'full' | 'preview_locked';

export interface TranscriptMetadata {
  provider?: TranscriptSourceProvider;
  language?: string;
  durationSeconds?: number;
  previewState?: TranscriptPreviewState;
  readableUntilSeconds?: number;
  previewDurationSeconds?: number;
  lockedSegmentCount?: number;
  userEdited?: boolean;
}

export function isAllowedTranscriptProvider(val: unknown): val is TranscriptSourceProvider {
  return (
    typeof val === 'string' &&
    (ALLOWED_TRANSCRIPT_PROVIDERS as readonly string[]).includes(val)
  );
}

/**
 * Normalizes provider speaker identifiers (for example "speaker_0", "A", "Speaker B")
 * into consistent Indonesian labels ("Pembicara 1", "Pembicara 2", ...).
 * Preserves already human-readable custom speaker names.
 */
export function normalizeSpeakerLabel(
  rawSpeaker: string | number | null | undefined,
  speakerIndexMap: Map<string, string> = new Map()
): string {
  const cleaned = rawSpeaker === null || rawSpeaker === undefined ? '' : String(rawSpeaker).trim();
  if (!cleaned) {
    return 'Pembicara 1';
  }

  const existing = speakerIndexMap.get(cleaned);
  if (existing) return existing;

  // Match already-normalized Indonesian labels like "Pembicara 1"
  if (/^Pembicara\s+\d+$/i.test(cleaned)) {
    const label = cleaned.replace(/^pembicara/i, 'Pembicara').replace(/\s+/, ' ');
    speakerIndexMap.set(cleaned, label);
    return label;
  }

  // Match provider-style raw identifiers: "speaker_0", "speaker 1", "spk_2", "A", "B", "Speaker A", numeric "0"
  const isProviderCode =
    /^(speaker|spk)[_\s-]?(\d+|[a-z])$/i.test(cleaned) ||
    /^[a-z]$/i.test(cleaned) ||
    /^\d+$/.test(cleaned);

  if (isProviderCode) {
    const nextNumber = speakerIndexMap.size + 1;
    const label = `Pembicara ${nextNumber}`;
    speakerIndexMap.set(cleaned, label);
    return label;
  }

  speakerIndexMap.set(cleaned, cleaned);
  return cleaned;
}

/**
 * Validates optional word-level timestamp arrays cleanly without mutating caller input.
 */
export function sanitizeTranscriptWords(
  rawWords: unknown,
  maxWordsPerSegment = 500
): TranscriptWord[] | undefined {
  if (!Array.isArray(rawWords) || rawWords.length === 0) return undefined;
  const limit = Math.min(rawWords.length, maxWordsPerSegment);
  const words: TranscriptWord[] = [];

  for (let i = 0; i < limit; i++) {
    const item = rawWords[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.text !== 'string' || !obj.text.length) continue;
    if (
      typeof obj.startSeconds !== 'number' ||
      !Number.isFinite(obj.startSeconds) ||
      obj.startSeconds < 0
    ) {
      continue;
    }
    if (
      typeof obj.endSeconds !== 'number' ||
      !Number.isFinite(obj.endSeconds) ||
      obj.endSeconds < obj.startSeconds
    ) {
      continue;
    }
    const word: TranscriptWord = {
      text: obj.text.slice(0, 128),
      startSeconds: obj.startSeconds,
      endSeconds: obj.endSeconds,
    };
    if (
      typeof obj.confidence === 'number' &&
      Number.isFinite(obj.confidence) &&
      obj.confidence >= 0 &&
      obj.confidence <= 1
    ) {
      word.confidence = obj.confidence;
    }
    words.push(word);
  }

  return words.length > 0 ? words : undefined;
}
