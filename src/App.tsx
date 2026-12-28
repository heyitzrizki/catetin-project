import { LanguageSelect } from '@/components/LanguageSelect';
import { AccountControl } from '@/components/account/AccountControl';
import { AccountCenter } from '@/components/account/AccountCenter';
import { useAccountSession } from '@/features/account/use-account-session';
import { recordUsageEvent } from '@/features/account/account-api';
import { t, useLanguage } from '@/lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, FileAudio, Folder, Info, Plus, Tag, Upload, X } from 'lucide-react';
import { LandingPage, questions } from '@/components/LandingPage';
import { PricingPage } from '@/components/pricing/PricingPage';
import { PrivacyPolicyPage, TermsOfServicePage } from '@/components/legal/LegalPages';
import { WorkspaceHeader } from '@/components/workspace/WorkspaceHeader';
import { ContinuousTranscriptEditor } from '@/components/workspace/ContinuousTranscriptEditor';
import { ContextualUtilityPanel, type CloudPanelState } from '@/components/workspace/ContextualUtilityPanel';
import { AudioDock } from '@/components/workspace/AudioDock';
import { WorkspaceDashboard } from '@/components/dashboard/WorkspaceDashboard';
import { NewProjectDialog } from '@/components/dashboard/NewProjectDialog';
import { FolderDialog } from '@/components/dashboard/FolderDialog';
import { ManageTagsDialog } from '@/components/dashboard/ManageTagsDialog';
import { MoveFolderDialog } from '@/components/dashboard/MoveFolderDialog';
import { ExportDialog } from '@/components/dashboard/ExportDialog';
import { ImportDialog } from '@/components/dashboard/ImportDialog';
import { useLocalRecording } from '@/features/recording/use-local-recording';
import { RecordingConsentDialog } from '@/components/recording/RecordingConsentDialog';
import { RecordingSetupDialog } from '@/components/recording/RecordingSetupDialog';
import { ActiveRecordingDialog } from '@/components/recording/ActiveRecordingDialog';
import { DiscardRecordingDialog } from '@/components/recording/DiscardRecordingDialog';
import { CatetinBrand } from '@/components/brand/CatetinBrand';
import { formatDocumentTitle, PRODUCT_IDENTITY } from '@/config/product-identity';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from '@/components/ui/accordion';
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
  getWorkspaceStats,
  isDemoRecordingId,
  listAllTags,
  listFolders,
  listProjectSummaries,
  listRecentRecordings,
  loadWorkspace,
  renameFolder,
  saveWorkspace,
  setRecordingFolder,
  setRecordingTags,
  type FolderRecord,
  type ProjectSummary,
  type RecentRecording,
  type WorkspaceStats,
} from '@/features/workspace/workspace-store';
import { inspectAudioFile } from '@/features/transcription/audio-preparation';
import {
  deleteCloudTranscriptionJob,
  fetchCloudConfig,
  fetchCloudQuota,
  getCloudTranscriptionJob,
  submitCloudTranscriptionJob,
  type CloudQuotaSummary,
  type CloudRuntimeConfig,
} from '@/features/transcription/cloud-transcription-api';
import { uploadFileToR2Multipart } from '@/features/transcription/r2-multipart-uploader';

type InfoPage = 'about' | 'faq' | 'pricing' | null;

