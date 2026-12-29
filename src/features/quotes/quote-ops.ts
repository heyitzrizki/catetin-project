import type { DialogSegment, Recording } from '../../lib/transcript.ts';
import type {
  QuoteDraftInput,
  QuoteFilter,
  QuoteReconciliation,
  QuoteRecord,
  QuoteTimestampPrecision,
} from './quote-types.ts';

export function canSaveQuoteFromSegment(segment: DialogSegment | null | undefined): boolean {
  return Boolean(segment && segment.locked !== true && segment.text.trim().length > 0);
}

interface WordSpan {
  startChar: number;
  endChar: number;
  startSeconds: number;
  endSeconds: number;
}

function mapSelectionToWordTimestamps(
  segment: DialogSegment,
  selStart: number,
  selEnd: number
): { startSeconds: number; endSeconds: number } | null {
  if (!segment.words || segment.words.length === 0) return null;
  const text = segment.text;
  const spans: WordSpan[] = [];
  let cursor = 0;

  for (const w of segment.words) {
    const token = (w.text ?? '').trim();
    if (!token) continue;
    const found = text.indexOf(token, cursor);
    if (found < 0) {
      return null;
    }
    const endChar = found + token.length;
    if (Number.isFinite(w.startSeconds) && Number.isFinite(w.endSeconds)) {
      spans.push({
        startChar: found,
        endChar,
        startSeconds: w.startSeconds,
        endSeconds: w.endSeconds,
      });
    }
    cursor = endChar;
  }

  const overlapping = spans.filter(span => span.endChar > selStart && span.startChar < selEnd);
  if (overlapping.length === 0) return null;

  const startSeconds = overlapping[0].startSeconds;
  const endSeconds = overlapping[overlapping.length - 1].endSeconds;
  if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) || endSeconds < startSeconds) {
    return null;
  }

  return {
    startSeconds: Number(startSeconds.toFixed(2)),
    endSeconds: Number(endSeconds.toFixed(2)),
  };
}

export function createQuoteDraftFromSegment(input: {
  projectId: string;
  recording: Recording;
  segment: DialogSegment;
  speakerLabel: string;
  selectedText: string;
  selectionStart?: number;
  selectionEnd?: number;
  nextSegmentStartSec?: number;
}): QuoteDraftInput | null {
  const { projectId, recording, segment, speakerLabel, selectedText, nextSegmentStartSec } = input;
  if (!canSaveQuoteFromSegment(segment)) return null;

  const trimmed = selectedText.trim();
  if (!trimmed) return null;

  const segText = segment.text;
  const segTrimmed = segText.trim();
  const isPartial = trimmed !== segTrimmed;

  let resolvedStart = input.selectionStart;
  let resolvedEnd = input.selectionEnd;
  if (
    resolvedStart === undefined ||
    resolvedEnd === undefined ||
    !Number.isFinite(resolvedStart) ||
    !Number.isFinite(resolvedEnd) ||
    resolvedEnd <= resolvedStart
  ) {
    const idx = segText.indexOf(trimmed);
    if (idx >= 0) {
      resolvedStart = idx;
      resolvedEnd = idx + trimmed.length;
    } else {
      resolvedStart = undefined;
      resolvedEnd = undefined;
    }
  }

  const derivedSegmentEnd =
    typeof segment.endSeconds === 'number' &&
    Number.isFinite(segment.endSeconds) &&
    segment.endSeconds >= segment.seconds
      ? segment.endSeconds
      : typeof nextSegmentStartSec === 'number' &&
          Number.isFinite(nextSegmentStartSec) &&
          nextSegmentStartSec > segment.seconds
        ? nextSegmentStartSec
        : undefined;

  let startSeconds = segment.seconds;
  let endSeconds: number | undefined = derivedSegmentEnd;
  let timestampPrecision: QuoteTimestampPrecision = 'segment';

  if (resolvedStart !== undefined && resolvedEnd !== undefined && segment.words?.length) {
    const wordRange = mapSelectionToWordTimestamps(segment, resolvedStart, resolvedEnd);
    if (wordRange) {
      startSeconds = wordRange.startSeconds;
      endSeconds = wordRange.endSeconds;
      timestampPrecision = 'word';
    } else if (segment.timestampApproximate === true || isPartial) {
      timestampPrecision = 'approximate';
    }
  } else if (segment.timestampApproximate === true || isPartial) {
    timestampPrecision = 'approximate';
  }

  const sourceSegmentIds =
    segment.sourceSegmentIds && segment.sourceSegmentIds.length > 0
      ? [...segment.sourceSegmentIds]
      : [segment.id];

  return {
    projectId,
    recordingId: recording.id,
    recordingTitleSnapshot: recording.title,
    segmentId: segment.id,
    sourceSegmentIds,
    ...(resolvedStart !== undefined && resolvedEnd !== undefined
      ? { selectionStart: resolvedStart, selectionEnd: resolvedEnd }
      : {}),
    quoteText: trimmed,
    sourceSegmentTextSnapshot: segText,
    speakerId: segment.speaker,
    speakerAliasSnapshot: speakerLabel.trim() || segment.speaker,
    startSeconds,
    ...(typeof endSeconds === 'number' && Number.isFinite(endSeconds) ? { endSeconds } : {}),
    timestampPrecision,
    sourceRevisionAt: recording.updatedAt ?? Date.now(),
  };
}

