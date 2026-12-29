import { FileAudio, Info, Loader2, Lock, Upload } from 'lucide-react';
import { t } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { TurnstileWidget } from '@/components/transcription/TurnstileWidget';
import type { ProjectSummary } from '@/features/workspace/workspace-store';
import type { CloudAudioInspectionResult } from '@/features/transcription/audio-preparation';
import {
  evaluatePaidQuotaPreflight,
  type CloudQuotaSummary,
  type CloudRuntimeConfig,
} from '@/features/transcription/cloud-transcription-api';

export interface StartTranscriptionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: ProjectSummary[];
  targetProjectId: string;
  onTargetProjectIdChange: (id: string) => void;
  newProjectTitle: string;
  onNewProjectTitleChange: (value: string) => void;
  pendingFile: File | null;
  inspection: CloudAudioInspectionResult | null;
  onFileSelected: (file?: File) => void;
  uploadError?: string;
  noticeMessage?: string | null;
  selectedMode: 'preview' | 'paid';
  onModeChange: (mode: 'preview' | 'paid') => void;
  cloudConfig: CloudRuntimeConfig | null;
  cloudQuota: CloudQuotaSummary | null;
  isAuthenticated: boolean;
  turnstileToken: string | null;
  onTurnstileToken: (token: string | null) => void;
  busy?: boolean;
  onOpenStudioOnly: () => void;
  onStartCloud: () => void;
  onSignInForCloud: () => void;
  onOpenPricing: () => void;
}

function formatDurationLabel(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return t('Durasi akan diverifikasi server');
  }
  const rounded = Math.ceil(seconds);
  const h = Math.floor(rounded / 3600);
  const m = Math.floor((rounded % 3600) / 60);
  const s = rounded % 60;
  if (h > 0) return `${h}j ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m} mnt ${s > 0 ? `${s} dtk` : ''}`.trim();
  return `${s} dtk`;
}

