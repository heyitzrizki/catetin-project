import { t } from '@/lib/i18n';
import { AlignLeft, Cloud, Download, Copy, List, Loader2, Trash2, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ExportActions } from '@/components/ui/export-menu';
import type { DialogSegment } from '@/lib/transcript';
import type { TranscriptionUiSnapshot } from '@/features/transcription/job-controller';
import type {
  CloudQuotaSummary,
  CloudRuntimeConfig,
} from '@/features/transcription/cloud-transcription-api';
import { TurnstileWidget } from '@/components/transcription/TurnstileWidget';

export interface CloudPanelState {
  status: 'idle' | 'uploading' | 'transcribing' | 'error' | 'completed';
  progressPercent?: number;
  message?: string | null;
}

interface Props extends ExportActions {
  viewMode: 'naskah' | 'waktu';
  onChangeViewMode: (value: 'naskah' | 'waktu') => void;
  segments: DialogSegment[];
  speakerNames: Record<string, string>;
  activeSpeakerFilter: string | null;
  onSelectSpeakerFilter: (speaker: string | null) => void;
  onOpenPricing?: () => void;
  onOpenWhisperDrawer?: () => void;
  selectedModel?: string;
  canTranscribe?: boolean;
  snapshot?: TranscriptionUiSnapshot;
  isBackgroundJob?: boolean;
  jobRecordingTitle?: string;
  resumableChunks?: number;
  onTranscribe?: () => void;
  onResume?: () => void;
  onStartFresh?: () => void;
  onDiscardCheckpoint?: () => void;
  onCancel?: () => void;
  exportLocked?: boolean;
  cloudConfig?: CloudRuntimeConfig | null;
  cloudQuota?: CloudQuotaSummary | null;
  cloudState?: CloudPanelState;
  activeCloudJobId?: string | null;
  canStartCloud?: boolean;
  isAuthenticated?: boolean;
  turnstileToken?: string | null;
  onTurnstileToken?: (token: string | null) => void;
  onStartCloudTranscription?: (mode: 'preview' | 'paid') => void;
  onDeleteCloudJob?: (jobId: string) => void;
  onSignIn?: () => void;
}