export default function App() {
  const language = useLanguage();
  const session = useAccountSession();
  const [page, setPage] = useState<'landing' | 'studio' | 'account' | 'pricing' | 'privacy' | 'terms'>(() => {
    if (location.hash === '#account') return 'account';
    if (location.hash === '#studio' || location.hash.startsWith('#studio/')) return 'studio';
    if (location.hash === '#pricing') return 'pricing';
    if (location.hash === '#privacy') return 'privacy';
    if (location.hash === '#terms') return 'terms';
    return 'landing';
  });
  const [studioView, setStudioView] = useState<'dashboard' | 'editor'>('dashboard');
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
  const [uploadError, setUploadError] = useState('');
  const [toolsOpen, setToolsOpen] = useState(false);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [infoPage, setInfoPage] = useState<InfoPage>(null);
  const [toast, setToast] = useState('');
  const [cloudConfig, setCloudConfig] = useState<CloudRuntimeConfig | null>(null);
  const [cloudQuota, setCloudQuota] = useState<CloudQuotaSummary | null>(null);
  const [cloudState, setCloudState] = useState<CloudPanelState>({ status: 'idle' });
  const [cloudJobIdsByRecording, setCloudJobIdsByRecording] = useState<Record<string, string>>({});
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const objectUrls = useRef<string[]>([]);
  const audioFiles = useRef<Record<string, Blob>>({});
  const sessionRef = useRef(session);
  sessionRef.current = session;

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
      const [summaries, recents, stats, folderList, tagList] = await Promise.all([
        listProjectSummaries(),
        listRecentRecordings(6),
        getWorkspaceStats(),
        listFolders(),
        listAllTags(),
      ]);
      setDashboardProjects(summaries);
      setDashboardRecents(recents);
      setDashboardStats(stats);
      setFolders(folderList);
      setAllTags(tagList);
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
    const timer = window.setTimeout(() => {
      saveWorkspace({
        recordings: availableRecordings,
        drafts,
        speakerNames: speakerNamesByRecording,
        audioFiles: audioFiles.current,
        activeId: effectiveId || undefined,
        selectedModel: 'tiny',
      }).catch(() => notify(t('Draf lokal tidak dapat disimpan. Periksa ruang penyimpanan browser.')));
    }, 500);
    return () => clearTimeout(timer);
  }, [workspaceReady, availableRecordings, drafts, speakerNamesByRecording, effectiveId]);

  useEffect(() => {
    const syncPage = () => {
      if (location.hash === '#account') {
        setPage('account');
      } else if (location.hash === '#studio' || location.hash.startsWith('#studio/')) {
        setPage('studio');
      } else if (location.hash === '#pricing') {
        setPage('pricing');
      } else if (location.hash === '#privacy') {
        setPage('privacy');
      } else if (location.hash === '#terms') {
        setPage('terms');
      } else {
        setPage('landing');
      }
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
      ? formatDocumentTitle(t('Kebijakan Privasi Catetin'))
      : page === 'terms'
      ? formatDocumentTitle(t('Syarat & Ketentuan Catetin'))
      : page === 'studio'
      ? (studioView === 'dashboard'
          ? formatDocumentTitle('Dashboard', { isStudio: true })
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
      ? formatDocumentTitle(t('Kebijakan Privasi Catetin'))
      : page === 'terms'
      ? formatDocumentTitle(t('Syarat & Ketentuan Catetin'))
      : page === 'studio'
      ? (studioView === 'dashboard'
          ? formatDocumentTitle('Dashboard', { isStudio: true })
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
    history.pushState(null, '', location.pathname + location.search);
  };

  const openAccount = () => {
    setPage('account');
    if (location.hash !== '#account') location.hash = 'account';
  };

  const openPricing = () => {
    setPage('pricing');
    if (location.hash !== '#pricing') location.hash = 'pricing';
  };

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

  const handleOpenUpload = (projectId?: string, folderId?: string | null) => {
    setPendingFile(null);
    setUploadError('');
    if (projectId && projectId !== 'demo') {
      setTargetProjectId(projectId);
    } else if (dashboardProjects.length > 0) {
      setTargetProjectId(dashboardProjects[0].id);
    } else {
      setTargetProjectId('new');
    }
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

  const togglePlay = async () => {
    if (audioLoading || !active.durationSec) return;
    if (currentTime >= active.durationSec) seek(0);
    if (isCustom) {
      if (isPlaying) audioRef.current?.pause();
      else try { await audioRef.current?.play(); } catch { setAudioError(t("Rekaman tidak dapat diputar. Coba berkas MP3 atau WAV lain.")); }
    } else setIsPlaying(value => !value);
  };

  const updateText = (id: number, text: string) => setDrafts(previous => ({ ...previous, [effectiveId]: (previous[effectiveId] ?? active.segments).map(s => s.id === id ? { ...s, text } : s) }));
  const addSegment = () => {
    const lastTime = segments.at(-1)?.seconds ?? -1;
    const seconds = Math.floor(Math.max(currentTime, lastTime + 1));
    if (active.durationSec && seconds >= active.durationSec) { notify(t("Naskah sudah mencapai akhir rekaman. Sunting segmen yang ada.")); return; }
    const id = Math.max(0, ...segments.map(s => s.id)) + 1;
    setDrafts(previous => ({ ...previous, [effectiveId]: [...segments, { id, seconds, time: formatSeconds(seconds), speaker: 'Pembicara', text: '' }] }));
    requestAnimationFrame(() => {
      const fields = document.querySelectorAll<HTMLElement>('.segment-text');
      fields[fields.length - 1]?.focus();
    });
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
    setUploadError(''); setPendingFile(null);
    if (!file) return;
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
    setPendingFile(file);
  };

  const importAudio = async () => {
    if (!pendingFile) return;

    let chosenProjectId = targetProjectId;
    if (chosenProjectId === 'new' || !chosenProjectId) {
      const titleToUse = newProjectTitleForUpload.trim() || t("Rekaman saya");
      const created = await createProject(titleToUse);
      chosenProjectId = created.id;
    }

    const id = `local-${Date.now()}`;
    const source = URL.createObjectURL(pendingFile);
    objectUrls.current.push(source);
    audioFiles.current[id] = pendingFile;
    const now = Date.now();
    const recording: Recording = {
      id,
      title: pendingFile.name.replace(/\.[^.]+$/, ''),
      filename: pendingFile.name,
      category: t("Rekaman saya"),
      durationSec: 0,
      segments: [],
      projectId: chosenProjectId,
      folderId: null,
      tags: [],
      createdAt: now,
      updatedAt: now,
    };
    audioRef.current?.pause();
    setAvailableRecordings(previous => [...previous.filter(r => r.id !== id), recording]);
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
    setStudioView('editor');
    void refreshDashboardData();
  };

  const refreshCloudQuota = async () => {
    if (sessionRef.current.status !== 'authenticated' || !cloudConfig?.cloudEnabled) return;
    const res = await fetchCloudQuota();
    if (res.status === 'success') setCloudQuota(res.data);
  };

  const handleStartCloudTranscription = async (mode: 'preview' | 'paid') => {
    const fileBlob = audioFiles.current[effectiveId];
    if (!fileBlob || !active) {
      setCloudState({
        status: 'error',
        message: t('Pilih atau buka berkas rekaman audio terlebih dahulu untuk mulai transkripsi cloud.'),
      });
      return;
    }

    const targetRecordingId = effectiveId;
    const idempotencyKey = `job_${targetRecordingId}_${Date.now()}`;
    setCloudState({ status: 'uploading', progressPercent: 0 });

    try {
      let submitRes;
      if (cloudConfig?.r2UploadEnabled) {
        const uploadSession = await uploadFileToR2Multipart({
          file: fileBlob,
          mimeType: fileBlob.type || 'audio/mpeg',
          durationSeconds: Math.max(1, active.durationSec || 60),
          mode,
          onProgress: p => {
            setCloudState({ status: 'uploading', progressPercent: p.percent });
          },
        });
        setCloudState({ status: 'transcribing' });
        submitRes = await submitCloudTranscriptionJob({
          mode,
          idempotencyKey,
          uploadSessionId: uploadSession.id,
          language: 'id',
          turnstileToken,
          async: true,
        });
      } else {
        setCloudState({ status: 'transcribing' });
        submitRes = await submitCloudTranscriptionJob({
          mode,
          idempotencyKey,
          file: fileBlob,
          filename: active.filename || 'recording.mp3',
          mimeType: fileBlob.type || 'audio/mpeg',
          durationSeconds: Math.max(1, active.durationSec || 60),
          language: 'id',
          turnstileToken,
        });
      }

      if (submitRes.status === 'error') {
        setCloudState({ status: 'error', message: submitRes.message });
        return;
      }

      let job = submitRes.data.job;
      if (submitRes.data.async && job.status === 'transcribing') {
        for (let attempt = 0; attempt < 60; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 2500));
          const poll = await getCloudTranscriptionJob(job.id);
          if (poll.status === 'error') {
            setCloudState({ status: 'error', message: poll.message });
            return;
          }
          job = poll.data;
          if (job.status !== 'transcribing') break;
        }
      }

      if (job.status === 'ready' && job.transcript) {
        const mappedSegments = cloudTranscriptToDialogSegments(job.transcript);
        setDrafts(previous => ({ ...previous, [targetRecordingId]: mappedSegments }));
        setAvailableRecordings(previous =>
          previous.map(rec =>
            rec.id === targetRecordingId
              ? {
                  ...rec,
                  segments: mappedSegments,
                  durationSec: rec.durationSec || job.probedDurationSeconds,
                  transcriptMeta: {
                    provider: job.transcript!.provider,
                    language: job.transcript!.language,
                    durationSeconds: job.transcript!.durationSeconds,
                    previewState: job.mode === 'preview' && !job.previewUnlocked ? 'preview_locked' : 'full',
                  },
                }
              : rec
          )
        );
        setCloudJobIdsByRecording(prev => ({ ...prev, [targetRecordingId]: job.id }));
        setCloudState({ status: 'completed' });
        setTurnstileToken(null);
        await refreshCloudQuota();
        notify(t('Transkripsi cloud selesai dan siap disunting.'));
      } else if (job.status === 'failed') {
        setCloudState({
          status: 'error',
          message: t('Transkripsi cloud gagal. Kuota Anda telah dikembalikan otomatis.'),
        });
        await refreshCloudQuota();
      } else {
        setCloudState({
          status: 'error',
          message: t('Transkripsi masih diproses di server. Periksa kembali riwayat di Pusat Akun.'),
        });
      }
    } catch {
      setCloudState({
        status: 'error',
        message: t('Gagal mengunggah audio ke server pemrosesan audio terenkripsi.'),
      });
    }
  };

  const handleDeleteCloudJob = async (jobId: string) => {
    const res = await deleteCloudTranscriptionJob(jobId);
    if (res.status === 'success') {
      setCloudJobIdsByRecording(prev => {
        const next = { ...prev };
        for (const [recId, id] of Object.entries(next)) {
          if (id === jobId) delete next[recId];
        }
        return next;
      });
      notify(t('Transkripsi cloud dihapus permanen.'));
    } else {
      notify(res.message);
    }
  };

  const activePreviewLocked = isTranscriptPreviewLocked(segments, active?.transcriptMeta);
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
    exportLocked: activePreviewLocked,
    cloudConfig,
    cloudQuota,
    cloudState,
    activeCloudJobId: cloudJobIdsByRecording[effectiveId] ?? null,
    canStartCloud: Boolean(audioFiles.current[effectiveId]),
    isAuthenticated: session.status === 'authenticated',
    turnstileToken,
    onTurnstileToken: setTurnstileToken,
    onStartCloudTranscription: (mode: 'preview' | 'paid') => {
      void handleStartCloudTranscription(mode);
    },
    onDeleteCloudJob: (jobId: string) => {
      void handleDeleteCloudJob(jobId);
    },
    onSignIn: () => {
      void session.signInWithGoogle();
    },
  };

  return <div className={`app-shell ${page === 'studio' ? 'studio-shell' : page === 'account' ? 'account-shell' : page === 'pricing' || page === 'privacy' || page === 'terms' ? 'pricing-shell' : 'landing-shell'}`}>
    <a className="skip-link" href="#main-content">{t("Langsung ke konten")}</a>
    <header className={`site-header ${page === 'landing' ? 'site-header-landing' : ''}`}><div className="page-container header-inner"><button className="brand" aria-label={t("Catetin, beranda")} onClick={goHome}><CatetinBrand hasAccessibleParent reversed={page === 'landing'} /></button>
      {page === 'landing' ? (
        <nav aria-label={t("Navigasi utama")} className="site-nav">
          <a href="#cara-kerja" className="nav-how">{t("Cara kerja")}</a>
          <a href="#privasi" className="nav-privacy">{t("Privasi")}</a>
          <a href="#contoh" className="nav-examples">{t("Contoh")}</a>
          <a href="#pricing" className="nav-pricing">{t("Harga")}</a>
          <button onClick={() => setInfoPage('about')}>{t("Tentang")}</button>
          <Button onClick={() => openStudio()}>{t("Buka Studio")} <ArrowRight aria-hidden="true" /></Button>
        </nav>
      ) : page === 'account' ? (
        <div className="studio-nav">
          <Button variant="ghost" onClick={() => openStudio()}>
            <ArrowLeft className="size-4" aria-hidden="true" />
            {t("Studio")}
          </Button>
          <Button variant="ghost" onClick={openPricing}>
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
          <Button variant="ghost" onClick={() => openStudio()}>
            {t("Studio")}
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
          <Button variant="ghost" onClick={openPricing}>
            {t("Harga")}
          </Button>
          <Button variant="ghost" onClick={goHome}><ArrowLeft aria-hidden="true" />{t("Beranda")}</Button>
        </div>
      )}
      <div className="header-actions">
        <AccountControl onOpenAccount={openAccount} session={session} />
        <LanguageSelect />
      </div>
    </div></header>

    {page === 'account' ? (
      <AccountCenter
        onBack={() => {
          if (activeProjectId || availableRecordings.length > 0) {
            openStudio();
          } else {
            goHome();
          }
        }}
        onOpenPricing={openPricing}
        localStats={dashboardStats}
        session={session}
      />
    ) : page === 'pricing' ? (
      <PricingPage
        onOpenStudio={openStudio}
        onGoHome={goHome}
        isAuthenticated={session.status === 'authenticated'}
        onSignIn={() => {
          void session.signInWithGoogle();
        }}
      />
    ) : page === 'privacy' ? (
      <PrivacyPolicyPage onBack={goHome} onOpenPricing={openPricing} />
    ) : page === 'terms' ? (
      <TermsOfServicePage onBack={goHome} onOpenPricing={openPricing} />
    ) : page === 'landing' ? (
      <LandingPage onOpenStudio={openStudio} onOpenRecording={() => handleOpenUpload()} />
    ) : studioView === 'dashboard' ? (
      <main id="main-content" className="workspace-main" tabIndex={-1}>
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
          onStartRecordingClick={recording.openConsent}
          recoverableSessions={recording.recoverableSessions}
          onRecoverSession={recording.recoverDraftSession}
          onDiscardSession={recording.requestDiscardDraft}
          isRecoveringSession={recording.isRecovering}
        />
      </main>
    ) : (
      <main id="main-content" className="workspace-main" tabIndex={-1}>
        <div className="studio-frame">
          <aside className="recording-sidebar" aria-label={t("Rekaman dalam sesi")}>
            <Button
              variant="ghost"
              onClick={() => { setStudioView('dashboard'); void refreshDashboardData(); }}
              className="mb-4 justify-start gap-2 min-h-[44px] text-xs font-semibold w-full"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              {t("Kembali ke dashboard")}
            </Button>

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
                      aria-current={activeId === item.id ? 'true' : undefined}
                      onClick={() => loadRecording(item.id)}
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

          {baseProjectRecordings.length === 0 ? (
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
                {...exportActions}
              />
              {audioError && <div className="audio-error" role="alert"><Info aria-hidden="true" /><p>{t(audioError)}{t(" Anda tetap dapat menulis naskah secara manual.")}</p><Button variant="ghost" onClick={() => handleOpenUpload(activeProjectId ?? undefined)}>{t("Pilih berkas lain")}</Button></div>}
              <div className="workspace-body"><ContinuousTranscriptEditor key={effectiveId} segments={segments} speakerNames={speakerNames} currentTime={currentTime} onSeek={seek} onRenameSpeaker={(oldName, newName) => { setSpeakerNames(previous => ({ ...previous, [effectiveId]: { ...previous[effectiveId], [oldName]: newName } })); notify(t("Nama pembicara diperbarui di seluruh naskah.")); }} onUpdateText={updateText} searchQuery={searchQuery} activeSpeakerFilter={speakerFilter} viewMode={viewMode} onClearFilters={() => { setSearchQuery(''); setSpeakerFilter(null); }} onAddSegment={addSegment} isCustom={isCustom} isPreviewLocked={activePreviewLocked} onUnlockPreview={() => { location.hash = '#pricing'; }} /><aside className="desktop-utilities" aria-label={t("Alat naskah")}><ContextualUtilityPanel {...utilityProps} /></aside></div>
              <AudioDock currentTime={currentTime} durationSec={active.durationSec} isPlaying={isPlaying} playbackSpeed={playbackSpeed} onTogglePlay={togglePlay} onSeek={seek} onReset={() => { seek(0); audioRef.current?.pause(); setIsPlaying(false); }} onChangeSpeed={setPlaybackSpeed} isDemo={!isCustom} isLoading={audioLoading} />
            </div>
          )}
        </div>
      </main>
    )}

    {page === 'landing' && <footer className="site-footer page-container"><div><span className="footer-brand inline-flex items-center"><CatetinBrand height={24} /></span><p>{t("Ruang untuk setiap cerita.")}</p></div><nav aria-label={t("Navigasi footer")}><button onClick={() => setInfoPage('about')}>{t("Tentang")}</button><a href="#pertanyaan">{t("Pertanyaan")}</a><a href="#pricing">{t("Harga & lisensi")}</a><a href="#privacy">{t("Kebijakan Privasi")}</a><a href="#terms">{t("Syarat & Ketentuan")}</a></nav><span>© {new Date().getFullYear()} Catetin</span></footer>}

    <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Buka rekaman Anda")}</DialogTitle>
          <DialogDescription>{t("Buka berkas audio untuk diputar, disunting secara manual, dan disiapkan di Studio Catetin.")}</DialogDescription>
        </DialogHeader>
        <div className="info-notice"><Info aria-hidden="true" /><p>{t("Transkripsi cloud otomatis dengan pemisahan pembicara segera dibuka. Saat ini Anda sudah dapat memutar audio, mencatat segmen, dan mengekspor naskah di Studio.")}</p></div>

        <div className="project-binding-section flex flex-col gap-1.5 my-2">
          <label htmlFor="upload-target-project" className="text-xs font-semibold text-[var(--foreground)]">
            {t("Pilih project tujuan")}
          </label>
          <select
            id="upload-target-project"
            value={targetProjectId}
            onChange={e => setTargetProjectId(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-md border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] min-h-[44px]"
          >
            {dashboardProjects.map(p => (
              <option key={p.id} value={p.id}>{p.title}</option>
            ))}
            <option value="new">{t("+ Buat project baru...")}</option>
          </select>
          {targetProjectId === 'new' && (
            <input
              type="text"
              value={newProjectTitleForUpload}
              onChange={e => setNewProjectTitleForUpload(e.target.value)}
              placeholder={t("Nama project")}
              className="w-full px-3 py-2 text-sm rounded-md border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] mt-1.5 min-h-[44px]"
              maxLength={80}
            />
          )}
        </div>

        <label className={`file-picker ${pendingFile ? 'file-picked' : ''}`}><FileAudio aria-hidden="true" /><strong>{pendingFile ? pendingFile.name : t("Pilih berkas audio atau video")}</strong><span>{pendingFile ? `${(pendingFile.size / 1024 / 1024).toFixed(1)} MB · ${t('Replace file')}` : t("WAV (PCM 16-bit), MP3, M4A, atau WebM")}</span><input type="file" aria-label={t("Pilih berkas rekaman")} accept=".wav,.mp3,.m4a,.webm,audio/wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/webm,video/webm" onChange={event => { void chooseFile(event.target.files?.[0]); }} /></label>{uploadError && <p className="form-error" role="alert">{t(uploadError)}</p>}<p className="text-sm text-muted-foreground leading-relaxed">{t("Berkas saat ini hanya dibuka di pemutar browser untuk penyuntingan manual. Saat transkripsi cloud dibuka, audio hanya dikirim ke server pemrosesan audio terenkripsi atas perintah Anda.")}</p><Button disabled={!pendingFile} onClick={importAudio}><Upload aria-hidden="true" />{t("Buka rekaman")}</Button>
      </DialogContent>
    </Dialog>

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

    <ExportDialog
      isOpen={exportDialogOpen}
      onClose={() => setExportDialogOpen(false)}
      scope={exportScope}
      projectId={exportProjectId}
      projectTitle={exportProjectId ? dashboardProjects.find(p => p.id === exportProjectId)?.title : undefined}
      isUserAuthenticated={session.status === 'authenticated'}
    />

    <ImportDialog
      isOpen={importDialogOpen}
      onClose={() => setImportDialogOpen(false)}
      onImportSuccess={handleImportSuccess}
    />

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

    <Dialog open={infoPage !== null} onOpenChange={open => { if (!open) setInfoPage(null); }}><DialogContent><DialogHeader><DialogTitle>{infoPage === 'about' ? t("Setiap cerita layak dicatat.") : infoPage === 'pricing' ? t("Harga & lisensi") : t("Pertanyaan tentang Catetin")}</DialogTitle><DialogDescription>{infoPage === 'about' ? t("Catetin adalah ruang kerja transkripsi cloud privat untuk mengolah, menyunting, dan mengekspor naskah percakapan.") : infoPage === 'pricing' ? t("Mulai dari pratinjau gratis 3 menit, lanjut ke top-up Coba atau paket bulanan saat jalur cloud dibuka.") : t("Yang perlu diketahui sebelum mulai.")}</DialogDescription></DialogHeader>{infoPage === 'about' ? <div className="about-copy"><p>{t("Catetin dirancang untuk transkripsi cloud dengan pemisahan pembicara otomatis tanpa membaca, menjual, atau melatih AI Catetin dari rekaman Anda.")}</p><p>{t("Naskah dapat disunting langsung di Studio dan diekspor kapan saja sebagai TXT, SRT, dokumen kompatibel Word (.doc), atau arsip .catetin.")}</p><Button onClick={() => { setInfoPage(null); openStudio(); }}>{t("Coba Studio")} <ArrowRight aria-hidden="true" /></Button></div> : infoPage === 'pricing' ? <div className="about-copy"><p>{t("Arah harga cloud: Pratinjau Gratis 3 menit (1x/akun), Coba Rp10.000 (sekitar 100 menit, Rp99/menit), Plus Rp59.000/bulan (10 jam), dan Pro Rp119.000/bulan (25 jam). Pembelian belum dibuka pada tahap ini.")}</p><div className="flex flex-wrap gap-2"><Button onClick={() => { setInfoPage(null); location.hash = '#pricing'; }}>{t("Lihat halaman harga")}</Button><Button variant="outline" onClick={() => { setInfoPage(null); openStudio(); }}>{t("Buka Studio")} <ArrowRight aria-hidden="true" /></Button></div></div> : <Accordion type="single" collapsible>{questions.map(([question, answer], index) => <AccordionItem key={t(question)} value={String(index)}><AccordionTrigger>{t(question)}</AccordionTrigger><AccordionContent>{t(answer)}</AccordionContent></AccordionItem>)}</Accordion>}</DialogContent></Dialog>

    <audio ref={audioRef} src={audioSrc} preload="metadata" onLoadedMetadata={event => { const duration = event.currentTarget.duration; if (Number.isFinite(duration)) setAvailableRecordings(previous => previous.map(item => item.id === effectiveId ? { ...item, durationSec: duration } : item)); setAudioLoading(false); }} onCanPlay={() => setAudioLoading(false)} onTimeUpdate={event => { if (audioSrc) setCurrentTime(event.currentTarget.currentTime); }} onPlay={() => setIsPlaying(true)} onPause={() => setIsPlaying(false)} onEnded={() => setIsPlaying(false)} onError={() => { if (audioSrc) { setAudioLoading(false); setIsPlaying(false); setAudioError(t("Format rekaman ini tidak dapat dibaca oleh peramban.")); } }} />
    <div className="toast-region" role="status" aria-live="polite" aria-atomic="true">{toast && <div className="app-toast"><Check className="size-4" aria-hidden="true" /><p>{t(toast)}</p><button onClick={() => setToast('')} aria-label={t("Tutup pemberitahuan")}><X className="size-4" aria-hidden="true" /></button></div>}</div>
  </div>;
}
