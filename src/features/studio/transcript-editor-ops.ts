import { formatSeconds, type DialogSegment } from '../../lib/transcript.ts';
import type { TranscriptWord } from '../../lib/cloud-transcript.ts';

export interface SpeakerChoice {
  id: string;
  label: string;
  count: number;
}

export interface SplitSuggestion {
  leftText: string;
  rightText: string;
  canUseWordTimestamps: boolean;
  suggestedTimestampSec: number | null;
  defaultEditableSec: number;
  minSec: number;
  maxSec: number;
  leftWords?: TranscriptWord[];
  rightWords?: TranscriptWord[];
}

export type SplitSegmentResult =
  | { ok: true; segments: DialogSegment[]; newSegmentId: number }
  | { ok: false; error: 'NOT_FOUND' | 'LOCKED_SEGMENT' | 'EMPTY_SPLIT_TEXT' | 'INVALID_SPLIT_TIME' };

export type MergeCapability =
  | { canMerge: false; reason: 'NOT_FOUND' | 'NO_NEXT_SEGMENT' | 'LOCKED_SEGMENT' }
  | {
      canMerge: true;
      sameSpeaker: boolean;
      currentSpeaker: string;
      nextSpeaker: string;
      nextSegmentId: number;
    };

export type MergeSegmentResult =
  | { ok: true; segments: DialogSegment[]; mergedSegmentId: number }
  | {
      ok: false;
      error: 'NOT_FOUND' | 'NO_NEXT_SEGMENT' | 'LOCKED_SEGMENT' | 'SPEAKER_CONFIRMATION_REQUIRED';
    };

export interface TranscriptMatch {
  segmentId: number;
  matchIndex: number;
  start: number;
  end: number;
}

export interface EditorHistorySnapshot {
  segments: DialogSegment[];
  speakerNames: Record<string, string>;
}

export interface RecordingEditorHistory {
  past: EditorHistorySnapshot[];
  future: EditorHistorySnapshot[];
}

export const MAX_EDITOR_HISTORY = 50;

function cloneSegments(segments: DialogSegment[]): DialogSegment[] {
  return segments.map(seg => ({
    ...seg,
    ...(seg.words ? { words: seg.words.map(w => ({ ...w })) } : {}),
    ...(seg.sourceSegmentIds ? { sourceSegmentIds: [...seg.sourceSegmentIds] } : {}),
  }));
}

function getSegmentSourceIds(segment: DialogSegment): number[] {
  if (segment.sourceSegmentIds && segment.sourceSegmentIds.length > 0) {
    return [...segment.sourceSegmentIds];
  }
  return [segment.id];
}

function getMaxId(segments: DialogSegment[]): number {
  return segments.reduce((max, seg) => (seg.id > max ? seg.id : max), 0);
}

/**
 * Reassigns exactly one unlocked segment to a different speaker label without altering others.
 */
export function reassignSegmentSpeaker(
  segments: DialogSegment[],
  segmentId: number,
  newSpeaker: string
): { segments: DialogSegment[]; changed: boolean } {
  const trimmed = newSpeaker.trim();
  if (!trimmed) return { segments, changed: false };
  const idx = segments.findIndex(seg => seg.id === segmentId);
  if (idx < 0) return { segments, changed: false };
  const target = segments[idx];
  if (target.locked === true || target.speaker === trimmed) {
    return { segments, changed: false };
  }
  const next = segments.map((seg, i) => (i === idx ? { ...seg, speaker: trimmed } : seg));
  return { segments: next, changed: true };
}

export function getSpeakerChoices(
  segments: DialogSegment[],
  speakerNames: Record<string, string>
): SpeakerChoice[] {
  const counts = new Map<string, number>();
  for (const seg of segments) {
    if (!seg.speaker) continue;
    counts.set(seg.speaker, (counts.get(seg.speaker) ?? 0) + 1);
  }
  return [...counts.entries()].map(([id, count]) => ({
    id,
    label: speakerNames[id] || id,
    count,
  }));
}