export interface QuoteSourceContext {
  recordings: Recording[];
  drafts: Record<string, DialogSegment[]>;
  speakerNamesByRecording: Record<string, Record<string, string>>;
  audioSources: Record<string, string>;
}

function getSourceIdsOfSegment(seg: DialogSegment): number[] {
  return seg.sourceSegmentIds && seg.sourceSegmentIds.length > 0 ? seg.sourceSegmentIds : [seg.id];
}

export function evaluateQuoteSourceStatus(
  quote: QuoteRecord,
  context: QuoteSourceContext
): QuoteReconciliation {
  const rec = context.recordings.find(r => r.id === quote.recordingId);
  if (!rec) {
    return {
      status: 'source_unavailable',
      canJumpToSource: false,
      hasAudioPlayback: false,
      recordingExists: false,
      resolvedRecordingTitle: quote.recordingTitleSnapshot,
      resolvedSpeakerAlias: quote.speakerAliasSnapshot,
      anchorSegmentId: null,
      anchorSeconds: quote.startSeconds,
      anchorEndSeconds: quote.endSeconds,
      latestSegmentText: null,
    };
  }

  const segments = context.drafts[rec.id] ?? rec.segments ?? [];
  const speakerMap = context.speakerNamesByRecording[rec.id] ?? {};
  const hasAudio = Boolean(context.audioSources[rec.id]);
  const unlocked = segments.filter(s => s.locked !== true);

  if (
    (rec.cloudJob?.status === 'deleted' || rec.cloudJob?.status === 'expired') &&
    unlocked.length === 0 &&
    !hasAudio
  ) {
    return {
      status: 'source_unavailable',
      canJumpToSource: false,
      hasAudioPlayback: false,
      recordingExists: true,
      resolvedRecordingTitle: rec.title,
      resolvedSpeakerAlias: speakerMap[quote.speakerId] || quote.speakerAliasSnapshot,
      anchorSegmentId: null,
      anchorSeconds: quote.startSeconds,
      anchorEndSeconds: quote.endSeconds,
      latestSegmentText: null,
      latestSourceRevisionAt: rec.updatedAt,
    };
  }

  const rawById = quote.segmentId !== null ? segments.find(s => s.id === quote.segmentId) : undefined;
  if (rawById?.locked === true) {
    return {
      status: 'source_unavailable',
      canJumpToSource: false,
      hasAudioPlayback: false,
      recordingExists: true,
      resolvedRecordingTitle: rec.title,
      resolvedSpeakerAlias: quote.speakerAliasSnapshot,
      anchorSegmentId: null,
      anchorSeconds: quote.startSeconds,
      anchorEndSeconds: quote.endSeconds,
      latestSegmentText: null,
      latestSourceRevisionAt: rec.updatedAt,
    };
  }

  const segById = quote.segmentId !== null ? unlocked.find(s => s.id === quote.segmentId) : undefined;
  const quoteSourceIds =
    quote.sourceSegmentIds && quote.sourceSegmentIds.length > 0
      ? quote.sourceSegmentIds
      : quote.segmentId !== null
        ? [quote.segmentId]
        : [];

  const provenanceMatches =
    quoteSourceIds.length > 0
      ? unlocked.filter(seg => getSourceIdsOfSegment(seg).some(id => quoteSourceIds.includes(id)))
      : [];

  // 1. Exact quote text found within provenance matches
  const textMatch = provenanceMatches.find(seg => seg.text.includes(quote.quoteText));
  if (textMatch) {
    const wasSplitOrMerged =
      textMatch.id !== quote.segmentId ||
      provenanceMatches.length > 1 ||
      (textMatch.sourceSegmentIds?.length ?? 0) > 1;
    const acknowledgedCurrent =
      !wasSplitOrMerged &&
      quote.acknowledgedSourceText !== undefined &&
      quote.acknowledgedSourceText === textMatch.text;
    const status =
      (!wasSplitOrMerged && textMatch.text === quote.sourceSegmentTextSnapshot) || acknowledgedCurrent
        ? 'current'
        : wasSplitOrMerged
          ? 'split_or_merged'
          : 'stale';
    const resolvedSpeaker = speakerMap[textMatch.speaker] || textMatch.speaker || quote.speakerAliasSnapshot;
    const anchorSeconds = textMatch.id === quote.segmentId ? quote.startSeconds : textMatch.seconds;
    const anchorEndSeconds =
      textMatch.id === quote.segmentId ? quote.endSeconds ?? textMatch.endSeconds : textMatch.endSeconds;
    return {
      status,
      canJumpToSource: true,
      hasAudioPlayback: hasAudio,
      recordingExists: true,
      resolvedRecordingTitle: rec.title,
      resolvedSpeakerAlias: resolvedSpeaker,
      anchorSegmentId: textMatch.id,
      anchorSeconds,
      anchorEndSeconds,
      latestSegmentText: textMatch.text,
      latestSourceRevisionAt: rec.updatedAt,
    };
  }

  // 2. Original segment ID still exists but text changed (or was split/merged) so quote no longer matches verbatim
  if (segById) {
    const wasSplitOrMerged =
      provenanceMatches.length > 1 || (segById.sourceSegmentIds?.length ?? 0) > 1;
    const isAcknowledged =
      !wasSplitOrMerged &&
      quote.acknowledgedSourceText !== undefined &&
      quote.acknowledgedSourceText === segById.text;
    return {
      status: isAcknowledged ? 'current' : wasSplitOrMerged ? 'split_or_merged' : 'stale',
      canJumpToSource: true,
      hasAudioPlayback: hasAudio,
      recordingExists: true,
      resolvedRecordingTitle: rec.title,
      resolvedSpeakerAlias: speakerMap[segById.speaker] || segById.speaker || quote.speakerAliasSnapshot,
      anchorSegmentId: segById.id,
      anchorSeconds: segById.seconds,
      anchorEndSeconds: segById.endSeconds,
      latestSegmentText: segById.text,
      latestSourceRevisionAt: rec.updatedAt,
    };
  }

  // 3. Original segment was split/merged and text also changed
  if (provenanceMatches.length > 0) {
    const closest = [...provenanceMatches].sort(
      (a, b) => Math.abs(a.seconds - quote.startSeconds) - Math.abs(b.seconds - quote.startSeconds)
    )[0];
    return {
      status: 'split_or_merged',
      canJumpToSource: true,
      hasAudioPlayback: hasAudio,
      recordingExists: true,
      resolvedRecordingTitle: rec.title,
      resolvedSpeakerAlias: speakerMap[closest.speaker] || closest.speaker || quote.speakerAliasSnapshot,
      anchorSegmentId: closest.id,
      anchorSeconds: closest.seconds,
      anchorEndSeconds: closest.endSeconds,
      latestSegmentText: closest.text,
      latestSourceRevisionAt: rec.updatedAt,
    };
  }

  // 4. Segment removed while recording remains available; fall back to recording timestamp
  const fallbackSec = Math.max(0, Math.min(quote.startSeconds, rec.durationSec || quote.startSeconds));
  return {
    status: 'split_or_merged',
    canJumpToSource: true,
    hasAudioPlayback: hasAudio,
    recordingExists: true,
    resolvedRecordingTitle: rec.title,
    resolvedSpeakerAlias: speakerMap[quote.speakerId] || quote.speakerAliasSnapshot,
    anchorSegmentId: null,
    anchorSeconds: fallbackSec,
    anchorEndSeconds: quote.endSeconds,
    latestSegmentText: null,
    latestSourceRevisionAt: rec.updatedAt,
  };
}