export function ContextualUtilityPanel({
  viewMode,
  onChangeViewMode,
  segments,
  speakerNames,
  activeSpeakerFilter,
  onSelectSpeakerFilter,
  onOpenPricing,
  onExportTxt,
  onExportWord,
  onExportSrt,
  onCopyAll,
  exportLocked = false,
  cloudConfig = null,
  cloudQuota = null,
  cloudState = { status: 'idle' },
  activeCloudJobId = null,
  canStartCloud = false,
  isAuthenticated = false,
  turnstileToken = null,
  onTurnstileToken,
  onStartCloudTranscription,
  onDeleteCloudJob,
  onSignIn,
}: Props) {
  const speakers = [...new Set(segments.map(s => s.speaker))];
  const exportDisabled = !segments.length || exportLocked;
  const cloudEnabled = Boolean(cloudConfig?.cloudEnabled);
  const hasPaidQuota = (cloudQuota?.remainingSpendableSeconds ?? 0) > 0;
  const previewEligible = Boolean(
    cloudConfig?.previewAvailable && cloudQuota && !cloudQuota.previewUsed && !hasPaidQuota
  );
  const isBusy = cloudState.status === 'uploading' || cloudState.status === 'transcribing';
  const needsTurnstile = Boolean(
    cloudEnabled && isAuthenticated && previewEligible && cloudConfig?.turnstileSiteKey
  );
  const runMode: 'preview' | 'paid' = hasPaidQuota ? 'paid' : 'preview';

  return <div className="utility-panel">
    <section><h2 className="utility-heading">{t("Tampilan naskah")}</h2><Tabs value={viewMode} onValueChange={value => onChangeViewMode(value as Props['viewMode'])}><TabsList className="view-switch" aria-label={t("Tampilan naskah")}><TabsTrigger value="naskah"><AlignLeft aria-hidden="true" className="size-3.5" />{t("Naskah")}</TabsTrigger><TabsTrigger value="waktu"><List aria-hidden="true" className="size-3.5" />{t("Waktu")}</TabsTrigger></TabsList></Tabs></section>
    <section><div className="utility-heading-row"><h2 className="utility-heading">{t("Pembicara")}</h2><span>{speakers.length}</span></div><div className="speaker-filters"><button aria-pressed={activeSpeakerFilter === null} onClick={() => onSelectSpeakerFilter(null)}><span>{t("Semua pembicara")}</span><span>{segments.length}</span></button>{speakers.map((speaker, index) => <button aria-pressed={activeSpeakerFilter === speaker} key={speaker} onClick={() => onSelectSpeakerFilter(activeSpeakerFilter === speaker ? null : speaker)}><span className="speaker-initial" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span><span className="speaker-filter-name">{speakerNames[speaker] || speaker}</span><span>{segments.filter(s => s.speaker === speaker).length}</span></button>)}</div></section>
    <section><h2 className="utility-heading">{t("Bawa naskah Anda")}</h2>{exportLocked && <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5 mb-2" role="note">{t("Ekspor terkunci pada pratinjau gratis. Buka transkrip penuh dengan top-up Coba Rp10.000.")}</p>}<div className="export-list"><button disabled={exportDisabled} onClick={onExportTxt}><Download aria-hidden="true" /><span>{t("Teks polos")}</span><span>.txt</span></button><button disabled={exportDisabled} onClick={onExportWord}><Download aria-hidden="true" /><span>{t("Dokumen Word")}</span><span>.doc</span></button><button disabled={exportDisabled} onClick={onExportSrt}><Download aria-hidden="true" /><span>{t("Subtitle")}</span><span>.srt</span></button><button disabled={exportDisabled} onClick={onCopyAll}><Copy aria-hidden="true" /><span>{t("Salin naskah")}</span></button></div></section>
    <section className="experimental-settings"><h2 className="utility-heading">{t("Transkripsi cloud")}</h2>{!cloudEnabled ? (
      <div className="transcription-status mt-2 space-y-2.5" role="status"><div className="flex items-center justify-between gap-2"><span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#172f49]"><Cloud className="size-3.5" aria-hidden="true" />{t("Segera dibuka")}</span></div><p className="text-xs text-muted-foreground leading-relaxed">{t("Transkripsi otomatis di server pemrosesan audio terenkripsi dengan pemisahan pembicara sedang disiapkan. Saat ini Anda dapat memutar rekaman, menambah segmen, menyunting naskah, dan mengekspor hasilnya.")}</p>{onOpenPricing ? <Button size="sm" variant="outline" className="min-h-[44px] w-full" onClick={onOpenPricing}>{t("Lihat paket & privasi")}</Button> : <a href="#pricing" className="inline-flex items-center justify-center min-h-[44px] w-full rounded-md border border-[var(--border)] bg-white px-3 text-xs font-medium text-[#172f49] hover:bg-[var(--accent)] transition-colors">{t("Lihat paket & privasi")}</a>}</div>
    ) : (
      <div className="transcription-status mt-2 space-y-3" role="region" aria-label={t("Transkripsi cloud")}>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
            <Cloud className="size-3.5" aria-hidden="true" />
            {t("Cloud aktif")}
          </span>
          {cloudQuota && (
            <span className="text-[11px] font-mono text-stone-600">
              {hasPaidQuota
                ? t("{minutes} mnt tersisa", { minutes: Math.floor(cloudQuota.remainingSpendableSeconds / 60) })
                : previewEligible
                  ? t("1x pratinjau 3 mnt")
                  : t("Kuota habis")}
            </span>
          )}
        </div>

        {!isAuthenticated ? (
          <>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {t("Masuk dengan Google untuk menjalankan pratinjau cloud gratis 3 menit atau memakai kuota paket Anda.")}
            </p>
            <Button size="sm" className="min-h-[44px] w-full" onClick={onSignIn}>
              {t("Masuk dengan Google")}
            </Button>
          </>
        ) : (
          <>
            {isBusy && (
              <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200 space-y-1.5" role="status">
                <div className="flex items-center gap-2 text-xs font-medium text-[#172f49]">
                  <Loader2 className="size-3.5 animate-spin shrink-0" aria-hidden="true" />
                  <span>
                    {cloudState.status === 'uploading'
                      ? t("Mengunggah audio terenkripsi ({percent}%)…", { percent: cloudState.progressPercent ?? 0 })
                      : t("Memproses transkrip di server pemrosesan audio terenkripsi…")}
                  </span>
                </div>
                {cloudState.status === 'uploading' && (
                  <div className="h-1.5 w-full rounded-full bg-stone-200 overflow-hidden">
                    <div
                      className="h-full bg-[#172f49] transition-all"
                      style={{ width: `${Math.min(100, Math.max(5, cloudState.progressPercent ?? 0))}%` }}
                    />
                  </div>
                )}
              </div>
            )}

            {cloudState.status === 'error' && cloudState.message && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2" role="alert">
                <AlertCircle className="size-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{cloudState.message}</span>
              </div>
            )}

            {needsTurnstile && onTurnstileToken && (
              <TurnstileWidget siteKey={cloudConfig?.turnstileSiteKey} onToken={onTurnstileToken} />
            )}

            {hasPaidQuota || previewEligible ? (
              <Button
                size="sm"
                className="min-h-[44px] w-full"
                disabled={
                  isBusy ||
                  !canStartCloud ||
                  (needsTurnstile && !turnstileToken)
                }
                onClick={() => onStartCloudTranscription?.(runMode)}
              >
                {cloudState.status === 'error'
                  ? t("Coba lagi")
                  : hasPaidQuota
                    ? t("Transkripsikan di Cloud")
                    : t("Jalankan Pratinjau 3 Menit")}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="min-h-[44px] w-full"
                onClick={onOpenPricing}
              >
                {t("Lihat paket & harga")}
              </Button>
            )}

            {!canStartCloud && !isBusy && (
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                {t("Pilih atau buka berkas rekaman audio terlebih dahulu untuk mulai transkripsi cloud.")}
              </p>
            )}

            {activeCloudJobId && onDeleteCloudJob && (
              <Button
                size="sm"
                variant="outline"
                className="min-h-[44px] w-full text-rose-700 border-rose-200 hover:bg-rose-50"
                disabled={isBusy}
                onClick={() => onDeleteCloudJob(activeCloudJobId)}
              >
                <Trash2 className="size-3.5 mr-1.5" aria-hidden="true" />
                {t("Hapus dari Cloud")}
              </Button>
            )}
          </>
        )}
      </div>
    )}</section>
  </div>;
}
