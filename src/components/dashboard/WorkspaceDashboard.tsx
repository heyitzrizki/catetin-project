import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  AudioLines,
  ChevronRight,
  Ellipsis,
  FileAudio,
  Folder,
  FolderPlus,
  Menu,
  Mic,
  Pencil,
  Plus,
  Search,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { t, useLanguage } from '@/lib/i18n';
import { StorageSection } from './StorageSection';
import { WorkspaceSidebar, type WorkspaceSectionId } from './WorkspaceSidebar';
import { WorkspaceLibrary } from './WorkspaceLibrary';
import {
  getStorageEstimate,
  getStoragePersistence,
  type StorageEstimateInfo,
  type StoragePersistenceStatus,
} from '@/features/workspace/storage-adapter';
import type {
  FolderRecord,
  ProjectSummary,
  RecentRecording,
  SearchMatch,
  WorkspaceStats,
} from '@/features/workspace/workspace-store';
import { searchLocalWorkspace } from '@/features/workspace/workspace-store';
import { isTranscriptPreviewLocked, type DialogSegment, type Recording } from '@/lib/transcript';
import { RecordingRecoveryPanel } from '../recording/RecordingRecoveryPanel';
import type { RecordingSession } from '@/features/recording/recording-types';
import { QuoteWorkspaceView } from '../quotes/QuoteWorkspaceView';
import type { QuoteRecord } from '@/features/quotes/quote-types';

export interface WorkspaceDashboardProps {
  projects: ProjectSummary[];
  folders: FolderRecord[];
  allRecordings: Recording[];
  recentRecordings: RecentRecording[];
  stats: WorkspaceStats;
  allWorkspaceTags: string[];
  loading?: boolean;
  onOpenProject: (projectId: string) => void;
  onOpenRecording: (recordingId: string, projectId?: string) => void;
  onCreateProjectClick: () => void;
  onOpenRecordingClick: (projectId?: string, folderId?: string | null) => void;
  onTryDemo: () => void;
  onCreateFolderClick: (projectId?: string) => void;
  onRenameFolderClick: (folder: FolderRecord) => void;
  onDeleteFolderClick: (folderId: string) => void;
  onManageTagsClick: (recording: Recording) => void;
  onRenameTagClick?: (oldTag: string, newTag: string) => void;
  onDeleteTagClick?: (tag: string) => void;
  onMoveFolderClick: (recording: Recording) => void;
  onExportClick?: (scope: 'project' | 'workspace', projectId?: string) => void;
  onImportClick?: () => void;
  onOpenAccount?: () => void;
  onStartRecordingClick?: () => void;
  recoverableSessions?: RecordingSession[];
  onRecoverSession?: (session: RecordingSession) => void;
  onDiscardSession?: (session: RecordingSession) => void;
  isRecoveringSession?: boolean;
  // P2 Evidence & Quote Workspace props (optional)
  quotes?: QuoteRecord[];
  drafts?: Record<string, DialogSegment[]>;
  speakerNamesByRecording?: Record<string, Record<string, string>>;
  audioSources?: Record<string, string>;
  activeProjectId?: string | null;
  onSelectProjectId?: (projectId: string) => void;
  onJumpToQuoteSource?: (target: {
    recordingId: string;
    projectId: string;
    seconds: number;
    segmentId: number | null;
    autoplay?: boolean;
  }) => void;
  onUpdateQuote?: (quoteId: string, patch: Partial<QuoteRecord>) => Promise<void> | void;
  onDeleteQuote?: (quoteId: string) => Promise<void> | void;
}

function formatDurationHuman(seconds: number, lang: 'id' | 'en'): string {
  const total = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return lang === 'id' ? `${h}j ${m}m` : `${h}h ${m}m`;
  }
  if (m > 0) {
    return lang === 'id' ? `${m}m ${s}s` : `${m}m ${s}s`;
  }
  return `${s}s`;
}

