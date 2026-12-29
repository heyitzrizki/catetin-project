import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Download,
  ExternalLink,
  Mic,
  Pause,
  Pencil,
  Play,
  Plus,
  Quote,
  RotateCcw,
  Search,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { t } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatSeconds, type DialogSegment, type Recording } from '@/lib/transcript';
import type { ProjectSummary } from '@/features/workspace/workspace-store';
import type {
  QuoteReconciliation,
  QuoteRecord,
  QuoteTimestampPrecision,
} from '@/features/quotes/quote-types';
import {
  evaluateQuoteSourceStatus,
  filterProjectQuotes,
  getQuoteFilterOptions,
  groupQuotesByRecording,
  reconcileQuoteWithSource,
} from '@/features/quotes/quote-ops';
import {
  downloadQuotesFile,
  exportQuotesToCsv,
  exportQuotesToTsv,
} from '@/features/quotes/quote-export';

export interface QuoteWorkspaceViewProps {
  projects: ProjectSummary[];
  activeProjectId: string | null;
  onSelectProjectId?: (projectId: string) => void;
  quotes: QuoteRecord[];
  recordings: Recording[];
  drafts: Record<string, DialogSegment[]>;
  speakerNamesByRecording: Record<string, Record<string, string>>;
  audioSources: Record<string, string>;
  onJumpToSource: (target: {
    recordingId: string;
    projectId: string;
    seconds: number;
    segmentId: number | null;
    autoplay?: boolean;
  }) => void;
  onUpdateQuote: (quoteId: string, patch: Partial<QuoteRecord>) => Promise<void> | void;
  onDeleteQuote: (quoteId: string) => Promise<void> | void;
  onOpenStudioRecording?: (projectId?: string) => void;
  onCreateProjectClick?: () => void;
}

function formatQuoteRange(startSeconds: number, endSeconds?: number): string {
  if (typeof endSeconds === 'number' && Number.isFinite(endSeconds) && endSeconds > startSeconds) {
    return `${formatSeconds(startSeconds)} - ${formatSeconds(endSeconds)}`;
  }
  return formatSeconds(startSeconds);
}

function precisionLabel(precision: QuoteTimestampPrecision): string {
  if (precision === 'word') return t('Stempel kata');
  if (precision === 'approximate') return t('Perkiraan waktu');
  return t('Waktu segmen');
}

function statusBadgeLabel(status: QuoteReconciliation['status']): string | null {
  if (status === 'stale') return t('Sumber berubah');
  if (status === 'split_or_merged') return t('Segmen berubah');
  if (status === 'source_unavailable') return t('Sumber tidak tersedia');
  return null;
}

