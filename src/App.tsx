import { LanguageSelect } from '@/components/LanguageSelect';
import { AccountControl } from '@/components/account/AccountControl';
import { useAccountSession } from '@/features/account/use-account-session';
import { recordUsageEvent } from '@/features/account/account-api';
import { t, useLanguage } from '@/lib/i18n';
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, FileAudio, Info, Loader2, LogIn, Menu, Plus, Quote, RotateCw, Upload, X } from 'lucide-react';
import { AuthGateDialog, type AuthGateContext, type AuthGateMode } from '@/components/account/AuthGateDialog';
import { LandingPage, questions } from '@/components/LandingPage';
import type { PricingPendingContext } from '@/components/pricing/PricingPage';
import { WorkspaceHeader, type WorkspaceCloudBadge, type WorkspaceSaveStatus } from '@/components/workspace/WorkspaceHeader';
import { ContinuousTranscriptEditor } from '@/components/workspace/ContinuousTranscriptEditor';
import { ContextualUtilityPanel, type CloudPanelState } from '@/components/workspace/ContextualUtilityPanel';
import { AudioDock } from '@/components/workspace/AudioDock';
import { NewProjectDialog } from '@/components/dashboard/NewProjectDialog';
import { FolderDialog } from '@/components/dashboard/FolderDialog';
import { ManageTagsDialog } from '@/components/dashboard/ManageTagsDialog';
import { MoveFolderDialog } from '@/components/dashboard/MoveFolderDialog';
import { SaveQuoteDialog } from '@/components/quotes/SaveQuoteDialog';
import { StartTranscriptionDialog } from '@/components/transcription/StartTranscriptionDialog';

const AccountCenter = lazy(() =>
  import('@/components/account/AccountCenter').then(m => ({ default: m.AccountCenter }))
);
const PricingPage = lazy(() =>
  import('@/components/pricing/PricingPage').then(m => ({ default: m.PricingPage }))
);
const PrivacyPolicyPage = lazy(() =>
  import('@/components/legal/LegalPages').then(m => ({ default: m.PrivacyPolicyPage }))
);
const TermsOfServicePage = lazy(() =>
  import('@/components/legal/LegalPages').then(m => ({ default: m.TermsOfServicePage }))
);
const WorkspaceDashboard = lazy(() =>
  import('@/components/dashboard/WorkspaceDashboard').then(m => ({ default: m.WorkspaceDashboard }))
);
const QuoteWorkspaceView = lazy(() =>
  import('@/components/quotes/QuoteWorkspaceView').then(m => ({ default: m.QuoteWorkspaceView }))
);
const ExportDialog = lazy(() =>
  import('@/components/dashboard/ExportDialog').then(m => ({ default: m.ExportDialog }))
);
const ImportDialog = lazy(() =>
  import('@/components/dashboard/ImportDialog').then(m => ({ default: m.ImportDialog }))
);
import { useLocalRecording } from '@/features/recording/use-local-recording';
import { RecordingConsentDialog } from '@/components/recording/RecordingConsentDialog';
import { RecordingSetupDialog } from '@/components/recording/RecordingSetupDialog';
import { ActiveRecordingDialog } from '@/components/recording/ActiveRecordingDialog';
import { DiscardRecordingDialog } from '@/components/recording/DiscardRecordingDialog';
import { CatetinBrand } from '@/components/brand/CatetinBrand';
import { formatDocumentTitle } from '@/config/product-identity';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from '@/components/ui/accordion';
import type { TranscriptWord } from '@/lib/cloud-transcript';
import {
  cloudTranscriptToDialogSegments,
  downloadTranscript,
  formatSeconds,
  isTranscriptPreviewLocked,
  recordings,
  transcriptText,
  type DialogSegment,
  type Recording,
} from '@/lib/transcript';
import {
  createFolder,
  createProject,
  deleteFolder,
  deleteQuote,
  getWorkspaceStats,
  isDemoRecordingId,
  listAllTags,
  listFolders,
  listProjectSummaries,
  listQuotes,
  listRecentRecordings,
  loadWorkspace,
  renameFolder,
  saveQuote,
  saveWorkspace,
  setRecordingFolder,
  setRecordingTags,
  updateQuote,
  type FolderRecord,
  type ProjectSummary,
  type RecentRecording,
  type WorkspaceStats,
} from '@/features/workspace/workspace-store';
import { createQuoteDraftFromSegment } from '@/features/quotes/quote-ops';
import type { QuoteDraftInput, QuoteRecord } from '@/features/quotes/quote-types';
import {
  inspectAudioFile,
  inspectCloudAudioFile,
  type CloudAudioInspectionResult,
} from '@/features/transcription/audio-preparation';
import {
  deleteCloudTranscriptionJob,
  fetchCloudConfig,
  fetchCloudQuota,
  getCloudTranscriptionJob,
  listCloudJobs,
  submitCloudTranscriptionJob,
  type CloudJobDto,
  type CloudQuotaSummary,
  type CloudRuntimeConfig,
} from '@/features/transcription/cloud-transcription-api';
import {
  clearPendingCheckoutContext,
  clearPendingCloudIntent,
  getNextPollDelayMs,
  loadPendingCheckoutContext,
  loadPendingCloudIntent,
  reconcileCloudTranscriptDraft,
  savePendingCheckoutContext,
  savePendingCloudIntent,
} from '@/features/transcription/cloud-job-reconciler';
import {
  mergeWithNextSegment,
  pushEditorHistory,
  reassignSegmentSpeaker,
  redoEditorHistory,
  replaceTranscriptMatch,
  splitSegment,
  undoEditorHistory,
  type RecordingEditorHistory,
} from '@/features/studio/transcript-editor-ops';
import { extractRealAudioWaveformPeaks } from '@/features/studio/audio-waveform';
import { isEditableDomTarget, resolveStudioShortcut } from '@/features/studio/studio-shortcuts';
import { uploadFileToR2Multipart } from '@/features/transcription/r2-multipart-uploader';

type InfoPage = 'about' | 'faq' | 'pricing' | null;
type AppPage = 'landing' | 'studio' | 'account' | 'pricing' | 'privacy' | 'terms';

function parseRouteHash(hash: string): { page: AppPage; returnOrderId: string | null } {
  if (hash === '#account') return { page: 'account', returnOrderId: null };
  if (hash === '#studio' || hash.startsWith('#studio/')) return { page: 'studio', returnOrderId: null };
  if (hash === '#pricing' || hash.startsWith('#pricing?')) {
    const queryIndex = hash.indexOf('?');
    let returnOrderId: string | null = null;
    if (queryIndex >= 0) {
      const params = new URLSearchParams(hash.slice(queryIndex + 1));
      const orderId = params.get('order_id')?.trim();
      if (orderId) returnOrderId = orderId;
    }
    return { page: 'pricing', returnOrderId };
  }
  if (hash === '#privacy') return { page: 'privacy', returnOrderId: null };
  if (hash === '#terms') return { page: 'terms', returnOrderId: null };
  return { page: 'landing', returnOrderId: null };
}

