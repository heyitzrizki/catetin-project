import { useState } from 'react';
import { t } from '@/lib/i18n';
import { AlignLeft, Cloud, Download, Copy, List, Loader2, Trash2, AlertCircle, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ExportActions } from '@/components/ui/export-menu';
import type { DialogSegment, RecordingCloudJob } from '@/lib/transcript';
import type { TranscriptionUiSnapshot } from '@/features/transcription/job-controller';
import {
  evaluatePaidQuotaPreflight,
  type CloudQuotaSummary,
  type CloudRuntimeConfig,
} from '@/features/transcription/cloud-transcription-api';
import { TurnstileWidget } from '@/components/transcription/TurnstileWidget';

export interface CloudPanelState {
  status: 'idle' | 'uploading' | 'transcribing' | 'error' | 'completed';
  progressPercent?: number;
  message?: string | null;
  connectionWarning?: string | null;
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
  cloudJob?: RecordingCloudJob | null;
  recordingDurationSec?: number;
  activeCloudJobId?: string | null;
  canStartCloud?: boolean;
  isAuthenticated?: boolean;
  turnstileToken?: string | null;
  onTurnstileToken?: (token: string | null) => void;
  onStartCloudTranscription?: (mode: 'preview' | 'paid') => void;
  onRefreshCloudJob?: () => void;
  onOpenCloudCheckout?: () => void;
  onDeleteCloudJob?: (jobId: string) => void;
  onSignIn?: () => void;
  onOpenShortcutsHelp?: () => void;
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
  cloudJob = null,
  recordingDurationSec,
  activeCloudJobId = null,
  canStartCloud = false,
  isAuthenticated = false,
  turnstileToken = null,
  onTurnstileToken,
  onStartCloudTranscription,
  onRefreshCloudJob,
  onOpenCloudCheckout,
  onDeleteCloudJob,
  onSignIn,
  onOpenShortcutsHelp,
}: Props) {
  const [confirmDeleteJobId, setConfirmDeleteJobId] = useState<string | null>(null);
  const speakers = [...new Set(segments.map(s => s.speaker))];
  const exportDisabled = !segments.length || exportLocked;
  const cloudEnabled = Boolean(cloudConfig?.cloudEnabled);
  const preflight = evaluatePaidQuotaPreflight({
    durationSeconds: recordingDurationSec,
    remainingSpendableSeconds: cloudQuota?.remainingSpendableSeconds ?? 0,
  });
  const hasAnyPaidBalance = (cloudQuota?.remainingSpendableSeconds ?? 0) > 0;
  const previewEligible = Boolean(
    cloudConfig?.previewAvailable && cloudQuota && !cloudQuota.previewUsed && !hasAnyPaidBalance
  );
  const isUploading = cloudState.status === 'uploading' || cloudJob?.status === 'uploading';
  const isQueuedOrProcessing =
    cloudState.status === 'transcribing' ||
    cloudJob?.status === 'queued' ||
    cloudJob?.status === 'transcribing';
  const isBusy = isUploading || isQueuedOrProcessing;
  const needsTurnstile = Boolean(
    cloudEnabled && isAuthenticated && previewEligible && cloudConfig?.turnstileSiteKey
  );
  const runMode: 'preview' | 'paid' = hasAnyPaidBalance ? 'paid' : 'preview';
  const effectiveJobId = activeCloudJobId || cloudJob?.jobId || null;
  const isProviderFailure = cloudState.status === 'error' || cloudJob?.status === 'failed';
  const errorMessage =
    cloudState.message ||
    cloudJob?.errorMessage ||
    (cloudJob?.status === 'failed'
      ? t('Transkripsi cloud gagal. Kuota Anda telah dikembalikan otomatis.')
      : null);

  return <div className="utility-panel">
    <section><h2 className="utility-heading">{t("Tampilan naskah")}</h2><Tabs value={viewMode} onValueChange={value => onChangeViewMode(value as Props['viewMode'])}><TabsList className="view-switch" aria-label={t("Tampilan naskah")}><TabsTrigger value="naskah"><AlignLeft aria-hidden="true" className="size-3.5" />{t("Naskah")}</TabsTrigger><TabsTrigger value="waktu"><List aria-hidden="true" className="size-3.5" />{t("Waktu")}</TabsTrigger></TabsList></Tabs></section>
    <section><div className="utility-heading-row"><h2 className="utility-heading">{t("Pembicara")}</h2><span>{speakers.length}</span></div><div className="speaker-filters"><button aria-pressed={activeSpeakerFilter === null} onClick={() => onSelectSpeakerFilter(null)}><span>{t("Semua pembicara")}</span><span>{segments.length}</span></button>{speakers.map((speaker, index) => <button aria-pressed={activeSpeakerFilter === speaker} key={speaker} onClick={() => onSelectSpeakerFilter(activeSpeakerFilter === speaker ? null : speaker)}><span className="speaker-initial" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span><span className="speaker-filter-name">{speakerNames[speaker] || speaker}</span><span>{segments.filter(s => s.speaker === speaker).length}</span></button>)}</div></section>
    <section><h2 className="utility-heading">{t("Bawa naskah Anda")}</h2>{exportLocked && <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5 mb-2" role="note">{t("Ekspor terkunci pada pratinjau gratis. Buka hasil pratinjau dengan top-up Coba Rp10.000.")}</p>}<div className="export-list grid grid-cols-2 gap-1.5"><button className="rounded-lg border border-[#E4E4E7] bg-white px-2.5" disabled={exportDisabled} onClick={onExportTxt}><Download aria-hidden="true" /><span>.txt</span></button><button className="rounded-lg border border-[#E4E4E7] bg-white px-2.5" disabled={exportDisabled} onClick={onExportWord}><Download aria-hidden="true" /><span>.doc</span></button><button className="rounded-lg border border-[#E4E4E7] bg-white px-2.5" disabled={exportDisabled} onClick={onExportSrt}><Download aria-hidden="true" /><span>.srt</span></button><button className="rounded-lg border border-[#E4E4E7] bg-white px-2.5" disabled={exportDisabled} onClick={onCopyAll}><Copy aria-hidden="true" /><span>{t("Salin")}</span></button></div></section>
    <section className="experimental-settings"><h2 className="utility-heading">{t("Transkripsi cloud")}</h2>{!cloudEnabled ? (
      <div className="transcription-status mt-2 space-y-2.5" role="status"><div className="flex items-center justify-between gap-2"><span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#172f49]"><Cloud className="size-3.5" aria-hidden="true" />{t("Belum dibuka")}</span></div><p className="text-xs text-muted-foreground leading-relaxed">{t("Transkripsi otomatis di server pemrosesan audio terenkripsi dengan pemisahan pembicara sedang disiapkan. Saat ini Anda dapat memutar rekaman, menambah segmen, mengedit naskah, dan mengekspor hasilnya.")}</p>{onOpenPricing ? <Button size="sm" variant="outline" className="min-h-[44px] h-auto py-2 w-full whitespace-normal text-center leading-snug" onClick={onOpenPricing}>{t("Lihat paket & privasi")}</Button> : <a href="#pricing" className="inline-flex items-center justify-center min-h-[44px] h-auto py-2 w-full whitespace-normal text-center leading-snug rounded-md border border-[var(--border)] bg-white px-3 text-xs font-medium text-[#172f49] hover:bg-[var(--accent)] transition-colors">{t("Lihat paket & privasi")}</a>}</div>
    ) : (
      <div className="transcription-status mt-2 space-y-3" role="region" aria-label={t("Transkripsi cloud")}>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
            <Cloud className="size-3.5" aria-hidden="true" />
            {t("Cloud aktif")}
          </span>
          {cloudQuota && (
            <span className="text-[11px] font-mono text-stone-600">
              {hasAnyPaidBalance
                ? t("{minutes} mnt tersisa", { minutes: preflight.availableMinutes })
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
            <Button size="sm" className="min-h-[44px] h-auto py-2 w-full whitespace-normal text-center leading-snug" onClick={onSignIn}>
              {t("Masuk dengan Google")}
            </Button>
          </>
        ) : (
          <>
            {isUploading && (
              <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200 space-y-1.5" role="status">
                <div className="flex items-center gap-2 text-xs font-medium text-[#172f49]">
                  <Loader2 className="size-3.5 animate-spin shrink-0" aria-hidden="true" />
                  <span>
                    {t("Mengunggah audio terenkripsi ({percent}%)…", {
                      percent: cloudState.progressPercent ?? cloudJob?.uploadPercent ?? 0,
                    })}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-stone-200 overflow-hidden">
                  <div
                    className="h-full bg-[#172f49] transition-all"
                    style={{
                      width: `${Math.min(100, Math.max(5, cloudState.progressPercent ?? cloudJob?.uploadPercent ?? 0))}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {!isUploading && isQueuedOrProcessing && (
              <div className="p-2.5 rounded-lg bg-blue-50/70 border border-blue-200 space-y-2" role="status">
                <div className="flex items-start gap-2 text-xs text-[#172f49]">
                  <Loader2 className="size-3.5 animate-spin shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="leading-relaxed">
                    {t("Transkripsi sedang diproses. Kamu bisa melanjutkan pekerjaan lain.")}
                  </span>
                </div>
                {onRefreshCloudJob && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-[44px] w-full bg-white text-[#172f49] border-blue-200 hover:bg-blue-50"
                    onClick={onRefreshCloudJob}
                  >
                    <RotateCw className="size-3.5 mr-1.5" aria-hidden="true" />
                    {t("Periksa status")}
                  </Button>
                )}
              </div>
            )}

            {cloudState.connectionWarning && (
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2" role="status">
                <p className="leading-relaxed">{cloudState.connectionWarning}</p>
                {onRefreshCloudJob && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-[44px] w-full bg-white border-amber-300 text-amber-900 hover:bg-amber-100"
                    onClick={onRefreshCloudJob}
                  >
                    <RotateCw className="size-3.5 mr-1.5" aria-hidden="true" />
                    {t("Periksa status")}
                  </Button>
                )}
              </div>
            )}

            {!isBusy && isProviderFailure && errorMessage && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2" role="alert">
                <AlertCircle className="size-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
            )}

            {hasAnyPaidBalance && !preflight.sufficient && !isBusy && (
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2" role="note">
                <p className="leading-relaxed">
                  {t("Saldo kuota kurang sekitar {shortfall} menit untuk rekaman ini ({required} mnt dibutuhkan, {available} mnt tersedia).", {
                    shortfall: preflight.shortfallMinutes,
                    required: preflight.requiredMinutes ?? 0,
                    available: preflight.availableMinutes,
                  })}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-[44px] h-auto py-2 w-full whitespace-normal text-center leading-snug bg-white border-amber-300 text-amber-900 hover:bg-amber-100"
                  onClick={onOpenCloudCheckout ?? onOpenPricing}
                >
                  {t("Beli kuota Coba Rp10.000")}
                </Button>
              </div>
            )}

            {needsTurnstile && onTurnstileToken && (
              <TurnstileWidget siteKey={cloudConfig?.turnstileSiteKey} onToken={onTurnstileToken} />
            )}

            {hasAnyPaidBalance && preflight.sufficient ? (
              <Button
                size="sm"
                className="min-h-[44px] h-auto py-2 w-full whitespace-normal text-center leading-snug bg-[#0F1B2D] text-white hover:bg-[#1E293B]"
                disabled={isBusy || !canStartCloud}
                onClick={() => onStartCloudTranscription?.('paid')}
              >
                {isProviderFailure
                  ? t("Coba lagi")
                  : t("Transkripsikan rekaman penuh")}
              </Button>
            ) : previewEligible ? (
              <Button
                size="sm"
                className="min-h-[44px] h-auto py-2 w-full whitespace-normal text-center leading-snug bg-[#0F1B2D] text-white hover:bg-[#1E293B]"
                disabled={
                  isBusy ||
                  !canStartCloud ||
                  (needsTurnstile && !turnstileToken)
                }
                onClick={() => onStartCloudTranscription?.(runMode)}
              >
                {isProviderFailure ? t("Coba lagi") : t("Jalankan Pratinjau 3 Menit")}
              </Button>
            ) : !hasAnyPaidBalance ? (
              <Button
                size="sm"
                variant="outline"
                className="min-h-[44px] h-auto py-2 w-full whitespace-normal text-center leading-snug"
                onClick={onOpenCloudCheckout ?? onOpenPricing}
              >
                {t("Beli kuota Coba Rp10.000")}
              </Button>
            ) : null}

            {!canStartCloud && !isBusy && (
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                {t("Pilih atau buka berkas rekaman audio terlebih dahulu untuk mulai transkripsi cloud.")}
              </p>
            )}

            {effectiveJobId && onDeleteCloudJob && (
              confirmDeleteJobId === effectiveJobId ? (
                <div className="p-2.5 rounded-lg border border-rose-200 bg-rose-50/80 space-y-2" role="alertdialog" aria-label={t("Konfirmasi hapus dari cloud")}>
                  <p className="text-xs text-rose-900 leading-relaxed">
                    {t("Hapus audio dan transkrip cloud tugas ini secara permanen? Draf lokal di editor tidak ikut terhapus.")}
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="min-h-[44px] flex-1 bg-white"
                      onClick={() => setConfirmDeleteJobId(null)}
                    >
                      {t("Batal")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-[44px] flex-1 bg-rose-600 text-white hover:bg-rose-700"
                      disabled={isBusy}
                      onClick={() => {
                        setConfirmDeleteJobId(null);
                        onDeleteCloudJob(effectiveJobId);
                      }}
                    >
                      {t("Ya, hapus")}
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="min-h-[44px] h-auto py-2 w-full whitespace-normal text-center leading-snug text-rose-700 border-rose-200 hover:bg-rose-50"
                  disabled={isBusy}
                  onClick={() => setConfirmDeleteJobId(effectiveJobId)}
                >
                  <Trash2 className="size-3.5 mr-1.5" aria-hidden="true" />
                  {t("Hapus dari Cloud")}
                </Button>
              )
            )}
          </>
        )}
      </div>
    )}</section>
  </div>;
}