export function reconcileQuoteWithSource(
  quote: QuoteRecord,
  reconciliation: QuoteReconciliation,
  mode: 'update_text' | 'keep_verbatim'
): Partial<Omit<QuoteRecord, 'id' | 'projectId' | 'recordingId' | 'createdAt'>> {
  const revisionAt = reconciliation.latestSourceRevisionAt ?? Date.now();
  if (mode === 'update_text') {
    const updatedText = reconciliation.latestSegmentText ?? quote.quoteText;
    return {
      quoteText: updatedText,
      sourceSegmentTextSnapshot: updatedText,
      segmentId: reconciliation.anchorSegmentId,
      startSeconds: reconciliation.anchorSeconds,
      endSeconds: reconciliation.anchorEndSeconds,
      speakerAliasSnapshot: reconciliation.resolvedSpeakerAlias,
      acknowledgedSourceText: undefined,
      sourceRevisionAt: revisionAt,
    };
  }
  return {
    ...(reconciliation.anchorSegmentId !== null ? { segmentId: reconciliation.anchorSegmentId } : {}),
    acknowledgedSourceText: reconciliation.latestSegmentText ?? undefined,
    sourceRevisionAt: revisionAt,
  };
}

export function filterProjectQuotes(
  quotes: QuoteRecord[],
  projectId: string,
  filter: QuoteFilter = {},
  reconciliationsById: Record<string, QuoteReconciliation> = {}
): QuoteRecord[] {
  const scoped = quotes.filter(q => q.projectId === projectId);
  const query = (filter.query ?? '').trim().toLocaleLowerCase('id');
  const tagFilter = filter.tag && filter.tag !== 'all' ? filter.tag.trim().toLocaleLowerCase('id') : null;
  const speakerFilter =
    filter.speaker && filter.speaker !== 'all' ? filter.speaker.trim().toLocaleLowerCase('id') : null;
  const recordingFilter = filter.recordingId && filter.recordingId !== 'all' ? filter.recordingId : null;

  const filtered = scoped.filter(q => {
    const recInfo = reconciliationsById[q.id];
    const resolvedTitle = recInfo?.resolvedRecordingTitle ?? q.recordingTitleSnapshot;
    const resolvedSpeaker = recInfo?.resolvedSpeakerAlias ?? q.speakerAliasSnapshot;

    if (recordingFilter && q.recordingId !== recordingFilter) return false;
    if (speakerFilter) {
      const matchSnapshot = q.speakerAliasSnapshot.toLocaleLowerCase('id') === speakerFilter;
      const matchResolved = resolvedSpeaker.toLocaleLowerCase('id') === speakerFilter;
      if (!matchSnapshot && !matchResolved) return false;
    }
    if (tagFilter && !q.tags.some(t => t.toLocaleLowerCase('id') === tagFilter)) return false;

    if (query) {
      const haystack = [
        q.quoteText,
        q.annotation,
        q.speakerAliasSnapshot,
        resolvedSpeaker,
        q.recordingTitleSnapshot,
        resolvedTitle,
        ...q.tags,
      ]
        .join(' ')
        .toLocaleLowerCase('id');
      if (!haystack.includes(query)) return false;
    }

    return true;
  });

  return filtered.sort((a, b) => {
    const titleA = reconciliationsById[a.id]?.resolvedRecordingTitle ?? a.recordingTitleSnapshot;
    const titleB = reconciliationsById[b.id]?.resolvedRecordingTitle ?? b.recordingTitleSnapshot;
    const byTitle = titleA.localeCompare(titleB, 'id');
    if (byTitle !== 0) return byTitle;
    if (a.startSeconds !== b.startSeconds) return a.startSeconds - b.startSeconds;
    return a.createdAt - b.createdAt;
  });
}