export function StartTranscriptionDialog({
  open,
  onOpenChange,
  projects,
  targetProjectId,
  onTargetProjectIdChange,
  newProjectTitle,
  onNewProjectTitleChange,
  pendingFile,
  inspection,
  onFileSelected,
  uploadError = '',
  noticeMessage = null,
  selectedMode,
  onModeChange,
  cloudConfig,
  cloudQuota,
  isAuthenticated,
  turnstileToken,
  onTurnstileToken,
  busy = false,
  onOpenStudioOnly,
  onStartCloud,
  onSignInForCloud,
  onOpenPricing,
}: StartTranscriptionDialogProps) {
  const cloudEnabled = Boolean(cloudConfig?.cloudEnabled);
  const previewAvailable = Boolean(cloudConfig?.previewAvailable);
  const previewUsed = Boolean(cloudQuota?.previewUsed);
  const previewEligible = cloudEnabled && previewAvailable && !previewUsed;

  const durationSeconds = inspection?.durationVerified ? inspection.durationSeconds : null;
  const remainingSeconds = cloudQuota?.remainingSpendableSeconds ?? 0;
  const preflight = evaluatePaidQuotaPreflight({
    durationSeconds,
    remainingSpendableSeconds: remainingSeconds,
  });

  const needsTurnstile = Boolean(
    cloudEnabled &&
      isAuthenticated &&
      selectedMode === 'preview' &&
      previewEligible &&
      cloudConfig?.turnstileSiteKey
  );

  const canStartSelectedMode =
    selectedMode === 'preview'
      ? previewEligible && (!needsTurnstile || Boolean(turnstileToken))
      : preflight.sufficient;

  const sizeLabel = pendingFile ? `${(pendingFile.size / 1024 / 1024).toFixed(1)} MB` : '';
  const durationLabel = formatDurationLabel(durationSeconds);

  return (
    <Dialog open={open} onOpenChange={nextOpen => { if (!busy) onOpenChange(nextOpen); }}>
      <DialogContent className="max-w-xl border border-[#d6d3cb] bg-[#fcfbf7] p-5 sm:p-6">
        <DialogHeader className="space-y-1.5 pr-8">
          <DialogTitle className="text-xl font-semibold text-[#172f49]">
            {cloudEnabled ? t('Mulai transkripsi') : t('Buka rekaman Anda')}
          </DialogTitle>
          <DialogDescription className="text-sm text-stone-600 leading-relaxed">
            {cloudEnabled
              ? t('Pilih berkas audio, tentukan mode transkripsi, lalu mulai saat kamu siap.')
              : t('Buka berkas audio untuk diputar, diedit manual, dan disiapkan di Studio Catetin.')}
          </DialogDescription>
        </DialogHeader>

        {noticeMessage && (
          <div
            className="flex items-start gap-2.5 rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-[#172f49]"
            role="status"
          >
            <Info className="size-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{noticeMessage}</span>
          </div>
        )}

        {!cloudEnabled && (
          <div className="info-notice rounded-lg border border-stone-200 bg-white">
            <Info aria-hidden="true" />
            <p>
              {t('Transkripsi cloud otomatis belum dibuka. Saat ini kamu sudah bisa memutar audio, mencatat segmen, dan mengekspor naskah di Studio.')}
            </p>
          </div>
        )}

        {/* Step 1: Audio File Card / Picker */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-stone-600">
              {t('Berkas audio')}
            </span>
            {pendingFile && (
              <label className="inline-flex min-h-[36px] cursor-pointer items-center rounded-md border border-stone-300 bg-white px-2.5 text-xs font-medium text-[#172f49] hover:bg-stone-50 transition-colors focus-within:ring-2 focus-within:ring-[#172f49]">
                <span>{t('Ganti berkas')}</span>
                <input
                  type="file"
                  className="sr-only"
                  aria-label={t('Ganti berkas')}
                  accept=".wav,.mp3,.m4a,.webm,audio/wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/webm,video/webm"
                  onChange={event => {
                    onFileSelected(event.target.files?.[0]);
                    event.currentTarget.value = '';
                  }}
                />
              </label>
            )}
          </div>

          {pendingFile ? (
            <div className="flex items-center gap-3 rounded-lg border border-stone-300 bg-white p-3.5">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-[#e8f1f8] text-[#172f49]">
                <FileAudio className="size-5" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-[#172f49]" title={pendingFile.name}>
                  {pendingFile.name}
                </p>
                <p className="mt-0.5 text-xs text-stone-600">
                  {sizeLabel}
                  {inspection ? ` · ${durationLabel}` : ''}
                </p>
              </div>
            </div>
          ) : (
            <label className="file-picker rounded-lg border border-dashed border-stone-300 bg-white hover:border-[#172f49] transition-colors">
              <FileAudio aria-hidden="true" />
              <strong>{t('Pilih berkas audio atau video')}</strong>
              <span>{t('WAV (PCM 16-bit), MP3, M4A, atau WebM')}</span>
              <input
                type="file"
                aria-label={t('Pilih berkas rekaman')}
                accept=".wav,.mp3,.m4a,.webm,audio/wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/webm,video/webm"
                onChange={event => {
                  onFileSelected(event.target.files?.[0]);
                  event.currentTarget.value = '';
                }}
              />
            </label>
          )}

          {uploadError && (
            <p className="form-error text-xs" role="alert">
              {t(uploadError)}
            </p>
          )}
        </div>

        {/* Step 2: Optional Project Assignment */}
        <div className="space-y-1.5">
          <label htmlFor="start-target-project" className="text-xs font-semibold text-stone-700">
            {t('Simpan ke project (opsional)')}
          </label>
          <select
            id="start-target-project"
            value={targetProjectId}
            onChange={e => onTargetProjectIdChange(e.target.value)}
            className="min-h-[44px] w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-[#172f49] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#172f49]"
          >
            {projects.length === 0 && (
              <option value="default">{t('Rekaman saya')}</option>
            )}
            {projects.map(p => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
            <option value="new">{t('+ Buat project baru...')}</option>
          </select>
          {targetProjectId === 'new' && (
            <input
              type="text"
              value={newProjectTitle}
              onChange={e => onNewProjectTitleChange(e.target.value)}
              placeholder={t('Nama project')}
              className="mt-1.5 min-h-[44px] w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-[#172f49] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#172f49]"
              maxLength={80}
            />
          )}
        </div>

        {/* Step 3: Cloud Mode Choice */}
        {cloudEnabled && (
          <fieldset className="space-y-2.5" aria-label={t('Pilih jenis transkripsi')}>
            <legend className="text-xs font-semibold uppercase tracking-wider text-stone-600 mb-1">
              {t('Pilih jenis transkripsi')}
            </legend>

            {/* Preview Option */}
            <label
              className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition-colors ${
                selectedMode === 'preview'
                  ? 'border-[#172f49] bg-white'
                  : 'border-stone-200 bg-white/70 hover:border-stone-300'
              }`}
            >
              <input
                type="radio"
                name="transcription-mode"
                value="preview"
                checked={selectedMode === 'preview'}
                onChange={() => onModeChange('preview')}
                className="mt-1 size-4 accent-[#172f49]"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#172f49]">{t('Pratinjau gratis')}</span>
                  <span className="rounded bg-stone-100 px-2 py-0.5 text-[11px] font-semibold text-stone-700">
                    {t('Pratinjau')}
                  </span>
                </div>
                <p className="text-xs text-stone-600 leading-relaxed">
                  {t('Transkripsikan 3 menit pertama untuk menguji kualitas. Menit pertama terbaca penuh; menit 2 dan 3 serta ekspor terbuka setelah top-up Coba.')}
                </p>
                {isAuthenticated && previewUsed && (
                  <p className="flex items-center gap-1.5 text-xs font-medium text-amber-800">
                    <Lock className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('Jatah 1x pratinjau gratis sudah digunakan pada akun ini.')}</span>
                  </p>
                )}
                {!previewAvailable && (
                  <p className="text-xs font-medium text-amber-800">
                    {t('Pratinjau gratis sementara tidak tersedia. Gunakan mode Transkripsi penuh.')}
                  </p>
                )}
              </div>
            </label>

            {/* Full Paid Option */}
            <label
              className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition-colors ${
                selectedMode === 'paid'
                  ? 'border-[#172f49] bg-white'
                  : 'border-stone-200 bg-white/70 hover:border-stone-300'
              }`}
            >
              <input
                type="radio"
                name="transcription-mode"
                value="paid"
                checked={selectedMode === 'paid'}
                onChange={() => onModeChange('paid')}
                className="mt-1 size-4 accent-[#172f49]"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#172f49]">{t('Transkripsi penuh')}</span>
                  <span className="rounded bg-[#e8f1f8] px-2 py-0.5 text-[11px] font-semibold text-[#172f49]">
                    {t('Berbayar')}
                  </span>
                </div>
                <p className="text-xs text-stone-600 leading-relaxed">
                  {t('Proses seluruh rekaman dengan pemisahan pembicara otomatis dan ekspor penuh. Durasi tagihan diverifikasi oleh server.')}
                </p>

                {isAuthenticated && cloudQuota && (
                  <div className="pt-1 text-xs text-stone-700 space-y-1">
                    <p>
                      {preflight.durationUncertain
                        ? t('Durasi akan diverifikasi server. Saldo tersedia: {available} menit.', {
                            available: preflight.availableMinutes,
                          })
                        : t('Perkiraan durasi: {required} menit. Saldo tersedia: {available} menit.', {
                            required: preflight.requiredMinutes ?? 0,
                            available: preflight.availableMinutes,
                          })}
                    </p>
                    {selectedMode === 'paid' && !preflight.sufficient && (
                      <div className="mt-1.5 rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 space-y-2">
                        <p>
                          {preflight.availableMinutes <= 0
                            ? t('Saldo kuota berbayar masih 0 menit. Top-up Coba Rp10.000 untuk mulai transkripsi penuh.')
                            : t('Saldo kurang sekitar {shortfall} menit untuk rekaman ini.', {
                                shortfall: preflight.shortfallMinutes,
                              })}
                        </p>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-[44px] border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
                          onClick={onOpenPricing}
                        >
                          {t('Lihat paket & harga')}
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </label>
          </fieldset>
        )}

        {/* Explicit Privacy Consent */}
        <p className="text-xs text-stone-600 leading-relaxed">
          {cloudEnabled ? (
            <>
              {t('Audio diunggah hanya setelah kamu memulai.')}{' '}
              <a href="#privacy" className="font-medium text-[#172f49] underline hover:text-stone-900">
                {t('Kebijakan privasi')}
              </a>
            </>
          ) : (
            t('Berkas saat ini hanya dibuka di pemutar browser untuk pengeditan manual.')
          )}
        </p>

        {needsTurnstile && (
          <TurnstileWidget siteKey={cloudConfig?.turnstileSiteKey} onToken={onTurnstileToken} />
        )}

        {/* Actions */}
        <div className="flex flex-col gap-2 pt-1">
          {!cloudEnabled ? (
            <Button
              type="button"
              className="min-h-[44px] w-full bg-[#172f49] text-white hover:bg-[#102236]"
              disabled={!pendingFile || busy}
              onClick={onOpenStudioOnly}
            >
              <Upload aria-hidden="true" />
              <span>{t('Buka rekaman di Studio')}</span>
            </Button>
          ) : !isAuthenticated ? (
            <>
              <Button
                type="button"
                className="min-h-[44px] w-full bg-[#172f49] text-white hover:bg-[#102236]"
                disabled={busy}
                onClick={onSignInForCloud}
              >
                <span>{t('Masuk dengan Google untuk memulai')}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                className="min-h-[44px] w-full"
                disabled={!pendingFile || busy}
                onClick={onOpenStudioOnly}
              >
                <span>{t('Buka di Studio saja')}</span>
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                className="min-h-[44px] w-full bg-[#172f49] text-white hover:bg-[#102236]"
                disabled={!pendingFile || busy || !canStartSelectedMode}
                onClick={onStartCloud}
              >
                {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                <span>
                  {selectedMode === 'preview'
                    ? t('Mulai pratinjau 3 menit')
                    : t('Transkripsikan rekaman')}
                </span>
              </Button>
              <Button
                type="button"
                variant="outline"
                className="min-h-[44px] w-full"
                disabled={!pendingFile || busy}
                onClick={onOpenStudioOnly}
              >
                <span>{t('Buka di Studio saja')}</span>
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