export default function App() {
  const language = useLanguage();
  const session = useAccountSession();
  const initialRoute = parseRouteHash(typeof location !== 'undefined' ? location.hash : '');
  const [page, setPage] = useState<AppPage>(initialRoute.page);
  const [returnOrderId, setReturnOrderId] = useState<string | null>(initialRoute.returnOrderId);
  const [checkoutContext, setCheckoutContext] = useState<PricingPendingContext | null>(() => {
    const saved = loadPendingCheckoutContext();
    return saved ? { contextId: saved.recordingId, jobId: saved.jobId, title: saved.recordingTitle } : null;
  });
  const [studioView, setStudioView] = useState<'dashboard' | 'editor' | 'quotes'>('dashboard');
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [dashboardProjects, setDashboardProjects] = useState<ProjectSummary[]>([]);
  const [dashboardRecents, setDashboardRecents] = useState<RecentRecording[]>([]);
  const [dashboardStats, setDashboardStats] = useState<WorkspaceStats>({
    projectCount: 0,
    recordingCount: 0,
    totalDurationSec: 0,
    lastUpdatedAt: null,
  });
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [quotes, setQuotes] = useState<QuoteRecord[]>([]);
  const [saveQuoteDraft, setSaveQuoteDraft] = useState<QuoteDraftInput | null>(null);
  const [saveQuoteBusy, setSaveQuoteBusy] = useState(false);

  // Dialog states
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [targetProjectId, setTargetProjectId] = useState<string>('');
  const [newProjectTitleForUpload, setNewProjectTitleForUpload] = useState('');
  const [folderDialogOpen, setFolderDialogOpen] = useState(false);
  const [folderDialogTargetProjectId, setFolderDialogTargetProjectId] = useState<string | undefined>(undefined);
  const [folderDialogEditingFolder, setFolderDialogEditingFolder] = useState<FolderRecord | null>(null);
  const [tagDialogOpen, setTagDialogOpen] = useState(false);
  const [tagDialogTargetRecording, setTagDialogTargetRecording] = useState<Recording | null>(null);
  const [moveFolderDialogOpen, setMoveFolderDialogOpen] = useState(false);
  const [moveFolderTargetRecording, setMoveFolderTargetRecording] = useState<Recording | null>(null);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [exportScope, setExportScope] = useState<'project' | 'workspace'>('workspace');
  const [exportProjectId, setExportProjectId] = useState<string | undefined>(undefined);
  const [importDialogOpen, setImportDialogOpen] = useState(false);

  // Studio editor sidebar folder filter
  const [sidebarFolderFilter, setSidebarFolderFilter] = useState<string | 'all' | 'none'>('all');

  const [availableRecordings, setAvailableRecordings] = useState<Recording[]>([]);
  const [activeId, setActiveId] = useState('');
  const [drafts, setDrafts] = useState<Record<string, DialogSegment[]>>({});
  const [speakerNamesByRecording, setSpeakerNames] = useState<Record<string, Record<string, string>>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [speakerFilter, setSpeakerFilter] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'naskah' | 'waktu'>('naskah');
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioError, setAudioError] = useState('');
  const [audioSources, setAudioSources] = useState<Record<string, string>>({});
  const [uploadOpen, setUploadOpen] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingInspection, setPendingInspection] = useState<CloudAudioInspectionResult | null>(null);
  const [selectedCloudMode, setSelectedCloudMode] = useState<'preview' | 'paid'>('preview');
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState('');
  const [uploadTargetRecordingId, setUploadTargetRecordingId] = useState<string | null>(null);
  const [startDialogBusy, setStartDialogBusy] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [infoPage, setInfoPage] = useState<InfoPage>(null);
  const [authGateOpen, setAuthGateOpen] = useState(false);
  const [authGateMode, setAuthGateMode] = useState<AuthGateMode>('signup');
  const [authGateContext, setAuthGateContext] = useState<AuthGateContext>('default');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [toast, setToast] = useState('');
  const openAuthGate = useCallback((mode: AuthGateMode = 'signup', context: AuthGateContext = 'default') => {
    setAuthGateMode(mode);
    setAuthGateContext(context);
    setAuthGateOpen(true);
    setMobileNavOpen(false);
  }, []);
  const [cloudConfig, setCloudConfig] = useState<CloudRuntimeConfig | null>(null);
  const [cloudQuota, setCloudQuota] = useState<CloudQuotaSummary | null>(null);
  const [cloudPanelMetaByRecording, setCloudPanelMetaByRecording] = useState<
    Record<string, { uploadPercent?: number; connectionWarning?: string | null; errorMessage?: string | null }>
  >({});
  const [conflictSegmentsByRecording, setConflictSegmentsByRecording] = useState<
    Record<string, DialogSegment[]>
  >({});
  const [saveStatus, setSaveStatus] = useState<WorkspaceSaveStatus>('idle');
  const [historyByRecording, setHistoryByRecording] = useState<Record<string, RecordingEditorHistory>>({});
  const [selectedSegmentId, setSelectedSegmentId] = useState<number | null>(null);
  const [findReplaceOpen, setFindReplaceOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [followPlayback, setFollowPlayback] = useState(true);
  const [followPausedByUser, setFollowPausedByUser] = useState(false);
  const [waveformPeaks, setWaveformPeaks] = useState<number[] | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const objectUrls = useRef<string[]>([]);
  const audioFiles = useRef<Record<string, Blob>>({});
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const availableRecordingsRef = useRef(availableRecordings);
  availableRecordingsRef.current = availableRecordings;
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const speakerNamesRef = useRef(speakerNamesByRecording);
  speakerNamesRef.current = speakerNamesByRecording;
  const pollAttemptRef = useRef<Record<string, number>>({});
  const inFlightPollRef = useRef<Set<string>>(new Set());
  const handledAuthIntentRef = useRef(false);
  const hasSavedOnceRef = useRef(false);
  const historyByRecordingRef = useRef(historyByRecording);
  historyByRecordingRef.current = historyByRecording;
  const restoredPlaybackIdRef = useRef<string | null>(null);
  const lastPersistedTimeRef = useRef<number>(-1);
  const quoteJumpTargetRef = useRef<{ recordingId: string; seconds: number; autoplay: boolean } | null>(null);
  const shortcutHandlersRef = useRef<{
    hasOpenModal: boolean;
    togglePlay: () => void;
    skip: (deltaSec: number) => void;
    jumpSegment: (direction: -1 | 1) => void;
    undo: () => void;
    redo: () => void;
    openFindReplace: () => void;
  } | null>(null);

  const active = availableRecordings.find(item => item.id === activeId) ?? availableRecordings[0] ?? recordings[0];
  const effectiveId = active?.id ?? '';
  const segments = drafts[effectiveId] ?? active?.segments ?? [];
  const speakerNames = speakerNamesByRecording[effectiveId] ?? {};
  const audioSrc = audioSources[effectiveId];
  const isCustom = Boolean(audioSrc);

  const activeProjectTitle = activeProjectId === 'demo'
    ? t('Mode contoh')
    : dashboardProjects.find(p => p.id === activeProjectId)?.title ?? t('Rekaman saya');

  // Filter recordings for active project in Studio
  const baseProjectRecordings = activeProjectId === 'demo'
    ? availableRecordings.filter(r => isDemoRecordingId(r.id))
    : activeProjectId
      ? availableRecordings.filter(r => r.projectId === activeProjectId)
      : availableRecordings.filter(r => !isDemoRecordingId(r.id));

  const displayedProjectRecordings = baseProjectRecordings.filter(rec => {
    if (activeProjectId === 'demo') return true;
    if (sidebarFolderFilter === 'all') return true;
    if (sidebarFolderFilter === 'none') return !rec.folderId;
    return rec.folderId === sidebarFolderFilter;
  });

  const activeProjectFolders = folders.filter(f => f.projectId === activeProjectId);
  const activeFolder = active?.folderId ? folders.find(f => f.id === active.folderId) : undefined;

  const refreshDashboardData = async () => {
    try {
      const [summaries, recents, stats, folderList, tagList, quoteList] = await Promise.all([
        listProjectSummaries(),
        listRecentRecordings(6),
        getWorkspaceStats(),
        listFolders(),
        listAllTags(),
        listQuotes(),
      ]);
      setDashboardProjects(summaries);
      setDashboardRecents(recents);
      setDashboardStats(stats);
      setFolders(folderList);
      setAllTags(tagList);
      setQuotes(quoteList);
      return summaries;
    } catch {
      return [];
    }
  };

  useEffect(() => () => {
    objectUrls.current.forEach(url => URL.revokeObjectURL(url));
    clearTimeout(toastTimer.current);
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadWorkspace().then(async saved => {
      if (cancelled) return;
      if (saved) {
        const restoredSources: Record<string, string> = {};
        audioFiles.current = saved.audioFiles ?? {};
        Object.entries(audioFiles.current).forEach(([id, blob]) => {
          const url = URL.createObjectURL(blob);
          objectUrls.current.push(url);
          restoredSources[id] = url;
        });
        if (saved.recordings?.length) {
          setAvailableRecordings(saved.recordings);
          const chosenRec = (saved.activeId ? saved.recordings.find(item => item.id === saved.activeId) : undefined)
            ?? saved.recordings[0];
          setActiveId(chosenRec.id);
          if (chosenRec.projectId) setActiveProjectId(chosenRec.projectId);
        }
        if (saved.folders?.length) {
          setFolders(saved.folders);
        }
        if (saved.quotes) {
          setQuotes(saved.quotes);
        }
        setDrafts(saved.drafts ?? {});
        setSpeakerNames(saved.speakerNames ?? {});
        setAudioSources(restoredSources);
      }
      await refreshDashboardData();
    }).catch(() => notify(t('Draf lokal tidak dapat dipulihkan.'))).finally(() => { if (!cancelled) setWorkspaceReady(true); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!workspaceReady) return;
    const trackStatus = activeProjectId !== 'demo' && !isDemoRecordingId(effectiveId);
    if (!trackStatus) {
      setSaveStatus('idle');
    }
    const timer = window.setTimeout(() => {
      if (trackStatus) setSaveStatus('saving');
      saveWorkspace({
        recordings: availableRecordings,
        drafts,
        speakerNames: speakerNamesByRecording,
        audioFiles: audioFiles.current,
        activeId: effectiveId || undefined,
        selectedModel: 'tiny',
      })
        .then(() => {
          if (trackStatus) {
            hasSavedOnceRef.current = true;
            setSaveStatus('saved');
          }
        })
        .catch(() => {
          if (trackStatus) setSaveStatus('error');
          notify(t('Draf lokal tidak dapat disimpan. Periksa ruang penyimpanan browser.'));
        });
    }, 500);
    return () => clearTimeout(timer);
  }, [workspaceReady, activeProjectId, availableRecordings, drafts, speakerNamesByRecording, effectiveId]);

  useEffect(() => {
    if (page !== 'studio' || studioView !== 'editor' || !isCustom || !effectiveId) {
      setWaveformPeaks(null);
      return;
    }
    const blob = audioFiles.current[effectiveId];
    if (!blob) {
      setWaveformPeaks(null);
      return;
    }
    let cancelled = false;
    void extractRealAudioWaveformPeaks(blob).then(peaks => {
      if (!cancelled) setWaveformPeaks(peaks);
    });
    return () => {
      cancelled = true;
    };
  }, [page, studioView, isCustom, effectiveId, audioSrc]);

  useEffect(() => {
    if (!effectiveId) return;
    const duration = active?.durationSec ?? 0;
    if (duration <= 0) return;
    if (restoredPlaybackIdRef.current === effectiveId) return;
    restoredPlaybackIdRef.current = effectiveId;
    try {
      const raw = sessionStorage.getItem(`catetin-playback-pos:${effectiveId}`);
      if (!raw) return;
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) {
        const clamped = Math.max(0, Math.min(parsed, duration));
        setCurrentTime(clamped);
        if (audioRef.current && isCustom) {
          audioRef.current.currentTime = clamped;
        }
      }
    } catch {
      // Ignore sessionStorage errors.
    }
  }, [effectiveId, active?.durationSec, isCustom]);

  useEffect(() => {
    if (!effectiveId || restoredPlaybackIdRef.current !== effectiveId) return;
    if (Math.abs(currentTime - lastPersistedTimeRef.current) < 1 && currentTime !== 0) return;
    lastPersistedTimeRef.current = currentTime;
    try {
      if (currentTime > 0) {
        sessionStorage.setItem(`catetin-playback-pos:${effectiveId}`, String(Math.floor(currentTime)));
      } else {
        sessionStorage.removeItem(`catetin-playback-pos:${effectiveId}`);
      }
    } catch {
      // Ignore sessionStorage errors.
    }
  }, [effectiveId, currentTime]);

  useEffect(() => {
    if (page !== 'studio' || studioView !== 'editor') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const handlers = shortcutHandlersRef.current;
      if (!handlers) return;
      const action = resolveStudioShortcut(event, {
        isEditableTarget: isEditableDomTarget(event.target),
        hasOpenModal: handlers.hasOpenModal,
      });
      if (!action) return;
      event.preventDefault();
      if (action === 'toggle-play') handlers.togglePlay();
      else if (action === 'skip-back') handlers.skip(-5);
      else if (action === 'skip-forward') handlers.skip(5);
      else if (action === 'prev-segment') handlers.jumpSegment(-1);
      else if (action === 'next-segment') handlers.jumpSegment(1);
      else if (action === 'undo') handlers.undo();
      else if (action === 'redo') handlers.redo();
      else if (action === 'open-find' || action === 'open-replace') handlers.openFindReplace();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [page, studioView]);

  useEffect(() => {
    const syncPage = () => {
      const next = parseRouteHash(location.hash);
      setPage(next.page);
      setReturnOrderId(next.returnOrderId);
    };
    window.addEventListener('hashchange', syncPage);
    return () => window.removeEventListener('hashchange', syncPage);
  }, []);

  useEffect(() => {
    let active = true;
    void fetchCloudConfig().then(cfg => {
      if (active) setCloudConfig(cfg);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (session.status !== 'authenticated' || !cloudConfig?.cloudEnabled) {
      setCloudQuota(null);
      return;
    }
    let active = true;
    void fetchCloudQuota().then(res => {
      if (!active) return;
      if (res.status === 'success') setCloudQuota(res.data);
    });
    return () => {
      active = false;
    };
  }, [session.status, session.user?.id, cloudConfig?.cloudEnabled]);

  useEffect(() => {
    document.title = page === 'account'
      ? formatDocumentTitle(t('Pusat Akun'))
      : page === 'pricing'
      ? formatDocumentTitle(t('Pilihan Paket & Harga'))
      : page === 'privacy'
      ? formatDocumentTitle(t('Kebijakan Privasi Salinin'))
      : page === 'terms'
      ? formatDocumentTitle(t('Syarat & Ketentuan Salinin'))
      : page === 'studio'
      ? (studioView === 'dashboard'
          ? formatDocumentTitle('Dashboard', { isStudio: true })
          : studioView === 'quotes'
            ? formatDocumentTitle(t('Kutipan'), { isStudio: true })
            : formatDocumentTitle(t(active.title), { isStudio: true }))
      : t('Page title');
    window.scrollTo({ top: 0, behavior: 'instant' });
    requestAnimationFrame(() => document.getElementById('main-content')?.focus({ preventScroll: true }));
  }, [page, studioView, active?.title]);

  useEffect(() => {
    document.title = page === 'account'
      ? formatDocumentTitle(t('Pusat Akun'))
      : page === 'pricing'
      ? formatDocumentTitle(t('Pilihan Paket & Harga'))
      : page === 'privacy'
      ? formatDocumentTitle(t('Kebijakan Privasi Salinin'))
      : page === 'terms'
      ? formatDocumentTitle(t('Syarat & Ketentuan Salinin'))
      : page === 'studio'
      ? (studioView === 'dashboard'
          ? formatDocumentTitle('Dashboard', { isStudio: true })
          : studioView === 'quotes'
            ? formatDocumentTitle(t('Kutipan'), { isStudio: true })
            : formatDocumentTitle(t(active.title), { isStudio: true }))
      : t('Page title');
  }, [language, page, studioView, active?.title]);

  useEffect(() => {
    if (!isPlaying || isCustom || page !== 'studio' || studioView !== 'editor') return;
    const timer = window.setInterval(() => setCurrentTime(time => {
      if (time + playbackSpeed >= active.durationSec) { setIsPlaying(false); return active.durationSec; }
      return time + playbackSpeed;
    }), 1000);
    return () => clearInterval(timer);
  }, [isPlaying, isCustom, playbackSpeed, active?.durationSec, page, studioView]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = playbackSpeed;
  }, [playbackSpeed, audioSrc]);

  useEffect(() => {
    if (page === 'landing') { audioRef.current?.pause(); setIsPlaying(false); }
  }, [page]);

  const notify = (message: string) => {
    clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  };

  const loadRecording = (id: string) => {
    if (id === activeId) return;
    audioRef.current?.pause();
    setActiveId(id);
    setCurrentTime(0);
    setIsPlaying(false);
    setSearchQuery('');
    setSpeakerFilter(null);
    setSelectedSegmentId(null);
    setFollowPausedByUser(false);
    lastPersistedTimeRef.current = -1;
    restoredPlaybackIdRef.current = null;
    setAudioError('');
    setAudioLoading(Boolean(audioSources[id]));
  };

  const openStudio = (sampleId?: string) => {
    if (sampleId) {
      if (!availableRecordings.some(r => r.id === sampleId)) {
        setAvailableRecordings(previous => {
          const needed = recordings.filter(r => r.id === sampleId && !previous.some(p => p.id === r.id));
          return [...previous, ...needed];
        });
      }
      loadRecording(sampleId);
      setActiveProjectId('demo');
      setStudioView('editor');
    } else {
      setStudioView('dashboard');
      void refreshDashboardData();
    }
    setPage('studio');
    if (location.hash !== '#studio') location.hash = 'studio';
  };

  const goHome = () => {
    setPage('landing');
    setStudioView('dashboard');
    setMobileNavOpen(false);
    history.pushState(null, '', location.pathname + location.search);
  };

  const openAccount = () => {
    setPage('account');
    setMobileNavOpen(false);
    if (location.hash !== '#account') location.hash = 'account';
  };

  const openPricing = () => {
    setPage('pricing');
    setMobileNavOpen(false);
    if (location.hash !== '#pricing') location.hash = 'pricing';
  };

  useEffect(() => {
    if (page !== 'landing' && page !== 'pricing') {
      setScrollProgress(0);
      return;
    }
    let raf: number | null = null;
    const update = () => {
      raf = null;
      const docH = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const pct = Math.min(100, Math.max(0, ((window.scrollY || 0) / docH) * 100));
      setScrollProgress(pct);
    };
    const onScroll = () => {
      if (raf === null) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (raf !== null) cancelAnimationFrame(raf);
    };
  }, [page]);

  const handleOpenProject = (projectId: string) => {
    setActiveProjectId(projectId);
    setSidebarFolderFilter('all');
    const recs = availableRecordings.filter(r => r.projectId === projectId);
    if (recs.length > 0) {
      loadRecording(recs[0].id);
    }
    setStudioView('editor');
  };

  const handleOpenRecentRecording = (recordingId: string, projectId?: string) => {
    if (projectId) setActiveProjectId(projectId);
    setSidebarFolderFilter('all');
    loadRecording(recordingId);
    setStudioView('editor');
  };

  const handleTryDemo = () => {
    setAvailableRecordings(previous => {
      const existingIds = new Set(previous.map(p => p.id));
      const needed = recordings.filter(r => !existingIds.has(r.id));
      return [...previous, ...needed];
    });
    loadRecording('wawancara');
    setActiveProjectId('demo');
    setStudioView('editor');
  };

  const handleCreateProject = async (title: string) => {
    const created = await createProject(title);
    await refreshDashboardData();
    setActiveProjectId(created.id);
    notify(t('Project berhasil dibuat.'));
  };

  const handleOpenUpload = (projectId?: string, _folderId?: string | null) => {
    setPendingFile(null);
    setPendingInspection(null);
    setUploadTargetRecordingId(null);
    setUploadNotice(null);
    setUploadError('');
    if (projectId && projectId !== 'demo') {
      setTargetProjectId(projectId);
    } else if (dashboardProjects.length > 0) {
      setTargetProjectId(dashboardProjects[0].id);
    } else {
      setTargetProjectId('default');
    }
    const canPreview = Boolean(cloudConfig?.previewAvailable && !cloudQuota?.previewUsed);
    setSelectedCloudMode(canPreview ? 'preview' : 'paid');
    setNewProjectTitleForUpload('');
    setUploadOpen(true);
  };

  const handleCreateOrUpdateFolder = async (name: string) => {
    if (folderDialogEditingFolder) {
      await renameFolder(folderDialogEditingFolder.id, name);
      notify(t('Folder berhasil diperbarui.'));
    } else {
      const targetProj = folderDialogTargetProjectId || activeProjectId || (dashboardProjects[0]?.id ?? 'project-default');
      await createFolder(targetProj, name);
      notify(t('Folder berhasil dibuat.'));
    }
    await refreshDashboardData();
  };

  const handleDeleteFolderAction = async (folderId: string) => {
    await deleteFolder(folderId);
    setAvailableRecordings(prev => prev.map(r => r.folderId === folderId ? { ...r, folderId: null } : r));
    if (sidebarFolderFilter === folderId) setSidebarFolderFilter('all');
    await refreshDashboardData();
    notify(t('Folder berhasil dihapus.'));
  };

  const handleSaveTagsAction = async (tags: string[]) => {
    if (!tagDialogTargetRecording) return;
    await setRecordingTags(tagDialogTargetRecording.id, tags);
    setAvailableRecordings(prev => prev.map(r => r.id === tagDialogTargetRecording.id ? { ...r, tags } : r));
    await refreshDashboardData();
    notify(t('Tag berhasil diperbarui.'));
  };

  const handleMoveFolderAction = async (folderId: string | null) => {
    if (!moveFolderTargetRecording) return;
    await setRecordingFolder(moveFolderTargetRecording.id, folderId);
    setAvailableRecordings(prev => prev.map(r => r.id === moveFolderTargetRecording.id ? { ...r, folderId } : r));
    await refreshDashboardData();
    notify(t('Rekaman berhasil dipindahkan.'));
  };

  const seek = (seconds: number) => {
    const time = Math.max(0, Math.min(seconds, active.durationSec));
    setCurrentTime(time);
    if (audioRef.current && isCustom) audioRef.current.currentTime = time;
  };

  const handleSkip = (deltaSec: number) => {
    seek(currentTime + deltaSec);
  };

  const togglePlay = async () => {
    if (audioLoading || !active.durationSec) return;
    if (currentTime >= active.durationSec) seek(0);
    if (isCustom) {
      if (isPlaying) audioRef.current?.pause();
      else try { await audioRef.current?.play(); } catch { setAudioError(t("Rekaman tidak dapat diputar. Coba berkas MP3 atau WAV lain.")); }
    } else setIsPlaying(value => !value);
  };

  const markRecordingEdited = (recordingId: string) => {
    setAvailableRecordings(previous =>
      previous.map(rec =>
        rec.id === recordingId
          ? {
              ...rec,
              updatedAt: Date.now(),
              transcriptMeta: { ...rec.transcriptMeta, userEdited: true },
            }
          : rec
      )
    );
  };

  const pushCurrentHistory = (recordingId: string) => {
    if (!recordingId) return;
    const rec = availableRecordingsRef.current.find(r => r.id === recordingId) ?? active;
    const currentSegments = draftsRef.current[recordingId] ?? rec?.segments ?? [];
    const currentSpeakers = speakerNamesRef.current[recordingId] ?? {};
    setHistoryByRecording(prev => ({
      ...prev,
      [recordingId]: pushEditorHistory(prev[recordingId], {
        segments: currentSegments,
        speakerNames: currentSpeakers,
      }),
    }));
  };

  const applyHistorySnapshot = (
    recordingId: string,
    nextSegments: DialogSegment[],
    nextSpeakerNames: Record<string, string>
  ) => {
    setDrafts(prev => ({ ...prev, [recordingId]: nextSegments }));
    setSpeakerNames(prev => ({ ...prev, [recordingId]: nextSpeakerNames }));
    setAvailableRecordings(prev =>
      prev.map(rec =>
        rec.id === recordingId
          ? {
              ...rec,
              segments: nextSegments,
              updatedAt: Date.now(),
              transcriptMeta: { ...rec.transcriptMeta, userEdited: true },
            }
          : rec
      )
    );
  };

  const handleUndo = () => {
    if (!effectiveId) return;
    const currentSegments = draftsRef.current[effectiveId] ?? active.segments;
    const currentSpeakers = speakerNamesRef.current[effectiveId] ?? {};
    const undone = undoEditorHistory(historyByRecordingRef.current[effectiveId], {
      segments: currentSegments,
      speakerNames: currentSpeakers,
    });
    if (!undone) return;
    setHistoryByRecording(prev => ({ ...prev, [effectiveId]: undone.history }));
    applyHistorySnapshot(effectiveId, undone.snapshot.segments, undone.snapshot.speakerNames);
    notify(t('Perubahan diurungkan.'));
  };

  const handleRedo = () => {
    if (!effectiveId) return;
    const currentSegments = draftsRef.current[effectiveId] ?? active.segments;
    const currentSpeakers = speakerNamesRef.current[effectiveId] ?? {};
    const redone = redoEditorHistory(historyByRecordingRef.current[effectiveId], {
      segments: currentSegments,
      speakerNames: currentSpeakers,
    });
    if (!redone) return;
    setHistoryByRecording(prev => ({ ...prev, [effectiveId]: redone.history }));
    applyHistorySnapshot(effectiveId, redone.snapshot.segments, redone.snapshot.speakerNames);
    notify(t('Perubahan diulangi.'));
  };

  const updateText = (id: number, text: string) => {
    const currentSegments = draftsRef.current[effectiveId] ?? active.segments;
    const existing = currentSegments.find(s => s.id === id);
    if (!existing || existing.text === text) return;
    pushCurrentHistory(effectiveId);
    setDrafts(previous => ({
      ...previous,
      [effectiveId]: (previous[effectiveId] ?? active.segments).map(s => (s.id === id ? { ...s, text } : s)),
    }));
    markRecordingEdited(effectiveId);
  };

  const addSegment = () => {
    const lastTime = segments.at(-1)?.seconds ?? -1;
    const seconds = Math.floor(Math.max(currentTime, lastTime + 1));
    if (active.durationSec && seconds >= active.durationSec) { notify(t("Naskah sudah mencapai akhir rekaman. Edit segmen yang ada.")); return; }
    pushCurrentHistory(effectiveId);
    const id = Math.max(0, ...segments.map(s => s.id)) + 1;
    setDrafts(previous => ({ ...previous, [effectiveId]: [...(previous[effectiveId] ?? active.segments), { id, seconds, time: formatSeconds(seconds), speaker: 'Pembicara', text: '' }] }));
    markRecordingEdited(effectiveId);
    requestAnimationFrame(() => {
      const fields = document.querySelectorAll<HTMLElement>('.segment-text');
      fields[fields.length - 1]?.focus();
    });
  };

  const handleReassignSegmentSpeaker = (segmentId: number, newSpeaker: string) => {
    const currentSegments = draftsRef.current[effectiveId] ?? active.segments;
    const result = reassignSegmentSpeaker(currentSegments, segmentId, newSpeaker);
    if (!result.changed) return;
    pushCurrentHistory(effectiveId);
    setDrafts(previous => ({ ...previous, [effectiveId]: result.segments }));
    markRecordingEdited(effectiveId);
    notify(t('Pembicara segmen ini diperbarui.'));
  };

  const handleSplitSegment = (input: {
    segmentId: number;
    leftText: string;
    rightText: string;
    splitSeconds: number;
    leftWords?: TranscriptWord[];
    rightWords?: TranscriptWord[];
    timestampApproximate?: boolean;
  }) => {
    const currentSegments = draftsRef.current[effectiveId] ?? active.segments;
    const result = splitSegment(currentSegments, {
      ...input,
      recordingDurationSec: active.durationSec,
    });
    if (!result.ok) {
      if (result.error === 'LOCKED_SEGMENT') notify(t('Segmen yang terkunci tidak dapat dibagi.'));
      else if (result.error === 'EMPTY_SPLIT_TEXT') notify(t('Kedua bagian teks tidak boleh kosong.'));
      else if (result.error === 'INVALID_SPLIT_TIME') notify(t('Waktu pemisahan harus berada dalam rentang segmen.'));
      else notify(t('Segmen tidak ditemukan.'));
      return;
    }
    pushCurrentHistory(effectiveId);
    setDrafts(previous => ({ ...previous, [effectiveId]: result.segments }));
    setSelectedSegmentId(result.newSegmentId);
    markRecordingEdited(effectiveId);
    notify(t('Segmen berhasil dibagi menjadi dua.'));
  };

  const handleMergeWithNext = (segmentId: number, chosenSpeaker?: string) => {
    const currentSegments = draftsRef.current[effectiveId] ?? active.segments;
    const result = mergeWithNextSegment(currentSegments, segmentId, chosenSpeaker);
    if (!result.ok) {
      if (result.error === 'LOCKED_SEGMENT') notify(t('Segmen yang terkunci tidak dapat digabung.'));
      else if (result.error === 'NO_NEXT_SEGMENT') notify(t('Tidak ada segmen berikutnya untuk digabung.'));
      else if (result.error === 'SPEAKER_CONFIRMATION_REQUIRED') notify(t('Pilih pembicara untuk hasil penggabungan.'));
      else notify(t('Segmen tidak ditemukan.'));
      return;
    }
    pushCurrentHistory(effectiveId);
    setDrafts(previous => ({ ...previous, [effectiveId]: result.segments }));
    setSelectedSegmentId(result.mergedSegmentId);
    markRecordingEdited(effectiveId);
    notify(t('Dua segmen berhasil digabung.'));
  };

  const handleReplaceOne = (input: {
    query: string;
    replacement: string;
    caseSensitive: boolean;
    segmentId: number;
    matchIndex: number;
  }) => {
    const currentSegments = draftsRef.current[effectiveId] ?? active.segments;
    const result = replaceTranscriptMatch(currentSegments, {
      query: input.query,
      replacement: input.replacement,
      caseSensitive: input.caseSensitive,
      target: { segmentId: input.segmentId, matchIndex: input.matchIndex },
    });
    if (result.replacedCount === 0) return;
    pushCurrentHistory(effectiveId);
    setDrafts(previous => ({ ...previous, [effectiveId]: result.segments }));
    setSelectedSegmentId(input.segmentId);
    markRecordingEdited(effectiveId);
    notify(t('1 kecocokan diganti.'));
  };

  const handleReplaceAll = (input: {
    query: string;
    replacement: string;
    caseSensitive: boolean;
  }) => {
    const currentSegments = draftsRef.current[effectiveId] ?? active.segments;
    const result = replaceTranscriptMatch(currentSegments, {
      query: input.query,
      replacement: input.replacement,
      caseSensitive: input.caseSensitive,
      target: 'all',
    });
    if (result.replacedCount === 0) {
      notify(t('Tidak ada kecocokan untuk diganti.'));
      return;
    }
    pushCurrentHistory(effectiveId);
    setDrafts(previous => ({ ...previous, [effectiveId]: result.segments }));
    markRecordingEdited(effectiveId);
    notify(t('{count} kecocokan diganti.', { count: result.replacedCount }));
  };

  const handleJumpSegment = (direction: -1 | 1) => {
    const unlocked = segments.filter(s => !s.locked);
    if (unlocked.length === 0) return;
    const currentIdx = selectedSegmentId !== null
      ? unlocked.findIndex(s => s.id === selectedSegmentId)
      : unlocked.findIndex(s => s.seconds >= currentTime - 0.5);
    let targetIdx: number;
    if (currentIdx < 0) {
      targetIdx = direction === 1 ? 0 : unlocked.length - 1;
    } else {
      targetIdx = Math.max(0, Math.min(unlocked.length - 1, currentIdx + direction));
    }
    const target = unlocked[targetIdx];
    if (!target) return;
    setSelectedSegmentId(target.id);
    seek(target.seconds);
  };

  const handleOpenFindReplace = () => {
    setFindReplaceOpen(true);
    requestAnimationFrame(() => {
      findInputRef.current?.focus();
    });
  };

  const handleRequestSaveQuote = (input: {
    segment: DialogSegment;
    speakerLabel: string;
    selectedText: string;
    selectionStart?: number;
    selectionEnd?: number;
  }) => {
    if (!active || activeProjectId === 'demo' || isDemoRecordingId(active.id)) {
      notify(t('Simpan kutipan hanya tersedia di project rekaman milikmu.'));
      return;
    }
    const targetProject = active.projectId || activeProjectId || 'project-default';
    const segIdx = segments.findIndex(s => s.id === input.segment.id);
    const nextSegmentStartSec = segIdx >= 0 ? segments[segIdx + 1]?.seconds : undefined;
    const draft = createQuoteDraftFromSegment({
      projectId: targetProject,
      recording: active,
      segment: input.segment,
      speakerLabel: input.speakerLabel,
      selectedText: input.selectedText,
      selectionStart: input.selectionStart,
      selectionEnd: input.selectionEnd,
      nextSegmentStartSec,
    });
    if (!draft) {
      notify(t('Segmen ini tidak dapat disimpan sebagai kutipan.'));
      return;
    }
    setSaveQuoteDraft(draft);
  };

  const handleConfirmSaveQuote = async (payload: { annotation: string; tags: string[] }) => {
    if (!saveQuoteDraft) return;
    setSaveQuoteBusy(true);
    try {
      const saved = await saveQuote({
        ...saveQuoteDraft,
        annotation: payload.annotation,
        tags: payload.tags,
      });
      setQuotes(prev => [saved, ...prev.filter(q => q.id !== saved.id)]);
      setSaveQuoteDraft(null);
      notify(t('Kutipan tersimpan di project ini.'));
    } catch {
      notify(t('Kutipan gagal disimpan. Periksa ruang penyimpanan browser.'));
    } finally {
      setSaveQuoteBusy(false);
    }
  };

  const handleUpdateQuote = async (quoteId: string, patch: Partial<QuoteRecord>) => {
    try {
      const updated = await updateQuote(quoteId, patch);
      setQuotes(prev => prev.map(q => (q.id === quoteId ? updated : q)));
      notify(t('Kutipan diperbarui.'));
    } catch {
      notify(t('Kutipan gagal diperbarui.'));
    }
  };

  const handleDeleteQuote = async (quoteId: string) => {
    try {
      await deleteQuote(quoteId);
      setQuotes(prev => prev.filter(q => q.id !== quoteId));
      notify(t('Kutipan dihapus.'));
    } catch {
      notify(t('Kutipan gagal dihapus.'));
    }
  };

  const handleJumpToQuoteSource = (target: {
    recordingId: string;
    projectId: string;
    seconds: number;
    segmentId: number | null;
    autoplay?: boolean;
  }) => {
    const rec = availableRecordingsRef.current.find(r => r.id === target.recordingId);
    if (!rec) {
      notify(t('Sumber tidak tersedia.'));
      return;
    }
    const targetProject = target.projectId || rec.projectId || activeProjectId;
    if (targetProject) setActiveProjectId(targetProject);
    setSidebarFolderFilter('all');
    setPage('studio');
    setStudioView('editor');
    if (location.hash !== '#studio') location.hash = 'studio';

    const switchingRecording = target.recordingId !== activeId;
    if (switchingRecording) {
      loadRecording(target.recordingId);
    }
    setSelectedSegmentId(target.segmentId);
    setCurrentTime(Math.max(0, Math.min(target.seconds, rec.durationSec || target.seconds)));

    const hasAudio = Boolean(audioSources[target.recordingId]);
    if (hasAudio && audioRef.current && !switchingRecording) {
      try {
        audioRef.current.currentTime = Math.max(0, Math.min(target.seconds, rec.durationSec || target.seconds));
        if (target.autoplay) {
          void audioRef.current.play().catch(() => {});
        }
      } catch {
        quoteJumpTargetRef.current = {
          recordingId: target.recordingId,
          seconds: target.seconds,
          autoplay: Boolean(target.autoplay),
        };
      }
    } else {
      quoteJumpTargetRef.current = {
        recordingId: target.recordingId,
        seconds: target.seconds,
        autoplay: Boolean(target.autoplay && hasAudio),
      };
    }
  };

  const reloadWorkspaceState = async () => {
    const saved = await loadWorkspace();
    if (saved) {
      const restoredSources: Record<string, string> = {};
      audioFiles.current = saved.audioFiles ?? {};
      Object.entries(audioFiles.current).forEach(([id, blob]) => {
        const url = URL.createObjectURL(blob);
        objectUrls.current.push(url);
        restoredSources[id] = url;
      });
      if (saved.recordings?.length) {
        setAvailableRecordings(saved.recordings);
        const chosenRec = (saved.activeId ? saved.recordings.find(item => item.id === saved.activeId) : undefined)
          ?? saved.recordings[0];
        setActiveId(chosenRec.id);
        if (chosenRec.projectId) setActiveProjectId(chosenRec.projectId);
      }
      if (saved.folders?.length) {
        setFolders(saved.folders);
      }
      if (saved.quotes) {
        setQuotes(saved.quotes);
      }
      setDrafts(saved.drafts ?? {});
      setSpeakerNames(saved.speakerNames ?? {});
      setAudioSources(restoredSources);
    }
    await refreshDashboardData();
  };

  const handleImportSuccess = async () => {
    await reloadWorkspaceState();
    notify(t('Data arsip berhasil dipulihkan'));
  };

  const recording = useLocalRecording({
    activeProjectId: activeProjectId ?? undefined,
    projects: dashboardProjects,
    onSaveSuccess: async (result) => {
      await reloadWorkspaceState();
      setStudioView('editor');
      if (result.recordingId) {
        setActiveId(result.recordingId);
      }
    },
    notify,
  });

  const copyAll = async () => {
    try { await navigator.clipboard.writeText(transcriptText(segments, speakerNames)); notify(t("Naskah berhasil disalin.")); }
    catch { notify(t("Peramban tidak mengizinkan akses clipboard. Gunakan Ekspor teks polos untuk menyimpan naskah.")); }
  };

  const exportAs = (format: 'txt' | 'srt' | 'doc') => {
    if (!segments.length) return;
    downloadTranscript(format, active, segments, speakerNames);
    void recordUsageEvent('transcript_export_completed', sessionRef.current.status === 'authenticated');
    notify(t('Export ready', {format}));
  };

  const chooseFile = async (file?: File) => {
    setUploadError('');
    setPendingFile(null);
    setPendingInspection(null);
    setUploadTargetRecordingId(null);
    if (!file) return;
    if (cloudConfig?.cloudEnabled) {
      const inspection = await inspectCloudAudioFile(file, {
        planTier: cloudQuota?.planTier ?? 'free',
        mode: selectedCloudMode,
      });
      if (!inspection.valid) {
        if (inspection.errorCode === 'empty-file') {
          setUploadError(t("Berkas ini kosong. Pilih rekaman lain."));
          return;
        }
        if (inspection.errorCode === 'exceeds-cloud-limit') {
          const maxMb = Math.round(inspection.maxAllowedBytes / (1024 * 1024));
          const maxMin = Math.round(inspection.maxAllowedDurationSeconds / 60);
          setUploadError(
            t("Berkas melewati batas cloud ({maxMb} MB atau {maxMin} menit).", { maxMb, maxMin })
          );
          return;
        }
        if (inspection.errorCode === 'corrupt-wav') {
          setUploadError(t("Berkas WAV ini bukan PCM 16-bit standar atau headernya rusak."));
          return;
        }
        setUploadError(t("Format berkas belum didukung oleh pemutar audio ini."));
        return;
      }
      setPendingInspection(inspection);
      setPendingFile(file);
      return;
    }

    const inspection = await inspectAudioFile(file);
    if (!inspection.valid) {
      if (inspection.errorCode === 'empty-file') { setUploadError(t("Berkas ini kosong. Pilih rekaman lain.")); return; }
      if (inspection.errorCode === 'exceeds-safe-limit') {
        const maxMb = Math.round(inspection.maxAllowedBytes / (1024 * 1024));
        const maxMin = Math.round(inspection.maxAllowedDurationSeconds / 60);
        setUploadError(t("Berkas melewati batas pengaman pemutar browser ({maxMb} MB atau {maxMin} menit untuk format ini).", { maxMb, maxMin }));
        return;
      }
      if (inspection.errorCode === 'unverified-duration') {
        setUploadError(t("Durasi berkas terkompresi tidak dapat diverifikasi dengan aman sebelum dekode."));
        return;
      }
      if (inspection.errorCode === 'corrupt-wav' || inspection.errorCode === 'unsupported-wav-codec') {
        setUploadError(t("Berkas WAV ini bukan PCM 16-bit standar atau headernya rusak."));
        return;
      }
      setUploadError(t("Format berkas belum didukung oleh pemutar audio ini."));
      return;
    }
    setPendingInspection({
      valid: true,
      errorCode: null,
      mimeType: file.type || 'audio/mpeg',
      sizeBytes: file.size,
      durationSeconds: inspection.durationSeconds,
      durationVerified: inspection.durationSeconds !== null && inspection.durationSeconds > 0,
      maxAllowedBytes: inspection.maxAllowedBytes,
      maxAllowedDurationSeconds: inspection.maxAllowedDurationSeconds,
    });
    setPendingFile(file);
  };

  const importAudioAndReturn = async (): Promise<Recording | null> => {
    if (!pendingFile) return null;

    let chosenProjectId = targetProjectId;
    if (chosenProjectId === 'new' || chosenProjectId === 'default' || !chosenProjectId) {
      const titleToUse =
        chosenProjectId === 'new'
          ? newProjectTitleForUpload.trim() || t("Rekaman saya")
          : t("Rekaman saya");
      const existingDefault =
        chosenProjectId === 'default'
          ? dashboardProjects.find(p => p.id === 'project-default' || p.title === t("Rekaman saya"))
          : undefined;
      if (existingDefault) {
        chosenProjectId = existingDefault.id;
      } else {
        const created = await createProject(titleToUse);
        chosenProjectId = created.id;
      }
    }

    const id = `local-${Date.now()}`;
    const source = URL.createObjectURL(pendingFile);
    objectUrls.current.push(source);
    audioFiles.current[id] = pendingFile;
    const now = Date.now();
    const initialDuration =
      pendingInspection?.durationVerified && pendingInspection.durationSeconds
        ? pendingInspection.durationSeconds
        : 0;
    const newRec: Recording = {
      id,
      title: pendingFile.name.replace(/\.[^.]+$/, ''),
      filename: pendingFile.name,
      category: t("Rekaman saya"),
      durationSec: initialDuration,
      segments: [],
      projectId: chosenProjectId,
      folderId: null,
      tags: [],
      createdAt: now,
      updatedAt: now,
    };
    audioRef.current?.pause();
    setAvailableRecordings(previous => [...previous.filter(r => r.id !== id), newRec]);
    setAudioSources(previous => ({ ...previous, [id]: source }));
    setActiveId(id);
    setActiveProjectId(chosenProjectId);
    setSidebarFolderFilter('all');
    setCurrentTime(0);
    setIsPlaying(false);
    setAudioLoading(true);
    setAudioError('');
    setSearchQuery('');
    setSpeakerFilter(null);
    setUploadOpen(false);
    setPendingFile(null);
    setPendingInspection(null);
    setUploadNotice(null);
    setStudioView('editor');
    setPage('studio');
    if (location.hash !== '#studio') location.hash = 'studio';
    void refreshDashboardData();
    return newRec;
  };

  const importAudio = async () => {
    await importAudioAndReturn();
  };

  const refreshCloudQuota = useCallback(async () => {
    if (sessionRef.current.status !== 'authenticated' || !cloudConfig?.cloudEnabled) return;
    const res = await fetchCloudQuota();
    if (res.status === 'success') setCloudQuota(res.data);
  }, [cloudConfig?.cloudEnabled]);

  const applyCloudJobToRecording = useCallback(
    async (job: CloudJobDto, fallbackRecordingId?: string, showToast = false) => {
      const targetRec =
        (job.recordingId
          ? availableRecordingsRef.current.find(r => r.id === job.recordingId)
          : undefined) ??
        availableRecordingsRef.current.find(r => r.cloudJob?.jobId === job.id) ??
        (fallbackRecordingId
          ? availableRecordingsRef.current.find(r => r.id === fallbackRecordingId)
          : undefined);

      if (!targetRec) return;
      const targetRecordingId = targetRec.id;
      const now = Date.now();

      setCloudPanelMetaByRecording(prev => ({
        ...prev,
        [targetRecordingId]: { ...prev[targetRecordingId], connectionWarning: null, errorMessage: null },
      }));

      if (job.status === 'ready' && job.transcript) {
        const mappedSegments = cloudTranscriptToDialogSegments(job.transcript);
        const existingSegments = draftsRef.current[targetRecordingId] ?? targetRec.segments ?? [];
        const previousPreviewLocked = isTranscriptPreviewLocked(existingSegments, targetRec.transcriptMeta);
        const nowUnlocked = !(job.mode === 'preview' && !job.previewUnlocked);
        const reconciled = reconcileCloudTranscriptDraft(existingSegments, mappedSegments, {
          userEdited: Boolean(targetRec.transcriptMeta?.userEdited),
          previousPreviewLocked,
          nowUnlocked,
        });

        if (reconciled.action === 'conflict') {
          setConflictSegmentsByRecording(prev => ({
            ...prev,
            [targetRecordingId]: reconciled.pendingSegments,
          }));
          setAvailableRecordings(previous =>
            previous.map(rec =>
              rec.id === targetRecordingId
                ? {
                    ...rec,
                    durationSec: rec.durationSec || job.probedDurationSeconds,
                    cloudJob: {
                      jobId: job.id,
                      mode: job.mode,
                      status: 'ready',
                      previewUnlocked: job.previewUnlocked,
                      probedDurationSeconds: job.probedDurationSeconds,
                      settledSeconds: job.settledSeconds,
                      updatedAt: now,
                      lastAppliedJobId: rec.cloudJob?.lastAppliedJobId,
                    },
                  }
                : rec
            )
          );
          if (showToast) {
            notify(t('Hasil transkripsi cloud baru tersedia. Suntingan manualmu tetap aman.'));
          }
        } else {
          setConflictSegmentsByRecording(prev => {
            if (!(targetRecordingId in prev)) return prev;
            const next = { ...prev };
            delete next[targetRecordingId];
            return next;
          });
          setDrafts(previous => ({ ...previous, [targetRecordingId]: reconciled.segments }));
          setAvailableRecordings(previous =>
            previous.map(rec =>
              rec.id === targetRecordingId
                ? {
                    ...rec,
                    segments: reconciled.segments,
                    durationSec: rec.durationSec || job.probedDurationSeconds,
                    updatedAt: now,
                    transcriptMeta: {
                      provider: job.transcript!.provider,
                      language: job.transcript!.language,
                      durationSeconds: job.transcript!.durationSeconds,
                      previewState:
                        job.mode === 'preview' && !job.previewUnlocked ? 'preview_locked' : 'full',
                      userEdited: reconciled.action === 'merge_unlock' ? true : false,
                    },
                    cloudJob: {
                      jobId: job.id,
                      mode: job.mode,
                      status: 'ready',
                      previewUnlocked: job.previewUnlocked,
                      probedDurationSeconds: job.probedDurationSeconds,
                      settledSeconds: job.settledSeconds,
                      updatedAt: now,
                      lastAppliedJobId: job.id,
                    },
                  }
                : rec
            )
          );
          if (showToast) {
            notify(t('Transkripsi cloud selesai dan siap diedit.'));
          }
        }
        delete pollAttemptRef.current[job.id];
        setTurnstileToken(null);
        void refreshCloudQuota();
      } else if (job.status === 'failed') {
        const failMessage = t('Transkripsi cloud gagal. Kuota Anda telah dikembalikan otomatis.');
        setAvailableRecordings(previous =>
          previous.map(rec =>
            rec.id === targetRecordingId
              ? {
                  ...rec,
                  cloudJob: {
                    jobId: job.id,
                    mode: job.mode,
                    status: 'failed',
                    errorCode: job.errorCode,
                    errorMessage: failMessage,
                    probedDurationSeconds: job.probedDurationSeconds,
                    updatedAt: now,
                  },
                }
              : rec
          )
        );
        setCloudPanelMetaByRecording(prev => ({
          ...prev,
          [targetRecordingId]: { ...prev[targetRecordingId], errorMessage: failMessage },
        }));
        delete pollAttemptRef.current[job.id];
        void refreshCloudQuota();
      } else if (job.status === 'queued' || job.status === 'transcribing') {
        setAvailableRecordings(previous =>
          previous.map(rec =>
            rec.id === targetRecordingId
              ? {
                  ...rec,
                  cloudJob: {
                    jobId: job.id,
                    mode: job.mode,
                    status: job.status,
                    previewUnlocked: job.previewUnlocked,
                    probedDurationSeconds: job.probedDurationSeconds,
                    updatedAt: now,
                    lastAppliedJobId: rec.cloudJob?.lastAppliedJobId,
                  },
                }
              : rec
          )
        );
      }
    },
    [refreshCloudQuota]
  );

  const pollSingleCloudJob = useCallback(
    async (jobId: string, recordingId: string, manual = false) => {
      if (inFlightPollRef.current.has(jobId)) return;
      inFlightPollRef.current.add(jobId);
      try {
        const poll = await getCloudTranscriptionJob(jobId);
        if (poll.status === 'error') {
          const msg = t('Koneksi terputus saat memeriksa status. Transkripsi tetap diproses di server.');
          setCloudPanelMetaByRecording(prev => ({
            ...prev,
            [recordingId]: { ...prev[recordingId], connectionWarning: msg },
          }));
          if (manual) notify(msg);
          return;
        }
        await applyCloudJobToRecording(poll.data, recordingId, true);
      } finally {
        inFlightPollRef.current.delete(jobId);
      }
    },
    [applyCloudJobToRecording]
  );

  const syncAllCloudJobs = useCallback(async () => {
    if (sessionRef.current.status !== 'authenticated' || !cloudConfig?.cloudEnabled) return;
    const res = await listCloudJobs();
    if (res.status !== 'success') return;
    for (const job of res.data) {
      const targetRec =
        (job.recordingId
          ? availableRecordingsRef.current.find(r => r.id === job.recordingId)
          : undefined) ?? availableRecordingsRef.current.find(r => r.cloudJob?.jobId === job.id);
      if (!targetRec) continue;
      if (job.status === 'ready') {
        const unlockedChanged =
          Boolean(job.previewUnlocked) !== Boolean(targetRec.cloudJob?.previewUnlocked);
        const notAppliedYet = targetRec.cloudJob?.lastAppliedJobId !== job.id;
        if (notAppliedYet || unlockedChanged) {
          await pollSingleCloudJob(job.id, targetRec.id, false);
        }
      } else if (job.status === 'queued' || job.status === 'transcribing' || job.status === 'failed') {
        await applyCloudJobToRecording(job, targetRec.id, false);
      }
    }
  }, [cloudConfig?.cloudEnabled, applyCloudJobToRecording, pollSingleCloudJob]);

  // Reconcile cloud jobs on workspace ready, login, and tab visibility regain
  useEffect(() => {
    if (!workspaceReady || session.status !== 'authenticated' || !cloudConfig?.cloudEnabled) return;
    void syncAllCloudJobs();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncAllCloudJobs();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [workspaceReady, session.status, session.user?.id, cloudConfig?.cloudEnabled, syncAllCloudJobs]);

  // Visibility-aware self-scheduling bounded-backoff background poller keyed on activePollSignature
  const activePollSignature = availableRecordings
    .filter(
      r =>
        r.cloudJob?.jobId &&
        !r.cloudJob.jobId.startsWith('pending_') &&
        (r.cloudJob.status === 'queued' || r.cloudJob.status === 'transcribing')
    )
    .map(r => `${r.id}:${r.cloudJob!.jobId}`)
    .sort()
    .join('|');

  useEffect(() => {
    if (!workspaceReady || session.status !== 'authenticated' || !cloudConfig?.cloudEnabled) return;
    if (!activePollSignature) return;

    let cancelled = false;
    const timers = new Map<string, number>();
    const entries = activePollSignature.split('|').map(pair => {
      const sep = pair.indexOf(':');
      return { recordingId: pair.slice(0, sep), jobId: pair.slice(sep + 1) };
    });

    const isJobStillActive = (recordingId: string, jobId: string) => {
      const rec = availableRecordingsRef.current.find(r => r.id === recordingId);
      return Boolean(
        rec?.cloudJob?.jobId === jobId &&
          (rec.cloudJob.status === 'queued' || rec.cloudJob.status === 'transcribing')
      );
    };

    const scheduleEntry = (recordingId: string, jobId: string) => {
      if (cancelled || document.visibilityState === 'hidden') return;
      if (!isJobStillActive(recordingId, jobId)) return;
      const existingTimer = timers.get(jobId);
      if (existingTimer !== undefined) clearTimeout(existingTimer);

      const attempt = pollAttemptRef.current[jobId] ?? 0;
      const delay = getNextPollDelayMs(attempt);
      const timer = window.setTimeout(() => {
        timers.delete(jobId);
        if (cancelled || document.visibilityState === 'hidden') return;
        pollAttemptRef.current[jobId] = attempt + 1;
        void pollSingleCloudJob(jobId, recordingId, false).finally(() => {
          if (!cancelled && isJobStillActive(recordingId, jobId)) {
            scheduleEntry(recordingId, jobId);
          }
        });
      }, delay);
      timers.set(jobId, timer);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        for (const entry of entries) {
          if (!timers.has(entry.jobId)) {
            scheduleEntry(entry.recordingId, entry.jobId);
          }
        }
      }
    };

    for (const entry of entries) {
      scheduleEntry(entry.recordingId, entry.jobId);
    }
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, [workspaceReady, session.status, cloudConfig?.cloudEnabled, activePollSignature, pollSingleCloudJob]);

  // Restore pending cloud intent after OAuth redirect (never auto-uploads)
  useEffect(() => {
    if (handledAuthIntentRef.current) return;
    if (!workspaceReady || session.status !== 'authenticated' || !cloudConfig?.cloudEnabled) return;
    const intent = loadPendingCloudIntent();
    if (!intent) return;
    handledAuthIntentRef.current = true;
    clearPendingCloudIntent();
    if (intent.projectId) setTargetProjectId(intent.projectId);
    setSelectedCloudMode(intent.mode);

    const existingRec = intent.recordingId
      ? availableRecordingsRef.current.find(r => r.id === intent.recordingId)
      : undefined;
    const existingBlob = intent.recordingId ? audioFiles.current[intent.recordingId] : undefined;

    if (existingRec && existingBlob) {
      const restoredFile =
        existingBlob instanceof File
          ? existingBlob
          : new File([existingBlob], existingRec.filename || intent.filename || 'recording.mp3', {
              type: existingBlob.type || 'audio/mpeg',
            });
      if (existingRec.projectId) setActiveProjectId(existingRec.projectId);
      setActiveId(existingRec.id);
      setStudioView('editor');
      setPage('studio');
      if (location.hash !== '#studio') location.hash = 'studio';
      setUploadTargetRecordingId(existingRec.id);
      setPendingFile(restoredFile);
      setPendingInspection({
        valid: true,
        errorCode: null,
        mimeType: restoredFile.type || 'audio/mpeg',
        sizeBytes: restoredFile.size,
        durationSeconds: existingRec.durationSec > 0 ? existingRec.durationSec : null,
        durationVerified: existingRec.durationSec > 0,
        maxAllowedBytes: restoredFile.size,
        maxAllowedDurationSeconds: existingRec.durationSec > 0 ? existingRec.durationSec : 180,
      });
      setUploadNotice(t('Kamu sudah masuk. Konfirmasi dan klik tombol mulai untuk memulai transkripsi.'));
      setUploadOpen(true);
      return;
    }

    setUploadTargetRecordingId(null);
    setUploadNotice(
      intent.filename
        ? t('Kamu sudah masuk. Pilih ulang "{file}" untuk melanjutkan transkripsi.', { file: intent.filename })
        : t('Kamu sudah masuk. Pilih berkas audio untuk melanjutkan transkripsi.')
    );
    setUploadOpen(true);
  }, [workspaceReady, session.status, cloudConfig?.cloudEnabled]);

  const handleOpenCloudStartForActive = (preferredMode?: 'preview' | 'paid') => {
    const fileBlob = active ? audioFiles.current[effectiveId] : undefined;
    if (!active || !fileBlob) {
      handleOpenUpload(activeProjectId ?? undefined);
      return;
    }
    const restoredFile =
      fileBlob instanceof File
        ? fileBlob
        : new File([fileBlob], active.filename || 'recording.mp3', {
            type: fileBlob.type || 'audio/mpeg',
          });
    setUploadTargetRecordingId(effectiveId);
    setPendingFile(restoredFile);
    setPendingInspection({
      valid: true,
      errorCode: null,
      mimeType: restoredFile.type || 'audio/mpeg',
      sizeBytes: restoredFile.size,
      durationSeconds: active.durationSec > 0 ? active.durationSec : null,
      durationVerified: active.durationSec > 0,
      maxAllowedBytes: restoredFile.size,
      maxAllowedDurationSeconds: active.durationSec > 0 ? active.durationSec : 180,
    });
    setTargetProjectId(active.projectId ?? 'default');
    const defaultMode: 'preview' | 'paid' =
      preferredMode ?? ((cloudQuota?.remainingSpendableSeconds ?? 0) > 0 ? 'paid' : 'preview');
    setSelectedCloudMode(defaultMode);
    setUploadNotice(null);
    setUploadError('');
    setUploadOpen(true);
  };

  const handleStartCloudTranscription = async (
    mode: 'preview' | 'paid',
    override?: { recording: Recording; file: Blob; inspection?: CloudAudioInspectionResult | null }
  ) => {
    const targetRec = override?.recording ?? active;
    const targetRecordingId = targetRec?.id ?? effectiveId;
    const fileBlob = override?.file ?? audioFiles.current[targetRecordingId];
    if (!fileBlob || !targetRec) {
      setCloudPanelMetaByRecording(prev => ({
        ...prev,
        [targetRecordingId]: {
          errorMessage: t('Pilih atau buka berkas rekaman audio terlebih dahulu untuk mulai transkripsi cloud.'),
        },
      }));
      return;
    }

    const knownDuration =
      (override?.inspection?.durationVerified && override.inspection.durationSeconds) ||
      (targetRec.durationSec > 0 ? targetRec.durationSec : 0);

    if (cloudConfig?.r2UploadEnabled && mode === 'paid' && knownDuration <= 0) {
      const msg = t('Durasi audio belum terbaca di peramban. Tunggu metadata audio dimuat atau konversi berkas ke WAV/MP3 berdurasi valid.');
      setCloudPanelMetaByRecording(prev => ({
        ...prev,
        [targetRecordingId]: { errorMessage: msg },
      }));
      notify(msg);
      return;
    }

    const idempotencyKey = `job_${targetRecordingId}_${Date.now()}`;
    const tempJobId = `pending_${idempotencyKey}`;
    setCloudPanelMetaByRecording(prev => ({
      ...prev,
      [targetRecordingId]: { uploadPercent: 0, connectionWarning: null, errorMessage: null },
    }));
    setAvailableRecordings(previous =>
      previous.map(rec =>
        rec.id === targetRecordingId
          ? {
              ...rec,
              cloudJob: {
                jobId: tempJobId,
                mode,
                status: 'uploading',
                uploadPercent: 0,
                updatedAt: Date.now(),
              },
            }
          : rec
      )
    );

    try {
      let submitRes;
      if (cloudConfig?.r2UploadEnabled) {
        const uploadDurationSeconds =
          knownDuration > 0 ? Math.max(1, Math.round(knownDuration)) : 180;
        const uploadSession = await uploadFileToR2Multipart({
          file: fileBlob,
          mimeType: fileBlob.type || 'audio/mpeg',
          durationSeconds: uploadDurationSeconds,
          mode,
          onProgress: p => {
            setCloudPanelMetaByRecording(prev => ({
              ...prev,
              [targetRecordingId]: { ...prev[targetRecordingId], uploadPercent: p.percent },
            }));
          },
        });
        // Keep status as 'uploading' until submitCloudTranscriptionJob returns a real server job.id
        submitRes = await submitCloudTranscriptionJob({
          mode,
          idempotencyKey,
          uploadSessionId: uploadSession.id,
          recordingId: targetRecordingId,
          workspaceId: targetRec.projectId ?? null,
          language: 'id',
          turnstileToken,
          async: true,
        });
      } else {
        // Keep status as 'uploading' until submitCloudTranscriptionJob returns a real server job.id
        submitRes = await submitCloudTranscriptionJob({
          mode,
          idempotencyKey,
          file: fileBlob,
          filename: targetRec.filename || 'recording.mp3',
          mimeType: fileBlob.type || 'audio/mpeg',
          durationSeconds: knownDuration > 0 ? Math.max(1, Math.round(knownDuration)) : undefined,
          recordingId: targetRecordingId,
          workspaceId: targetRec.projectId ?? null,
          language: 'id',
          turnstileToken,
        });
      }

      if (submitRes.status === 'error') {
        setAvailableRecordings(previous =>
          previous.map(rec =>
            rec.id === targetRecordingId
              ? {
                  ...rec,
                  cloudJob: {
                    jobId: tempJobId,
                    mode,
                    status: 'failed',
                    errorMessage: submitRes.message,
                    updatedAt: Date.now(),
                  },
                }
              : rec
          )
        );
        setCloudPanelMetaByRecording(prev => ({
          ...prev,
          [targetRecordingId]: { errorMessage: submitRes.message },
        }));
        return;
      }

      const job = submitRes.data.job;
      pollAttemptRef.current[job.id] = 0;
      if (job.status === 'queued' || job.status === 'transcribing') {
        await applyCloudJobToRecording(job, targetRecordingId, false);
        notify(t('Transkripsi sedang diproses. Kamu bisa melanjutkan pekerjaan lain.'));
      } else {
        await applyCloudJobToRecording(job, targetRecordingId, true);
      }
    } catch {
      const msg = t('Gagal mengunggah audio ke server pemrosesan audio terenkripsi.');
      setAvailableRecordings(previous =>
        previous.map(rec =>
          rec.id === targetRecordingId
            ? {
                ...rec,
                cloudJob: {
                  jobId: tempJobId,
                  mode,
                  status: 'failed',
                  errorMessage: msg,
                  updatedAt: Date.now(),
                },
              }
            : rec
        )
      );
      setCloudPanelMetaByRecording(prev => ({
        ...prev,
        [targetRecordingId]: { errorMessage: msg },
      }));
    }
  };

  const handleStartFromDialog = async () => {
    if (!pendingFile || startDialogBusy) return;
    const chosenFile = pendingFile;
    const chosenInspection = pendingInspection;
    const chosenMode = selectedCloudMode;
    const existingTargetId = uploadTargetRecordingId;
    setStartDialogBusy(true);
    try {
      const existingRec = existingTargetId
        ? availableRecordingsRef.current.find(r => r.id === existingTargetId)
        : undefined;
      if (existingRec) {
        setUploadOpen(false);
        setPendingFile(null);
        setPendingInspection(null);
        setUploadTargetRecordingId(null);
        setUploadNotice(null);
        void handleStartCloudTranscription(chosenMode, {
          recording: existingRec,
          file: chosenFile,
          inspection: chosenInspection,
        });
        return;
      }
      const createdRec = await importAudioAndReturn();
      if (createdRec) {
        void handleStartCloudTranscription(chosenMode, {
          recording: createdRec,
          file: chosenFile,
          inspection: chosenInspection,
        });
      }
    } finally {
      setStartDialogBusy(false);
    }
  };

  const handleSignInFromStartDialog = async () => {
    let savedRecordingId: string | undefined = uploadTargetRecordingId ?? undefined;
    let savedProjectId: string | undefined = targetProjectId;
    const savedFilename = pendingFile?.name;

    if (pendingFile && !uploadTargetRecordingId) {
      const createdRec = await importAudioAndReturn();
      if (createdRec) {
        savedRecordingId = createdRec.id;
        savedProjectId = createdRec.projectId;
        try {
          await saveWorkspace({
            recordings: [
              ...availableRecordingsRef.current.filter(r => r.id !== createdRec.id),
              createdRec,
            ],
            drafts: draftsRef.current,
            speakerNames: speakerNamesByRecording,
            audioFiles: audioFiles.current,
            activeId: createdRec.id,
            selectedModel: 'tiny',
          });
        } catch {
          // Proceed with auth redirect; user will be prompted to reselect if persistence fails.
        }
      }
    }

    savePendingCloudIntent({
      recordingId: savedRecordingId,
      projectId: savedProjectId,
      mode: selectedCloudMode,
      filename: savedFilename,
    });
    void session.signInWithGoogle();
  };

  const handleOpenCloudCheckout = (rec?: Recording) => {
    const target = rec ?? active;
    if (target && !isDemoRecordingId(target.id)) {
      savePendingCheckoutContext({
        recordingId: target.id,
        jobId: target.cloudJob?.jobId,
        recordingTitle: target.title,
      });
      setCheckoutContext({
        contextId: target.id,
        jobId: target.cloudJob?.jobId,
        title: target.title,
      });
    }
    openPricing();
  };

  const handleReturnToCheckoutRecording = async () => {
    const saved = loadPendingCheckoutContext();
    const recId = saved?.recordingId || checkoutContext?.contextId;
    const jobId = saved?.jobId || checkoutContext?.jobId;
    if (jobId && recId) {
      await pollSingleCloudJob(jobId, recId, false);
    }
    clearPendingCheckoutContext();
    setCheckoutContext(null);
    setReturnOrderId(null);
    if (recId) {
      const found = availableRecordingsRef.current.find(r => r.id === recId);
      if (found) {
        if (found.projectId) setActiveProjectId(found.projectId);
        loadRecording(found.id);
        setStudioView('editor');
        setPage('studio');
        location.hash = '#studio';
        return;
      }
    }
    openStudio();
  };

  const handlePaymentVerified = useCallback(
    (orderId: string) => {
      void refreshCloudQuota();
      const saved = loadPendingCheckoutContext();
      if (saved?.jobId && saved?.recordingId) {
        void pollSingleCloudJob(saved.jobId, saved.recordingId, false);
      } else {
        void syncAllCloudJobs();
      }
      savePendingCheckoutContext({
        recordingId: saved?.recordingId,
        jobId: saved?.jobId,
        recordingTitle: saved?.recordingTitle,
        orderId,
      });
    },
    [refreshCloudQuota, pollSingleCloudJob, syncAllCloudJobs]
  );

  const handleOpenCloudJobFromAccount = async (job: CloudJobDto) => {
    const res = await getCloudTranscriptionJob(job.id);
    if (res.status !== 'success' || !res.data.transcript) {
      notify(res.status === 'error' ? res.message : t('Naskah cloud belum siap dibuka.'));
      return;
    }
    const fullJob = res.data;
    const fullTranscript = fullJob.transcript!;
    const existing =
      (fullJob.recordingId
        ? availableRecordingsRef.current.find(r => r.id === fullJob.recordingId)
        : undefined) ?? availableRecordingsRef.current.find(r => r.cloudJob?.jobId === fullJob.id);

    if (existing) {
      await applyCloudJobToRecording(fullJob, existing.id, false);
      if (existing.projectId) setActiveProjectId(existing.projectId);
      loadRecording(existing.id);
      setStudioView('editor');
      setPage('studio');
      location.hash = '#studio';
      return;
    }

    const mappedSegments = cloudTranscriptToDialogSegments(fullTranscript);
    let targetProjId = dashboardProjects[0]?.id ?? '';
    if (!targetProjId) {
      const created = await createProject(t('Rekaman saya'));
      targetProjId = created.id;
    }
    const newId = fullJob.recordingId || `cloud-${fullJob.id}`;
    const now = Date.now();
    const newRec: Recording = {
      id: newId,
      title:
        fullJob.mode === 'preview'
          ? t('Pratinjau cloud 3 menit')
          : t('Transkrip cloud'),
      filename: `${newId}.audio`,
      category: t('Transkrip cloud'),
      durationSec: fullJob.probedDurationSeconds || fullTranscript.durationSeconds || 0,
      segments: mappedSegments,
      projectId: targetProjId,
      folderId: null,
      tags: [],
      createdAt: fullJob.createdAt,
      updatedAt: now,
      transcriptMeta: {
        provider: fullTranscript.provider,
        language: fullTranscript.language,
        durationSeconds: fullTranscript.durationSeconds,
        previewState: fullJob.mode === 'preview' && !fullJob.previewUnlocked ? 'preview_locked' : 'full',
      },
      cloudJob: {
        jobId: fullJob.id,
        mode: fullJob.mode,
        status: 'ready',
        previewUnlocked: fullJob.previewUnlocked,
        probedDurationSeconds: fullJob.probedDurationSeconds,
        settledSeconds: fullJob.settledSeconds,
        updatedAt: now,
        lastAppliedJobId: fullJob.id,
      },
    };
    setAvailableRecordings(prev => [...prev.filter(r => r.id !== newId), newRec]);
    setDrafts(prev => ({ ...prev, [newId]: mappedSegments }));
    setActiveProjectId(targetProjId);
    loadRecording(newId);
    setStudioView('editor');
    setPage('studio');
    location.hash = '#studio';
    void refreshDashboardData();
  };

  const handleDeleteCloudJob = async (jobId: string) => {
    const res = await deleteCloudTranscriptionJob(jobId);
    if (res.status === 'success') {
      setAvailableRecordings(prev =>
        prev.map(rec => (rec.cloudJob?.jobId === jobId ? { ...rec, cloudJob: undefined } : rec))
      );
      notify(t('Transkripsi cloud dihapus permanen.'));
    } else {
      notify(res.message);
    }
  };

  const activePreviewLocked = isTranscriptPreviewLocked(segments, active?.transcriptMeta);
  const activeCloudJob = active?.cloudJob ?? null;
  const activeCloudMeta = cloudPanelMetaByRecording[effectiveId];
  const activeCloudState: CloudPanelState = activeCloudJob
    ? {
        status:
          activeCloudJob.status === 'uploading' || activeCloudJob.status === 'preparing'
            ? 'uploading'
            : activeCloudJob.status === 'queued' || activeCloudJob.status === 'transcribing'
              ? 'transcribing'
              : activeCloudJob.status === 'failed'
                ? 'error'
                : activeCloudJob.status === 'ready'
                  ? 'completed'
                  : 'idle',
        progressPercent: activeCloudMeta?.uploadPercent ?? activeCloudJob.uploadPercent,
        message: activeCloudMeta?.errorMessage ?? activeCloudJob.errorMessage,
        connectionWarning: activeCloudMeta?.connectionWarning,
      }
    : {
        status: activeCloudMeta?.errorMessage ? 'error' : 'idle',
        message: activeCloudMeta?.errorMessage,
        connectionWarning: activeCloudMeta?.connectionWarning,
      };

  const activeCloudBadge: WorkspaceCloudBadge | null = !activeCloudJob
    ? null
    : activeCloudJob.status === 'uploading' ||
        activeCloudJob.status === 'preparing' ||
        activeCloudJob.status === 'queued' ||
        activeCloudJob.status === 'transcribing'
      ? { tone: 'processing', label: t('Diproses') }
      : activeCloudJob.status === 'failed'
        ? { tone: 'failed', label: t('Gagal') }
        : activePreviewLocked
          ? { tone: 'preview', label: t('Pratinjau terkunci') }
          : activeCloudJob.status === 'ready'
            ? { tone: 'ready', label: t('Selesai') }
            : null;

  const showPrimaryTranscribeCta = Boolean(
    cloudConfig?.cloudEnabled &&
      isCustom &&
      segments.length === 0 &&
      activeCloudJob?.status !== 'uploading' &&
      activeCloudJob?.status !== 'queued' &&
      activeCloudJob?.status !== 'transcribing'
  );

  const activeConflictSegments = conflictSegmentsByRecording[effectiveId] ?? null;
  const activeHistory = historyByRecording[effectiveId];
  const canUndo = Boolean(activeHistory && activeHistory.past.length > 0);
  const canRedo = Boolean(activeHistory && activeHistory.future.length > 0);
  const activeSpeakerCount = new Set(segments.map(s => s.speaker).filter(Boolean)).size;
  const hasOpenStudioModal = Boolean(
    uploadOpen ||
      newProjectOpen ||
      folderDialogOpen ||
      tagDialogOpen ||
      moveFolderDialogOpen ||
      exportDialogOpen ||
      importDialogOpen ||
      toolsOpen ||
      shortcutsOpen ||
      Boolean(saveQuoteDraft) ||
      infoPage !== null ||
      recording.isConsentOpen ||
      recording.isSetupOpen ||
      recording.isRecordingOpen ||
      recording.isDiscardOpen
  );

  shortcutHandlersRef.current = {
    hasOpenModal: hasOpenStudioModal,
    togglePlay: () => {
      void togglePlay();
    },
    skip: handleSkip,
    jumpSegment: handleJumpSegment,
    undo: handleUndo,
    redo: handleRedo,
    openFindReplace: handleOpenFindReplace,
  };

  const exportActions = { onExportWord: () => exportAs('doc'), onExportTxt: () => exportAs('txt'), onExportSrt: () => exportAs('srt'), onCopyAll: copyAll };
  const utilityProps = {
    ...exportActions,
    viewMode,
    onChangeViewMode: setViewMode,
    segments,
    speakerNames,
    activeSpeakerFilter: speakerFilter,
    onSelectSpeakerFilter: setSpeakerFilter,
    onOpenPricing: openPricing,
    onOpenCloudCheckout: () => handleOpenCloudCheckout(active),
    exportLocked: activePreviewLocked,
    cloudConfig,
    cloudQuota,
    cloudState: activeCloudState,
    cloudJob: activeCloudJob,
    recordingDurationSec: active?.durationSec,
    activeCloudJobId: activeCloudJob?.jobId && !activeCloudJob.jobId.startsWith('pending_') ? activeCloudJob.jobId : null,
    canStartCloud: Boolean(audioFiles.current[effectiveId]),
    isAuthenticated: session.status === 'authenticated',
    turnstileToken,
    onTurnstileToken: setTurnstileToken,
    onStartCloudTranscription: (mode: 'preview' | 'paid') => {
      void handleStartCloudTranscription(mode);
    },
    onRefreshCloudJob:
      activeCloudJob?.jobId && !activeCloudJob.jobId.startsWith('pending_')
        ? () => {
            void pollSingleCloudJob(activeCloudJob.jobId, effectiveId, true);
          }
        : undefined,
    onDeleteCloudJob: (jobId: string) => {
      void handleDeleteCloudJob(jobId);
    },
    onSignIn: () => {
      void session.signInWithGoogle();
    },
    onOpenShortcutsHelp: () => setShortcutsOpen(true),
  };

  return <div className={`app-shell ${page === 'studio' ? 'studio-shell' : page === 'account' ? 'account-shell' : page === 'pricing' || page === 'privacy' || page === 'terms' ? 'pricing-shell' : 'landing-shell'}`}>
    <a className="skip-link" href="#main-content">{t("Langsung ke konten")}</a>
    <header className={`site-header ${page === 'landing' ? 'site-header-landing' : ''}`}>
      <div className="page-container header-inner">
        <button className="brand" aria-label={t("Salinin, beranda")} onClick={goHome}>
          <CatetinBrand hasAccessibleParent reversed={false} />
        </button>
        {page === 'landing' ? (
          <nav aria-label={t("Navigasi utama")} className="site-nav">
            <a href="#cara-kerja" className="nav-how">{t("Cara kerja")}</a>
            <a href="#privasi" className="nav-privacy">{t("Privasi")}</a>
            <a href="#contoh" className="nav-examples">{t("Contoh")}</a>
            <a href="#pricing" className="nav-pricing">{t("Harga")}</a>
            <button onClick={() => setInfoPage('about')}>{t("Tentang")}</button>
            <Button onClick={() => { if (session.status === 'authenticated') openStudio(); else openAuthGate('signup', 'default'); }}>
              {session.status === 'authenticated' ? t("Buka Studio") : t("Daftar gratis")} <ArrowRight aria-hidden="true" />
            </Button>
          </nav>
        ) : page === 'account' ? (
          <div className="studio-nav">
            <Button variant="ghost" onClick={() => openStudio()}>
              <ArrowLeft className="size-4" aria-hidden="true" />
              {t("Studio")}
            </Button>
            <Button variant="ghost" className="mobile-nav-hide" onClick={openPricing}>
              {t("Harga")}
            </Button>
            <Button variant="ghost" onClick={goHome}>
              {t("Beranda")}
            </Button>
          </div>
        ) : page === 'pricing' || page === 'privacy' || page === 'terms' ? (
          <div className="studio-nav">
            <Button variant="ghost" onClick={goHome}>
              <ArrowLeft className="size-4" aria-hidden="true" />
              {t("Beranda")}
            </Button>
            <Button variant="ghost" onClick={() => { if (session.status === 'authenticated') openStudio(); else openAuthGate('signup', 'studio'); }}>
              {session.status === 'authenticated' ? t("Studio") : t("Daftar gratis")}
            </Button>
          </div>
        ) : (
          <div className="studio-nav">
            {studioView === 'editor' && (
              <Button variant="ghost" onClick={() => { setStudioView('dashboard'); void refreshDashboardData(); }}>
                <ArrowLeft className="size-4" aria-hidden="true" />
                {t("Dashboard")}
              </Button>
            )}
            <span>{t("Studio transkrip")}</span>
            <Button variant="ghost" className="mobile-nav-hide" onClick={openPricing}>
              {t("Harga")}
            </Button>
            <Button
              variant="ghost"
              className={studioView === 'editor' ? 'mobile-nav-hide' : undefined}
              onClick={goHome}
            >
              <ArrowLeft aria-hidden="true" />
              {t("Beranda")}
            </Button>
          </div>
        )}
        <div className="header-actions">
          <AccountControl onOpenAccount={openAccount} session={session} />
          <LanguageSelect />
          {page === 'landing' && (
            <button
              type="button"
              className="mobile-menu-trigger"
              aria-expanded={mobileNavOpen}
              aria-controls="mobile-nav-drawer"
              aria-label={mobileNavOpen ? t("Tutup menu navigasi") : t("Buka menu navigasi")}
              onClick={() => setMobileNavOpen(prev => !prev)}
            >
              {mobileNavOpen ? <X className="size-5" aria-hidden="true" /> : <Menu className="size-5" aria-hidden="true" />}
            </button>
          )}
        </div>
      </div>

      {page === 'landing' && (
        <div
          id="mobile-nav-drawer"
          className={`mobile-nav-drawer-wrap salinin-collapse bg-white ${mobileNavOpen ? 'is-open' : ''}`}
        >
          <div className="salinin-collapse-inner border-t border-[#E4E4E7]">
            <nav aria-label={t("Navigasi seluler")} className="px-4 py-4 space-y-1.5">
              <a
                href="#cara-kerja"
                onClick={() => setMobileNavOpen(false)}
                className="flex items-center min-h-[44px] px-3 rounded-lg text-sm font-medium text-[#0F172A] hover:bg-[#F4F4F5]"
              >
                {t("Cara kerja")}
              </a>
              <a
                href="#privasi"
                onClick={() => setMobileNavOpen(false)}
                className="flex items-center min-h-[44px] px-3 rounded-lg text-sm font-medium text-[#0F172A] hover:bg-[#F4F4F5]"
              >
                {t("Privasi")}
              </a>
              <a
                href="#pricing"
                onClick={() => setMobileNavOpen(false)}
                className="flex items-center min-h-[44px] px-3 rounded-lg text-sm font-medium text-[#0F172A] hover:bg-[#F4F4F5]"
              >
                {t("Harga")}
              </a>
              <button
                type="button"
                onClick={() => { setMobileNavOpen(false); setInfoPage('about'); }}
                className="flex items-center w-full text-left min-h-[44px] px-3 rounded-lg text-sm font-medium text-[#0F172A] hover:bg-[#F4F4F5]"
              >
                {t("Tentang")}
              </button>
              <div className="pt-3 mt-2 border-t border-[#E4E4E7] flex items-center gap-2">
                {session.status === 'authenticated' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => { setMobileNavOpen(false); openAccount(); }}
                      className="flex-1 min-h-[44px] rounded-full text-sm font-medium border border-[#D4D4D8] text-[#0F172A]"
                    >
                      {t("Akun")}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setMobileNavOpen(false); openStudio(); }}
                      className="flex-1 min-h-[44px] rounded-full text-sm font-medium bg-[#0F1B2D] text-white"
                    >
                      {t("Buka Studio")}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => openAuthGate('login', 'default')}
                      className="flex-1 min-h-[44px] rounded-full text-sm font-medium border border-[#D4D4D8] text-[#0F172A]"
                    >
                      {t("Masuk")}
                    </button>
                    <button
                      type="button"
                      onClick={() => openAuthGate('signup', 'default')}
                      className="flex-1 min-h-[44px] rounded-full text-sm font-medium bg-[#0F1B2D] text-white"
                    >
                      {t("Daftar gratis")}
                    </button>
                  </>
                )}
              </div>
            </nav>
          </div>
        </div>
      )}

      {(page === 'landing' || page === 'pricing') && (
        <div className="scroll-progress-track" aria-hidden="true">
          <div className="scroll-progress-bar" style={{ width: `${scrollProgress}%` }} />
        </div>
      )}
    </header>

    {page === 'account' ? (
      <Suspense fallback={<div className="p-8 text-center text-sm text-[var(--muted-foreground)]" role="status">{t('Memuat tampilan...')}</div>}>
        <AccountCenter
          onBack={() => {
            if (activeProjectId || availableRecordings.length > 0) {
              openStudio();
            } else {
              goHome();
            }
          }}
          onOpenPricing={openPricing}
          onOpenCloudJob={job => {
            void handleOpenCloudJobFromAccount(job);
          }}
          localStats={dashboardStats}
          session={session}
        />
      </Suspense>
    ) : page === 'pricing' ? (
      <Suspense fallback={<div className="p-8 text-center text-sm text-[var(--muted-foreground)]" role="status">{t('Memuat tampilan...')}</div>}>
        <PricingPage
          onOpenStudio={openStudio}
          onGoHome={goHome}
          isAuthenticated={session.status === 'authenticated'}
          onSignIn={() => openAuthGate('signup', 'default')}
          returnOrderId={returnOrderId}
          pendingContext={checkoutContext}
          onCheckoutStarted={orderId => {
            const saved = loadPendingCheckoutContext();
            savePendingCheckoutContext({
              recordingId: saved?.recordingId ?? checkoutContext?.contextId,
              jobId: saved?.jobId ?? checkoutContext?.jobId,
              recordingTitle: saved?.recordingTitle ?? checkoutContext?.title,
              orderId,
            });
          }}
          onPaymentVerified={handlePaymentVerified}
          onReturnToRecording={() => {
            void handleReturnToCheckoutRecording();
          }}
        />
      </Suspense>
    ) : page === 'privacy' ? (
      <Suspense fallback={<div className="p-8 text-center text-sm text-[var(--muted-foreground)]" role="status">{t('Memuat tampilan...')}</div>}>
        <PrivacyPolicyPage onBack={goHome} onOpenPricing={openPricing} />
      </Suspense>
    ) : page === 'terms' ? (
      <Suspense fallback={<div className="p-8 text-center text-sm text-[var(--muted-foreground)]" role="status">{t('Memuat tampilan...')}</div>}>
        <TermsOfServicePage onBack={goHome} onOpenPricing={openPricing} />
      </Suspense>
    ) : page === 'landing' ? (
      <LandingPage
        onOpenStudio={openStudio}
        onOpenRecording={() => handleOpenUpload()}
        onRequireAuth={openAuthGate}
        isAuthenticated={session.status === 'authenticated'}
        cloudEnabled={Boolean(cloudConfig?.cloudEnabled)}
      />
    ) : session.status !== 'authenticated' ? (
      <main id="main-content" className="min-h-[calc(100dvh-65px)] bg-[#FAFAFA] flex items-center justify-center px-4 py-12" tabIndex={-1}>
        <div className="w-full max-w-md rounded-3xl border border-[#E4E4E7] bg-white p-7 sm:p-9 space-y-6 text-center" style={{ boxShadow: '0 20px 48px -28px rgba(15, 27, 45, 0.2)' }}>
          <div className="w-12 h-12 rounded-2xl mx-auto inline-flex items-center justify-center bg-[#0F1B2D]" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 512 512">
              <rect x="90.9" y="195.7" width="43.5" height="120.6" rx="21.8" fill="#14B8A6" />
              <rect x="162.6" y="157.6" width="43.5" height="196.8" rx="21.8" fill="#14B8A6" />
              <rect x="234.2" y="110.0" width="43.5" height="292.0" rx="21.8" fill="#0E9F6E" />
              <rect x="305.9" y="168.7" width="43.5" height="174.6" rx="21.8" fill="#F59E0B" />
              <rect x="377.6" y="208.4" width="43.5" height="95.2" rx="21.8" fill="#F59E0B" />
            </svg>
          </div>
          {session.status === 'loading' ? (
            <div className="space-y-3" role="status">
              <Loader2 className="size-5 animate-spin mx-auto text-[#0F766E]" aria-hidden="true" />
              <p className="text-sm text-[#475569]">{t('Memeriksa sesi akun...')}</p>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <h1 className="salinin-display text-2xl sm:text-3xl text-[#0F1B2D]">
                  {t('Masuk atau daftar gratis untuk membuka Salinin Studio')}
                </h1>
                <p className="text-sm leading-relaxed text-[#475569]">
                  {t('Buat akun gratis terlebih dulu agar proyek, naskah, dan pratinjau 3 menit pertamamu tersimpan rapi di ruang kerja.')}
                </p>
              </div>
              <ul className="text-left text-xs text-[#475569] space-y-2 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7] p-4">
                <li className="flex items-center gap-2.5"><Check className="size-4 text-[#0D9488] shrink-0" aria-hidden="true" /><span>{t('Gratis 3 menit pertama lengkap dengan nama pembicara')}</span></li>
                <li className="flex items-center gap-2.5"><Check className="size-4 text-[#0D9488] shrink-0" aria-hidden="true" /><span>{t('Editor naskah sinkron audio & ganti nama pembicara massal')}</span></li>
                <li className="flex items-center gap-2.5"><Check className="size-4 text-[#0D9488] shrink-0" aria-hidden="true" /><span>{t('Audio tidak dibaca, dijual, atau dipakai melatih model kami')}</span></li>
              </ul>
              {session.status === 'unavailable' && (
                <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3" role="status">
                  {t('Layanan autentikasi akun sedang tidak tersedia. Silakan coba beberapa saat lagi.')}
                </p>
              )}
              <div className="space-y-2.5">
                {session.status === 'unavailable' ? (
                  <Button
                    type="button"
                    onClick={() => void session.refresh()}
                    className="w-full min-h-[44px] rounded-full bg-[#0F1B2D] hover:bg-[#16283F] text-white gap-2"
                  >
                    <RotateCw className="size-4" aria-hidden="true" />
                    {t('Coba lagi')}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    onClick={() => void session.signInWithGoogle()}
                    className="w-full min-h-[44px] rounded-full bg-[#0F1B2D] hover:bg-[#16283F] text-white gap-2"
                  >
                    <LogIn className="size-4" aria-hidden="true" />
                    {t('Daftar / Masuk dengan Google')}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  onClick={goHome}
                  className="w-full min-h-[44px] rounded-full border-[#D4D4D8] text-[#0F172A] hover:bg-[#F4F4F5]"
                >
                  {t('Kembali ke Beranda')}
                </Button>
              </div>
            </>
          )}
        </div>
      </main>
    ) : studioView === 'dashboard' ? (
      <main id="main-content" className="workspace-main" tabIndex={-1}>
        <Suspense fallback={<div className="p-8 text-center text-sm text-[var(--muted-foreground)]" role="status">{t('Memuat tampilan...')}</div>}>
        <WorkspaceDashboard
          projects={dashboardProjects}
          folders={folders}
          allRecordings={availableRecordings.filter(r => !isDemoRecordingId(r.id))}
          recentRecordings={dashboardRecents}
          stats={dashboardStats}
          allWorkspaceTags={allTags}
          onOpenProject={handleOpenProject}
          onOpenRecording={handleOpenRecentRecording}
          onCreateProjectClick={() => setNewProjectOpen(true)}
          onOpenRecordingClick={handleOpenUpload}
          onTryDemo={handleTryDemo}
          onCreateFolderClick={projId => {
            setFolderDialogEditingFolder(null);
            setFolderDialogTargetProjectId(projId);
            setFolderDialogOpen(true);
          }}
          onRenameFolderClick={f => {
            setFolderDialogEditingFolder(f);
            setFolderDialogTargetProjectId(f.projectId);
            setFolderDialogOpen(true);
          }}
          onDeleteFolderClick={handleDeleteFolderAction}
          onManageTagsClick={rec => {
            setTagDialogTargetRecording(rec);
            setTagDialogOpen(true);
          }}
          onMoveFolderClick={rec => {
            setMoveFolderTargetRecording(rec);
            setMoveFolderDialogOpen(true);
          }}
          onExportClick={(scope, projId) => {
            setExportScope(scope);
            setExportProjectId(projId);
            setExportDialogOpen(true);
          }}
          onImportClick={() => {
            setImportDialogOpen(true);
          }}
          onOpenAccount={openAccount}
          onStartRecordingClick={recording.openConsent}
          recoverableSessions={recording.recoverableSessions}
          onRecoverSession={recording.recoverDraftSession}
          onDiscardSession={recording.requestDiscardDraft}
          isRecoveringSession={recording.isRecovering}
          quotes={quotes}
          drafts={drafts}
          speakerNamesByRecording={speakerNamesByRecording}
          audioSources={audioSources}
          activeProjectId={activeProjectId}
          onSelectProjectId={setActiveProjectId}
          onJumpToQuoteSource={handleJumpToQuoteSource}
          onUpdateQuote={handleUpdateQuote}
          onDeleteQuote={handleDeleteQuote}
        />
        </Suspense>
      </main>
    ) : (
      <main id="main-content" className="workspace-main" tabIndex={-1}>
        <div className="studio-frame">
          <aside className="recording-sidebar" aria-label={t("Rekaman dalam sesi")}>
            {activeProjectId === 'demo' && (
              <div className="demo-notice bg-[var(--accent)] text-[var(--primary)] text-xs p-3 rounded-md mb-4 border border-[var(--border)]">
                <span className="font-semibold block mb-1">{t("Mode contoh")}</span>
                <span className="text-[11px] leading-relaxed block">{t("Mode contoh: Naskah contoh ini hanya untuk dicoba dan tidak disimpan ke ruang kerjamu.")}</span>
              </div>
            )}

            <div className="sidebar-heading">
              <span>{activeProjectTitle.toUpperCase()}</span>
              <h2>{t("Ruang rekamanmu.")}</h2>
            </div>

            {activeProjectId !== 'demo' && (
              <nav className="studio-project-nav my-3 grid grid-cols-2 gap-1 rounded-lg border border-[var(--border)] bg-[var(--background)] p-1" aria-label={t("Navigasi project")}>
                <button
                  type="button"
                  onClick={() => setStudioView('editor')}
                  aria-current={studioView === 'editor' ? 'page' : undefined}
                  className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-md px-2 text-xs font-semibold transition-colors ${
                    studioView === 'editor'
                      ? 'bg-[#0F1B2D] text-white'
                      : 'text-[#0F172A] hover:bg-[#F4F4F5]'
                  }`}
                >
                  <FileAudio className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{t("Rekaman")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStudioView('quotes')}
                  aria-current={studioView === 'quotes' ? 'page' : undefined}
                  className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-md px-2 text-xs font-semibold transition-colors ${
                    studioView === 'quotes'
                      ? 'bg-[#0F1B2D] text-white'
                      : 'text-[#0F172A] hover:bg-[#F4F4F5]'
                  }`}
                >
                  <Quote className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {t("Kutipan")}
                    {activeProjectId && quotes.some(q => q.projectId === activeProjectId)
                      ? ` (${quotes.filter(q => q.projectId === activeProjectId).length})`
                      : ''}
                  </span>
                </button>
              </nav>
            )}

            <Button variant="outline" onClick={() => handleOpenUpload(activeProjectId ?? undefined)}>
              <Upload aria-hidden="true" />{t("Buka rekaman")}
            </Button>

            {/* Folder Tabs / Selector in Sidebar (Only when not demo) */}
            {activeProjectId !== 'demo' && (
              <div className="sidebar-folders my-3 flex flex-col gap-1.5 pt-2 border-t border-[var(--border)]">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-[var(--muted-foreground)] uppercase tracking-wider">{t('Folder')}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setFolderDialogEditingFolder(null);
                      setFolderDialogTargetProjectId(activeProjectId ?? undefined);
                      setFolderDialogOpen(true);
                    }}
                    className="text-[10px] text-[var(--primary)] hover:underline flex items-center gap-0.5"
                    title={t('Buat folder baru')}
                  >
                    <Plus className="size-3" aria-hidden="true" />
                    <span>{t('Folder baru')}</span>
                  </button>
                </div>

                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => setSidebarFolderFilter('all')}
                    className={`text-[10px] px-2 py-0.5 rounded transition-colors ${
                      sidebarFolderFilter === 'all'
                        ? 'bg-[var(--primary)] text-white font-medium'
                        : 'bg-[var(--background)] text-[var(--foreground)] hover:bg-[var(--accent)] border border-[var(--border)]'
                    }`}
                  >
                    {t('Semua')} ({baseProjectRecordings.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSidebarFolderFilter('none')}
                    className={`text-[10px] px-2 py-0.5 rounded transition-colors ${
                      sidebarFolderFilter === 'none'
                        ? 'bg-[var(--primary)] text-white font-medium'
                        : 'bg-[var(--background)] text-[var(--foreground)] hover:bg-[var(--accent)] border border-[var(--border)]'
                    }`}
                  >
                    {t('Tanpa folder')} ({baseProjectRecordings.filter(r => !r.folderId).length})
                  </button>
                  {activeProjectFolders.map(f => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setSidebarFolderFilter(f.id)}
                      className={`text-[10px] px-2 py-0.5 rounded transition-colors truncate max-w-[140px] ${
                        sidebarFolderFilter === f.id
                          ? 'bg-[var(--primary)] text-white font-medium'
                          : 'bg-[var(--background)] text-[var(--foreground)] hover:bg-[var(--accent)] border border-[var(--border)]'
                      }`}
                    >
                      {f.name} ({baseProjectRecordings.filter(r => r.folderId === f.id).length})
                    </button>
                  ))}
                </div>
              </div>
            )}

            <p className="sidebar-label">{t("DAFTAR NASKAH")}</p>
            <div className="recording-list">
              {displayedProjectRecordings.map(item => {
                const folder = item.folderId ? folders.find(f => f.id === item.folderId) : undefined;
                return (
                  <div
                    key={item.id}
                    className={`rounded-lg border transition-colors ${
                      activeId === item.id
                        ? 'border-[var(--primary)] bg-[var(--accent)]'
                        : 'border-transparent hover:bg-[var(--accent)]'
                    }`}
                  >
                    <button
                      type="button"
                      aria-current={studioView === 'editor' && activeId === item.id ? 'true' : undefined}
                      onClick={() => {
                        loadRecording(item.id);
                        setStudioView('editor');
                      }}
                      className="w-full text-left p-2 flex items-start gap-2.5 min-w-0"
                    >
                      <FileAudio className="size-4 text-[var(--primary)] mt-1 flex-shrink-0" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <span className="block font-semibold text-xs text-[var(--foreground)] truncate">
                          {t(item.title)}
                        </span>
                        <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                          {folder && (
                            <span className="text-[9px] bg-[var(--card)] px-1.5 py-0.2 rounded border border-[var(--border)] text-[var(--foreground)]">
                              {folder.name}
                            </span>
                          )}
                          {(item.tags ?? []).map(tg => (
                            <span key={tg} className="text-[9px] text-[var(--primary)] font-medium">
                              #{tg}
                            </span>
                          ))}
                        </div>
                      </div>
                    </button>
                  </div>
                );
              })}
              {displayedProjectRecordings.length === 0 && (
                <div className="text-xs text-[var(--muted-foreground)] p-4 border border-dashed border-[var(--border)] rounded-md text-center">
                  <p>{t("Belum ada rekaman di project ini.")}</p>
                </div>
              )}
            </div>
            <div className="sidebar-local">
              <Info aria-hidden="true" />
              <p>{t("Draf tersimpan otomatis di browser ini.")}<br/>{t("Ekspor hasil penting sebagai cadangan.")}</p>
            </div>
          </aside>

          {studioView === 'quotes' ? (
            <div className="studio-content p-4 sm:p-6 lg:p-8 overflow-y-auto">
              <Suspense fallback={<div className="p-8 text-center text-sm text-[var(--muted-foreground)]" role="status">{t('Memuat tampilan...')}</div>}>
                <QuoteWorkspaceView
                  projects={dashboardProjects}
                  activeProjectId={activeProjectId}
                  onSelectProjectId={setActiveProjectId}
                  quotes={quotes}
                  recordings={availableRecordings.filter(r => !isDemoRecordingId(r.id))}
                  drafts={drafts}
                  speakerNamesByRecording={speakerNamesByRecording}
                  audioSources={audioSources}
                  onJumpToSource={handleJumpToQuoteSource}
                  onUpdateQuote={handleUpdateQuote}
                  onDeleteQuote={handleDeleteQuote}
                  onOpenStudioRecording={projectId => {
                    if (projectId) handleOpenProject(projectId);
                    else setStudioView('editor');
                  }}
                  onCreateProjectClick={() => setNewProjectOpen(true)}
                />
              </Suspense>
            </div>
          ) : baseProjectRecordings.length === 0 ? (
            <div className="studio-content flex items-center justify-center min-h-[400px]">
              <div className="p-8 text-center bg-[var(--card)] border border-[var(--border)] rounded-xl max-w-md mx-auto shadow-sm">
                <FileAudio className="size-12 mx-auto text-[var(--muted-foreground)] mb-3" aria-hidden="true" />
                <h3 className="font-semibold text-base text-[var(--foreground)]">{t("Belum ada rekaman di project ini.")}</h3>
                <p className="text-sm text-[var(--muted-foreground)] mt-2 mb-5 leading-relaxed">
                  {t("Buka rekaman untuk mulai mentranskripsi atau menyunting naskah.")}
                </p>
                <Button onClick={() => handleOpenUpload(activeProjectId ?? undefined)} className="gap-2 min-h-[44px]">
                  <Upload className="size-4" aria-hidden="true" />
                  {t("Buka rekaman")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="studio-content">
              <WorkspaceHeader
                activeSample={active}
                availableRecordings={displayedProjectRecordings}
                onSelectSample={loadRecording}
                onUploadClick={() => handleOpenUpload(activeProjectId ?? undefined)}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                onOpenTools={() => setToolsOpen(true)}
                isCustom={isCustom}
                canExport={segments.length > 0}
                exportLocked={activePreviewLocked}
                cloudStatusBadge={activeCloudBadge}
                showPrimaryTranscribeCta={showPrimaryTranscribeCta}
                onOpenCloudStart={() => handleOpenCloudStartForActive()}
                folderName={activeFolder?.name}
                tags={active?.tags ?? []}
                onOpenFolderModal={() => {
                  setMoveFolderTargetRecording(active);
                  setMoveFolderDialogOpen(true);
                }}
                onOpenTagsModal={() => {
                  setTagDialogTargetRecording(active);
                  setTagDialogOpen(true);
                }}
                durationSec={active.durationSec}
                speakerCount={activeSpeakerCount}
                saveStatus={activeProjectId === 'demo' || isDemoRecordingId(effectiveId) ? 'idle' : saveStatus}
                canUndo={canUndo}
                canRedo={canRedo}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onOpenShortcutsHelp={() => setShortcutsOpen(true)}
                {...exportActions}
              />
              {audioError && <div className="audio-error" role="alert"><Info aria-hidden="true" /><p>{t(audioError)}{t(" Anda tetap dapat menulis naskah secara manual.")}</p><Button variant="ghost" onClick={() => handleOpenUpload(activeProjectId ?? undefined)}>{t("Pilih berkas lain")}</Button></div>}
              <div className="workspace-body">
                <ContinuousTranscriptEditor
                  key={effectiveId}
                  segments={segments}
                  speakerNames={speakerNames}
                  currentTime={currentTime}
                  onSeek={seek}
                  onRenameSpeaker={(oldName, newName) => {
                    const currentLabel = speakerNamesRef.current[effectiveId]?.[oldName] ?? oldName;
                    if (currentLabel === newName) return;
                    pushCurrentHistory(effectiveId);
                    setSpeakerNames(previous => ({ ...previous, [effectiveId]: { ...previous[effectiveId], [oldName]: newName } }));
                    markRecordingEdited(effectiveId);
                    notify(t("Nama pembicara diperbarui di seluruh naskah."));
                  }}
                  onUpdateText={updateText}
                  searchQuery={searchQuery}
                  onSearchQueryChange={setSearchQuery}
                  activeSpeakerFilter={speakerFilter}
                  viewMode={viewMode}
                  onClearFilters={() => { setSearchQuery(''); setSpeakerFilter(null); }}
                  onAddSegment={addSegment}
                  isCustom={isCustom}
                  isPreviewLocked={activePreviewLocked}
                  onUnlockPreview={() => handleOpenCloudCheckout(active)}
                  cloudEnabled={Boolean(cloudConfig?.cloudEnabled)}
                  isPreviewJob={activeCloudJob?.mode === 'preview'}
                  canTranscribeFullRecording={Boolean(cloudConfig?.cloudEnabled && audioFiles.current[effectiveId])}
                  onStartFullTranscription={() => handleOpenCloudStartForActive('paid')}
                  onStartCloudFromEmpty={() => handleOpenCloudStartForActive()}
                  pendingConflictSegments={activeConflictSegments}
                  recordingDurationSec={active.durationSec}
                  selectedSegmentId={selectedSegmentId}
                  onSelectSegment={setSelectedSegmentId}
                  onReassignSegmentSpeaker={handleReassignSegmentSpeaker}
                  onSplitSegment={handleSplitSegment}
                  onMergeWithNext={handleMergeWithNext}
                  findReplaceOpen={findReplaceOpen}
                  onToggleFindReplace={setFindReplaceOpen}
                  onReplaceOne={handleReplaceOne}
                  onReplaceAll={handleReplaceAll}
                  followPlayback={followPlayback}
                  followPausedByUser={followPausedByUser}
                  onResumeFollowPlayback={() => setFollowPausedByUser(false)}
                  onSuspendFollowPlayback={() => setFollowPausedByUser(true)}
                  searchInputRef={findInputRef}
                  onRequestSaveQuote={
                    activeProjectId !== 'demo' && !isDemoRecordingId(effectiveId)
                      ? handleRequestSaveQuote
                      : undefined
                  }
                  onApplyReconciledTranscript={() => {
                    if (!activeConflictSegments) return;
                    setDrafts(prev => ({ ...prev, [effectiveId]: activeConflictSegments }));
                    setAvailableRecordings(prev =>
                      prev.map(r =>
                        r.id === effectiveId
                          ? {
                              ...r,
                              segments: activeConflictSegments,
                              updatedAt: Date.now(),
                              transcriptMeta: { ...r.transcriptMeta, userEdited: false },
                              cloudJob: r.cloudJob
                                ? { ...r.cloudJob, lastAppliedJobId: r.cloudJob.jobId }
                                : undefined,
                            }
                          : r
                      )
                    );
                    setConflictSegmentsByRecording(prev => {
                      const next = { ...prev };
                      delete next[effectiveId];
                      return next;
                    });
                    notify(t('Hasil transkripsi cloud diterapkan.'));
                  }}
                  onKeepLocalEdits={() => {
                    setAvailableRecordings(prev =>
                      prev.map(r =>
                        r.id === effectiveId && r.cloudJob
                          ? { ...r, cloudJob: { ...r.cloudJob, lastAppliedJobId: r.cloudJob.jobId } }
                          : r
                      )
                    );
                    setConflictSegmentsByRecording(prev => {
                      const next = { ...prev };
                      delete next[effectiveId];
                      return next;
                    });
                    notify(t('Suntingan manualmu tetap dipertahankan.'));
                  }}
                />
                <aside className="desktop-utilities" aria-label={t("Alat naskah")}><ContextualUtilityPanel {...utilityProps} /></aside>
              </div>
              <AudioDock
                currentTime={currentTime}
                durationSec={active.durationSec}
                isPlaying={isPlaying}
                playbackSpeed={playbackSpeed}
                onTogglePlay={togglePlay}
                onSeek={seek}
                onSkip={handleSkip}
                onReset={() => { seek(0); audioRef.current?.pause(); setIsPlaying(false); }}
                onChangeSpeed={setPlaybackSpeed}
                isDemo={!isCustom}
                isLoading={audioLoading}
                followPlayback={followPlayback}
                onToggleFollowPlayback={() => {
                  setFollowPlayback(prev => !prev);
                  setFollowPausedByUser(false);
                }}
                waveformPeaks={isCustom ? waveformPeaks : null}
              />
            </div>
          )}
        </div>
      </main>
    )}

    {page === 'landing' && <footer className="site-footer page-container"><div><span className="footer-brand inline-flex items-center"><CatetinBrand height={24} /></span><p>{t("Salinin rekamanmu jadi teks.")}</p></div><nav aria-label={t("Navigasi footer")}><button onClick={() => setInfoPage('about')}>{t("Tentang")}</button><a href="#pertanyaan">{t("Pertanyaan")}</a><a href="#pricing">{t("Harga & lisensi")}</a><a href="#privacy">{t("Kebijakan Privasi")}</a><a href="#terms">{t("Syarat & Ketentuan")}</a></nav><span>© {new Date().getFullYear()} Salinin</span></footer>}

    <StartTranscriptionDialog
      open={uploadOpen}
      onOpenChange={setUploadOpen}
      projects={dashboardProjects}
      targetProjectId={targetProjectId}
      onTargetProjectIdChange={setTargetProjectId}
      newProjectTitle={newProjectTitleForUpload}
      onNewProjectTitleChange={setNewProjectTitleForUpload}
      pendingFile={pendingFile}
      inspection={pendingInspection}
      onFileSelected={file => { void chooseFile(file); }}
      uploadError={uploadError}
      noticeMessage={uploadNotice}
      selectedMode={selectedCloudMode}
      onModeChange={setSelectedCloudMode}
      cloudConfig={cloudConfig}
      cloudQuota={cloudQuota}
      isAuthenticated={session.status === 'authenticated'}
      turnstileToken={turnstileToken}
      onTurnstileToken={setTurnstileToken}
      busy={startDialogBusy}
      onOpenStudioOnly={() => { void importAudio(); }}
      onStartCloud={() => { void handleStartFromDialog(); }}
      onSignInForCloud={() => { void handleSignInFromStartDialog(); }}
      onOpenPricing={() => {
        setUploadOpen(false);
        handleOpenCloudCheckout();
      }}
    />

    <NewProjectDialog
      open={newProjectOpen}
      onOpenChange={setNewProjectOpen}
      onCreateProject={handleCreateProject}
    />

    <FolderDialog
      open={folderDialogOpen}
      onOpenChange={setFolderDialogOpen}
      folderId={folderDialogEditingFolder?.id}
      initialName={folderDialogEditingFolder?.name}
      onSubmit={handleCreateOrUpdateFolder}
    />

    <ManageTagsDialog
      open={tagDialogOpen}
      onOpenChange={setTagDialogOpen}
      recordingTitle={tagDialogTargetRecording?.title ?? ''}
      initialTags={tagDialogTargetRecording?.tags ?? []}
      allWorkspaceTags={allTags}
      onSave={handleSaveTagsAction}
    />

    <MoveFolderDialog
      open={moveFolderDialogOpen}
      onOpenChange={setMoveFolderDialogOpen}
      recordingTitle={moveFolderTargetRecording?.title ?? ''}
      currentFolderId={moveFolderTargetRecording?.folderId ?? null}
      folders={folders.filter(f => !moveFolderTargetRecording?.projectId || f.projectId === moveFolderTargetRecording.projectId)}
      onSelectFolder={handleMoveFolderAction}
    />

    {exportDialogOpen && (
      <Suspense fallback={null}>
        <ExportDialog
          isOpen={exportDialogOpen}
          onClose={() => setExportDialogOpen(false)}
          scope={exportScope}
          projectId={exportProjectId}
          projectTitle={exportProjectId ? dashboardProjects.find(p => p.id === exportProjectId)?.title : undefined}
          isUserAuthenticated={session.status === 'authenticated'}
        />
      </Suspense>
    )}

    {importDialogOpen && (
      <Suspense fallback={null}>
        <ImportDialog
          isOpen={importDialogOpen}
          onClose={() => setImportDialogOpen(false)}
          onImportSuccess={handleImportSuccess}
        />
      </Suspense>
    )}

    <RecordingConsentDialog
      open={recording.isConsentOpen}
      capabilities={recording.capabilities}
      isRequestingPermission={recording.isRequestingPermission}
      onOpenChange={recording.setConsentOpen}
      onProceed={recording.proceedToSetup}
    />

    <RecordingSetupDialog
      open={recording.isSetupOpen}
      projects={dashboardProjects}
      selectedProjectId={recording.selectedProjectId}
      onSelectProjectId={recording.setSelectedProjectId}
      title={recording.recordingTitle}
      onChangeTitle={recording.setRecordingTitle}
      devices={recording.audioDevices}
      selectedDeviceId={recording.selectedDeviceId}
      onSelectDeviceId={recording.setSelectedDeviceId}
      stream={recording.setupStream}
      isStarting={recording.isStarting}
      onBack={recording.backToConsent}
      onStart={recording.startRecording}
    />

    <ActiveRecordingDialog
      open={recording.isRecordingOpen}
      engineState={recording.engineState}
      title={recording.recordingTitle}
      selectedDeviceName={recording.selectedDeviceName}
      activeDurationMs={recording.activeDurationMs}
      stream={recording.activeStream}
      isFinalizing={recording.isFinalizing}
      finalizingPhase={recording.finalizingPhase}
      error={recording.recordingError}
      onPause={recording.pauseRecording}
      onResume={recording.resumeRecording}
      onStop={recording.stopRecording}
      onRetryFinalize={recording.retryFinalization}
      onRequestCancel={recording.requestCancel}
      onCloseAfterError={recording.closeAfterError}
    />

    <DiscardRecordingDialog
      open={recording.isDiscardOpen}
      onOpenChange={recording.setDiscardOpen}
      title={recording.discardDialogTitle}
      description={recording.discardDialogDescription}
      cancelLabel={recording.discardCancelLabel}
      confirmLabel={recording.discardConfirmLabel}
      onConfirm={recording.confirmDiscard}
    />

    <Dialog open={toolsOpen} onOpenChange={setToolsOpen}><DialogContent className="tools-dialog"><DialogHeader><DialogTitle>{t("Alat naskah")}</DialogTitle><DialogDescription>{t("Atur tampilan, pilih pembicara, dan ekspor naskah.")}</DialogDescription></DialogHeader><ContextualUtilityPanel {...utilityProps} /></DialogContent></Dialog>

    <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Pintasan keyboard")}</DialogTitle>
          <DialogDescription>{t("Pintasan aktif saat berada di editor Studio dan tidak sedang mengetik di kolom teks.")}</DialogDescription>
        </DialogHeader>
        <dl className="divide-y divide-[var(--border)] text-sm">
          {[
            ['Space / Alt + Space', t('Putar atau jeda audio')],
            ['Alt + ← / Alt + →', t('Mundur atau maju 5 detik')],
            ['Alt + ↑ / Alt + ↓', t('Pindah ke segmen sebelumnya atau berikutnya')],
            ['Ctrl / Cmd + Z', t('Urungkan perubahan naskah')],
            ['Ctrl / Cmd + Shift + Z', t('Ulangi perubahan naskah')],
            ['Ctrl / Cmd + F', t('Buka pencarian di naskah')],
            ['Ctrl / Cmd + H', t('Buka cari & ganti teks')],
          ].map(([keys, label]) => (
            <div key={keys} className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-[var(--foreground)]">{label}</dt>
              <dd className="shrink-0">
                <kbd className="rounded border border-[var(--border)] bg-[var(--muted)] px-2 py-0.5 font-mono text-xs text-[var(--foreground)]">
                  {keys}
                </kbd>
              </dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>

    <SaveQuoteDialog
      open={Boolean(saveQuoteDraft)}
      draft={saveQuoteDraft}
      existingTags={allTags}
      busy={saveQuoteBusy}
      onOpenChange={open => {
        if (!open) setSaveQuoteDraft(null);
      }}
      onConfirm={handleConfirmSaveQuote}
    />

    <Dialog open={infoPage !== null} onOpenChange={open => { if (!open) setInfoPage(null); }}><DialogContent><DialogHeader><DialogTitle>{infoPage === 'about' ? t("Salinin rekamanmu jadi teks.") : infoPage === 'pricing' ? t("Harga & lisensi") : t("Pertanyaan tentang Salinin")}</DialogTitle><DialogDescription>{infoPage === 'about' ? t("Salinin adalah ruang kerja transkripsi cloud privat untuk mengolah, mengedit, dan mengekspor naskah percakapan.") : infoPage === 'pricing' ? t("Mulai dari pratinjau gratis 3 menit, lanjut ke top-up Coba atau paket bulanan.") : t("Yang perlu diketahui sebelum mulai.")}</DialogDescription></DialogHeader>{infoPage === 'about' ? <div className="about-copy"><p>{t("Salinin dirancang untuk transkripsi cloud dengan pemisahan pembicara otomatis tanpa membaca, menjual, atau melatih AI Salinin dari rekaman Anda.")}</p><p>{t("Naskah dapat diedit langsung di Studio dan diekspor kapan saja sebagai TXT, SRT, dokumen kompatibel Word (.doc), atau arsip .salinin.")}</p><Button onClick={() => { setInfoPage(null); if (session.status === 'authenticated') openStudio(); else openAuthGate('signup', 'studio'); }}>{session.status === 'authenticated' ? t("Buka Studio") : t("Daftar gratis")} <ArrowRight aria-hidden="true" /></Button></div> : infoPage === 'pricing' ? <div className="about-copy"><p>{t("Arah harga cloud: Pratinjau Gratis 3 menit (1x/akun), Coba Rp10.000 (sekitar 100 menit, Rp99/menit), Plus Rp59.000/bulan (10 jam), dan Pro Rp119.000/bulan (25 jam). Pembelian belum dibuka pada tahap ini.")}</p><div className="flex flex-wrap gap-2"><Button onClick={() => { setInfoPage(null); location.hash = '#pricing'; }}>{t("Lihat halaman harga")}</Button><Button variant="outline" onClick={() => { setInfoPage(null); if (session.status === 'authenticated') openStudio(); else openAuthGate('signup', 'studio'); }}>{session.status === 'authenticated' ? t("Buka Studio") : t("Daftar gratis")} <ArrowRight aria-hidden="true" /></Button></div></div> : <Accordion type="single" collapsible>{questions.map(([question, answer], index) => <AccordionItem key={t(question)} value={String(index)}><AccordionTrigger>{t(question)}</AccordionTrigger><AccordionContent>{t(answer)}</AccordionContent></AccordionItem>)}</Accordion>}</DialogContent></Dialog>

    <AuthGateDialog
      open={authGateOpen}
      onOpenChange={setAuthGateOpen}
      mode={authGateMode}
      onModeChange={setAuthGateMode}
      context={authGateContext}
      authStatus={session.status}
      onSignIn={() => session.signInWithGoogle()}
      onRetry={() => session.refresh()}
    />

    <audio ref={audioRef} src={audioSrc} preload="metadata" onLoadedMetadata={event => { const duration = event.currentTarget.duration; if (Number.isFinite(duration)) setAvailableRecordings(previous => previous.map(item => item.id === effectiveId ? { ...item, durationSec: duration } : item)); const pendingJump = quoteJumpTargetRef.current; if (pendingJump && pendingJump.recordingId === effectiveId) { const clamped = Math.max(0, Math.min(pendingJump.seconds, Number.isFinite(duration) ? duration : pendingJump.seconds)); event.currentTarget.currentTime = clamped; setCurrentTime(clamped); quoteJumpTargetRef.current = null; if (pendingJump.autoplay) void event.currentTarget.play().catch(() => {}); } setAudioLoading(false); }} onCanPlay={() => setAudioLoading(false)} onTimeUpdate={event => { if (audioSrc) setCurrentTime(event.currentTarget.currentTime); }} onPlay={() => setIsPlaying(true)} onPause={() => setIsPlaying(false)} onEnded={() => setIsPlaying(false)} onError={() => { if (audioSrc) { setAudioLoading(false); setIsPlaying(false); setAudioError(t("Format rekaman ini tidak dapat dibaca oleh peramban.")); } }} />
    <div className="toast-region" role="status" aria-live="polite" aria-atomic="true">{toast && <div className="app-toast"><Check className="size-4" aria-hidden="true" /><p>{t(toast)}</p><button onClick={() => setToast('')} aria-label={t("Tutup pemberitahuan")}><X className="size-4" aria-hidden="true" /></button></div>}</div>
  </div>;
}
