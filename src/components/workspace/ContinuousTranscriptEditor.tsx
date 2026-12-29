import { t } from '@/lib/i18n';
import { useState, useRef, useEffect, useMemo } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  LocateFixed,
  Merge,
  PencilLine,
  Plus,
  Quote,
  RotateCcw,
  Scissors,
  Search,
  UserRoundPen,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatSeconds, type DialogSegment } from '@/lib/transcript';
import type { TranscriptWord } from '@/lib/cloud-transcript';
import {
  canMergeAdjacentSegments,
  computeSplitSuggestion,
  findTranscriptMatches,
  getSpeakerChoices,
} from '@/features/studio/transcript-editor-ops';

interface Props {
  segments: DialogSegment[];
  speakerNames: Record<string, string>;
  currentTime: number;
  onSeek: (seconds: number) => void;
  onRenameSpeaker: (oldName: string, newName: string) => void;
  onUpdateText: (id: number, text: string) => void;
  searchQuery: string;
  onSearchQueryChange?: (query: string) => void;
  activeSpeakerFilter: string | null;
  viewMode: 'naskah' | 'waktu';
  onClearFilters: () => void;
  onAddSegment: () => void;
  isCustom: boolean;
  isPreviewLocked?: boolean;
  onUnlockPreview?: () => void;
  cloudEnabled?: boolean;
  isPreviewJob?: boolean;
  canTranscribeFullRecording?: boolean;
  onStartFullTranscription?: () => void;
  onStartCloudFromEmpty?: () => void;
  pendingConflictSegments?: DialogSegment[] | null;
  onApplyReconciledTranscript?: () => void;
  onKeepLocalEdits?: () => void;
  // P1 Professional Studio props (all optional)
  recordingDurationSec?: number;
  selectedSegmentId?: number | null;
  onSelectSegment?: (id: number | null) => void;
  onReassignSegmentSpeaker?: (segmentId: number, newSpeaker: string) => void;
  onSplitSegment?: (input: {
    segmentId: number;
    leftText: string;
    rightText: string;
    splitSeconds: number;
    leftWords?: TranscriptWord[];
    rightWords?: TranscriptWord[];
    timestampApproximate?: boolean;
  }) => void;
  onMergeWithNext?: (segmentId: number, chosenSpeaker?: string) => void;
  findReplaceOpen?: boolean;
  onToggleFindReplace?: (open: boolean) => void;
  onReplaceOne?: (input: {
    query: string;
    replacement: string;
    caseSensitive: boolean;
    segmentId: number;
    matchIndex: number;
  }) => void;
  onReplaceAll?: (input: {
    query: string;
    replacement: string;
    caseSensitive: boolean;
  }) => void;
  followPlayback?: boolean;
  followPausedByUser?: boolean;
  onResumeFollowPlayback?: () => void;
  onSuspendFollowPlayback?: () => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  // P2 Evidence & Quote Workspace prop (optional; zero quote UI rendered when omitted)
  onRequestSaveQuote?: (draft: {
    segment: DialogSegment;
    speakerLabel: string;
    selectedText: string;
    selectionStart?: number;
    selectionEnd?: number;
  }) => void;
}

function EditableSegment({
  segment,
  name,
  onUpdate,
  onFocusSegment,
  onCaretPosition,
  onSelectionRange,
  contentLanguage,
}: {
  segment: DialogSegment;
  name: string;
  contentLanguage?: string;
  onUpdate: Props['onUpdateText'];
  onFocusSegment?: () => void;
  onCaretPosition?: (offset: number) => void;
  onSelectionRange?: (range: { text: string; start: number; end: number } | null) => void;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  // Keep the DOM stable while typing, including when a search filter changes.
  useEffect(() => {
    if (ref.current && document.activeElement !== ref.current) {
      ref.current.textContent = segment.text;
    }
  }, [segment.id, segment.text]);

  const captureCaret = () => {
    if (!ref.current || typeof window === 'undefined') return;
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) {
      onSelectionRange?.(null);
      return;
    }
    const range = selection.getRangeAt(0);
    if (!ref.current.contains(range.startContainer)) return;

    if (onCaretPosition) {
      const preRange = range.cloneRange();
      preRange.selectNodeContents(ref.current);
      preRange.setEnd(range.startContainer, range.startOffset);
      onCaretPosition(preRange.toString().length);
    }

    if (onSelectionRange) {
      if (!selection.isCollapsed && ref.current.contains(range.endContainer)) {
        const selectedRaw = selection.toString();
        if (selectedRaw.trim().length > 0) {
          const preStart = range.cloneRange();
          preStart.selectNodeContents(ref.current);
          preStart.setEnd(range.startContainer, range.startOffset);
          const start = preStart.toString().length;
          onSelectionRange({
            text: selectedRaw,
            start,
            end: start + selectedRaw.length,
          });
          return;
        }
      }
      onSelectionRange(null);
    }
  };

  return (
    <p
      ref={ref}
      className="segment-text"
      lang={contentLanguage}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      tabIndex={0}
      aria-label={t("Text for speaker", { name })}
      aria-multiline="true"
      data-placeholder={t("Tulis isi percakapan di sini…")}
      onFocus={() => {
        onFocusSegment?.();
        captureCaret();
      }}
      onClick={captureCaret}
      onMouseUp={captureCaret}
      onKeyUp={captureCaret}
      onSelect={captureCaret}
      onBlur={event => onUpdate(segment.id, event.currentTarget.textContent || '')}
      onPaste={event => {
        event.preventDefault();
        // Paste as text to keep external formatting and markup out of the document.
        const text = event.clipboardData.getData('text/plain');
        const selection = window.getSelection();
        if (!selection?.rangeCount) return;
        const range = selection.getRangeAt(0);
        range.deleteContents();
        const node = document.createTextNode(text);
        range.insertNode(node);
        range.setStartAfter(node);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
      }}
    />
  );
}