function clampCharIndexToWordBoundary(text: string, rawIndex: number): number {
  const len = text.length;
  if (len <= 1) return len;
  let idx = Math.max(1, Math.min(len - 1, Math.floor(rawIndex)));
  if (/\s/.test(text[idx] ?? '')) return idx;
  // Walk backward to nearest whitespace if inside a word; fall back forward if none before.
  let back = idx;
  while (back > 0 && !/\s/.test(text[back - 1] ?? '')) back--;
  if (back > 0 && text.slice(0, back).trim().length > 0 && text.slice(back).trim().length > 0) {
    return back;
  }
  let fwd = idx;
  while (fwd < len && !/\s/.test(text[fwd] ?? '')) fwd++;
  if (fwd < len && text.slice(0, fwd).trim().length > 0 && text.slice(fwd).trim().length > 0) {
    return fwd;
  }
  return idx;
}

/**
 * Computes a split preview for a segment. When word timestamps exist, derives the split
 * timestamp from the actual word boundary. Otherwise exposes an editable range and never
 * treats character-ratio timing as exact.
 */
export function computeSplitSuggestion(
  segment: DialogSegment,
  splitCharIndex: number,
  options: {
    nextSegmentStartSec?: number;
    recordingDurationSec?: number;
    currentTimeSec?: number;
  } = {}
): SplitSuggestion {
  const text = segment.text ?? '';
  const safeIndex = clampCharIndexToWordBoundary(text, splitCharIndex);
  const leftText = text.slice(0, safeIndex).trim();
  const rightText = text.slice(safeIndex).trim();

  const minSec = Math.max(0, Math.floor(segment.seconds));
  const candidates: number[] = [];
  if (
    typeof segment.endSeconds === 'number' &&
    Number.isFinite(segment.endSeconds) &&
    segment.endSeconds >= segment.seconds
  ) {
    candidates.push(segment.endSeconds);
  }
  if (
    typeof options.nextSegmentStartSec === 'number' &&
    Number.isFinite(options.nextSegmentStartSec) &&
    options.nextSegmentStartSec >= segment.seconds
  ) {
    candidates.push(options.nextSegmentStartSec);
  }
  if (
    typeof options.recordingDurationSec === 'number' &&
    Number.isFinite(options.recordingDurationSec) &&
    options.recordingDurationSec >= segment.seconds
  ) {
    candidates.push(options.recordingDurationSec);
  }
  const maxSec = candidates.length > 0
    ? Math.max(minSec, Math.floor(Math.min(...candidates)))
    : minSec;

  if (segment.words && segment.words.length >= 2) {
    const leftWordCountRaw = leftText ? leftText.split(/\s+/).filter(Boolean).length : 0;
    const splitWordIdx = Math.max(1, Math.min(segment.words.length - 1, leftWordCountRaw));
    const leftWords = segment.words.slice(0, splitWordIdx);
    const rightWords = segment.words.slice(splitWordIdx);
    const rawSplitSec = rightWords[0]?.startSeconds;
    if (typeof rawSplitSec === 'number' && Number.isFinite(rawSplitSec)) {
      const clampedWordSec = Math.max(segment.seconds, Math.min(maxSec > minSec ? maxSec : rawSplitSec, rawSplitSec));
      return {
        leftText,
        rightText,
        canUseWordTimestamps: true,
        suggestedTimestampSec: Number(clampedWordSec.toFixed(2)),
        defaultEditableSec: Math.floor(clampedWordSec),
        minSec,
        maxSec: Math.max(maxSec, Math.ceil(clampedWordSec)),
        leftWords,
        rightWords,
      };
    }
  }

  const currentValid =
    typeof options.currentTimeSec === 'number' &&
    Number.isFinite(options.currentTimeSec) &&
    options.currentTimeSec >= minSec &&
    options.currentTimeSec <= maxSec;

  const defaultEditableSec = currentValid
    ? Math.floor(options.currentTimeSec!)
    : Math.floor((minSec + maxSec) / 2);

  return {
    leftText,
    rightText,
    canUseWordTimestamps: false,
    suggestedTimestampSec: null,
    defaultEditableSec,
    minSec,
    maxSec,
  };
}

