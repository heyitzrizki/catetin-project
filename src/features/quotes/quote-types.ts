export type QuoteTimestampPrecision = 'word' | 'segment' | 'approximate';

export interface QuoteRecord {
  id: string;
  projectId: string;
  recordingId: string;
  recordingTitleSnapshot: string;
  segmentId: number | null;
  sourceSegmentIds: number[];
  selectionStart?: number;
  selectionEnd?: number;
  quoteText: string;
  sourceSegmentTextSnapshot: string;
  speakerId: string;
  speakerAliasSnapshot: string;
  startSeconds: number;
  endSeconds?: number;
  timestampPrecision: QuoteTimestampPrecision;
  annotation: string;
  tags: string[];
  acknowledgedSourceText?: string;
  sourceRevisionAt?: number;
  createdAt: number;
  updatedAt: number;
}

export type QuoteDraftInput = Omit<QuoteRecord, 'id' | 'annotation' | 'tags' | 'createdAt' | 'updatedAt'>;

export type QuoteSourceStatus = 'current' | 'stale' | 'split_or_merged' | 'source_unavailable';

export interface QuoteReconciliation {
  status: QuoteSourceStatus;
  canJumpToSource: boolean;
  hasAudioPlayback: boolean;
  recordingExists: boolean;
  resolvedRecordingTitle: string;
  resolvedSpeakerAlias: string;
  anchorSegmentId: number | null;
  anchorSeconds: number;
  anchorEndSeconds?: number;
  latestSegmentText: string | null;
  latestSourceRevisionAt?: number;
}

export interface QuoteFilter {
  query?: string;
  recordingId?: string | 'all';
  speaker?: string | 'all';
  tag?: string | 'all';
}