function formatItemDate(timestamp: number, lang: 'id' | 'en'): string {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  return d.toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const getSectionFromHash = (): WorkspaceSectionId => {
  if (typeof window === 'undefined') return 'workspace';
  const h = window.location.hash;
  if (h === '#studio/projects') return 'projects';
  if (h === '#studio/recordings') return 'recordings';
  if (h === '#studio/quotes') return 'quotes';
  if (h === '#studio/folders-tags') return 'folders-tags';
  if (h === '#studio/storage') return 'storage';
  return 'workspace';
};

export function WorkspaceDashboard({
  projects,
  folders,
  allRecordings,
  recentRecordings,
  stats: _stats,
  allWorkspaceTags,
  loading = false,
  onOpenProject,
  onOpenRecording,
  onCreateProjectClick,
  onOpenRecordingClick,
  onTryDemo,
  onCreateFolderClick,
  onRenameFolderClick,
  onDeleteFolderClick,
  onManageTagsClick,
  onRenameTagClick,
  onDeleteTagClick,
  onMoveFolderClick,
  onExportClick,
  onImportClick,
  onOpenAccount,
  onStartRecordingClick,
  recoverableSessions = [],
  onRecoverSession,
  onDiscardSession,
  isRecoveringSession = false,
  quotes = [],
  drafts = {},
  speakerNamesByRecording = {},
  audioSources = {},
  activeProjectId = null,
  onSelectProjectId,
  onJumpToQuoteSource,
  onUpdateQuote,
  onDeleteQuote,
}: WorkspaceDashboardProps) {
  const language = useLanguage() as 'id' | 'en';
  const hasProjects = projects.length > 0;
  const hasRecordings = allRecordings.length > 0;
  const isWorkspaceCompletelyEmpty = !hasProjects && !hasRecordings;

  // Sidebar & Shell Navigation State: lightweight hash sync
  const [activeSection, setActiveSection] = useState<WorkspaceSectionId>(getSectionFromHash);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  // Sync hash changes (browser Back / Forward / direct link)
  useEffect(() => {
    const syncHash = () => {
      setActiveSection(getSectionFromHash());
    };
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, []);

  const handleSelectSidebarSection = (section: WorkspaceSectionId) => {
    setActiveSection(section);
    if (typeof window !== 'undefined') {
      const targetHash = section === 'workspace' ? '#studio' : `#studio/${section}`;
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    }
  };

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);
  const [, setIsSearching] = useState(false);

  // Filter state for Recordings view
  const [selectedProjectId, setSelectedProjectId] = useState<string | 'all'>('all');
  const [selectedFolderId, setSelectedFolderId] = useState<string | 'all' | 'none'>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<'recent' | 'title' | 'duration'>('recent');

  // Filter state for Projects view
  const [projectSearchQuery, setProjectSearchQuery] = useState('');

  // Row menu state
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  // Storage Summary State for Sidebar
  const [storageEstimate, setStorageEstimate] = useState<StorageEstimateInfo>({
    supported: false,
    usageBytes: null,
    quotaBytes: null,
    usagePercent: null,
    usageFormatted: '-',
    quotaFormatted: '-',
  });
  const [persistenceStatus, setPersistenceStatus] = useState<StoragePersistenceStatus>('unsupported');

  useEffect(() => {
    let cancelled = false;
    Promise.all([getStorageEstimate(), getStoragePersistence()])
      .then(([est, pers]) => {
        if (!cancelled) {
          setStorageEstimate(est);
          setPersistenceStatus(pers);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounce global search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Global search execution
  useEffect(() => {
    let cancelled = false;
    if (!debouncedQuery) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }
    setIsSearching(true);
    searchLocalWorkspace(debouncedQuery)
      .then(results => {
        if (!cancelled) {
          setSearchResults(results);
          setIsSearching(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSearchResults([]);
          setIsSearching(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery]);

  // Derive latest recording for View 1 'Lanjutkan pekerjaan'
  const latestRecording: RecentRecording | null = useMemo(() => {
    if (recentRecordings.length > 0) {
      return recentRecordings[0];
    }
    if (allRecordings.length > 0) {
      const sorted = [...allRecordings].sort(
        (a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0)
      );
      const top = sorted[0];
      const proj = projects.find(p => p.id === top.projectId);
      return {
        id: top.id,
        title: top.title,
        projectId: top.projectId ?? '',
        projectTitle: proj?.title ?? t('Rekaman saya'),
        category: top.category,
        filename: top.filename,
        durationSec: top.durationSec,
        updatedAt: top.updatedAt ?? top.createdAt ?? 0,
      };
    }
    return null;
  }, [recentRecordings, allRecordings, projects]);

  const latestFullRecording = useMemo(() => {
    if (!latestRecording) return null;
    return allRecordings.find(r => r.id === latestRecording.id) ?? null;
  }, [latestRecording, allRecordings]);

  const hasTranscriptSegments = (latestFullRecording?.segments?.length ?? 0) > 0;

  // Derive up to 3 combined items for View 1 'Terbaru di workspace'
  const recentCombinedItems = useMemo(() => {
    type CombinedItem =
      | {
          type: 'recording';
          id: string;
          title: string;
          projectId?: string;
          durationSec: number;
          timestamp: number;
        }
      | {
          type: 'project';
          id: string;
          title: string;
          recordingCount: number;
          timestamp: number;
        };

    const items: CombinedItem[] = [];

    for (const rec of allRecordings) {
      items.push({
        type: 'recording',
        id: rec.id,
        title: rec.title,
        projectId: rec.projectId,
        durationSec: rec.durationSec,
        timestamp: rec.updatedAt ?? rec.createdAt ?? 0,
      });
    }

    for (const proj of projects) {
      items.push({
        type: 'project',
        id: proj.id,
        title: proj.title,
        recordingCount: proj.recordingCount,
        timestamp: proj.updatedAt || proj.createdAt || 0,
      });
    }

    items.sort((a, b) => b.timestamp - a.timestamp);
    return items.slice(0, 3);
  }, [allRecordings, projects]);

  // Filtered and sorted recordings for View 3
  const filteredRecordings = useMemo(() => {
    const base = allRecordings.filter(rec => {
      if (selectedProjectId !== 'all' && rec.projectId !== selectedProjectId) return false;
      if (selectedFolderId === 'none' && rec.folderId !== null && rec.folderId !== undefined) return false;
      if (selectedFolderId !== 'all' && selectedFolderId !== 'none' && rec.folderId !== selectedFolderId) return false;
      if (selectedTag && !(rec.tags ?? []).some(t => t.toLowerCase() === selectedTag.toLowerCase())) return false;
      return true;
    });

    return [...base].sort((a, b) => {
      if (sortBy === 'title') {
        return a.title.localeCompare(b.title);
      }
      if (sortBy === 'duration') {
        return (b.durationSec || 0) - (a.durationSec || 0);
      }
      return (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0);
    });
  }, [allRecordings, selectedProjectId, selectedFolderId, selectedTag, sortBy]);

  // Filtered projects for View 2
  const filteredProjects = useMemo(() => {
    const query = projectSearchQuery.trim().toLowerCase();
    if (!query) return projects;
    return projects.filter(p => p.title.toLowerCase().includes(query));
  }, [projects, projectSearchQuery]);

  const clearAllFilters = () => {
    setSearchQuery('');
    setDebouncedQuery('');
    setSelectedProjectId('all');
    setSelectedFolderId('all');
    setSelectedTag(null);
  };

  return (
    <div className="workspace-dashboard-shell flex min-h-[calc(100dvh-65px)] w-full bg-white text-[#0F172A]">
      {/* Left Navigation Sidebar Rail & Mobile Drawer */}
      <WorkspaceSidebar
        activeSection={activeSection}
        onSelectSection={handleSelectSidebarSection}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(prev => !prev)}
        mobileOpen={mobileDrawerOpen}
        onMobileClose={() => setMobileDrawerOpen(false)}
        storageEstimate={storageEstimate}
        persistenceStatus={persistenceStatus}
        onOpenAccount={onOpenAccount}
        onOpenStorage={() => handleSelectSidebarSection('storage')}
        onExportWorkspace={() => onExportClick?.('workspace')}
        onImportBackup={() => onImportClick?.()}
      />

      {/* Main Workspace Canvas with Fluid Layout & Ultrawide Centering */}
      <main className="workspace-dashboard-main flex-1 min-w-0 w-full px-4 sm:px-8 lg:px-10 py-6 md:py-9 bg-white">
        <div className="workspace-content-container w-full max-w-[1600px] mx-auto">
          {/* Mobile Navigation Header Trigger */}
        <div className="md:hidden flex items-center justify-between pb-4 border-b border-[#E4E4E7] mb-6">
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            aria-label={t('Buka navigasi')}
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-full border border-[#E4E4E7] bg-white text-[#0F172A] hover:bg-[#F4F4F5]"
          >
            <Menu className="size-5" aria-hidden="true" />
          </button>
          <span className="text-sm font-semibold text-[#0F1B2D] capitalize">
            {t(activeSection === 'folders-tags' ? 'Folder & tag' : activeSection === 'storage' ? 'Penyimpanan' : activeSection === 'quotes' ? 'Kutipan' : activeSection)}
          </span>
        </div>

        {/* Global Search Results Overlay (Active when search query entered) */}
        {debouncedQuery ? (
          <section aria-label={t('Hasil pencarian')} className="my-4">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold text-[#0F1B2D]">
                {t('Hasil pencarian untuk')} "{debouncedQuery}" ({searchResults.length})
              </h2>
              <Button variant="ghost" size="sm" onClick={() => setSearchQuery('')} className="min-h-[44px] rounded-full text-[#0F766E] hover:bg-[#F0FDFA]">
                {t('Hapus semua filter')}
              </Button>
            </div>

            {searchResults.length === 0 ? (
              <div className="w-full bg-[#FAFAFA] border border-[#E4E4E7] rounded-2xl p-8 sm:p-12 text-center my-6 flex flex-col items-center">
                <div className="w-12 h-12 rounded-2xl bg-white border border-[#E4E4E7] text-[#64748B] flex items-center justify-center mb-4 shrink-0">
                  <Search className="size-6" aria-hidden="true" />
                </div>
                <h3 className="font-bold text-lg text-[#0F1B2D]">
                  {t('Tidak ada rekaman yang cocok')}
                </h3>
                <p className="text-sm sm:text-base text-[#475569] mt-2 mb-6 max-w-md leading-relaxed">
                  {t('Tidak ada hasil yang sesuai dengan kata kunci atau filter saat ini.')}
                </p>
                <Button onClick={clearAllFilters} className="min-h-[44px] px-5 rounded-full bg-[#0F1B2D] hover:bg-[#16283F] text-white font-medium">
                  {t('Hapus semua filter')}
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3">
                {searchResults.map(result => (
                  <button
                    key={result.recordingId}
                    type="button"
                    onClick={() => onOpenRecording(result.recordingId, result.projectId)}
                    className="search-result-card text-left bg-white hover:bg-[#FAFAFA] border border-[#E4E4E7] rounded-2xl p-4 sm:p-5 transition-colors group flex flex-col gap-2 min-h-[64px]"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <FileAudio className="size-5 text-[#0D9488] shrink-0" aria-hidden="true" />
                        <strong className="text-sm sm:text-base font-semibold text-[#0F172A] truncate group-hover:text-[#0F766E]">
                          {result.recordingTitle}
                        </strong>
                      </div>
                      <span className="text-xs sm:text-sm text-[#64748B] shrink-0 tabular-nums">
                        {formatDurationHuman(result.durationSec, language)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                      <span className="font-medium text-[#0F172A]">{result.projectTitle}</span>
                      {result.folderName && (
                        <span className="inline-flex items-center gap-1 bg-[#F4F4F5] px-2 py-0.5 rounded-full text-[12px]">
                          <Folder className="size-3" aria-hidden="true" />
                          {result.folderName}
                        </span>
                      )}
                      {result.tags.map(tag => (
                        <span
                          key={tag}
                          className="bg-[#F0FDFA] text-[#0F766E] px-2 py-0.5 rounded-full text-[12px] font-medium"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : loading ? (
          <div className="text-center py-20 text-base text-[#64748B]">
            {t('Memuat workspace...')}
          </div>
        ) : (
          /* MUTUALLY EXCLUSIVE VIEWS */
          <>
            {/* ========================================================================= */}
            {/* VIEW 1: WORKSPACE (Salinin v4 Overview)                                   */}
            {/* ========================================================================= */}
            {activeSection === 'workspace' && (
              <div className="workspace-overview-view max-w-5xl space-y-7">
                {/* Header: Title + Primary & Secondary Actions */}
                <header className="dashboard-header flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
                  <div>
                    <h1 className="text-2xl sm:text-3xl lg:text-[32px] font-bold tracking-tight text-[#0F1B2D] leading-tight">
                      {t('Workspace')}
                    </h1>
                    <p className="text-sm sm:text-base text-[#475569] mt-1 leading-relaxed">
                      {t('Kelola project, rekaman, dan draf transkrip Anda di Studio Salinin.')}
                    </p>
                  </div>

                  {!isWorkspaceCompletelyEmpty && (
                    <div className="dashboard-actions flex items-center flex-wrap gap-2.5 shrink-0">
                      {onStartRecordingClick && (
                        <Button
                          onClick={onStartRecordingClick}
                          className="min-h-[44px] px-5 rounded-full bg-[#0F1B2D] hover:bg-[#16283F] text-white text-sm font-medium gap-2"
                        >
                          <Mic className="size-4 text-[#14B8A6] shrink-0" aria-hidden="true" />
                          <span>{t('Rekam pertemuan')}</span>
                          <span className="sr-only">({t('Lokal di perangkat')})</span>
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        onClick={() => onOpenRecordingClick()}
                        className="min-h-[44px] px-4 rounded-full bg-white hover:bg-[#F4F4F5] border-[#D4D4D8] text-[#0F172A] text-sm font-medium gap-2"
                      >
                        <Upload className="size-4 text-[#475569] shrink-0" aria-hidden="true" />
                        <span>{t('Buka rekaman')}</span>
                      </Button>
                    </div>
                  )}
                </header>

                {/* Recovery Banner for Unfinished Local Recording Sessions */}
                {recoverableSessions.length > 0 && onRecoverSession && onDiscardSession && (
                  <RecordingRecoveryPanel
                    sessions={recoverableSessions}
                    onRecover={onRecoverSession}
                    onDiscard={onDiscardSession}
                    isRecovering={isRecoveringSession}
                  />
                )}

                {isWorkspaceCompletelyEmpty ? (
                  <div className="space-y-5">
                    {/* EMPTY WORKSPACE ONBOARDING: Clean Salinin v4 Card */}
                    <section
                      aria-label={t('Mulai workspace pertama Anda')}
                      className="dashboard-empty-state w-full bg-white border border-[#E4E4E7] rounded-2xl p-6 sm:p-8"
                      style={{ boxShadow: '0 12px 32px -24px rgba(15, 27, 45, 0.14)' }}
                    >
                      <span className="eyebrow block text-xs tracking-[0.14em] uppercase text-[#0F766E] font-semibold mb-2">
                        {t('STUDIO SALININ')}
                      </span>
                      <h2 className="text-xl sm:text-2xl font-bold text-[#0F1B2D] tracking-tight leading-tight">
                        {t('Mulai workspace pertama Anda')}
                      </h2>
                      <p className="text-sm sm:text-base text-[#475569] mt-2 max-w-2xl leading-relaxed">
                        {t(
                          'Buat project, buka rekaman, atau coba contoh naskah. Draf kerja saat ini disimpan sementara di browser ini sebelum sinkronisasi cloud aktif.'
                        )}
                      </p>

                      <div className="empty-actions flex flex-wrap items-center gap-2.5 pt-5 mt-6 border-t border-[#E4E4E7]">
                        {onStartRecordingClick && (
                          <Button
                            onClick={onStartRecordingClick}
                            className="min-h-[44px] px-5 rounded-full bg-[#0F1B2D] hover:bg-[#16283F] text-white text-sm font-medium gap-2"
                          >
                            <Mic className="size-4 text-[#14B8A6] shrink-0" aria-hidden="true" />
                            <span>{t('Rekam pertemuan')}</span>
                            <span className="sr-only">({t('Lokal di perangkat')})</span>
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          onClick={() => onOpenRecordingClick()}
                          className="min-h-[44px] px-4 rounded-full bg-white hover:bg-[#F4F4F5] border-[#D4D4D8] text-[#0F172A] text-sm font-medium gap-2"
                        >
                          <Upload className="size-4 text-[#475569] shrink-0" aria-hidden="true" />
                          <span>{t('Buka rekaman')}</span>
                        </Button>
                        <Button
                          variant="outline"
                          onClick={onCreateProjectClick}
                          className="min-h-[44px] px-4 rounded-full bg-white hover:bg-[#F4F4F5] border-[#D4D4D8] text-[#0F172A] text-sm font-medium gap-2"
                        >
                          <FolderPlus className="size-4 text-[#475569] shrink-0" aria-hidden="true" />
                          <span>{t('Buat project')}</span>
                        </Button>
                        <Button
                          variant="ghost"
                          onClick={onTryDemo}
                          className="min-h-[44px] px-3.5 rounded-full text-sm font-semibold text-[#0F766E] hover:bg-[#F0FDFA] gap-1.5"
                        >
                          <span>{t('Coba contoh')}</span>
                          <ArrowRight className="size-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </section>

                    {/* Calm 3-Step Quick Guide */}
                    <section aria-label={t('Langkah cepat')} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-4 space-y-1.5">
                        <p className="text-xs font-mono font-semibold text-[#0F766E]">01</p>
                        <p className="text-sm font-semibold text-[#0F172A]">{t('Unggah atau rekam')}</p>
                        <p className="text-xs leading-relaxed text-[#475569]">{t('MP3, WAV, M4A, atau WebM siap diolah di satu tempat.')}</p>
                      </div>
                      <div className="rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-4 space-y-1.5">
                        <p className="text-xs font-mono font-semibold text-[#0F766E]">02</p>
                        <p className="text-sm font-semibold text-[#0F172A]">{t('Rapikan pembicara')}</p>
                        <p className="text-xs leading-relaxed text-[#475569]">{t('Klik kalimat untuk memutar audio tepat di detiknya dan ubah nama massal.')}</p>
                      </div>
                      <div className="rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-4 space-y-1.5">
                        <p className="text-xs font-mono font-semibold text-[#0F766E]">03</p>
                        <p className="text-sm font-semibold text-[#0F172A]">{t('Simpan & ekspor')}</p>
                        <p className="text-xs leading-relaxed text-[#475569]">{t('Unduh sebagai TXT, SRT, dokumen Word (.doc), atau arsip .salinin.')}</p>
                      </div>
                    </section>
                  </div>
                ) : (
                  <>
                    {/* SECTION 1: Lanjutkan pekerjaan */}
                    <section aria-label={t('Lanjutkan pekerjaan')} className="space-y-3">
                      <div>
                        <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#0F1B2D]">
                          {t('Lanjutkan pekerjaan')}
                        </h2>
                        <p className="text-xs sm:text-sm text-[#475569] mt-0.5">
                          {t('Lanjutkan dari pekerjaan terakhir yang belum selesai.')}
                        </p>
                      </div>

                      {latestRecording ? (
                        <div
                          data-testid="workspace-continue-card"
                          className="bg-[#FAFAFA] border border-[#E4E4E7] rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div className="flex items-center gap-4 min-w-0">
                            <div className="w-12 h-12 rounded-xl bg-white border border-[#E4E4E7] text-[#0D9488] grid place-items-center shrink-0">
                              <AudioLines className="size-6" aria-hidden="true" />
                            </div>
                            <div className="min-w-0">
                              <strong className="block text-base sm:text-lg font-bold text-[#0F1B2D] truncate">
                                {latestRecording.title}
                              </strong>
                              <span className="block text-xs sm:text-sm text-[#475569] truncate mt-1 tabular-nums">
                                {t('Transkrip')} · {formatItemDate(latestRecording.updatedAt, language)} · {formatDurationHuman(latestRecording.durationSec, language)}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-3 shrink-0 self-end sm:self-center">
                            {(() => {
                              const cloudStatus = latestFullRecording?.cloudJob?.status;
                              const isPreviewLocked = latestFullRecording
                                ? isTranscriptPreviewLocked(latestFullRecording.segments ?? [], latestFullRecording.transcriptMeta)
                                : false;
                              if (cloudStatus === 'uploading' || cloudStatus === 'preparing') {
                                return (
                                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4]">
                                    {t('Mengunggah')}
                                  </span>
                                );
                              }
                              if (cloudStatus === 'queued' || cloudStatus === 'transcribing') {
                                return (
                                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4]">
                                    {t('Diproses')}
                                  </span>
                                );
                              }
                              if (cloudStatus === 'failed') {
                                return (
                                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-rose-50 text-rose-800 border border-rose-200">
                                    {t('Gagal')}
                                  </span>
                                );
                              }
                              if (isPreviewLocked) {
                                return (
                                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-900 border border-amber-200">
                                    {t('Pratinjau terkunci')}
                                  </span>
                                );
                              }
                              if (hasTranscriptSegments) {
                                return (
                                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4]">
                                    {t('Selesai')}
                                  </span>
                                );
                              }
                              return (
                                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-[#F4F4F5] text-[#475569] border border-[#E4E4E7]">
                                  {t('Transkrip belum selesai')}
                                </span>
                              );
                            })()}
                            <Button
                              onClick={() => onOpenRecording(latestRecording.id, latestRecording.projectId)}
                              className="min-h-[44px] px-4 rounded-full bg-[#0F1B2D] hover:bg-[#16283F] text-sm font-medium text-white gap-1.5"
                            >
                              <span>{t('Lanjutkan transkrip')}</span>
                              <ChevronRight className="size-4" aria-hidden="true" />
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div
                          data-testid="workspace-continue-card"
                          className="rounded-2xl border border-dashed border-[#D4D4D8] bg-[#FAFAFA] p-6 text-center"
                        >
                          <p className="text-sm text-[#475569]">{t('Belum ada transkrip terakhir')}</p>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => onOpenRecordingClick()}
                            className="mt-3 text-xs min-h-[44px] rounded-full border-[#D4D4D8]"
                          >
                            {t('Buka rekaman')}
                          </Button>
                        </div>
                      )}
                    </section>

                    {/* SECTION 2: Terbaru di workspace (Max 3 items) */}
                    <section
                      aria-label={t('Terbaru di workspace')}
                      data-testid="workspace-recent-section"
                      className="space-y-3 pt-1"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#0F1B2D]">
                            {t('Terbaru di workspace')}
                          </h2>
                          <p className="text-xs sm:text-sm text-[#475569] mt-0.5">
                            {recentCombinedItems.length} {t('pekerjaan terakhir di workspace Anda.')}
                          </p>
                        </div>
                        <button
                          type="button"
                          data-testid="workspace-view-all-recordings"
                          onClick={() => handleSelectSidebarSection('recordings')}
                          className="inline-flex items-center gap-1 text-sm font-semibold text-[#0F766E] hover:bg-[#F0FDFA] rounded-full min-h-[44px] px-3"
                        >
                          <span>{t('Lihat semua')}</span>
                          <ArrowRight className="size-4" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="bg-white border border-[#E4E4E7] rounded-2xl divide-y divide-[#E4E4E7] overflow-hidden">
                        {recentCombinedItems.map(item => {
                          const isRec = item.type === 'recording';
                          const isMenuOpen = openMenuId === `overview-${item.id}`;
                          return (
                            <div
                              key={`${item.type}-${item.id}`}
                              data-recent-item-id={`${item.type}-${item.id}`}
                              className="group flex items-center justify-between gap-3 p-4 sm:p-5 hover:bg-[#FAFAFA] transition-colors"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  if (isRec) {
                                    onOpenRecording(item.id, item.projectId);
                                  } else {
                                    onOpenProject(item.id);
                                  }
                                }}
                                className="flex items-center gap-4 min-w-0 text-left min-h-[44px] flex-1 focus-visible:outline-2 focus-visible:outline-[#0D9488] rounded-lg"
                              >
                                <div className="w-10 h-10 rounded-xl bg-[#F4F4F5] text-[#0F1B2D] group-hover:text-[#0F766E] group-hover:bg-[#F0FDFA] grid place-items-center shrink-0 transition-colors">
                                  {isRec ? (
                                    <AudioLines className="size-5" aria-hidden="true" />
                                  ) : (
                                    <Folder className="size-5" aria-hidden="true" />
                                  )}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <strong className="block text-sm sm:text-base font-semibold text-[#0F172A] truncate group-hover:text-[#0F766E]">
                                    {item.title}
                                  </strong>
                                  <span className="block text-xs sm:text-sm text-[#64748B] truncate mt-0.5 tabular-nums">
                                    {isRec
                                      ? `${t('Transkrip')} · ${formatItemDate(item.timestamp, language)} · ${formatDurationHuman(item.durationSec, language)}`
                                      : `${t('Project')} · ${formatItemDate(item.timestamp, language)} · ${item.recordingCount} ${t('rekaman')}`}
                                  </span>
                                </div>
                              </button>

                              {/* Row menu */}
                              <div className="relative shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenMenuId(prev =>
                                      prev === `overview-${item.id}` ? null : `overview-${item.id}`
                                    )
                                  }
                                  aria-expanded={isMenuOpen}
                                  aria-label={`${t('Aksi')} ${item.title}`}
                                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-[#64748B] hover:bg-[#F4F4F5] hover:text-[#0F172A]"
                                >
                                  <Ellipsis className="size-4" aria-hidden="true" />
                                </button>

                                {isMenuOpen && (
                                  <div
                                    role="menu"
                                    className="absolute right-0 top-12 z-20 w-44 rounded-xl bg-white border border-[#E4E4E7] shadow-lg p-1.5 space-y-1"
                                  >
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenMenuId(null);
                                        if (isRec) {
                                          onOpenRecording(item.id, item.projectId);
                                        } else {
                                          onOpenProject(item.id);
                                        }
                                      }}
                                      className="w-full min-h-[40px] px-3 py-2 rounded-lg text-left text-xs sm:text-sm font-medium text-[#0F172A] hover:bg-[#F4F4F5] flex items-center gap-2"
                                    >
                                      <span>{t('Buka')}</span>
                                    </button>
                                    {!isRec && onExportClick && (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                          setOpenMenuId(null);
                                          onExportClick('project', item.id);
                                        }}
                                        className="w-full min-h-[40px] px-3 py-2 rounded-lg text-left text-xs sm:text-sm font-medium text-[#0F172A] hover:bg-[#F4F4F5] flex items-center gap-2"
                                      >
                                        <span>{t('Export')}</span>
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  </>
                )}
              </div>
            )}

            {/* ========================================================================= */}
            {/* VIEW 2: PROJECTS (Dedicated Project Management View)                      */}
            {/* ========================================================================= */}
            {activeSection === 'projects' && (
              <div className="workspace-projects-view max-w-5xl space-y-6">
                <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-[#E4E4E7]">
                  <div>
                    <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0F1B2D] leading-tight">
                      {t('Projects')}
                    </h1>
                    <p className="text-sm sm:text-base text-[#475569] mt-1 leading-relaxed">
                      {t('Kelola seluruh project Anda.')}
                    </p>
                  </div>
                  <Button
                    onClick={onCreateProjectClick}
                    className="min-h-[44px] px-5 rounded-full bg-[#0F1B2D] hover:bg-[#16283F] text-white text-sm font-medium gap-2 shrink-0 self-start sm:self-auto"
                  >
                    <FolderPlus className="size-4 text-[#14B8A6]" aria-hidden="true" />
                    <span>{t('Buat project')}</span>
                  </Button>
                </header>

                {/* Project Search Bar */}
                <div className="relative max-w-md">
                  <Search className="size-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B]" aria-hidden="true" />
                  <input
                    type="search"
                    value={projectSearchQuery}
                    onChange={e => setProjectSearchQuery(e.target.value)}
                    placeholder={t('Cari project...')}
                    className="w-full min-h-[44px] pl-10 pr-4 rounded-full border border-[#E4E4E7] bg-[#FAFAFA] focus:bg-white focus:border-[#0D9488] text-sm text-[#0F172A] placeholder:text-[#64748B] outline-none"
                  />
                </div>

                {filteredProjects.length === 0 ? (
                  <div className="w-full bg-[#FAFAFA] border border-[#E4E4E7] rounded-2xl p-8 sm:p-12 text-center my-4 flex flex-col items-center">
                    <div className="w-12 h-12 rounded-2xl bg-white border border-[#E4E4E7] text-[#0F766E] flex items-center justify-center mb-4 shrink-0">
                      <Folder className="size-6" aria-hidden="true" />
                    </div>
                    <h3 className="font-bold text-lg text-[#0F1B2D]">
                      {t('Belum ada project')}
                    </h3>
                    <p className="text-sm sm:text-base text-[#475569] mt-2 mb-6 max-w-md leading-relaxed">
                      {t('Mulai dengan membuat project baru atau mencoba contoh naskah.')}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <Button
                        onClick={onCreateProjectClick}
                        className="min-h-[44px] px-5 rounded-full bg-[#0F1B2D] hover:bg-[#16283F] text-white text-sm font-medium gap-2"
                      >
                        <FolderPlus className="size-4 text-[#14B8A6]" aria-hidden="true" />
                        <span>{t('Buat project pertama')}</span>
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={onTryDemo}
                        className="min-h-[44px] px-4 rounded-full text-sm font-semibold text-[#0F766E] hover:bg-[#F0FDFA] gap-1.5"
                      >
                        <span>{t('Coba contoh')}</span>
                        <ArrowRight className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {filteredProjects.map(proj => (
                      <div
                        key={proj.id}
                        className="bg-white border border-[#E4E4E7] rounded-2xl p-5 hover:border-[#D4D4D8] transition-colors flex flex-col justify-between gap-5 group"
                      >
                        <div>
                          <div className="w-10 h-10 rounded-xl bg-[#F4F4F5] text-[#0F1B2D] group-hover:bg-[#F0FDFA] group-hover:text-[#0F766E] grid place-items-center mb-3.5 transition-colors">
                            <Folder className="size-5" aria-hidden="true" />
                          </div>
                          <h3 className="font-bold text-base text-[#0F1B2D] truncate">
                            {proj.title}
                          </h3>
                          <div className="text-xs sm:text-sm text-[#475569] mt-1 space-y-1 tabular-nums">
                            <div>
                              {proj.recordingCount} {t('rekaman')} · {formatDurationHuman(proj.totalDurationSec, language)}
                            </div>
                            {proj.updatedAt > 0 && (
                              <div className="text-[12px] text-[#64748B]">
                                {t('Terakhir diperbarui')}: {formatItemDate(proj.updatedAt, language)}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#F4F4F5]">
                          <button
                            type="button"
                            onClick={() => onCreateFolderClick(proj.id)}
                            className="min-h-[40px] px-2.5 rounded-full text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F4F5] inline-flex items-center gap-1 transition-colors"
                          >
                            <Plus className="size-3.5" aria-hidden="true" />
                            <span>{t('Folder baru')}</span>
                          </button>
                          <div className="flex items-center gap-1.5">
                            {onExportClick && (
                              <button
                                type="button"
                                onClick={() => onExportClick('project', proj.id)}
                                className="min-h-[40px] px-2.5 rounded-full text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F4F5] transition-colors"
                              >
                                {t('Export')}
                              </button>
                            )}
                            <Button
                              size="sm"
                              onClick={() => onOpenProject(proj.id)}
                              className="min-h-[40px] px-4 rounded-full bg-[#0F1B2D] hover:bg-[#16283F] text-white text-xs font-medium"
                            >
                              {t('Buka')}
                            </Button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ========================================================================= */}
            {/* VIEW 3: REKAMAN (Dedicated Cross-Project Recordings View)                 */}
            {/* ========================================================================= */}
            {activeSection === 'recordings' && (
              <div className="workspace-recordings-view max-w-5xl space-y-6">
                <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-[#E4E4E7]">
                  <div>
                    <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0F1B2D] leading-tight">
                      {t('Rekaman')}
                    </h1>
                    <p className="text-sm sm:text-base text-[#475569] mt-1 leading-relaxed">
                      {t('Semua rekaman dan naskah percakapan di workspace Anda.')}
                    </p>
                  </div>

                  <div className="flex items-center flex-wrap gap-2.5 shrink-0 self-start sm:self-auto">
                    {onStartRecordingClick && (
                      <Button
                        onClick={onStartRecordingClick}
                        className="min-h-[44px] px-5 rounded-full bg-[#0F1B2D] hover:bg-[#16283F] text-white text-sm font-medium gap-2"
                      >
                        <Mic className="size-4 text-[#14B8A6]" aria-hidden="true" />
                        <span>{t('Rekam pertemuan')}</span>
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      onClick={() => onOpenRecordingClick()}
                      className="min-h-[44px] px-4 rounded-full bg-white hover:bg-[#F4F4F5] border-[#D4D4D8] text-[#0F172A] text-sm font-medium gap-2"
                    >
                      <Upload className="size-4 text-[#475569]" aria-hidden="true" />
                      <span>{t('Buka rekaman')}</span>
                    </Button>
                  </div>
                </header>

                {/* Filter & Search Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-[#FAFAFA] p-3.5 rounded-2xl border border-[#E4E4E7]">
                  <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
                    {/* Search */}
                    <div className="relative min-w-[200px] flex-1 max-w-sm">
                      <Search className="size-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B]" aria-hidden="true" />
                      <input
                        type="search"
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        placeholder={t('Cari workspace')}
                        className="w-full min-h-[44px] pl-10 pr-3 rounded-full border border-[#E4E4E7] bg-white focus:border-[#0D9488] text-sm text-[#0F172A] placeholder:text-[#64748B] outline-none"
                      />
                    </div>

                    {/* Filter Project */}
                    <select
                      value={selectedProjectId}
                      onChange={e => {
                        setSelectedProjectId(e.target.value);
                        setSelectedFolderId('all');
                      }}
                      aria-label={t('Project')}
                      className="min-h-[44px] text-sm px-3.5 py-2 rounded-full border border-[#E4E4E7] bg-white text-[#0F172A]"
                    >
                      <option value="all">{t('Semua project')}</option>
                      {projects.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </select>

                    {/* Filter Folder */}
                    <select
                      value={selectedFolderId}
                      onChange={e => setSelectedFolderId(e.target.value as any)}
                      aria-label={t('Folder')}
                      className="min-h-[44px] text-sm px-3.5 py-2 rounded-full border border-[#E4E4E7] bg-white text-[#0F172A]"
                    >
                      <option value="all">{t('Semua folder')}</option>
                      <option value="none">{t('Tanpa folder')}</option>
                      {folders
                        .filter(f => selectedProjectId === 'all' || f.projectId === selectedProjectId)
                        .map(f => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                    </select>

                    {/* Filter Tag */}
                    {allWorkspaceTags.length > 0 && (
                      <select
                        value={selectedTag ?? ''}
                        onChange={e => setSelectedTag(e.target.value ? e.target.value : null)}
                        aria-label={t('Tag')}
                        className="min-h-[44px] text-sm px-3.5 py-2 rounded-full border border-[#E4E4E7] bg-white text-[#0F172A]"
                      >
                        <option value="">{t('Semua tag')}</option>
                        {allWorkspaceTags.map(tag => (
                          <option key={tag} value={tag}>
                            #{tag}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {/* Sort */}
                  <div className="flex items-center gap-2">
                    <span className="text-xs sm:text-sm font-medium text-[#475569]">{t('Urutkan')}:</span>
                    <select
                      value={sortBy}
                      onChange={e => setSortBy(e.target.value as any)}
                      aria-label={t('Urutkan')}
                      className="min-h-[44px] text-sm px-3.5 py-2 rounded-full border border-[#E4E4E7] bg-white text-[#0F172A]"
                    >
                      <option value="recent">{t('Terakhir dibuka')}</option>
                      <option value="title">{t('Judul A-Z')}</option>
                      <option value="duration">{t('Durasi terpanjang')}</option>
                    </select>
                  </div>
                </div>

                {filteredRecordings.length === 0 ? (
                  <div className="w-full bg-[#FAFAFA] border border-[#E4E4E7] rounded-2xl p-8 sm:p-12 text-center my-4 flex flex-col items-center">
                    <div className="w-12 h-12 rounded-2xl bg-white border border-[#E4E4E7] text-[#0F766E] flex items-center justify-center mb-4 shrink-0">
                      <AudioLines className="size-6" aria-hidden="true" />
                    </div>
                    <h3 className="font-bold text-lg text-[#0F1B2D]">
                      {t('Belum ada rekaman di workspace.')}
                    </h3>
                    <p className="text-sm sm:text-base text-[#475569] mt-2 mb-6 max-w-md leading-relaxed">
                      {t('Rekam langsung atau buka audio yang sudah ada untuk mulai membuat naskah.')}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      {onStartRecordingClick && (
                        <Button
                          onClick={onStartRecordingClick}
                          className="min-h-[44px] px-5 rounded-full bg-[#0F1B2D] hover:bg-[#16283F] text-white text-sm font-medium gap-2"
                        >
                          <Mic className="size-4 text-[#14B8A6]" aria-hidden="true" />
                          <span>{t('Rekam pertemuan')}</span>
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        onClick={() => onOpenRecordingClick()}
                        className="min-h-[44px] px-4 rounded-full bg-white hover:bg-[#F4F4F5] border-[#D4D4D8] text-[#0F172A] text-sm font-medium gap-2"
                      >
                        <Upload className="size-4 text-[#475569]" aria-hidden="true" />
                        <span>{t('Buka rekaman')}</span>
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={onTryDemo}
                        className="min-h-[44px] px-4 rounded-full text-sm font-semibold text-[#0F766E] hover:bg-[#F0FDFA] gap-1.5"
                      >
                        <span>{t('Coba contoh')}</span>
                        <ArrowRight className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="bg-white border border-[#E4E4E7] rounded-2xl overflow-hidden">
                    <WorkspaceLibrary
                      viewMode="recordings"
                      projects={projects}
                      folders={folders}
                      recordings={filteredRecordings}
                      onOpenProject={onOpenProject}
                      onOpenRecording={onOpenRecording}
                      onMoveFolderClick={onMoveFolderClick}
                      onManageTagsClick={onManageTagsClick}
                      onExportProject={onExportClick ? pid => onExportClick('project', pid) : undefined}
                      onRenameFolderClick={onRenameFolderClick}
                      onDeleteFolderClick={onDeleteFolderClick}
                    />
                  </div>
                )}
              </div>
            )}

            {/* ========================================================================= */}
            {/* VIEW 4: FOLDER & TAG (Workspace Organization View)                        */}
            {/* ========================================================================= */}
            {activeSection === 'folders-tags' && (
              <div className="workspace-folders-tags-view max-w-5xl space-y-8">
                <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-[#E4E4E7]">
                  <div>
                    <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0F1B2D] leading-tight">
                      {t('Folder & tag')}
                    </h1>
                    <p className="text-sm sm:text-base text-[#475569] mt-1 leading-relaxed">
                      {t('Atur struktur dan pengelompokan rekaman dengan folder per project dan tag.')}
                    </p>
                  </div>
                  <Button
                    onClick={() => {
                      if (projects.length === 0) {
                        onCreateProjectClick();
                      } else {
                        onCreateFolderClick();
                      }
                    }}
                    className="min-h-[44px] px-5 rounded-full bg-[#0F1B2D] hover:bg-[#16283F] text-white text-sm font-medium gap-2 shrink-0 self-start sm:self-auto"
                  >
                    <Plus className="size-4 text-[#14B8A6]" aria-hidden="true" />
                    <span>{t('Folder baru')}</span>
                  </Button>
                </header>

                {/* Section A: Folders per Project */}
                <section aria-label={t('Folder per project')} className="space-y-4">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#0F1B2D]">
                    {t('Folder per project')}
                  </h2>

                  {projects.length === 0 ? (
                    <div className="w-full bg-[#FAFAFA] border border-[#E4E4E7] rounded-2xl p-8 sm:p-10 text-center flex flex-col items-center">
                      <div className="w-12 h-12 rounded-2xl bg-white border border-[#E4E4E7] text-[#0F766E] flex items-center justify-center mb-4 shrink-0">
                        <Folder className="size-6" aria-hidden="true" />
                      </div>
                      <h3 className="font-bold text-base sm:text-lg text-[#0F1B2D]">
                        {t('Belum ada project untuk membuat folder')}
                      </h3>
                      <p className="text-sm sm:text-base text-[#475569] mt-2 mb-6 max-w-md leading-relaxed">
                        {t('Folder dibuat di dalam project. Buat project pertama Anda untuk mulai mengelompokkan rekaman.')}
                      </p>
                      <Button
                        onClick={onCreateProjectClick}
                        className="min-h-[44px] px-5 rounded-full bg-[#0F1B2D] hover:bg-[#16283F] text-white text-sm font-medium gap-2"
                      >
                        <FolderPlus className="size-4 text-[#14B8A6]" aria-hidden="true" />
                        <span>{t('Buat project dahulu')}</span>
                      </Button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {projects.map(proj => {
                        const projectFolders = folders.filter(f => f.projectId === proj.id);
                        return (
                          <div
                            key={proj.id}
                            className="bg-white border border-[#E4E4E7] rounded-2xl p-5 space-y-4"
                          >
                            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#F4F4F5]">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <Folder className="size-5 text-[#0D9488] shrink-0" aria-hidden="true" />
                                <strong className="text-base font-bold text-[#0F1B2D] truncate">
                                  {proj.title}
                                </strong>
                              </div>
                              <button
                                type="button"
                                onClick={() => onCreateFolderClick(proj.id)}
                                className="text-xs sm:text-sm font-semibold text-[#0F766E] hover:bg-[#F0FDFA] rounded-full inline-flex items-center gap-1 min-h-[40px] px-3"
                              >
                                <Plus className="size-3.5" aria-hidden="true" />
                                <span>{t('Folder baru')}</span>
                              </button>
                            </div>

                            {projectFolders.length === 0 ? (
                              <p className="text-sm text-[#64748B] italic py-3">
                                {t('Belum ada folder di project ini.')}
                              </p>
                            ) : (
                              <div className="space-y-2">
                                {projectFolders.map(folder => {
                                  const count = allRecordings.filter(r => r.folderId === folder.id).length;
                                  return (
                                    <div
                                      key={folder.id}
                                      className="flex items-center justify-between gap-2 p-3 rounded-xl bg-[#FAFAFA] border border-[#E4E4E7]"
                                    >
                                      <div className="flex items-center gap-2.5 min-w-0">
                                        <Folder className="size-4 text-[#64748B] shrink-0" aria-hidden="true" />
                                        <span className="text-sm font-semibold text-[#0F172A] truncate">
                                          {folder.name}
                                        </span>
                                        <span className="text-xs text-[#64748B] shrink-0">
                                          ({count} {t('rekaman')})
                                        </span>
                                      </div>

                                      <div className="flex items-center gap-1 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => onRenameFolderClick(folder)}
                                          aria-label={`${t('Ganti nama folder')} ${folder.name}`}
                                          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full text-[#64748B] hover:text-[#0F172A] hover:bg-white"
                                        >
                                          <Pencil className="size-4" aria-hidden="true" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => onDeleteFolderClick(folder.id)}
                                          aria-label={`${t('Hapus folder')} ${folder.name}`}
                                          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full text-rose-600 hover:text-rose-700 hover:bg-white"
                                        >
                                          <Trash2 className="size-4" aria-hidden="true" />
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Section B: Workspace Tags */}
                <section aria-label={t('Tag workspace')} className="space-y-4 pt-2">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#0F1B2D]">
                    {t('Tag workspace')}
                  </h2>

                  {allWorkspaceTags.length === 0 ? (
                    <div className="w-full bg-[#FAFAFA] border border-[#E4E4E7] rounded-2xl p-8 sm:p-10 text-center flex flex-col items-center">
                      <div className="w-12 h-12 rounded-2xl bg-white border border-[#E4E4E7] text-[#0F766E] flex items-center justify-center mb-4 shrink-0">
                        <Tag className="size-6" aria-hidden="true" />
                      </div>
                      <h3 className="font-bold text-base sm:text-lg text-[#0F1B2D]">
                        {t('Belum ada tag di workspace')}
                      </h3>
                      <p className="text-sm sm:text-base text-[#475569] mt-2 max-w-md leading-relaxed">
                        {t('Tag ditambahkan langsung saat mengelola rekaman untuk memudahkan pencarian lintas topik.')}
                      </p>
                    </div>
                  ) : (
                    <div className="bg-white border border-[#E4E4E7] rounded-2xl p-5 flex flex-wrap items-center gap-2.5">
                      {allWorkspaceTags.map(tag => {
                        const count = allRecordings.filter(r => (r.tags ?? []).includes(tag)).length;
                        return (
                          <div
                            key={tag}
                            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4] text-sm font-medium"
                          >
                            <Tag className="size-3.5" aria-hidden="true" />
                            <span>#{tag}</span>
                            <span className="text-xs text-[#475569] font-normal">({count})</span>
                            {onRenameTagClick && (
                              <button
                                type="button"
                                onClick={() => {
                                  const newName = window.prompt(t('Ganti nama tag'), tag);
                                  if (newName && newName.trim() && newName !== tag) {
                                    onRenameTagClick(tag, newName.trim());
                                  }
                                }}
                                aria-label={`${t('Ganti nama tag')} #${tag}`}
                                className="text-[#475569] hover:text-[#0F172A] ml-0.5 p-1"
                              >
                                <Pencil className="size-3.5" aria-hidden="true" />
                              </button>
                            )}
                            {onDeleteTagClick && (
                              <button
                                type="button"
                                onClick={() => onDeleteTagClick(tag)}
                                aria-label={`${t('Hapus tag')} #${tag}`}
                                className="text-rose-500 hover:text-rose-700 p-1"
                              >
                                <Trash2 className="size-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* ========================================================================= */}
            {/* VIEW 4B: KUTIPAN (P2 Evidence & Quote Workspace)                          */}
            {/* ========================================================================= */}
            {activeSection === 'quotes' && (
              <div className="workspace-quotes-view max-w-5xl">
                <QuoteWorkspaceView
                  projects={projects}
                  activeProjectId={activeProjectId}
                  onSelectProjectId={onSelectProjectId}
                  quotes={quotes}
                  recordings={allRecordings}
                  drafts={drafts}
                  speakerNamesByRecording={speakerNamesByRecording}
                  audioSources={audioSources}
                  onJumpToSource={target => {
                    if (onJumpToQuoteSource) {
                      onJumpToQuoteSource(target);
                    } else {
                      onOpenRecording(target.recordingId, target.projectId);
                    }
                  }}
                  onUpdateQuote={(quoteId, patch) => {
                    if (onUpdateQuote) return onUpdateQuote(quoteId, patch);
                  }}
                  onDeleteQuote={quoteId => {
                    if (onDeleteQuote) return onDeleteQuote(quoteId);
                  }}
                  onOpenStudioRecording={projectId => {
                    if (projectId) onOpenProject(projectId);
                    else onOpenRecordingClick();
                  }}
                  onCreateProjectClick={onCreateProjectClick}
                />
              </div>
            )}

            {/* ========================================================================= */}
            {/* VIEW 5: PENYIMPANAN (Dedicated Full Storage & Backup View)                 */}
            {/* ========================================================================= */}
            {activeSection === 'storage' && (
              <div className="workspace-storage-view max-w-4xl space-y-6">
                <header className="pb-4 border-b border-[#E4E4E7]">
                  <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0F1B2D] leading-tight">
                    {t('Penyimpanan')}
                  </h1>
                  <p className="text-sm sm:text-base text-[#475569] mt-1 leading-relaxed">
                    {t('Kelola penyimpanan browser dan buat cadangan data workspace Anda.')}
                  </p>
                </header>

                <div className="bg-white border border-[#E4E4E7] rounded-2xl p-6 sm:p-7">
                  <StorageSection
                    onExportWorkspace={() => onExportClick?.('workspace')}
                    onImportBackup={() => onImportClick?.()}
                  />
                </div>
              </div>
            )}
          </>
        )}
        </div>
      </main>
    </div>
  );
}