/**
 * Splits a single unlocked segment into two chronologically valid segments while preserving
 * provenance (`sourceSegmentIds`) and flagging approximate timestamps when no word timings exist.
 */
export function splitSegment(
  segments: DialogSegment[],
  input: {
    segmentId: number;
    leftText: string;
    rightText: string;
    splitSeconds: number;
    recordingDurationSec?: number;
    leftWords?: TranscriptWord[];
    rightWords?: TranscriptWord[];
    timestampApproximate?: boolean;
  }
): SplitSegmentResult {
  const idx = segments.findIndex(seg => seg.id === input.segmentId);
  if (idx < 0) return { ok: false, error: 'NOT_FOUND' };
  const target = segments[idx];
  if (target.locked === true) return { ok: false, error: 'LOCKED_SEGMENT' };

  const leftText = input.leftText.trim();
  const rightText = input.rightText.trim();
  if (!leftText || !rightText) return { ok: false, error: 'EMPTY_SPLIT_TEXT' };

  if (!Number.isFinite(input.splitSeconds) || input.splitSeconds < target.seconds) {
    return { ok: false, error: 'INVALID_SPLIT_TIME' };
  }

  const nextSeg = segments[idx + 1];
  const upperCandidates: number[] = [];
  if (typeof target.endSeconds === 'number' && Number.isFinite(target.endSeconds)) {
    upperCandidates.push(target.endSeconds);
  }
  if (nextSeg && Number.isFinite(nextSeg.seconds)) {
    upperCandidates.push(nextSeg.seconds);
  }
  if (
    typeof input.recordingDurationSec === 'number' &&
    Number.isFinite(input.recordingDurationSec) &&
    input.recordingDurationSec > 0
  ) {
    upperCandidates.push(input.recordingDurationSec);
  }
  if (upperCandidates.length > 0) {
    const upperBound = Math.max(target.seconds, Math.min(...upperCandidates));
    if (input.splitSeconds > upperBound) {
      return { ok: false, error: 'INVALID_SPLIT_TIME' };
    }
  }

  const sourceIds = getSegmentSourceIds(target);
  const newSegmentId = getMaxId(segments) + 1;
  const approx = Boolean(input.timestampApproximate);

  const leftSeg: DialogSegment = {
    ...target,
    text: leftText,
    endSeconds: input.splitSeconds,
    sourceSegmentIds: sourceIds,
    ...(input.leftWords ? { words: input.leftWords.map(w => ({ ...w })) } : {}),
    ...(target.timestampApproximate ? { timestampApproximate: true } : {}),
  };
  if (!input.leftWords) {
    delete leftSeg.words;
  }

  const rightSeg: DialogSegment = {
    id: newSegmentId,
    speaker: target.speaker,
    seconds: input.splitSeconds,
    time: formatSeconds(input.splitSeconds),
    text: rightText,
    sourceSegmentIds: [...sourceIds],
    ...(typeof target.endSeconds === 'number' && target.endSeconds >= input.splitSeconds
      ? { endSeconds: target.endSeconds }
      : {}),
    ...(target.provider ? { provider: target.provider } : {}),
    ...(typeof target.confidence === 'number' ? { confidence: target.confidence } : {}),
    ...(input.rightWords ? { words: input.rightWords.map(w => ({ ...w })) } : {}),
    ...(approx ? { timestampApproximate: true } : {}),
  };

  const next = [...segments.slice(0, idx), leftSeg, rightSeg, ...segments.slice(idx + 1)];
  return { ok: true, segments: next, newSegmentId };
}