function QuoteClipPlayer({
  audioSrc,
  startSeconds,
  endSeconds,
}: {
  audioSrc: string;
  startSeconds: number;
  endSeconds?: number;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const clipStart = Math.max(0, startSeconds);
  const hasBoundedEnd = typeof endSeconds === 'number' && Number.isFinite(endSeconds) && endSeconds > clipStart;
  const clipEnd = hasBoundedEnd ? endSeconds! : clipStart + 30;
  const [position, setPosition] = useState(clipStart);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setPosition(clipStart);
    setPlaying(false);
    if (audioRef.current) {
      audioRef.current.pause();
      try {
        audioRef.current.currentTime = clipStart;
      } catch {
        // Metadata may not be loaded yet.
      }
    }
  }, [audioSrc, clipStart]);

  const toggleClip = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      return;
    }
    if (el.currentTime < clipStart || el.currentTime >= clipEnd) {
      el.currentTime = clipStart;
      setPosition(clipStart);
    }
    try {
      await el.play();
    } catch {
      setPlaying(false);
    }
  };

  return (
    <div className="mt-2.5 flex items-center gap-2.5 rounded-lg border border-[var(--border)] bg-[#F8FAFC] px-3 py-2">
      <button
        type="button"
        onClick={() => { void toggleClip(); }}
        aria-label={playing ? t('Jeda cuplikan') : t('Putar cuplikan')}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-[#172F49] text-white hover:bg-[#102236] focus-visible:outline-2 focus-visible:outline-[#172F49]"
      >
        {playing ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />}
      </button>
      <span className="w-10 text-right text-[11px] font-medium tabular-nums text-[#526171]">
        {formatSeconds(position)}
      </span>
      <input
        type="range"
        min={clipStart}
        max={Math.max(clipStart + 1, clipEnd)}
        step={0.5}
        value={Math.min(Math.max(clipStart, position), Math.max(clipStart + 1, clipEnd))}
        aria-label={t('Posisi cuplikan audio')}
        onChange={e => {
          const next = Number(e.target.value);
          setPosition(next);
          if (audioRef.current) {
            try {
              audioRef.current.currentTime = next;
            } catch {
              // Ignore seek before metadata.
            }
          }
        }}
        className="min-w-0 flex-1 accent-[#172F49]"
      />
      <span className="w-10 text-[11px] font-medium tabular-nums text-[#526171]">
        {formatSeconds(clipEnd)}
      </span>
      <audio
        ref={audioRef}
        src={audioSrc}
        preload="metadata"
        onTimeUpdate={e => {
          const current = e.currentTarget.currentTime;
          setPosition(current);
          if (hasBoundedEnd && current >= clipEnd) {
            e.currentTarget.pause();
            setPlaying(false);
          }
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
    </div>
  );
}

export function QuoteWorkspaceView({
  projects,
  activeProjectId,
  onSelectProjectId,
  quotes,
  recordings,
  drafts,
  speakerNamesByRecording,
  audioSources,
  onJumpToSource,
  onUpdateQuote,
  onDeleteQuote,
  onOpenStudioRecording,
  onCreateProjectClick,
}: QuoteWorkspaceViewProps) {
  const [internalProjectId, setInternalProjectId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [recordingFilter, setRecordingFilter] = useState<string>('all');
  const [speakerFilter, setSpeakerFilter] = useState<string>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [selectedQuoteId, setSelectedQuoteId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [tagDraftInput, setTagDraftInput] = useState('');
  const [tagsDraft, setTagsDraft] = useState<string[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string>('');

  const resolvedProjectId = useMemo(() => {
    const validProjectIds = new Set(projects.map(p => p.id));
    if (activeProjectId && activeProjectId !== 'demo' && validProjectIds.has(activeProjectId)) {
      return activeProjectId;
    }
    if (internalProjectId && validProjectIds.has(internalProjectId)) {
      return internalProjectId;
    }
    if (projects.length > 0) return projects[0].id;
    return quotes[0]?.projectId ?? null;
  }, [activeProjectId, internalProjectId, projects, quotes]);

  const resolvedProjectTitle = useMemo(() => {
    if (!resolvedProjectId) return t('Project');
    return projects.find(p => p.id === resolvedProjectId)?.title ?? t('Rekaman saya');
  }, [projects, resolvedProjectId]);

  const handleChangeProject = (nextId: string) => {
    setInternalProjectId(nextId);
    setRecordingFilter('all');
    setSpeakerFilter('all');
    setTagFilter('all');
    setSearchQuery('');
    setCheckedIds([]);
    setSelectedQuoteId(null);
    setEditingNote(false);
    setConfirmDeleteId(null);
    onSelectProjectId?.(nextId);
  };

  const projectQuotes = useMemo(
    () => (resolvedProjectId ? quotes.filter(q => q.projectId === resolvedProjectId) : []),
    [quotes, resolvedProjectId]
  );

  const reconciliationsById = useMemo(() => {
    const map: Record<string, QuoteReconciliation> = {};
    const ctx = { recordings, drafts, speakerNamesByRecording, audioSources };
    for (const q of projectQuotes) {
      map[q.id] = evaluateQuoteSourceStatus(q, ctx);
    }
    return map;
  }, [projectQuotes, recordings, drafts, speakerNamesByRecording, audioSources]);

  const filterOptions = useMemo(
    () =>
      resolvedProjectId
        ? getQuoteFilterOptions(quotes, resolvedProjectId, recordings, reconciliationsById)
        : { recordings: [], speakers: [], tags: [] },
    [quotes, resolvedProjectId, recordings, reconciliationsById]
  );

  const filteredQuotes = useMemo(
    () =>
      resolvedProjectId
        ? filterProjectQuotes(
            quotes,
            resolvedProjectId,
            {
              query: searchQuery,
              recordingId: recordingFilter,
              speaker: speakerFilter,
              tag: tagFilter,
            },
            reconciliationsById
          )
        : [],
    [quotes, resolvedProjectId, searchQuery, recordingFilter, speakerFilter, tagFilter, reconciliationsById]
  );

  const groupedQuotes = useMemo(
    () => groupQuotesByRecording(filteredQuotes, reconciliationsById),
    [filteredQuotes, reconciliationsById]
  );

  const hasActiveFilter = Boolean(
    searchQuery.trim() || recordingFilter !== 'all' || speakerFilter !== 'all' || tagFilter !== 'all'
  );

  const clearFilters = () => {
    setSearchQuery('');
    setRecordingFilter('all');
    setSpeakerFilter('all');
    setTagFilter('all');
  };

  const activeQuote = useMemo(() => {
    if (selectedQuoteId) {
      const found = filteredQuotes.find(q => q.id === selectedQuoteId);
      if (found) return found;
    }
    return filteredQuotes[0] ?? null;
  }, [filteredQuotes, selectedQuoteId]);

  const activeReconciliation = activeQuote ? reconciliationsById[activeQuote.id] : null;

  useEffect(() => {
    setEditingNote(false);
    setConfirmDeleteId(null);
    if (activeQuote) {
      setNoteDraft(activeQuote.annotation);
      setTagsDraft(activeQuote.tags);
      setTagDraftInput('');
    }
  }, [activeQuote?.id]);

  const validCheckedIds = checkedIds.filter(id => filteredQuotes.some(q => q.id === id));
  const exportTargets =
    validCheckedIds.length > 0
      ? filteredQuotes.filter(q => validCheckedIds.includes(q.id))
      : filteredQuotes;

  const handleExport = (format: 'csv' | 'tsv') => {
    if (exportTargets.length === 0) return;
    const content =
      format === 'csv'
        ? exportQuotesToCsv(exportTargets, {
            projectTitle: resolvedProjectTitle,
            reconciliations: reconciliationsById,
          })
        : exportQuotesToTsv(exportTargets, {
            projectTitle: resolvedProjectTitle,
            reconciliations: reconciliationsById,
          });
    downloadQuotesFile(content, format, resolvedProjectTitle);
    setExportNotice(
      t('{count} kutipan diekspor sebagai {format}.', {
        count: exportTargets.length,
        format: format.toUpperCase(),
      })
    );
  };

  const toggleChecked = (id: string) => {
    setCheckedIds(prev => (prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]));
  };

  const toggleAllVisible = () => {
    if (validCheckedIds.length === filteredQuotes.length) {
      setCheckedIds([]);
    } else {
      setCheckedIds(filteredQuotes.map(q => q.id));
    }
  };

  const addDraftTag = (raw: string) => {
    const cleaned = raw.trim().replace(/\s+/g, ' ');
    if (!cleaned) return;
    setTagsDraft(prev =>
      prev.some(item => item.toLocaleLowerCase('id') === cleaned.toLocaleLowerCase('id'))
        ? prev
        : [...prev, cleaned]
    );
    setTagDraftInput('');
  };

  const saveNoteAndTags = async () => {
    if (!activeQuote) return;
    const pendingTag = tagDraftInput.trim().replace(/\s+/g, ' ');
    const nextTags =
      pendingTag && !tagsDraft.some(item => item.toLocaleLowerCase('id') === pendingTag.toLocaleLowerCase('id'))
        ? [...tagsDraft, pendingTag]
        : tagsDraft;
    await onUpdateQuote(activeQuote.id, {
      annotation: noteDraft.trim(),
      tags: nextTags,
    });
    setEditingNote(false);
    setTagDraftInput('');
  };

  const showNoProjectEmpty = projects.length === 0 && quotes.length === 0;

  return (
    <section className="quote-workspace space-y-6" aria-label={t('Kutipan tersimpan')}>
      <header className="flex flex-col gap-3 border-b border-[var(--border)] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1
            className="text-2xl font-normal leading-tight tracking-tight text-[#152B41] sm:text-3xl lg:text-[34px]"
            style={{ fontFamily: 'var(--lp-serif)' }}
          >
            {t('Kutipan tersimpan')}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[#526171] sm:text-base">
            {t('Temukan kembali bukti dari seluruh rekaman dalam project ini.')}
          </p>
        </div>
        {projects.length > 1 && resolvedProjectId && (
          <label className="flex items-center gap-2 text-xs font-medium text-[#526171] shrink-0">
            <span>{t('Project')}</span>
            <select
              value={resolvedProjectId}
              onChange={e => handleChangeProject(e.target.value)}
              aria-label={t('Pilih project untuk kutipan')}
              className="min-h-[44px] rounded-lg border border-[var(--border)] bg-white px-3 text-sm font-medium text-[#152B41] focus-visible:outline-2 focus-visible:outline-[#172F49]"
            >
              {projects.map(p => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>

      {showNoProjectEmpty ? (
        <div className="mx-auto flex max-w-lg flex-col items-center rounded-2xl border border-[var(--border)] bg-white p-8 text-center sm:p-10">
          <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-[#E8F1F8] text-[#172F49]">
            <Quote className="size-7" aria-hidden="true" />
          </div>
          <h2 className="text-lg font-semibold text-[#152B41]">
            {t('Belum ada project untuk menyimpan kutipan.')}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#526171]">
            {t('Buat project terlebih dahulu, lalu buka rekaman di Studio untuk memilih segmen atau kalimat penting sebagai kutipan.')}
          </p>
          {onCreateProjectClick && (
            <Button
              type="button"
              onClick={onCreateProjectClick}
              className="mt-5 min-h-[44px] bg-[#172F49] text-white hover:bg-[#102236]"
            >
              <Plus className="size-4" aria-hidden="true" />
              {t('Buat project')}
            </Button>
          )}
        </div>
      ) : projectQuotes.length === 0 ? (
        <div className="mx-auto flex max-w-lg flex-col items-center rounded-2xl border border-[var(--border)] bg-white p-8 text-center sm:p-10">
          <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-[#E8F1F8] text-[#172F49]">
            <Quote className="size-7" aria-hidden="true" />
          </div>
          <h2 className="text-lg font-semibold text-[#152B41]">
            {t('Belum ada kutipan tersimpan di project ini.')}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#526171]">
            {t('Buka rekaman di Studio, pilih segmen atau blok teks yang ingin disimpan, lalu klik Simpan kutipan. Catatan dan tagmu akan terkumpul rapi di sini.')}
          </p>
          {onOpenStudioRecording && (
            <Button
              type="button"
              onClick={() => onOpenStudioRecording(resolvedProjectId ?? undefined)}
              className="mt-5 min-h-[44px] bg-[#172F49] text-white hover:bg-[#102236]"
            >
              {t('Buka rekaman di Studio')}
            </Button>
          )}
        </div>
      ) : (
        <>
          {/* Search & Export Row */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-xl">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#526171]"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder={t('Cari kutipan, pembicara, atau tag')}
                aria-label={t('Cari kutipan, pembicara, atau tag')}
                className="min-h-[44px] bg-white pl-9"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                onClick={() => handleExport('tsv')}
                disabled={exportTargets.length === 0}
                className="min-h-[44px] bg-white"
              >
                <Download className="size-4" aria-hidden="true" />
                <span>{t('Ekspor TSV')}</span>
              </Button>
              <Button
                type="button"
                onClick={() => handleExport('csv')}
                disabled={exportTargets.length === 0}
                className="min-h-[44px] bg-[#172F49] text-white hover:bg-[#102236]"
              >
                <Download className="size-4" aria-hidden="true" />
                <span>{t('Ekspor CSV')}</span>
              </Button>
            </div>
          </div>

          {exportNotice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900" role="status">
              {exportNotice}
            </div>
          )}

          {/* Minimal Filter Row */}
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-2 text-[#526171]">
              <span className="font-medium">{t('Rekaman')}</span>
              <select
                value={recordingFilter}
                onChange={e => setRecordingFilter(e.target.value)}
                className="min-h-[40px] rounded-lg border border-[var(--border)] bg-white px-2.5 text-xs font-medium text-[#152B41]"
              >
                <option value="all">{t('Semua rekaman')}</option>
                {filterOptions.recordings.map(rec => (
                  <option key={rec.id} value={rec.id}>
                    {rec.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-2 text-[#526171]">
              <span className="font-medium">{t('Pembicara')}</span>
              <select
                value={speakerFilter}
                onChange={e => setSpeakerFilter(e.target.value)}
                className="min-h-[40px] rounded-lg border border-[var(--border)] bg-white px-2.5 text-xs font-medium text-[#152B41]"
              >
                <option value="all">{t('Semua pembicara')}</option>
                {filterOptions.speakers.map(speaker => (
                  <option key={speaker} value={speaker}>
                    {speaker}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-2 text-[#526171]">
              <span className="font-medium">{t('Tag')}</span>
              <select
                value={tagFilter}
                onChange={e => setTagFilter(e.target.value)}
                className="min-h-[40px] rounded-lg border border-[var(--border)] bg-white px-2.5 text-xs font-medium text-[#152B41]"
              >
                <option value="all">{t('Semua tag')}</option>
                {filterOptions.tags.map(tag => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            </label>
            {hasActiveFilter && (
              <Button type="button" variant="ghost" size="sm" onClick={clearFilters} className="min-h-[40px] text-[#172F49]">
                <RotateCcw className="size-3.5" aria-hidden="true" />
                {t('Hapus filter')}
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#526171]">
            <span className="tabular-nums font-medium">
              {t('{count} kutipan', { count: filteredQuotes.length })}
              {validCheckedIds.length > 0 && ` (${t('{count} dipilih', { count: validCheckedIds.length })})`}
            </span>
            {filteredQuotes.length > 0 && (
              <button
                type="button"
                onClick={toggleAllVisible}
                className="min-h-[36px] font-medium text-[#172F49] hover:underline"
              >
                {validCheckedIds.length === filteredQuotes.length ? t('Batal pilih') : t('Pilih semua')}
              </button>
            )}
          </div>

          {filteredQuotes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border)] bg-white p-8 text-center">
              <Search className="mx-auto size-6 text-[#526171]" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-[#152B41]">
                {t('Tidak ada kutipan yang cocok dengan filter ini.')}
              </p>
              <Button type="button" variant="outline" onClick={clearFilters} className="mt-4 min-h-[44px]">
                <RotateCcw className="size-4" aria-hidden="true" />
                {t('Hapus filter')}
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
              {/* Left Column: Chronological Grouped Quote Rows */}
              <div className="space-y-6">
                {groupedQuotes.map(group => (
                  <div key={group.recordingId} className="space-y-1">
                    <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#526171] pb-1 border-b border-[var(--border)]">
                      <Mic className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{group.recordingTitle}</span>
                    </h2>
                    <ul className="divide-y divide-[var(--border)]">
                      {group.quotes.map(quote => {
                        const info = reconciliationsById[quote.id];
                        const isSelected = activeQuote?.id === quote.id;
                        const isChecked = validCheckedIds.includes(quote.id);
                        const rangeText = formatQuoteRange(quote.startSeconds, quote.endSeconds);
                        const badge = info ? statusBadgeLabel(info.status) : null;

                        return (
                          <li
                            key={quote.id}
                            className={`rounded-lg transition-colors ${
                              isSelected ? 'bg-[#E8F1F8]/80' : 'hover:bg-white'
                            }`}
                          >
                            <div className="flex items-start gap-3 px-3 py-4">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleChecked(quote.id)}
                                aria-label={t('Pilih kutipan untuk ekspor')}
                                className="mt-1 size-4 shrink-0 accent-[#172F49]"
                              />
                              <div className="min-w-0 flex-1 space-y-2">
                                <button
                                  type="button"
                                  onClick={() => setSelectedQuoteId(quote.id)}
                                  className="w-full text-left focus-visible:outline-2 focus-visible:outline-[#172F49] rounded"
                                >
                                  <p className="text-[15px] font-semibold leading-snug text-[#152B41]">
                                    {`\u201C${quote.quoteText}\u201D`}
                                  </p>
                                </button>
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#526171]">
                                  <span className="inline-flex items-center gap-1">
                                    <Mic className="size-3.5 shrink-0" aria-hidden="true" />
                                    <span>{info?.resolvedRecordingTitle ?? quote.recordingTitleSnapshot}</span>
                                  </span>
                                  <span aria-hidden="true">|</span>
                                  <span>{info?.resolvedSpeakerAlias ?? quote.speakerAliasSnapshot}</span>
                                  <span aria-hidden="true">|</span>
                                  {info?.canJumpToSource ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onJumpToSource({
                                          recordingId: quote.recordingId,
                                          projectId: quote.projectId,
                                          seconds: info.anchorSeconds,
                                          segmentId: info.anchorSegmentId,
                                        })
                                      }
                                      className="font-medium tabular-nums text-[#172F49] underline underline-offset-2 hover:text-[#102236]"
                                    >
                                      {rangeText}
                                    </button>
                                  ) : (
                                    <span className="text-stone-500">{t('Sumber tidak tersedia')}</span>
                                  )}
                                  {badge && info?.status !== 'source_unavailable' && (
                                    <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-900">
                                      <AlertTriangle className="size-3" aria-hidden="true" />
                                      <span>{badge}</span>
                                    </span>
                                  )}
                                </div>
                                {quote.tags.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {quote.tags.map(tag => (
                                      <span
                                        key={tag}
                                        className="rounded-md bg-[#E8EEF4] px-2 py-0.5 text-[11px] font-medium text-[#172F49]"
                                      >
                                        {tag}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>

              {/* Right Column: Selected Quote Inspector Panel */}
              {activeQuote && activeReconciliation && (
                <aside
                  aria-label={t('Detail kutipan terpilih')}
                  className="h-fit space-y-5 rounded-xl border border-[var(--border)] bg-white p-5 lg:sticky lg:top-20"
                >
                  <div className="space-y-2 border-b border-[var(--border)] pb-4">
                    <h2 className="text-sm font-semibold text-[#152B41]">{t('Sumber kutipan')}</h2>
                    <div className="space-y-1.5 text-xs text-[#526171]">
                      <div className="flex items-start gap-2">
                        <Mic className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                        <span className="font-medium text-[#152B41]">{activeReconciliation.resolvedRecordingTitle}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <UserRound className="size-3.5 shrink-0" aria-hidden="true" />
                        <span>{activeReconciliation.resolvedSpeakerAlias}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Clock className="size-3.5 shrink-0" aria-hidden="true" />
                        <span className="tabular-nums">
                          {formatQuoteRange(activeQuote.startSeconds, activeQuote.endSeconds)}
                        </span>
                        <span className="rounded border border-[var(--border)] bg-[#F8FAFC] px-1.5 py-0.5 text-[10px] font-medium text-[#526171]">
                          {precisionLabel(activeQuote.timestampPrecision)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <h3 className="text-sm font-semibold text-[#152B41]">{t('Kutipan verbatim')}</h3>
                    <blockquote className="rounded-r-lg border-l-[3px] border-[#172F49] bg-[#F8FAFC] px-3.5 py-3 text-sm leading-relaxed text-[#152B41]">
                      {`\u201C${activeQuote.quoteText}\u201D`}
                    </blockquote>

                    {(activeReconciliation.status === 'stale' ||
                      activeReconciliation.status === 'split_or_merged') && (
                      <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950" role="note">
                        <p className="font-semibold flex items-center gap-1.5">
                          <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            {activeReconciliation.status === 'split_or_merged'
                              ? t('Segmen sumber telah dibagi, digabung, atau dihapus.')
                              : t('Teks transkrip sumber telah diubah setelah kutipan disimpan.')}
                          </span>
                        </p>
                        {activeReconciliation.latestSegmentText && (
                          <div className="space-y-1">
                            <span className="block text-[11px] font-medium text-amber-900">
                              {t('Teks sumber saat ini:')}
                            </span>
                            <p className="rounded border border-amber-200 bg-white px-2.5 py-2 text-[#152B41] leading-relaxed">
                              {activeReconciliation.latestSegmentText}
                            </p>
                          </div>
                        )}
                        <div className="flex flex-wrap gap-2 pt-1">
                          {activeReconciliation.latestSegmentText && (
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => {
                                const patch = reconcileQuoteWithSource(
                                  activeQuote,
                                  activeReconciliation,
                                  'update_text'
                                );
                                void onUpdateQuote(activeQuote.id, patch);
                              }}
                              className="min-h-[38px] bg-[#172F49] text-white hover:bg-[#102236]"
                            >
                              {t('Perbarui dari sumber')}
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const patch = reconcileQuoteWithSource(
                                activeQuote,
                                activeReconciliation,
                                'keep_verbatim'
                              );
                              void onUpdateQuote(activeQuote.id, patch);
                            }}
                            className="min-h-[38px] bg-white border-amber-300"
                          >
                            {t('Pertahankan kutipan asli')}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2 border-t border-[var(--border)] pt-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#152B41]">{t('Catatan saya')}</h3>
                      {!editingNote && (
                        <button
                          type="button"
                          onClick={() => setEditingNote(true)}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded px-2 text-xs font-medium text-[#172F49] hover:bg-[#EFF4F9]"
                        >
                          <Pencil className="size-3.5" aria-hidden="true" />
                          <span>{t('Edit catatan & tag')}</span>
                        </button>
                      )}
                    </div>

                    {editingNote ? (
                      <div className="space-y-2.5">
                        <textarea
                          rows={3}
                          value={noteDraft}
                          onChange={e => setNoteDraft(e.target.value)}
                          aria-label={t('Catatan saya')}
                          placeholder={t('Tulis catatan pribadimu…')}
                          className="w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2 text-sm text-[#152B41] focus-visible:outline-2 focus-visible:outline-[#172F49]"
                        />
                        <div className="flex items-center gap-2">
                          <Input
                            type="text"
                            value={tagDraftInput}
                            onChange={e => setTagDraftInput(e.target.value)}
                            onKeyDown={e => {
                              if (e.key === 'Enter' || e.key === ',') {
                                e.preventDefault();
                                addDraftTag(tagDraftInput);
                              }
                            }}
                            placeholder={t('Tambah tag…')}
                            aria-label={t('Tambah tag')}
                            className="min-h-[40px] text-xs"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => addDraftTag(tagDraftInput)}
                            disabled={!tagDraftInput.trim()}
                            className="min-h-[40px]"
                          >
                            {t('Tambah')}
                          </Button>
                        </div>
                        {tagsDraft.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {tagsDraft.map(tag => (
                              <span
                                key={tag}
                                className="inline-flex items-center gap-1 rounded-md bg-[#E8EEF4] px-2 py-0.5 text-[11px] font-medium text-[#172F49]"
                              >
                                <span>{tag}</span>
                                <button
                                  type="button"
                                  onClick={() => setTagsDraft(prev => prev.filter(item => item !== tag))}
                                  aria-label={t('Hapus tag {tag}', { tag })}
                                >
                                  <X className="size-3" aria-hidden="true" />
                                </button>
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => { void saveNoteAndTags(); }}
                            className="min-h-[40px] bg-[#172F49] text-white"
                          >
                            {t('Simpan')}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setEditingNote(false);
                              setNoteDraft(activeQuote.annotation);
                              setTagsDraft(activeQuote.tags);
                              setTagDraftInput('');
                            }}
                            className="min-h-[40px]"
                          >
                            {t('Batal')}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <p className="text-sm leading-relaxed text-[#526171]">
                          {activeQuote.annotation || t('Belum ada catatan.')}
                        </p>
                        {activeQuote.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {activeQuote.tags.map(tag => (
                              <span
                                key={tag}
                                className="rounded-md bg-[#E8EEF4] px-2 py-0.5 text-[11px] font-medium text-[#172F49]"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2 border-t border-[var(--border)] pt-4">
                    <h3 className="text-sm font-semibold text-[#152B41]">{t('Akses sumber')}</h3>
                    {activeReconciliation.canJumpToSource ? (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() =>
                            onJumpToSource({
                              recordingId: activeQuote.recordingId,
                              projectId: activeQuote.projectId,
                              seconds: activeReconciliation.anchorSeconds,
                              segmentId: activeReconciliation.anchorSegmentId,
                              autoplay: activeReconciliation.hasAudioPlayback,
                            })
                          }
                          className="min-h-[44px] w-full justify-start gap-2 border-[#C8D8E8] bg-white text-[#172F49] hover:bg-[#EFF4F9]"
                        >
                          <ExternalLink className="size-4 shrink-0" aria-hidden="true" />
                          <span>{t('Buka pada {time}', { time: formatSeconds(activeReconciliation.anchorSeconds) })}</span>
                        </Button>
                        {activeReconciliation.hasAudioPlayback && audioSources[activeQuote.recordingId] ? (
                          <QuoteClipPlayer
                            audioSrc={audioSources[activeQuote.recordingId]}
                            startSeconds={activeReconciliation.anchorSeconds}
                            endSeconds={activeReconciliation.anchorEndSeconds}
                          />
                        ) : (
                          <p className="text-xs text-[#526171]">
                            {t('Audio lokal tidak tersedia di sesi ini.')}
                          </p>
                        )}
                      </>
                    ) : (
                      <div className="rounded-lg border border-stone-200 bg-stone-50 p-3 text-xs text-stone-700" role="note">
                        <p className="font-semibold text-stone-900">{t('Sumber tidak tersedia')}</p>
                        <p className="mt-1 leading-relaxed">
                          {t('Rekaman sumber telah dihapus, kedaluwarsa, atau belum dibuka kembali di perangkat ini.')}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="border-t border-[var(--border)] pt-4">
                    {confirmDeleteId === activeQuote.id ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-900">
                        <span>{t('Hapus kutipan ini secara permanen?')}</span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              void onDeleteQuote(activeQuote.id);
                            }}
                            className="min-h-[36px] bg-rose-700 text-white hover:bg-rose-800"
                          >
                            {t('Ya, hapus')}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[36px]"
                          >
                            {t('Batal')}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => setConfirmDeleteId(activeQuote.id)}
                        className="min-h-[44px] w-full justify-start gap-2 text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                        <span>{t('Hapus kutipan')}</span>
                      </Button>
                    )}
                  </div>
                </aside>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