export function ContinuousTranscriptEditor({
  segments,
  speakerNames,
  currentTime,
  onSeek,
  onRenameSpeaker,
  onUpdateText,
  searchQuery,
  onSearchQueryChange,
  activeSpeakerFilter,
  viewMode,
  onClearFilters,
  onAddSegment,
  isCustom,
  isPreviewLocked = false,
  onUnlockPreview,
  cloudEnabled = false,
  isPreviewJob = false,
  canTranscribeFullRecording = false,
  onStartFullTranscription,
  onStartCloudFromEmpty,
  pendingConflictSegments = null,
  onApplyReconciledTranscript,
  onKeepLocalEdits,
  recordingDurationSec,
  selectedSegmentId = null,
  onSelectSegment,
  onReassignSegmentSpeaker,
  onSplitSegment,
  onMergeWithNext,
  findReplaceOpen = false,
  onToggleFindReplace,
  onReplaceOne,
  onReplaceAll,
  followPlayback = false,
  followPausedByUser = false,
  onResumeFollowPlayback,
  onSuspendFollowPlayback,
  searchInputRef,
  onRequestSaveQuote,
}: Props) {
  const [editing, setEditing] = useState<number | null>(null);
  const [draftName, setDraftName] = useState('');
  const [internalSelectedId, setInternalSelectedId] = useState<number | null>(null);
  const [caretBySegment, setCaretBySegment] = useState<Record<number, number>>({});
  const [selectionBySegment, setSelectionBySegment] = useState<
    Record<number, { text: string; start: number; end: number } | null>
  >({});
  const [reassigningId, setReassigningId] = useState<number | null>(null);
  const [customSpeakerDraft, setCustomSpeakerDraft] = useState('');
  const [splittingId, setSplittingId] = useState<number | null>(null);
  const [splitIndex, setSplitIndex] = useState<number>(1);
  const [splitSecondsDraft, setSplitSecondsDraft] = useState<string>('0');
  const [mergingId, setMergingId] = useState<number | null>(null);

  // Find & Replace local state
  const [localFindQuery, setLocalFindQuery] = useState('');
  const [replaceValue, setReplaceValue] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [confirmReplaceAll, setConfirmReplaceAll] = useState(false);

  const effectiveSelectedId = selectedSegmentId ?? internalSelectedId;
  const setSelected = (id: number | null) => {
    setInternalSelectedId(id);
    onSelectSegment?.(id);
  };

  const activeFindQuery = findReplaceOpen ? (localFindQuery || searchQuery) : searchQuery;
  const query = activeFindQuery.toLocaleLowerCase('id').trim();
  const visible = segments.filter(
    s =>
      (!activeSpeakerFilter || activeSpeakerFilter === s.speaker) &&
      (!query ||
        (!s.locked &&
          `${s.text} ${speakerNames[s.speaker] || s.speaker}`
            .toLocaleLowerCase('id')
            .includes(query)))
  );

  const matchResult = useMemo(
    () => findTranscriptMatches(segments, activeFindQuery, { caseSensitive }),
    [segments, activeFindQuery, caseSensitive]
  );
  const clampedMatchIdx = matchResult.totalMatches > 0
    ? Math.min(activeMatchIdx, matchResult.totalMatches - 1)
    : 0;
  const currentMatch = matchResult.matches[clampedMatchIdx] ?? null;

  const speakerChoices = useMemo(
    () => getSpeakerChoices(segments, speakerNames),
    [segments, speakerNames]
  );

  const activePlayingSegmentId = useMemo(() => {
    const idx = segments.findIndex((seg, index) => {
      const hasValidEnd =
        typeof seg.endSeconds === 'number' &&
        Number.isFinite(seg.endSeconds) &&
        seg.endSeconds > seg.seconds;
      const activeEnd = hasValidEnd ? seg.endSeconds! : (segments[index + 1]?.seconds ?? Infinity);
      return currentTime >= seg.seconds && currentTime < activeEnd;
    });
    return idx >= 0 ? segments[idx].id : null;
  }, [segments, currentTime]);

  const lastFollowedIdRef = useRef<number | null>(null);
  useEffect(() => {
    if (!followPlayback || followPausedByUser || activePlayingSegmentId === null) return;
    if (lastFollowedIdRef.current === activePlayingSegmentId) return;
    lastFollowedIdRef.current = activePlayingSegmentId;
    if (typeof document === 'undefined') return;
    const el = document.querySelector<HTMLElement>(`[data-segment-id="${activePlayingSegmentId}"]`);
    if (!el || typeof el.scrollIntoView !== 'function') return;
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
  }, [followPlayback, followPausedByUser, activePlayingSegmentId]);

  const finishRename = (speaker: string, save: boolean) => {
    const segmentId = editing;
    if (save && draftName.trim()) onRenameSpeaker(speaker, draftName.trim());
    setEditing(null);
    requestAnimationFrame(() => document.getElementById(`speaker-edit-${segmentId}`)?.focus());
  };

  const openSplitForSegment = (segment: DialogSegment, index: number) => {
    const len = segment.text.length;
    const savedCaret = caretBySegment[segment.id];
    const initialIdx =
      typeof savedCaret === 'number' && savedCaret > 0 && savedCaret < len
        ? savedCaret
        : Math.max(1, Math.floor(len / 2));
    const suggestion = computeSplitSuggestion(segment, initialIdx, {
      nextSegmentStartSec: segments[index + 1]?.seconds,
      recordingDurationSec,
      currentTimeSec: currentTime,
    });
    setSplitIndex(initialIdx);
    setSplitSecondsDraft(
      String(
        suggestion.canUseWordTimestamps && suggestion.suggestedTimestampSec !== null
          ? suggestion.suggestedTimestampSec
          : suggestion.defaultEditableSec
      )
    );
    setMergingId(null);
    setReassigningId(null);
    setSplittingId(segment.id);
  };

  const hasAnyP1Editing = Boolean(
    onReassignSegmentSpeaker || onSplitSegment || onMergeWithNext || onRequestSaveQuote
  );
  const showFindReplaceControls = Boolean(onToggleFindReplace || onReplaceOne || onReplaceAll);

  const handleFindInputChange = (val: string) => {
    setLocalFindQuery(val);
    setActiveMatchIdx(0);
    setConfirmReplaceAll(false);
    onSearchQueryChange?.(val);
  };

  return (
    <article
      className="transcript-document"
      aria-label={t("Editor transkrip")}
      onWheel={() => {
        if (followPlayback && !followPausedByUser) onSuspendFollowPlayback?.();
      }}
      onTouchMove={() => {
        if (followPlayback && !followPausedByUser) onSuspendFollowPlayback?.();
      }}
    >
      <div className="document-intro flex-wrap gap-2">
        <span className="eyebrow">{t("Naskah")}</span>
        <div className="flex items-center gap-3 flex-wrap">
          {showFindReplaceControls && (
            <button
              type="button"
              onClick={() => {
                if (!findReplaceOpen) {
                  setLocalFindQuery(searchQuery);
                }
                onToggleFindReplace?.(!findReplaceOpen);
              }}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-stone-200 bg-white px-2.5 text-xs font-medium text-[#172f49] hover:bg-stone-50 transition-colors"
              aria-expanded={findReplaceOpen}
            >
              <Search className="size-3.5" aria-hidden="true" />
              <span>{t("Cari & ganti")}</span>
            </button>
          )}
          <span className="inline-flex items-center gap-1">
            <PencilLine className="size-3.5" aria-hidden="true" /> {t("Klik teks untuk mengedit")}
          </span>
        </div>
      </div>

      {/* Follow Playback Paused Banner */}
      {followPlayback && followPausedByUser && onResumeFollowPlayback && (
        <div
          className="mx-auto mb-3 max-w-[68ch] flex items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-[#172f49]"
          role="status"
        >
          <span>{t("Ikuti audio dijeda karena kamu sedang membaca atau mengedit.")}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-[36px] bg-white border-blue-200 text-[#172f49]"
            onClick={onResumeFollowPlayback}
          >
            <LocateFixed className="size-3.5" aria-hidden="true" />
            <span>{t("Lanjutkan ikuti")}</span>
          </Button>
        </div>
      )}

      {/* Calm Inline Find & Replace Bar */}
      {findReplaceOpen && showFindReplaceControls && (
        <div
          className="mx-auto mb-5 max-w-[68ch] rounded-lg border border-stone-300 bg-[#f8fafc] p-3 space-y-2.5"
          role="region"
          aria-label={t("Cari & ganti")}
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[160px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-stone-500" aria-hidden="true" />
              <Input
                ref={searchInputRef}
                type="search"
                aria-label={t("Cari di transkrip")}
                placeholder={t("Cari di transkrip…")}
                value={activeFindQuery}
                onChange={e => handleFindInputChange(e.target.value)}
                className="min-h-[40px] bg-white pl-8 text-sm"
              />
            </div>
            <Input
              type="text"
              aria-label={t("Ganti dengan")}
              placeholder={t("Ganti dengan…")}
              value={replaceValue}
              onChange={e => setReplaceValue(e.target.value)}
              className="min-h-[40px] flex-1 min-w-[150px] bg-white text-sm"
            />
            <button
              type="button"
              aria-pressed={caseSensitive}
              onClick={() => {
                setCaseSensitive(prev => !prev);
                setActiveMatchIdx(0);
              }}
              className={`min-h-[40px] min-w-[40px] rounded-md border px-2 text-xs font-semibold transition-colors ${
                caseSensitive
                  ? 'border-[#172f49] bg-[#172f49] text-white'
                  : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50'
              }`}
              title={t("Sensitif huruf besar/kecil")}
              aria-label={t("Sensitif huruf besar/kecil")}
            >
              Aa
            </button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="min-h-[40px] min-w-[40px]"
              aria-label={t("Tutup cari & ganti")}
              onClick={() => {
                setConfirmReplaceAll(false);
                onToggleFindReplace?.(false);
              }}
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 text-stone-600">
              <span className="tabular-nums font-medium">
                {activeFindQuery.trim()
                  ? matchResult.totalMatches > 0
                    ? t("{current} / {total} cocok", {
                        current: clampedMatchIdx + 1,
                        total: matchResult.totalMatches,
                      })
                    : t("0 cocok")
                  : t("Ketik kata untuk mencari di naskah.")}
              </span>
              {matchResult.totalMatches > 0 && (
                <>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    aria-label={t("Kecocokan sebelumnya")}
                    onClick={() =>
                      setActiveMatchIdx(prev => (prev - 1 + matchResult.totalMatches) % matchResult.totalMatches)
                    }
                  >
                    <ChevronUp className="size-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    aria-label={t("Kecocokan berikutnya")}
                    onClick={() => setActiveMatchIdx(prev => (prev + 1) % matchResult.totalMatches)}
                  >
                    <ChevronDown className="size-4" aria-hidden="true" />
                  </Button>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onReplaceOne && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-[38px] bg-white"
                  disabled={!currentMatch}
                  onClick={() => {
                    if (!currentMatch) return;
                    onReplaceOne({
                      query: activeFindQuery,
                      replacement: replaceValue,
                      caseSensitive,
                      segmentId: currentMatch.segmentId,
                      matchIndex: currentMatch.matchIndex,
                    });
                  }}
                >
                  {t("Ganti")}
                </Button>
              )}
              {onReplaceAll && !confirmReplaceAll && (
                <Button
                  type="button"
                  size="sm"
                  className="min-h-[38px] bg-[#172f49] text-white hover:bg-[#102236]"
                  disabled={matchResult.totalMatches === 0}
                  onClick={() => setConfirmReplaceAll(true)}
                >
                  {t("Ganti semua")}
                </Button>
              )}
            </div>
          </div>

          {confirmReplaceAll && onReplaceAll && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950"
              role="alertdialog"
              aria-label={t("Konfirmasi ganti semua")}
            >
              <span>
                {t("Ganti {count} kecocokan di naskah ini?", { count: matchResult.totalMatches })}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-[36px] bg-white"
                  onClick={() => setConfirmReplaceAll(false)}
                >
                  {t("Batal")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="min-h-[36px] bg-[#172f49] text-white hover:bg-[#102236]"
                  onClick={() => {
                    onReplaceAll({
                      query: activeFindQuery,
                      replacement: replaceValue,
                      caseSensitive,
                    });
                    setConfirmReplaceAll(false);
                    setActiveMatchIdx(0);
                  }}
                >
                  {t("Ya, ganti semua")}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {pendingConflictSegments && pendingConflictSegments.length > 0 && (
        <div className="mx-auto mb-4 max-w-[68ch] rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 space-y-3" role="alert">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="size-4 shrink-0 mt-0.5 text-amber-800" aria-hidden="true" />
            <p className="leading-relaxed">
              {t("Hasil transkripsi cloud baru tersedia. Suntingan manualmu tetap aman.")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {onApplyReconciledTranscript && (
              <Button type="button" size="sm" className="min-h-[44px] bg-[#172f49] text-white hover:bg-[#102236]" onClick={onApplyReconciledTranscript}>
                {t("Terapkan hasil cloud")}
              </Button>
            )}
            {onKeepLocalEdits && (
              <Button type="button" size="sm" variant="outline" className="min-h-[44px] bg-white border-amber-300 text-amber-950 hover:bg-amber-100" onClick={onKeepLocalEdits}>
                {t("Pertahankan suntingan")}
              </Button>
            )}
          </div>
        </div>
      )}

      {!isPreviewLocked && isPreviewJob && canTranscribeFullRecording && onStartFullTranscription && (
        <div className="mx-auto mb-4 max-w-[68ch] rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-sm text-[#172f49] flex flex-col sm:flex-row sm:items-center justify-between gap-3" role="status">
          <p className="leading-relaxed">
            {t("Hasil pratinjau 3 menit sudah terbuka. Siap memproses seluruh rekaman?")}
          </p>
          <Button type="button" size="sm" className="min-h-[44px] shrink-0 bg-[#172f49] text-white hover:bg-[#102236]" onClick={onStartFullTranscription}>
            {t("Transkripsikan rekaman penuh")}
          </Button>
        </div>
      )}

      {segments.length === 0 ? (
        <div className="document-empty">
          <PencilLine className="size-7" aria-hidden="true" />
          <h2>{t("Mulai dari kalimat pertama.")}</h2>
          <p>
            {cloudEnabled
              ? t("Mulai transkripsi cloud otomatis dari rekaman ini atau tambahkan segmen secara manual.")
              : t("Dengarkan rekaman Anda, lalu tambahkan bagian percakapan. Transkripsi cloud otomatis belum dibuka.")}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {cloudEnabled && onStartCloudFromEmpty && (
              <Button className="min-h-[44px] bg-[#172f49] text-white hover:bg-[#102236]" onClick={onStartCloudFromEmpty}>
                <Cloud className="size-4" aria-hidden="true" />
                {t("Transkripsikan rekaman")}
              </Button>
            )}
            <Button variant={cloudEnabled && onStartCloudFromEmpty ? 'outline' : 'default'} className="min-h-[44px]" onClick={onAddSegment}>
              <Plus aria-hidden="true" />
              {t("Tambah segmen")}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="transcript-segments">
            {visible.map(segment => {
              const index = segments.findIndex(item => item.id === segment.id);
              const hasValidEnd =
                typeof segment.endSeconds === 'number' &&
                Number.isFinite(segment.endSeconds) &&
                segment.endSeconds > segment.seconds;
              const activeEnd = hasValidEnd
                ? segment.endSeconds!
                : (segments[index + 1]?.seconds ?? Infinity);
              const active = currentTime >= segment.seconds && currentTime < activeEnd;
              const isSelected = effectiveSelectedId === segment.id;
              const isToolExpanded =
                isSelected ||
                splittingId === segment.id ||
                mergingId === segment.id ||
                reassigningId === segment.id ||
                active;
              const name =
                speakerNames[segment.speaker] ||
                (segment.speaker === 'Pembicara' ? t('Pembicara') : segment.speaker);
              const timeRange = hasValidEnd
                ? `${segment.time} - ${formatSeconds(segment.endSeconds!)}`
                : segment.time;
              const mergeCap = canMergeAdjacentSegments(segments, segment.id);
              const nextSeg = segments[index + 1];
              const splitSuggestion =
                splittingId === segment.id
                  ? computeSplitSuggestion(segment, splitIndex, {
                      nextSegmentStartSec: nextSeg?.seconds,
                      recordingDurationSec,
                      currentTimeSec: currentTime,
                    })
                  : null;
              const isMatchSeg = currentMatch?.segmentId === segment.id;

              return (
                <section
                  data-segment-id={segment.id}
                  className={`transcript-segment ${active ? 'segment-active' : ''} ${isSelected ? 'segment-selected' : ''} ${isMatchSeg ? 'segment-match-active' : ''} ${segment.locked ? 'segment-locked' : ''}`}
                  key={segment.id}
                  aria-label={t("Segment number", { number: index + 1 })}
                  onClick={() => {
                    if (!segment.locked) setSelected(segment.id);
                  }}
                >
                  <div className="segment-heading flex-wrap gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      {editing === segment.id ? (
                        <form
                          className="rename-form"
                          onSubmit={event => {
                            event.preventDefault();
                            finishRename(segment.speaker, true);
                          }}
                        >
                          <Input
                            autoFocus
                            aria-label={t("Nama pembicara")}
                            maxLength={80}
                            value={draftName}
                            onChange={event => setDraftName(event.target.value)}
                            onKeyDown={event => {
                              if (event.key === 'Escape') {
                                event.preventDefault();
                                finishRename(segment.speaker, false);
                              }
                            }}
                          />
                          <Button variant="ghost" size="icon" type="submit" aria-label={t("Simpan nama")}>
                            <Check />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            type="button"
                            aria-label={t("Batal ubah nama")}
                            onClick={() => finishRename(segment.speaker, false)}
                          >
                            <X />
                          </Button>
                        </form>
                      ) : (
                        <button
                          id={`speaker-edit-${segment.id}`}
                          className="speaker-edit"
                          aria-label={t("Rename speaker", { name })}
                          title={t("Ganti nama di seluruh naskah")}
                          onClick={() => {
                            setEditing(segment.id);
                            setDraftName(name);
                          }}
                        >
                          <span>{name}</span>
                          <PencilLine aria-hidden="true" className="size-3.5" />
                        </button>
                      )}
                      <button
                        className="segment-time"
                        onClick={() => onSeek(segment.seconds)}
                        aria-label={t("Go to timestamp", { time: segment.time })}
                      >
                        <span className="sr-only">{t("Waktu")} </span>
                        {viewMode === 'waktu' && hasValidEnd ? timeRange : segment.time}
                        {segment.timestampApproximate && (
                          <span className="ml-1 text-[10px] font-normal text-stone-500" title={t("Perkiraan waktu")}>
                            ~
                          </span>
                        )}
                      </button>
                    </div>

                    {!segment.locked && hasAnyP1Editing && isToolExpanded && (
                      <div className="segment-inline-actions flex flex-wrap items-center gap-1" role="toolbar" aria-label={t("Aksi segmen")}>
                        {onSplitSegment && segment.text.trim().length > 1 && (
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              if (splittingId === segment.id) setSplittingId(null);
                              else openSplitForSegment(segment, index);
                            }}
                            className="segment-action-btn"
                            aria-expanded={splittingId === segment.id}
                          >
                            <Scissors className="size-3" aria-hidden="true" />
                            <span>{t("Bagi")}</span>
                          </button>
                        )}
                        {onMergeWithNext && mergeCap.canMerge && (
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              if (mergeCap.sameSpeaker) {
                                onMergeWithNext(segment.id);
                                setMergingId(null);
                              } else {
                                setSplittingId(null);
                                setReassigningId(null);
                                setMergingId(prev => (prev === segment.id ? null : segment.id));
                              }
                            }}
                            className="segment-action-btn"
                            aria-expanded={mergingId === segment.id}
                          >
                            <Merge className="size-3" aria-hidden="true" />
                            <span>{t("Gabung")}</span>
                          </button>
                        )}
                        {onReassignSegmentSpeaker && (
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              setSplittingId(null);
                              setMergingId(null);
                              setCustomSpeakerDraft('');
                              setReassigningId(prev => (prev === segment.id ? null : segment.id));
                            }}
                            className="segment-action-btn"
                            aria-expanded={reassigningId === segment.id}
                          >
                            <UserRoundPen className="size-3" aria-hidden="true" />
                            <span>{t("Ubah pembicara")}</span>
                          </button>
                        )}
                        {onRequestSaveQuote && segment.text.trim().length > 0 && (
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              const sel = selectionBySegment[segment.id];
                              const selectedText = sel?.text?.trim() ? sel.text : segment.text;
                              onRequestSaveQuote({
                                segment,
                                speakerLabel: name,
                                selectedText,
                                ...(sel?.text?.trim()
                                  ? { selectionStart: sel.start, selectionEnd: sel.end }
                                  : {}),
                              });
                            }}
                            className="segment-action-btn"
                          >
                            <Quote className="size-3" aria-hidden="true" />
                            <span>{t("Simpan kutipan")}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Per-Segment Speaker Reassign Popover */}
                  {!segment.locked && reassigningId === segment.id && onReassignSegmentSpeaker && (
                    <div className="my-2 rounded-lg border border-stone-300 bg-white p-3 space-y-2.5 text-xs" role="region" aria-label={t("Ubah pembicara segmen")}>
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-[#172f49]">{t("Ubah pembicara segmen")}</strong>
                        <span className="text-[11px] text-stone-500">{t("Hanya mengubah segmen ini")}</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {speakerChoices.map(choice => (
                          <button
                            key={choice.id}
                            type="button"
                            onClick={() => {
                              onReassignSegmentSpeaker(segment.id, choice.id);
                              setReassigningId(null);
                            }}
                            className={`min-h-[36px] rounded-md border px-2.5 font-medium transition-colors ${
                              choice.id === segment.speaker
                                ? 'border-[#172f49] bg-[#e8f1f8] text-[#172f49]'
                                : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
                            }`}
                          >
                            {choice.label}
                          </button>
                        ))}
                      </div>
                      <form
                        className="flex items-center gap-2"
                        onSubmit={e => {
                          e.preventDefault();
                          const trimmed = customSpeakerDraft.trim();
                          if (!trimmed) return;
                          onReassignSegmentSpeaker(segment.id, trimmed);
                          setCustomSpeakerDraft('');
                          setReassigningId(null);
                        }}
                      >
                        <Input
                          type="text"
                          value={customSpeakerDraft}
                          onChange={e => setCustomSpeakerDraft(e.target.value)}
                          placeholder={t("Nama pembicara baru…")}
                          maxLength={80}
                          className="min-h-[36px] text-xs"
                        />
                        <Button type="submit" size="sm" className="min-h-[36px] bg-[#172f49] text-white" disabled={!customSpeakerDraft.trim()}>
                          {t("Terapkan")}
                        </Button>
                        <Button type="button" size="sm" variant="ghost" className="min-h-[36px]" onClick={() => setReassigningId(null)}>
                          {t("Batal")}
                        </Button>
                      </form>
                    </div>
                  )}

                  {/* Inline Split Composer */}
                  {!segment.locked && splittingId === segment.id && splitSuggestion && onSplitSegment && (
                    <div className="my-2 rounded-lg border border-stone-300 bg-white p-3 space-y-2.5 text-xs" role="region" aria-label={t("Bagi segmen")}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-[#172f49]">{t("Bagi segmen")}</strong>
                        <span className="text-[11px] text-stone-600">
                          {splitSuggestion.canUseWordTimestamps && splitSuggestion.suggestedTimestampSec !== null
                            ? t("Waktu potong dari stempel kata: {time}", {
                                time: formatSeconds(splitSuggestion.suggestedTimestampSec),
                              })
                            : t("Perkiraan waktu potong (tanpa stempel kata)")}
                        </span>
                      </div>
                      <label className="block space-y-1">
                        <span className="text-[11px] font-medium text-stone-600">{t("Geser batas potong teks")}</span>
                        <input
                          type="range"
                          min={1}
                          max={Math.max(1, segment.text.length - 1)}
                          value={Math.min(Math.max(1, splitIndex), Math.max(1, segment.text.length - 1))}
                          onChange={e => {
                            const nextIdx = Number(e.target.value);
                            setSplitIndex(nextIdx);
                            const nextSug = computeSplitSuggestion(segment, nextIdx, {
                              nextSegmentStartSec: nextSeg?.seconds,
                              recordingDurationSec,
                              currentTimeSec: currentTime,
                            });
                            if (nextSug.canUseWordTimestamps && nextSug.suggestedTimestampSec !== null) {
                              setSplitSecondsDraft(String(nextSug.suggestedTimestampSec));
                            }
                          }}
                          className="w-full accent-[#172f49]"
                        />
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="rounded border border-stone-200 bg-stone-50 p-2 text-stone-800">
                          <span className="block text-[10px] font-semibold uppercase text-stone-500 mb-1">{t("Bagian 1")}</span>
                          <p className="line-clamp-3 leading-relaxed">{splitSuggestion.leftText || '-'}</p>
                        </div>
                        <div className="rounded border border-stone-200 bg-stone-50 p-2 text-stone-800">
                          <span className="block text-[10px] font-semibold uppercase text-stone-500 mb-1">{t("Bagian 2")}</span>
                          <p className="line-clamp-3 leading-relaxed">{splitSuggestion.rightText || '-'}</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 text-[11px] text-stone-700">
                          <span>{t("Detik mulai bagian 2")}</span>
                          <input
                            type="number"
                            min={splitSuggestion.minSec}
                            max={Math.max(splitSuggestion.minSec, splitSuggestion.maxSec)}
                            step={splitSuggestion.canUseWordTimestamps ? 0.1 : 1}
                            value={splitSecondsDraft}
                            onChange={e => setSplitSecondsDraft(e.target.value)}
                            className="w-20 min-h-[36px] rounded border border-stone-300 px-2 text-xs tabular-nums"
                          />
                        </label>
                        <div className="flex items-center gap-2">
                          <Button type="button" size="sm" variant="ghost" className="min-h-[36px]" onClick={() => setSplittingId(null)}>
                            {t("Batal")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            className="min-h-[36px] bg-[#172f49] text-white"
                            disabled={!splitSuggestion.leftText || !splitSuggestion.rightText}
                            onClick={() => {
                              const parsedSec = Number(splitSecondsDraft);
                              const safeSec = Number.isFinite(parsedSec)
                                ? parsedSec
                                : splitSuggestion.defaultEditableSec;
                              onSplitSegment({
                                segmentId: segment.id,
                                leftText: splitSuggestion.leftText,
                                rightText: splitSuggestion.rightText,
                                splitSeconds: safeSec,
                                leftWords: splitSuggestion.leftWords,
                                rightWords: splitSuggestion.rightWords,
                                timestampApproximate: !splitSuggestion.canUseWordTimestamps,
                              });
                              setSplittingId(null);
                            }}
                          >
                            {t("Bagi segmen")}
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Inline Merge Confirmation (Different Speakers) */}
                  {!segment.locked && mergingId === segment.id && mergeCap.canMerge && !mergeCap.sameSpeaker && onMergeWithNext && (
                    <div className="my-2 rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2 text-xs text-amber-950" role="alertdialog" aria-label={t("Konfirmasi gabung pembicara berbeda")}>
                      <p>{t("Dua segmen ini memiliki pembicara berbeda. Pilih pembicara hasil gabungan:")}</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          className="min-h-[36px] bg-[#172f49] text-white"
                          onClick={() => {
                            onMergeWithNext(segment.id, mergeCap.currentSpeaker);
                            setMergingId(null);
                          }}
                        >
                          {speakerNames[mergeCap.currentSpeaker] || mergeCap.currentSpeaker}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="min-h-[36px] bg-white border-amber-300"
                          onClick={() => {
                            onMergeWithNext(segment.id, mergeCap.nextSpeaker);
                            setMergingId(null);
                          }}
                        >
                          {speakerNames[mergeCap.nextSpeaker] || mergeCap.nextSpeaker}
                        </Button>
                        <Button type="button" size="sm" variant="ghost" className="min-h-[36px]" onClick={() => setMergingId(null)}>
                          {t("Batal")}
                        </Button>
                      </div>
                    </div>
                  )}

                  {segment.locked ? (
                    <div className="rounded-xl border border-stone-200 bg-stone-100/80 px-4 py-3 text-sm text-stone-700" role="note">
                      <p>{t("Bagian pratinjau terkunci. Menit 2 dan 3 serta ekspor terbuka dengan top-up Coba Rp10.000.")}</p>
                      {onUnlockPreview && (
                        <Button type="button" size="sm" variant="outline" className="mt-2 min-h-[44px]" onClick={onUnlockPreview}>
                          {t("Buka hasil pratinjau")}
                        </Button>
                      )}
                    </div>
                  ) : (
                    <EditableSegment
                      segment={segment}
                      name={name}
                      onUpdate={onUpdateText}
                      onFocusSegment={() => {
                        setSelected(segment.id);
                        if (followPlayback && !followPausedByUser) onSuspendFollowPlayback?.();
                      }}
                      onCaretPosition={offset =>
                        setCaretBySegment(prev => ({ ...prev, [segment.id]: offset }))
                      }
                      onSelectionRange={
                        onRequestSaveQuote
                          ? range => setSelectionBySegment(prev => ({ ...prev, [segment.id]: range }))
                          : undefined
                      }
                      contentLanguage={isCustom ? undefined : "id"}
                    />
                  )}
                  {viewMode === 'waktu' && (
                    <p className="segment-detail">
                      {t("Segment number", { number: String(index + 1).padStart(2, "0") })}
                      <span>{hasValidEnd ? timeRange : t("Starts at", { time: segment.time })}</span>
                    </p>
                  )}
                </section>
              );
            })}
          </div>
          {visible.length === 0 && (
            <div className="document-empty" role="status">
              <Search className="size-6" aria-hidden="true" />
              <h2>{t("Tidak ada bagian yang cocok.")}</h2>
              <p>{t("Coba kata lain atau tampilkan kembali semua pembicara.")}</p>
              <Button variant="outline" onClick={onClearFilters}>
                <RotateCcw aria-hidden="true" />
                {t("Hapus filter")}
              </Button>
            </div>
          )}
          {isCustom && !isPreviewLocked && !query && !activeSpeakerFilter && (
            <Button variant="ghost" className="add-segment" onClick={onAddSegment}>
              <Plus aria-hidden="true" />
              {t("Tambah segmen pada waktu ini")}
            </Button>
          )}
        </>
      )}
      <div className="document-end">
        <span />
        {segments.length ? t("Akhir catatan") : t("Satu cerita dimulai di sini")}
        <span />
      </div>
    </article>
  );
}