export function canMergeAdjacentSegments(
  segments: DialogSegment[],
  segmentId: number
): MergeCapability {
  const idx = segments.findIndex(seg => seg.id === segmentId);
  if (idx < 0) return { canMerge: false, reason: 'NOT_FOUND' };
  const current = segments[idx];
  const next = segments[idx + 1];
  if (!next) return { canMerge: false, reason: 'NO_NEXT_SEGMENT' };
  if (current.locked === true || next.locked === true) {
    return { canMerge: false, reason: 'LOCKED_SEGMENT' };
  }
  return {
    canMerge: true,
    sameSpeaker: current.speaker === next.speaker,
    currentSpeaker: current.speaker,
    nextSpeaker: next.speaker,
    nextSegmentId: next.id,
  };
}

/**
 * Merges a segment with the immediately following unlocked segment.
 * Requires explicit `chosenSpeaker` confirmation when the two segments have different speakers.
 */
export function mergeWithNextSegment(
  segments: DialogSegment[],
  segmentId: number,
  chosenSpeaker?: string
): MergeSegmentResult {
  const cap = canMergeAdjacentSegments(segments, segmentId);
  if (!cap.canMerge) {
    return { ok: false, error: cap.reason };
  }
  const idx = segments.findIndex(seg => seg.id === segmentId);
  const current = segments[idx];
  const next = segments[idx + 1];

  const resolvedSpeaker = cap.sameSpeaker
    ? current.speaker
    : chosenSpeaker?.trim() || '';
  if (!resolvedSpeaker) {
    return { ok: false, error: 'SPEAKER_CONFIRMATION_REQUIRED' };
  }

  const combinedText = [current.text.trim(), next.text.trim()].filter(Boolean).join(' ');
  const unionSourceIds = [...new Set([...getSegmentSourceIds(current), ...getSegmentSourceIds(next)])];
  const mergedEndSeconds =
    typeof next.endSeconds === 'number' && Number.isFinite(next.endSeconds) && next.endSeconds >= current.seconds
      ? next.endSeconds
      : next.seconds >= current.seconds
        ? next.seconds
        : current.endSeconds;

  const merged: DialogSegment = {
    ...current,
    speaker: resolvedSpeaker,
    text: combinedText,
    sourceSegmentIds: unionSourceIds,
    ...(typeof mergedEndSeconds === 'number' ? { endSeconds: mergedEndSeconds } : {}),
    ...(current.timestampApproximate || next.timestampApproximate ? { timestampApproximate: true } : {}),
  };

  if (current.words && next.words) {
    merged.words = [...current.words.map(w => ({ ...w })), ...next.words.map(w => ({ ...w }))];
  } else {
    delete merged.words;
  }

  const updated = [...segments.slice(0, idx), merged, ...segments.slice(idx + 2)];
  return { ok: true, segments: updated, mergedSegmentId: merged.id };
}

function findOccurrencesInText(text: string, query: string, caseSensitive: boolean): Array<[number, number]> {
  if (!query) return [];
  const haystack = caseSensitive ? text : text.toLocaleLowerCase('id');
  const needle = caseSensitive ? query : query.toLocaleLowerCase('id');
  if (!needle) return [];
  const hits: Array<[number, number]> = [];
  let cursor = 0;
  while (cursor <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, cursor);
    if (found < 0) break;
    hits.push([found, found + needle.length]);
    cursor = found + Math.max(1, needle.length);
  }
  return hits;
}

/**
 * Finds all text matches strictly across unlocked segments.
 */
export function findTranscriptMatches(
  segments: DialogSegment[],
  query: string,
  options: { caseSensitive?: boolean } = {}
): { totalMatches: number; matches: TranscriptMatch[] } {
  const q = query;
  if (!q.trim()) return { totalMatches: 0, matches: [] };
  const caseSensitive = Boolean(options.caseSensitive);
  const matches: TranscriptMatch[] = [];
  for (const seg of segments) {
    if (seg.locked === true) continue;
    const occ = findOccurrencesInText(seg.text, q, caseSensitive);
    occ.forEach(([start, end], matchIndex) => {
      matches.push({ segmentId: seg.id, matchIndex, start, end });
    });
  }
  return { totalMatches: matches.length, matches };
}

