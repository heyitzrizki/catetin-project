import type {
  CloudTranscript,
  CloudTranscriptionProviderId,
  TranscriptPreviewState,
  TranscriptWord,
} from '../../src/lib/cloud-transcript.ts';

export const PREVIEW_READABLE_SECONDS = 60;
export const PREVIEW_TOTAL_SECONDS = 180;

export interface ProjectedTranscriptSegment {
  speaker: string;
  startSeconds: number;
  endSeconds: number;
  text: string;
  locked: boolean;
  confidence?: number;
  words?: TranscriptWord[];
}

export interface ProjectedTranscriptPayload {
  provider: CloudTranscriptionProviderId;
  language: string;
  durationSeconds: number;
  previewState: TranscriptPreviewState;
  exportAllowed: boolean;
  readableUntilSeconds: number | null;
  previewDurationSeconds: number | null;
  lockedSegmentCount: number;
  segments: ProjectedTranscriptSegment[];
}

export class PreviewLockError extends Error {
  readonly code = 'PREVIEW_EXPORT_LOCKED';
  readonly httpStatus = 403;

  constructor() {
    super('Ekspor terkunci pada pratinjau gratis. Buka transkrip penuh dengan top-up Coba Rp10.000.');
    this.name = 'PreviewLockError';
  }
}

/**
 * Server-side preview projection.
 * CRITICAL SECURITY INVARIANT:
 * When mode === 'preview' and !isUnlocked, NO transcript text or words past 60 seconds
 * may ever be included in the returned object.
 * Segments straddling 60 seconds without word-level timestamps fail closed (locked).
 */
export function projectTranscriptForClient(
  transcript: CloudTranscript,
  options: { mode: 'preview' | 'paid'; isUnlocked: boolean }
): ProjectedTranscriptPayload {
  if (options.mode === 'paid' || options.isUnlocked) {
    return {
      provider: transcript.provider,
      language: transcript.language,
      durationSeconds: transcript.durationSeconds,
      previewState: 'full',
      exportAllowed: true,
      readableUntilSeconds: null,
      previewDurationSeconds: null,
      lockedSegmentCount: 0,
      segments: transcript.segments.map(seg => ({
        speaker: seg.speaker,
        startSeconds: seg.startSeconds,
        endSeconds: seg.endSeconds,
        text: seg.text,
        locked: false,
        ...(seg.confidence !== undefined ? { confidence: seg.confidence } : {}),
        ...(seg.words?.length ? { words: seg.words } : {}),
      })),
    };
  }

  const projected: ProjectedTranscriptSegment[] = [];
  let lockedSegmentCount = 0;

  for (const seg of transcript.segments) {
    // Drop anything beyond the 3-minute preview window completely.
    if (seg.startSeconds >= PREVIEW_TOTAL_SECONDS) continue;
    const clampedEnd = Math.min(Math.max(seg.startSeconds, seg.endSeconds), PREVIEW_TOTAL_SECONDS);

    // Entirely inside minute 1: readable.
    if (clampedEnd <= PREVIEW_READABLE_SECONDS) {
      projected.push({
        speaker: seg.speaker,
        startSeconds: seg.startSeconds,
        endSeconds: clampedEnd,
        text: seg.text,
        locked: false,
        ...(seg.confidence !== undefined ? { confidence: seg.confidence } : {}),
        ...(seg.words?.length ? { words: seg.words } : {}),
      });
      continue;
    }

    // Straddles the 60-second boundary.
    if (seg.startSeconds < PREVIEW_READABLE_SECONDS && clampedEnd > PREVIEW_READABLE_SECONDS) {
      if (Array.isArray(seg.words) && seg.words.length > 0) {
        const readableWords = seg.words.filter(w => w.endSeconds <= PREVIEW_READABLE_SECONDS);
        if (readableWords.length > 0) {
          projected.push({
            speaker: seg.speaker,
            startSeconds: seg.startSeconds,
            endSeconds: readableWords[readableWords.length - 1].endSeconds,
            text: readableWords.map(w => w.text).join(' ').replace(/\s+/g, ' ').trim(),
            locked: false,
            words: readableWords,
          });
          projected.push({
            speaker: seg.speaker,
            startSeconds: PREVIEW_READABLE_SECONDS,
            endSeconds: clampedEnd,
            text: '',
            locked: true,
          });
          lockedSegmentCount += 1;
          continue;
        }
      }
      // Fail closed if no word boundaries are available to split safely at 60s.
      projected.push({
        speaker: seg.speaker,
        startSeconds: seg.startSeconds,
        endSeconds: clampedEnd,
        text: '',
        locked: true,
      });
      lockedSegmentCount += 1;
      continue;
    }

    // Minutes 2 and 3: speaker label and timestamps only, text and words completely omitted.
    projected.push({
      speaker: seg.speaker,
      startSeconds: seg.startSeconds,
      endSeconds: clampedEnd,
      text: '',
      locked: true,
    });
    lockedSegmentCount += 1;
  }

  return {
    provider: transcript.provider,
    language: transcript.language,
    durationSeconds: Math.min(transcript.durationSeconds, PREVIEW_TOTAL_SECONDS),
    previewState: 'preview_locked',
    exportAllowed: false,
    readableUntilSeconds: PREVIEW_READABLE_SECONDS,
    previewDurationSeconds: PREVIEW_TOTAL_SECONDS,
    lockedSegmentCount,
    segments: projected,
  };
}

export function assertExportAllowed(job: {
  mode: 'preview' | 'paid';
  preview_unlocked: number;
}): void {
  if (job.mode === 'preview' && Number(job.preview_unlocked) !== 1) {
    throw new PreviewLockError();
  }
}