export interface QuoteRecordingGroup {
  recordingId: string;
  recordingTitle: string;
  quotes: QuoteRecord[];
}

export function groupQuotesByRecording(
  quotes: QuoteRecord[],
  reconciliationsById: Record<string, QuoteReconciliation> = {}
): QuoteRecordingGroup[] {
  const map = new Map<string, QuoteRecordingGroup>();
  for (const quote of quotes) {
    const title = reconciliationsById[quote.id]?.resolvedRecordingTitle ?? quote.recordingTitleSnapshot;
    let group = map.get(quote.recordingId);
    if (!group) {
      group = {
        recordingId: quote.recordingId,
        recordingTitle: title,
        quotes: [],
      };
      map.set(quote.recordingId, group);
    }
    group.quotes.push(quote);
  }
  return [...map.values()].map(group => ({
    ...group,
    quotes: [...group.quotes].sort((a, b) => a.startSeconds - b.startSeconds || a.createdAt - b.createdAt),
  }));
}

export function getQuoteFilterOptions(
  quotes: QuoteRecord[],
  projectId: string,
  recordings: Recording[],
  reconciliationsById: Record<string, QuoteReconciliation> = {}
): {
  recordings: Array<{ id: string; title: string }>;
  speakers: string[];
  tags: string[];
} {
  const scoped = quotes.filter(q => q.projectId === projectId);
  const recMap = new Map<string, string>();
  const speakerSet = new Set<string>();
  const tagMap = new Map<string, string>();

  for (const q of scoped) {
    const liveRec = recordings.find(r => r.id === q.recordingId);
    const title =
      reconciliationsById[q.id]?.resolvedRecordingTitle ?? liveRec?.title ?? q.recordingTitleSnapshot;
    recMap.set(q.recordingId, title);

    const speaker = reconciliationsById[q.id]?.resolvedSpeakerAlias ?? q.speakerAliasSnapshot;
    if (speaker.trim()) speakerSet.add(speaker.trim());

    for (const tag of q.tags) {
      const cleaned = tag.trim();
      if (!cleaned) continue;
      const key = cleaned.toLocaleLowerCase('id');
      if (!tagMap.has(key)) tagMap.set(key, cleaned);
    }
  }

  return {
    recordings: [...recMap.entries()]
      .map(([id, title]) => ({ id, title }))
      .sort((a, b) => a.title.localeCompare(b.title, 'id')),
    speakers: [...speakerSet].sort((a, b) => a.localeCompare(b, 'id')),
    tags: [...tagMap.values()].sort((a, b) => a.localeCompare(b, 'id')),
  };
}