/**
 * Replaces either a single match or all matches across unlocked segments only.
 */
export function replaceTranscriptMatch(
  segments: DialogSegment[],
  input: {
    query: string;
    replacement: string;
    caseSensitive?: boolean;
    target: { segmentId: number; matchIndex: number } | 'all';
  }
): { segments: DialogSegment[]; replacedCount: number } {
  if (!input.query.trim()) return { segments, replacedCount: 0 };
  const caseSensitive = Boolean(input.caseSensitive);
  let replacedCount = 0;

  const next = segments.map(seg => {
    if (seg.locked === true) return seg;
    const occ = findOccurrencesInText(seg.text, input.query, caseSensitive);
    if (occ.length === 0) return seg;

    if (input.target === 'all') {
      let result = '';
      let lastEnd = 0;
      for (const [start, end] of occ) {
        result += seg.text.slice(lastEnd, start) + input.replacement;
        lastEnd = end;
        replacedCount++;
      }
      result += seg.text.slice(lastEnd);
      const updated: DialogSegment = { ...seg, text: result };
      delete updated.words;
      return updated;
    }

    if (seg.id !== input.target.segmentId) return seg;
    const hit = occ[input.target.matchIndex];
    if (!hit) return seg;
    const [start, end] = hit;
    replacedCount++;
    const updated: DialogSegment = {
      ...seg,
      text: seg.text.slice(0, start) + input.replacement + seg.text.slice(end),
    };
    delete updated.words;
    return updated;
  });

  if (replacedCount === 0) return { segments, replacedCount: 0 };
  return { segments: next, replacedCount };
}

export function createEmptyEditorHistory(): RecordingEditorHistory {
  return { past: [], future: [] };
}

export function pushEditorHistory(
  history: RecordingEditorHistory | undefined,
  snapshot: EditorHistorySnapshot,
  limit = MAX_EDITOR_HISTORY
): RecordingEditorHistory {
  const safePast = history?.past ?? [];
  const nextPast = [
    ...safePast,
    {
      segments: cloneSegments(snapshot.segments),
      speakerNames: { ...snapshot.speakerNames },
    },
  ];
  const trimmed = nextPast.length > limit ? nextPast.slice(nextPast.length - limit) : nextPast;
  return { past: trimmed, future: [] };
}

export function undoEditorHistory(
  history: RecordingEditorHistory | undefined,
  current: EditorHistorySnapshot
): { history: RecordingEditorHistory; snapshot: EditorHistorySnapshot } | null {
  if (!history || history.past.length === 0) return null;
  const previous = history.past[history.past.length - 1];
  return {
    history: {
      past: history.past.slice(0, -1),
      future: [
        {
          segments: cloneSegments(current.segments),
          speakerNames: { ...current.speakerNames },
        },
        ...history.future,
      ].slice(0, MAX_EDITOR_HISTORY),
    },
    snapshot: {
      segments: cloneSegments(previous.segments),
      speakerNames: { ...previous.speakerNames },
    },
  };
}

export function redoEditorHistory(
  history: RecordingEditorHistory | undefined,
  current: EditorHistorySnapshot
): { history: RecordingEditorHistory; snapshot: EditorHistorySnapshot } | null {
  if (!history || history.future.length === 0) return null;
  const [nextSnap, ...restFuture] = history.future;
  return {
    history: {
      past: [
        ...history.past,
        {
          segments: cloneSegments(current.segments),
          speakerNames: { ...current.speakerNames },
        },
      ].slice(-MAX_EDITOR_HISTORY),
      future: restFuture,
    },
    snapshot: {
      segments: cloneSegments(nextSnap.segments),
      speakerNames: { ...nextSnap.speakerNames },
    },
  };
}
