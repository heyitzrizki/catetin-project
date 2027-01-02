import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useAccountSession, type AccountStatus, type AccountUser, type UseAccountSessionResult } from '@/features/account/use-account-session';
import {
  fetchAccountSummary,
  fetchAccountEntitlement,
  listUserSessions,
  revokeOtherUserSessions,
  revokeSingleSession,
  deleteCloudAccount,
  humanizeUserAgent,
  type AccountSummary,
  type AccountSessionItem,
  type AccountEntitlement,
} from '@/features/account/account-api';
import { t } from '@/lib/i18n';
import {
  ArrowLeft,
  User,
  ShieldCheck,
  Laptop,
  Smartphone,
  LogOut,
  Trash2,
  Loader2,
  AlertCircle,
  FileText,
  FileAudio,
  Archive,
  RotateCw,
  HardDrive,
  Info,
  Cloud,
} from 'lucide-react';
import {
  deleteCloudTranscriptionJob,
  fetchCloudQuota,
  listCloudJobs,
  type CloudJobDto,
  type CloudQuotaSummary,
} from '@/features/transcription/cloud-transcription-api';
import { createGuardedAction } from './AccountControl';
import { SignOutConfirmDialog } from './SignOutConfirmDialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export interface AccountCenterViewProps {
  status: AccountStatus;
  user: AccountUser | null;
  currentSessionId?: string | null;
  summaryStatus?: 'loading' | 'success' | 'error';
  summary: AccountSummary | null;
  summaryError?: string | null;
  entitlementStatus?: 'loading' | 'success' | 'error';
  entitlement?: AccountEntitlement | null;
  entitlementError?: string | null;
  sessionsStatus?: 'loading' | 'success' | 'error';
  sessions: AccountSessionItem[];
  sessionsError?: string | null;
  cloudQuotaStatus?: 'idle' | 'loading' | 'success' | 'error';
  cloudQuota?: CloudQuotaSummary | null;
  cloudQuotaError?: string | null;
  cloudJobsStatus?: 'idle' | 'loading' | 'success' | 'error';
  cloudJobs?: CloudJobDto[];
  cloudJobsError?: string | null;
  localStats?: {
    projectCount: number;
    recordingCount: number;
    totalDurationSec: number;
  };
  actionBusy?: boolean;
  onBack: () => void;
  onSignOut: () => Promise<{ success: true } | void> | { success: true } | void;
  onRevokeOtherSessions: () => Promise<void>;
  onRevokeSession: (token: string) => Promise<void>;
  onDeleteAccount: () => Promise<void>;
  onDeleteCloudJob?: (jobId: string) => Promise<void>;
  onOpenCloudJob?: (job: CloudJobDto) => void;
  onRetry: () => void;
  onRetrySummary?: () => void;
  onRetrySessions?: () => void;
  onRetryEntitlement?: () => void;
  onRetryCloudData?: () => void;
  onOpenPricing?: () => void;
  onSignIn: () => void | Promise<void>;
}

export function AccountCenterView({
  status,
  user,
  currentSessionId,
  summaryStatus = 'success',
  summary,
  summaryError,
  entitlementStatus = 'success',
  entitlement,
  entitlementError,
  sessionsStatus = 'success',
  sessions,
  sessionsError,
  cloudQuotaStatus = 'idle',
  cloudQuota = null,
  cloudQuotaError = null,
  cloudJobsStatus = 'idle',
  cloudJobs = [],
  cloudJobsError = null,
  localStats,
  actionBusy = false,
  onBack,
  onSignOut,
  onRevokeOtherSessions,
  onRevokeSession,
  onDeleteAccount,
  onDeleteCloudJob,
  onOpenCloudJob,
  onRetry,
  onRetrySummary,
  onRetrySessions,
  onRetryEntitlement,
  onRetryCloudData,
  onOpenPricing,
  onSignIn,
}: AccountCenterViewProps) {
  const [internalBusy, setInternalBusy] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [confirmDeleteJobId, setConfirmDeleteJobId] = useState<string | null>(null);
  const signOutTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [actionMessage, setActionMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  // Requirement 7: Concurrency guard for revoking session tokens and cloud jobs
  const inFlightTokensRef = useRef<Set<string>>(new Set());
  const [inFlightTokens, setInFlightTokens] = useState<Set<string>>(new Set());
  const inFlightJobIdsRef = useRef<Set<string>>(new Set());
  const [inFlightJobIds, setInFlightJobIds] = useState<Set<string>>(new Set());

  // Requirement 6: Ref for initial focus on cancel button inside Radix dialog
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);

  const busy = actionBusy || internalBusy;

  const handleGuardedSignOut = useMemo(
    () => createGuardedAction(onSignOut, setInternalBusy),
    [onSignOut]
  );

  const handleRevokeOthers = useMemo(
    () =>
      createGuardedAction(async () => {
        setActionMessage(null);
        try {
          await onRevokeOtherSessions();
          setActionMessage({ text: t('Berhasil keluar dari seluruh perangkat lain.'), type: 'success' });
        } catch {
          setActionMessage({ text: t('Gagal mengeluarkan sesi lain.'), type: 'error' });
        }
      }, setInternalBusy),
    [onRevokeOtherSessions]
  );

  // Requirement 7: Guarded revoke per session token prevents rapid double click
  const handleRevokeSingle = useCallback(
    async (token: string) => {
      if (!token || inFlightTokensRef.current.has(token)) return;

      inFlightTokensRef.current.add(token);
      setInFlightTokens(new Set(inFlightTokensRef.current));
      setActionMessage(null);

      try {
        await onRevokeSession(token);
        setActionMessage({ text: t('Sesi berhasil dikeluarkan.'), type: 'success' });
      } catch {
        setActionMessage({ text: t('Gagal mengeluarkan sesi.'), type: 'error' });
      } finally {
        inFlightTokensRef.current.delete(token);
        setInFlightTokens(new Set(inFlightTokensRef.current));
      }
    },
    [onRevokeSession]
  );

  const handleDeleteJob = useCallback(
    async (jobId: string) => {
      if (!onDeleteCloudJob || !jobId || inFlightJobIdsRef.current.has(jobId)) return;

      inFlightJobIdsRef.current.add(jobId);
      setInFlightJobIds(new Set(inFlightJobIdsRef.current));
      setActionMessage(null);

      try {
        await onDeleteCloudJob(jobId);
        setActionMessage({ text: t('Transkripsi cloud dihapus permanen.'), type: 'success' });
      } catch {
        setActionMessage({ text: t('Gagal menghapus transkripsi cloud.'), type: 'error' });
      } finally {
        inFlightJobIdsRef.current.delete(jobId);
        setInFlightJobIds(new Set(inFlightJobIdsRef.current));
      }
    },
    [onDeleteCloudJob]
  );

  const handleConfirmDelete = useMemo(
    () =>
      createGuardedAction(async () => {
        setActionMessage(null);
        try {
          await onDeleteAccount();
          setDeleteConfirmOpen(false);
        } catch {
          setActionMessage({ text: t('Gagal menghapus akun cloud.'), type: 'error' });
        }
      }, setInternalBusy),
    [onDeleteAccount]
  );

  // Loading State (Requirement 8: id="main-content" tabIndex={-1})
  if (status === 'loading') {
    return (
      <main id="main-content" tabIndex={-1} className="account-center-container" aria-busy="true">
        <div className="account-center-card text-center py-16 bg-white rounded-2xl border border-[#E4E4E7]">
          <Loader2 className="size-8 animate-spin mx-auto text-[#0D9488] mb-4" aria-hidden="true" />
          <h2 className="text-lg font-bold tracking-tight text-[#0F1B2D]">{t('Memuat akun...')}</h2>
          <p className="text-sm text-[#64748B] mt-1">{t('Menghubungkan ke layanan identitas')}</p>
        </div>
      </main>
    );
  }

  // Unavailable State (Requirement 8: id="main-content" tabIndex={-1})
  if (status === 'unavailable') {
    return (
      <main id="main-content" tabIndex={-1} className="account-center-container">
        <header className="mb-6 flex items-center justify-between">
          <button
            type="button"
            onClick={onBack}
            className="account-btn inline-flex items-center gap-2 text-[#475569] hover:text-[#0F1B2D] text-sm font-medium transition-colors"
            aria-label={t('Kembali')}
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>{t('Kembali')}</span>
          </button>
        </header>
        <div className="account-center-card border border-amber-200 bg-amber-50/60 p-6 rounded-2xl">
          <div className="flex items-start gap-3">
            <AlertCircle className="size-6 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 className="text-base font-bold text-[#0F1B2D]">
                {t('Layanan akun offline (Editor Studio tetap aktif)')}
              </h2>
              <p className="text-sm text-[#475569] mt-1 leading-relaxed">
                {t('Koneksi ke layanan akun cloud sedang tidak tersedia. Draf naskah di editor browser ini tetap aman dan dapat disunting tanpa gangguan.')}
              </p>
              <button
                type="button"
                onClick={onRetry}
                disabled={busy}
                className="account-btn account-btn-retry mt-4 inline-flex items-center gap-2 bg-[#0F1B2D] text-white px-5 py-2 min-h-[44px] rounded-full text-sm font-semibold hover:bg-[#1E293B] transition-colors"
              >
                <RotateCw className={`size-4 text-[#14B8A6] ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{t('Coba lagi')}</span>
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  // Guest State (Requirement 8: id="main-content" tabIndex={-1})
  if (status === 'guest' || !user) {
    return (
      <main id="main-content" tabIndex={-1} className="account-center-container">
        <header className="mb-6">
          <button
            type="button"
            onClick={onBack}
            className="account-btn inline-flex items-center gap-2 text-[#475569] hover:text-[#0F1B2D] text-sm font-medium transition-colors"
            aria-label={t('Kembali')}
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>{t('Kembali')}</span>
          </button>
        </header>
        <div className="account-center-card p-8 rounded-2xl border border-[#E4E4E7] bg-white text-center max-w-lg mx-auto">
          <div className="size-12 rounded-full bg-[#F0FDFA] flex items-center justify-center mx-auto mb-4 text-[#0F766E]">
            <User className="size-6" aria-hidden="true" />
          </div>
          <h2 className="text-xl font-bold tracking-tight text-[#0F1B2D] mb-2">{t('Pusat Akun Salinin')}</h2>
          <p className="text-sm text-[#475569] mb-6 leading-relaxed">
            {t('Masuk dengan akun Google untuk mengelola sesi, melihat ringkasan aktivitas, dan menyiapkan akses transkripsi cloud privat saat dibuka. Draf sementara di browser ini tetap tersimpan aman di perangkatmu.')}
          </p>
          <button
            type="button"
            onClick={onSignIn}
            disabled={busy}
            className="account-btn inline-flex items-center justify-center gap-2 w-full bg-[#0F1B2D] text-white px-5 py-2.5 min-h-[44px] rounded-full text-sm font-semibold hover:bg-[#1E293B] transition-colors"
            aria-label={t('Masuk dengan Google')}
          >
            <User className="size-4 text-[#14B8A6]" aria-hidden="true" />
            <span>{t('Masuk dengan Google')}</span>
          </button>
        </div>
      </main>
    );
  }

  // Authenticated State (Requirement 8: id="main-content" tabIndex={-1})
  const createdAtFormatted = summary?.user?.createdAt
    ? new Date(summary.user.createdAt).toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : '';

  const totals = summary?.usage?.totals ?? {
    local_transcription_completed: 0,
    transcript_export_completed: 0,
    catetin_backup_completed: 0,
  };

  const hasActivity = (summary?.usage?.totalCount ?? 0) > 0;
  const otherSessions = sessions.filter((s) => s.id !== currentSessionId);

  return (
    <main id="main-content" tabIndex={-1} className="account-center-container max-w-4xl mx-auto px-4 py-8">
      {/* Top Navigation */}
      <header className="mb-8 flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="account-btn inline-flex items-center gap-2 text-[#475569] hover:text-[#0F1B2D] text-sm font-medium transition-colors"
          aria-label={t('Kembali')}
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>{t('Kembali')}</span>
        </button>
        <span className="text-xs uppercase tracking-wider font-mono font-semibold text-[#64748B]">
          {t('Pusat Akun')}
        </span>
      </header>

      {/* Action Notification Banner */}
      {actionMessage && (
        <div
          role="status"
          className={`mb-6 p-4 rounded-xl text-sm flex items-center gap-2 ${
            actionMessage.type === 'success'
              ? 'bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4]'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          <Info className="size-4 shrink-0" aria-hidden="true" />
          <span>{actionMessage.text}</span>
        </div>
      )}

      {/* Reassurance Banner */}
      <section className="mb-7 p-4 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7] flex items-start gap-3">
        <ShieldCheck className="size-5 text-[#0D9488] shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-xs text-[#475569] leading-relaxed">
          {t(
            'Akun dan sesi Anda tersimpan di cloud. Audio transkripsi cloud diproses secara privat di server pemrosesan audio terenkripsi, tidak dibaca atau dipakai melatih AI Salinin, dan draf sementara di browser ini tetap terpisah di perangkat Anda.'
          )}
        </p>
      </section>

      <div className="space-y-6">
        {/* Section 1: Profil Akun */}
        <section className="account-section bg-white p-6 rounded-2xl border border-[#E4E4E7]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              {user.image ? (
                <img
                  src={user.image}
                  alt=""
                  className="size-14 rounded-full object-cover border border-[#E4E4E7]"
                  aria-hidden="true"
                />
              ) : (
                <div className="size-14 rounded-full bg-[#0F1B2D] flex items-center justify-center text-white">
                  <User className="size-7" aria-hidden="true" />
                </div>
              )}
              <div>
                <h1 className="text-lg font-bold text-[#0F1B2D]">{user.name}</h1>
                <p className="text-sm font-mono text-[#64748B]">{user.email}</p>
                {createdAtFormatted && (
                  <p className="text-xs text-[#64748B] mt-1">
                    {t('Bergabung sejak')} {createdAtFormatted}
                  </p>
                )}
              </div>
            </div>
            <button
              ref={signOutTriggerRef}
              type="button"
              onClick={() => setSignOutConfirmOpen(true)}
              disabled={busy}
              className="account-btn inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 rounded-full border border-[#E4E4E7] text-[#475569] hover:bg-[#FEF2F2] hover:border-[#FECACA] hover:text-[#B91C1C] text-sm font-medium transition-colors"
              aria-label={t('Keluar')}
            >
              <LogOut className="size-4" aria-hidden="true" />
              <span>{t('Keluar')}</span>
            </button>
            <SignOutConfirmDialog
              open={signOutConfirmOpen}
              onOpenChange={setSignOutConfirmOpen}
              onConfirm={handleGuardedSignOut}
              triggerRef={signOutTriggerRef}
            />
          </div>
        </section>

        {/* Section: Paket Akun (Stage 4C1 Entitlement) */}
        <section className="account-section bg-white p-6 rounded-2xl border border-[#E4E4E7]">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#0F1B2D]">{t('Paket Akun')}</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                {t('Status langganan dan akses fitur akun Anda.')}
              </p>
            </div>
            {onOpenPricing ? (
              <button
                type="button"
                onClick={onOpenPricing}
                className="text-xs font-semibold text-[#0F766E] hover:underline transition-colors"
              >
                {t('Detail paket & harga')} &rarr;
              </button>
            ) : (
              <a
                href="#pricing"
                className="text-xs font-semibold text-[#0F766E] hover:underline transition-colors"
              >
                {t('Detail paket & harga')} &rarr;
              </a>
            )}
          </div>

          {entitlementStatus === 'loading' ? (
            <div className="py-6 text-center text-[#64748B]" aria-busy="true">
              <Loader2 className="size-5 animate-spin mx-auto mb-2" aria-hidden="true" />
              <span className="text-xs">{t('Memuat status paket...')}</span>
            </div>
          ) : entitlementStatus === 'error' ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="size-4 shrink-0 text-amber-600" aria-hidden="true" />
                <span>{entitlementError || t('Gagal memuat status paket akun.')}</span>
              </div>
              {onRetryEntitlement && (
                <button
                  type="button"
                  onClick={onRetryEntitlement}
                  className="account-btn px-3 py-1.5 text-xs font-medium text-amber-900 border border-amber-300 rounded-full hover:bg-amber-100"
                >
                  {t('Coba lagi')}
                </button>
              )}
            </div>
          ) : entitlement?.plan === 'coba' || entitlement?.plan === 'plus' || entitlement?.plan === 'pro' ? (
            <div className="rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-4">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-lg bg-[#0F1B2D] text-white">
                    <ShieldCheck className="size-4 text-[#14B8A6]" aria-hidden="true" />
                  </span>
                  <span className="text-sm font-semibold text-[#0F1B2D]">
                    {entitlement.plan === 'coba'
                      ? t('Coba Top-up')
                      : entitlement.plan === 'plus'
                        ? t('Salinin Plus')
                        : t('Salinin Pro')}
                  </span>
                </div>
                <span className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full ${
                  entitlement.status === 'grace'
                    ? 'bg-amber-100 text-amber-900'
                    : 'bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4]'
                }`}>
                  {entitlement.status === 'grace' ? t('Masa tenggang') : t('Aktif')}
                </span>
              </div>
              <p className="text-xs text-[#475569] leading-relaxed">
                {entitlement.plan === 'coba'
                  ? t('Saldo top-up Coba aktif. Transkripsi cloud diproses di server pemrosesan audio terenkripsi dengan pemisahan pembicara otomatis dan retensi bawaan 30 hari.')
                  : entitlement.plan === 'plus'
                    ? t('Paket Plus aktif (10 jam/bulan). Pemisahan pembicara termasuk dengan retensi audio cloud bawaan 30 hari.')
                    : t('Paket Pro aktif (25 jam/bulan). Pemisahan pembicara termasuk dengan retensi audio cloud 90 hari dan masa tenggang 30 hari.')}
              </p>
              {entitlement.endsAt && (
                <p className="text-[11px] text-[#64748B] mt-2">
                  {t('Berlaku hingga:')} {new Date(entitlement.endsAt).toLocaleDateString('id-ID', {
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                  })}
                </p>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-4">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-lg bg-[#F4F4F5] text-[#0F1B2D]">
                    <HardDrive className="size-4" aria-hidden="true" />
                  </span>
                  <span className="text-sm font-semibold text-[#0F1B2D]">{t('Salinin Free')}</span>
                </div>
                <span className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full ${
                  entitlement?.status === 'pending'
                    ? 'bg-amber-100 text-amber-900'
                    : 'text-[#475569] bg-[#F4F4F5] border border-[#E4E4E7]'
                }`}>
                  {entitlement?.status === 'pending' ? t('Segera aktif') : t('Akun gratis')}
                </span>
              </div>
              <p className="text-xs text-[#475569] leading-relaxed">
                {entitlement?.status === 'pending'
                  ? t('Paket berbayar dijadwalkan aktif pada masa mendatang. Saat ini Anda menggunakan paket Free.')
                  : t('Akun gratis aktif. Termasuk akses editor Studio serta jatah 1x pratinjau cloud 3 menit saat jalur transkripsi cloud dibuka.')}
              </p>
              {entitlement?.status === 'pending' && entitlement.startsAt && (
                <p className="text-[11px] text-[#64748B] mt-2">
                  {t('Mulai aktif:')} {new Date(entitlement.startsAt).toLocaleDateString('id-ID', {
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                  })}
                </p>
              )}
              <div className="mt-3 pt-3 border-t border-[#E4E4E7] flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-[#64748B]">
                  {t('Butuh kuota transkripsi cloud dan pemisahan pembicara penuh?')}
                </span>
                {onOpenPricing ? (
                  <button
                    type="button"
                    onClick={onOpenPricing}
                    className="text-xs font-semibold text-[#0F766E] hover:underline"
                  >
                    {t('Lihat paket & harga')}
                  </button>
                ) : (
                  <a
                    href="#pricing"
                    className="text-xs font-semibold text-[#0F766E] hover:underline"
                  >
                    {t('Lihat paket & harga')}
                  </a>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Section: Kuota & Transkripsi Cloud */}
        {(cloudQuotaStatus !== 'idle' || cloudJobsStatus !== 'idle') && (
          <section className="account-section bg-white p-6 rounded-2xl border border-[#E4E4E7]">
            <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#0F1B2D] flex items-center gap-2">
                  <Cloud className="size-4 text-[#0D9488]" aria-hidden="true" />
                  <span>{t('Kuota & Transkripsi Cloud')}</span>
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  {t('Sisa menit transkripsi cloud dan riwayat tugas yang dapat Anda hapus permanen kapan saja.')}
                </p>
              </div>
              {onRetryCloudData && (cloudQuotaStatus === 'error' || cloudJobsStatus === 'error') && (
                <button
                  type="button"
                  onClick={onRetryCloudData}
                  className="account-btn min-h-[44px] px-3.5 py-1.5 rounded-full border border-[#D4D4D8] text-xs font-medium text-[#0F172A] hover:bg-[#F4F4F5]"
                >
                  {t('Coba lagi')}
                </button>
              )}
            </div>

            {cloudQuotaStatus === 'loading' ? (
              <div className="py-4 text-center text-[#64748B]" aria-busy="true">
                <Loader2 className="size-5 animate-spin mx-auto mb-2" aria-hidden="true" />
                <span className="text-xs">{t('Memuat kuota cloud...')}</span>
              </div>
            ) : cloudQuotaStatus === 'error' ? (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2 mb-4">
                <AlertCircle className="size-4 shrink-0 text-amber-600" aria-hidden="true" />
                <span>{cloudQuotaError || t('Gagal memuat kuota cloud.')}</span>
              </div>
            ) : cloudQuota ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
                <div className="p-3.5 rounded-xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <span className="block text-[11px] font-medium text-[#64748B]">{t('Sisa kuota')}</span>
                  <span className="block text-lg font-bold font-mono tabular-nums text-[#0F1B2D] mt-0.5">
                    {`${Math.floor(cloudQuota.remainingSpendableSeconds / 60)} ${t('menit')}`}
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <span className="block text-[11px] font-medium text-[#64748B]">{t('Pratinjau 3 menit')}</span>
                  <span className="block text-sm font-semibold text-[#0F1B2D] mt-1">
                    {cloudQuota.previewUsed ? t('Sudah digunakan') : t('Tersedia (1x)')}
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <span className="block text-[11px] font-medium text-[#64748B]">{t('Retensi cloud')}</span>
                  <span className="block text-sm font-semibold text-[#0F1B2D] mt-1">
                    {cloudQuota.planTier === 'pro' ? t('90 hari') : t('30 hari')}
                  </span>
                </div>
              </div>
            ) : null}

            {cloudJobsStatus === 'loading' ? (
              <div className="py-4 text-center text-[#64748B]" aria-busy="true">
                <Loader2 className="size-5 animate-spin mx-auto mb-2 text-[#0D9488]" aria-hidden="true" />
                <span className="text-xs">{t('Memuat riwayat transkripsi cloud...')}</span>
              </div>
            ) : cloudJobsStatus === 'error' ? (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center gap-2">
                <AlertCircle className="size-4 shrink-0 text-amber-600" aria-hidden="true" />
                <span>{cloudJobsError || t('Gagal memuat riwayat transkripsi cloud.')}</span>
              </div>
            ) : cloudJobs.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#FAFAFA] border border-[#E4E4E7] text-center text-xs text-[#64748B]">
                {t('Belum ada tugas transkripsi cloud yang tersimpan.')}
              </div>
            ) : (
              <ul className="divide-y divide-[#F4F4F5] border border-[#E4E4E7] rounded-xl overflow-hidden text-xs">
                {cloudJobs.map(job => {
                  const isDeleting = inFlightJobIds.has(job.id);
                  const durationMin = Math.max(1, Math.round(job.probedDurationSeconds / 60));
                  const statusLabel =
                    job.status === 'ready'
                      ? t('Selesai')
                      : job.status === 'transcribing'
                        ? t('Diproses')
                        : job.status === 'failed'
                          ? t('Gagal')
                          : job.status === 'expired'
                            ? t('Kedaluwarsa')
                            : job.status;
                  return (
                    <li
                      key={job.id}
                      className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white hover:bg-[#FAFAFA] transition-colors"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-[#0F172A]">
                            {job.mode === 'preview' ? t('Pratinjau 3 menit') : t('Transkripsi berbayar')}
                          </span>
                          <span className={`text-[11px] px-2 py-0.5 rounded-full font-semibold ${
                            job.status === 'ready'
                              ? 'bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4]'
                              : job.status === 'failed'
                                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                : 'bg-[#F4F4F5] text-[#475569] border border-[#E4E4E7]'
                          }`}>
                            {statusLabel}
                          </span>
                          <span className="font-mono tabular-nums text-[#64748B]">
                            {`${durationMin} ${t('menit')}`}
                          </span>
                        </div>
                        <span className="block text-[11px] text-[#64748B] font-mono tabular-nums">
                          {new Date(job.createdAt).toLocaleDateString('id-ID', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          })}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {onOpenCloudJob && job.status === 'ready' && (
                          <button
                            type="button"
                            onClick={() => onOpenCloudJob(job)}
                            className="account-btn min-h-[44px] px-4 py-1.5 rounded-full border border-[#D4D4D8] bg-white text-[#0F1B2D] hover:bg-[#FAFAFA] inline-flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors"
                          >
                            <FileText className="size-3.5 text-[#0D9488]" aria-hidden="true" />
                            <span>{t('Buka naskah')}</span>
                          </button>
                        )}
                        {onDeleteCloudJob && (
                          confirmDeleteJobId === job.id ? (
                            <div className="flex items-center gap-1.5" role="group" aria-label={t('Konfirmasi hapus dari cloud')}>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteJobId(null)}
                                disabled={busy || isDeleting}
                                className="account-btn min-h-[44px] px-3.5 py-1.5 rounded-full border border-[#D4D4D8] text-[#0F172A] hover:bg-[#FAFAFA] text-xs font-medium"
                              >
                                {t('Batal')}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteJobId(null);
                                  void handleDeleteJob(job.id);
                                }}
                                disabled={busy || isDeleting}
                                className="account-btn min-h-[44px] px-4 py-1.5 rounded-full bg-rose-600 text-white hover:bg-rose-700 inline-flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors"
                              >
                                {isDeleting ? (
                                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Trash2 className="size-3.5" aria-hidden="true" />
                                )}
                                <span>{t('Ya, hapus')}</span>
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteJobId(job.id)}
                              disabled={busy || isDeleting}
                              className="account-btn min-h-[44px] px-3.5 py-1.5 rounded-full border border-rose-200 text-rose-700 hover:bg-rose-50 inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors"
                              aria-label={t('Hapus permanen')}
                            >
                              {isDeleting ? (
                                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Trash2 className="size-3.5" aria-hidden="true" />
                              )}
                              <span>{t('Hapus permanen')}</span>
                            </button>
                          )
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {/* Section 2: Ringkasan Penggunaan Cloud (Requirement 5: Separate error from empty) */}
        <section className="account-section bg-white p-6 rounded-2xl border border-[#E4E4E7]">
          <div className="mb-4">
            <h2 className="text-base font-bold tracking-tight text-[#0F1B2D]">{t('Ringkasan Penggunaan')}</h2>
            <p className="text-xs text-[#64748B] mt-0.5 leading-relaxed">
              {t(
                'Hitungan aktivitas ini mencatat total penggunaan Anda untuk sinkronisasi riwayat lintas perangkat, tanpa menyimpan naskah atau rekaman suara.'
              )}
            </p>
          </div>

          {summaryStatus === 'loading' ? (
            <div className="py-8 text-center text-[#64748B]" aria-busy="true">
              <Loader2 className="size-5 animate-spin mx-auto mb-2 text-[#0D9488]" aria-hidden="true" />
              <span className="text-xs">{t('Memuat ringkasan penggunaan...')}</span>
            </div>
          ) : summaryStatus === 'error' ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="size-4 shrink-0 text-amber-600" aria-hidden="true" />
                <span>{summaryError || t('Gagal memuat ringkasan penggunaan.')}</span>
              </div>
              {onRetrySummary && (
                <button
                  type="button"
                  onClick={onRetrySummary}
                  className="account-btn px-3 py-1.5 text-xs font-semibold text-amber-900 border border-amber-300 rounded-full hover:bg-amber-100"
                >
                  {t('Coba lagi')}
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-6">
              {/* Cloud Usage Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl bg-[#FAFAFA] border border-[#E4E4E7] flex items-center gap-3">
                  <div className="size-10 rounded-xl bg-[#F0FDFA] text-[#0F766E] flex items-center justify-center shrink-0">
                    <FileAudio className="size-5" aria-hidden="true" />
                  </div>
                  <div>
                    <span className="block text-2xl font-bold text-[#0F1B2D] font-mono tabular-nums">
                      {totals.local_transcription_completed}
                    </span>
                    <span className="text-xs text-[#64748B]">{t('Transkripsi selesai')}</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#FAFAFA] border border-[#E4E4E7] flex items-center gap-3">
                  <div className="size-10 rounded-xl bg-[#F4F4F5] text-[#0F1B2D] flex items-center justify-center shrink-0">
                    <FileText className="size-5" aria-hidden="true" />
                  </div>
                  <div>
                    <span className="block text-2xl font-bold text-[#0F1B2D] font-mono tabular-nums">
                      {totals.transcript_export_completed}
                    </span>
                    <span className="text-xs text-[#64748B]">{t('Ekspor naskah')}</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#FAFAFA] border border-[#E4E4E7] flex items-center gap-3">
                  <div className="size-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                    <Archive className="size-5" aria-hidden="true" />
                  </div>
                  <div>
                    <span className="block text-2xl font-bold text-[#0F1B2D] font-mono tabular-nums">
                      {totals.catetin_backup_completed}
                    </span>
                    <span className="text-xs text-[#64748B]">{t('Backup arsip')}</span>
                  </div>
                </div>
              </div>

              {/* Recent Activity List */}
              <div>
                <h3 className="text-xs font-semibold text-[#475569] uppercase tracking-wider mb-2">
                  {t('Aktivitas Terbaru')}
                </h3>
                {hasActivity ? (
                  <ul className="divide-y divide-[#F4F4F5] border border-[#E4E4E7] rounded-xl overflow-hidden text-xs">
                    {summary?.usage?.recentDaily.map((item, idx) => {
                      const labelMap: Record<string, string> = {
                        local_transcription_completed: t('Transkripsi selesai'),
                        transcript_export_completed: t('Ekspor naskah selesai'),
                        catetin_backup_completed: t('Backup arsip selesai'),
                      };
                      return (
                        <li key={idx} className="p-3 flex items-center justify-between bg-white hover:bg-[#FAFAFA]">
                          <span className="font-medium text-[#0F172A]">
                            {labelMap[item.eventType] || item.eventType}
                          </span>
                          <div className="flex items-center gap-4 text-[#64748B]">
                            <span className="font-mono tabular-nums bg-[#F4F4F5] px-2.5 py-0.5 rounded-full text-[#0F1B2D] font-semibold">
                              {item.count}x
                            </span>
                            <span className="font-mono tabular-nums">{item.usageDate}</span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="p-4 rounded-xl bg-[#FAFAFA] border border-[#E4E4E7] text-center text-xs text-[#64748B]">
                    {t('Belum ada riwayat aktivitas. Jalankan transkripsi, ekspor naskah, atau backup arsip untuk melihat riwayat di sini.')}
                  </div>
                )}
              </div>

              {/* Local Workspace Isolation Section */}
              {localStats && (
                <div className="p-4 rounded-xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <div className="flex items-center gap-2 mb-2 text-[#0F1B2D] text-xs font-semibold">
                    <HardDrive className="size-4 text-[#0D9488]" aria-hidden="true" />
                    <span>{t('Di perangkat ini (draf browser sementara)')}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <span className="text-[#64748B] block">{t('Proyek:')}</span>
                      <span className="font-mono tabular-nums font-semibold text-[#0F1B2D]">{localStats.projectCount}</span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block">{t('Rekaman:')}</span>
                      <span className="font-mono tabular-nums font-semibold text-[#0F1B2D]">{localStats.recordingCount}</span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block">{t('Total Durasi:')}</span>
                      <span className="font-mono tabular-nums font-semibold text-[#0F1B2D]">
                        {Math.round(localStats.totalDurationSec / 60)} {t('menit')}
                      </span>
                    </div>
                  </div>
                  <p className="text-2xs text-[#64748B] mt-2">
                    {t('Statistik draf browser ini tidak diunggah ke cloud dan hanya dihitung dari penyimpanan peramban Anda saat ini.')}
                  </p>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Section 3: Sesi Aktif (Requirement 5: Separate error from empty) */}
        <section className="account-section bg-white p-6 rounded-2xl border border-[#E4E4E7]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-bold tracking-tight text-[#0F1B2D]">{t('Kelola Sesi')}</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                {t('Daftar perangkat dan peramban yang sedang aktif masuk ke akun Anda.')}
              </p>
            </div>
            {otherSessions.length > 0 && sessionsStatus === 'success' && (
              <button
                type="button"
                onClick={handleRevokeOthers}
                disabled={busy}
                className="account-btn inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full border border-[#D4D4D8] bg-white text-[#0F172A] hover:bg-[#FAFAFA] text-xs font-semibold transition-colors"
                aria-label={t('Keluar dari perangkat lain')}
              >
                <LogOut className="size-3.5" aria-hidden="true" />
                <span>{t('Keluar dari perangkat lain')}</span>
              </button>
            )}
          </div>

          {sessionsStatus === 'loading' ? (
            <div className="py-6 text-center text-[#64748B]" aria-busy="true">
              <Loader2 className="size-5 animate-spin mx-auto mb-2 text-[#0D9488]" aria-hidden="true" />
              <span className="text-xs">{t('Memuat sesi...')}</span>
            </div>
          ) : sessionsStatus === 'error' ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="size-4 shrink-0 text-amber-600" aria-hidden="true" />
                <span>{sessionsError || t('Gagal memuat daftar sesi.')}</span>
              </div>
              {onRetrySessions && (
                <button
                  type="button"
                  onClick={onRetrySessions}
                  className="account-btn px-3 py-1.5 text-xs font-semibold text-amber-900 border border-amber-300 rounded-full hover:bg-amber-100"
                >
                  {t('Coba lagi')}
                </button>
              )}
            </div>
          ) : sessions.length === 0 ? (
            <div className="p-4 rounded-xl bg-[#FAFAFA] border border-[#E4E4E7] text-center text-xs text-[#64748B]">
              {t('Tidak ada sesi yang terdaftar.')}
            </div>
          ) : (
            <ul className="divide-y divide-[#F4F4F5] border border-[#E4E4E7] rounded-xl overflow-hidden text-xs">
              {sessions.map((sess) => {
                const isCurrent = sess.id === currentSessionId;
                const uaInfo = humanizeUserAgent(sess.userAgent);
                const IconComponent = uaInfo.os === 'iOS' || uaInfo.os === 'Android' ? Smartphone : Laptop;
                const isTokenRevoking = sess.token ? inFlightTokens.has(sess.token) : false;

                return (
                  <li
                    key={sess.id}
                    className={`p-4 flex items-center justify-between gap-4 ${
                      isCurrent ? 'bg-[#FAFAFA]' : 'bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className={`size-9 rounded-xl flex items-center justify-center shrink-0 ${
                        isCurrent ? 'bg-[#F0FDFA] text-[#0F766E]' : 'bg-[#F4F4F5] text-[#475569]'
                      }`}>
                        <IconComponent className="size-4" aria-hidden="true" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-[#0F172A]">{uaInfo.label}</span>
                          {isCurrent ? (
                            <span className="bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4] text-2xs font-semibold px-2.5 py-0.5 rounded-full">
                              {t('Perangkat ini')}
                            </span>
                          ) : (
                            <span className="bg-[#F4F4F5] text-[#475569] text-2xs font-medium px-2.5 py-0.5 rounded-full">
                              {t('Perangkat lain')}
                            </span>
                          )}
                        </div>
                        <span className="text-[#64748B] text-2xs block mt-0.5 font-mono tabular-nums">
                          {sess.createdAt ? new Date(sess.createdAt).toLocaleDateString('id-ID', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          }) : ''}
                        </span>
                      </div>
                    </div>

                    {!isCurrent && sess.token && (
                      <button
                        type="button"
                        onClick={() => handleRevokeSingle(sess.token!)}
                        disabled={busy || isTokenRevoking}
                        className="account-btn px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 rounded-full transition-colors inline-flex items-center gap-1"
                        aria-label={t('Keluarkan sesi ini')}
                      >
                        {isTokenRevoking && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
                        <span>{t('Keluarkan')}</span>
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Section 4: Zona Bahaya */}
        <section className="account-section bg-rose-50/40 p-6 rounded-2xl border border-rose-200/80">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold tracking-tight text-rose-900">{t('Hapus Akun Cloud')}</h2>
              <p className="text-xs text-[#475569] mt-1 max-w-xl leading-relaxed">
                {t(
                  'Menghapus akun cloud akan menghapus data profil, sesi aktif, riwayat hitungan, serta data transkripsi cloud secara permanen (termasuk permintaan pembersihan artefak di server pemrosesan audio terenkripsi; retensi bawaan 30 hari dengan masa tenggang 30 hari setelah paket berakhir). Draf dan rekaman yang tersimpan di peramban perangkat ini TIDAK akan dihapus dan tetap aman tersimpan di peramban Anda.'
                )}
              </p>
            </div>
            <button
              ref={deleteTriggerRef}
              type="button"
              onClick={() => {
                setDeleteConfirmOpen(true);
              }}
              disabled={busy}
              className="account-btn inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[44px] rounded-full bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-semibold shrink-0 transition-colors"
              aria-label={t('Hapus Akun Cloud')}
            >
              <Trash2 className="size-4" aria-hidden="true" />
              <span>{t('Hapus Akun Cloud')}</span>
            </button>
          </div>
        </section>
      </div>

      {/* Requirement 6: Accessible Radix Dialog with Focus Trap, Escape, and Initial Focus on Cancel */}
      <Dialog
        open={deleteConfirmOpen}
        onOpenChange={(open) => {
          if (busy) return; // Prevent closing while in flight
          setDeleteConfirmOpen(open);
        }}
      >
        <DialogContent
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            cancelButtonRef.current?.focus();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            deleteTriggerRef.current?.focus();
          }}
          onPointerDownOutside={(e) => {
            if (busy) e.preventDefault();
          }}
          onEscapeKeyDown={(e) => {
            if (busy) e.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('Konfirmasi Hapus Akun Cloud')}</DialogTitle>
            <DialogDescription>
              {t(
                'Tindakan ini akan menghapus data profil akun Google, riwayat hitungan, serta data transkripsi cloud Anda di server Salinin secara permanen.'
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="p-3 my-2 bg-[#F0FDFA] rounded-xl border border-[#99F6E4] text-xs text-[#0F766E]">
            <strong>{t('Draf di perangkat aman:')}</strong>{' '}
            {t('Seluruh rekaman suara, transkrip, draf, dan proyek yang tersimpan di peramban perangkat ini TIDAK akan dihapus.')}
          </div>

          <div className="flex items-center justify-end gap-3 mt-4">
            <button
              ref={cancelButtonRef}
              type="button"
              onClick={() => setDeleteConfirmOpen(false)}
              disabled={busy}
              className="account-btn px-4 py-2 min-h-[44px] rounded-full border border-[#D4D4D8] bg-white text-[#0F172A] hover:bg-[#FAFAFA] text-sm font-medium"
            >
              {t('Batal')}
            </button>
            <button
              type="button"
              onClick={handleConfirmDelete}
              disabled={busy}
              className="account-btn inline-flex items-center gap-2 px-5 py-2 min-h-[44px] rounded-full bg-rose-600 text-white hover:bg-rose-700 text-sm font-semibold transition-colors"
            >
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              <span>{t('Ya, Hapus Akun Saya')}</span>
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  );
}

export interface AccountCenterProps {
  session: UseAccountSessionResult;
  onBack: () => void;
  onOpenPricing?: () => void;
  onOpenCloudJob?: (job: CloudJobDto) => void;
  localStats?: {
    projectCount: number;
    recordingCount: number;
    totalDurationSec: number;
  };
}

export function AccountCenter({ session, onBack, onOpenPricing, onOpenCloudJob, localStats }: AccountCenterProps) {
  const [summary, setSummary] = useState<AccountSummary | null>(null);
  const [summaryStatus, setSummaryStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [sessions, setSessions] = useState<AccountSessionItem[]>([]);
  const [sessionsStatus, setSessionsStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [sessionsError, setSessionsError] = useState<string | null>(null);

  const [entitlement, setEntitlement] = useState<AccountEntitlement | null>(null);
  const [entitlementStatus, setEntitlementStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [entitlementError, setEntitlementError] = useState<string | null>(null);

  const [cloudQuota, setCloudQuota] = useState<CloudQuotaSummary | null>(null);
  const [cloudQuotaStatus, setCloudQuotaStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [cloudQuotaError, setCloudQuotaError] = useState<string | null>(null);

  const [cloudJobs, setCloudJobs] = useState<CloudJobDto[]>([]);
  const [cloudJobsStatus, setCloudJobsStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [cloudJobsError, setCloudJobsError] = useState<string | null>(null);

  // Request generation tokens & session tracking to prevent deferred stale responses
  const sessionEpochRef = useRef(0);
  const summaryReqRef = useRef(0);
  const sessionsReqRef = useRef(0);
  const entitlementReqRef = useRef(0);
  const cloudReqRef = useRef(0);
  const unmountedRef = useRef(false);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const currentUserId = session.user?.id;
  const currentSessionId = session.sessionId;

  // Immediate reset when unauthenticated or user changes
  useEffect(() => {
    if (session.status !== 'authenticated' || !currentUserId) {
      sessionEpochRef.current++;
      setSummary(null);
      setSummaryStatus(session.status === 'loading' ? 'loading' : 'success');
      setSummaryError(null);
      setSessions([]);
      setSessionsStatus(session.status === 'loading' ? 'loading' : 'success');
      setSessionsError(null);
      setEntitlement(null);
      setEntitlementStatus(session.status === 'loading' ? 'loading' : 'success');
      setEntitlementError(null);
      setCloudQuota(null);
      setCloudQuotaStatus('idle');
      setCloudQuotaError(null);
      setCloudJobs([]);
      setCloudJobsStatus('idle');
      setCloudJobsError(null);
    }
  }, [session.status, currentUserId]);

  const loadSummary = useCallback(async () => {
    if (session.status !== 'authenticated' || !session.user?.id) return;
    const reqEpoch = sessionEpochRef.current;
    const reqToken = ++summaryReqRef.current;
    const reqUserId = session.user.id;
    const reqSessionId = session.sessionId;

    setSummaryStatus('loading');
    setSummaryError(null);

    const res = await fetchAccountSummary();

    // Stale response guard: discard if generation changed, unmounted, or session identity changed
    if (
      unmountedRef.current ||
      sessionEpochRef.current !== reqEpoch ||
      summaryReqRef.current !== reqToken ||
      sessionRef.current.status !== 'authenticated' ||
      sessionRef.current.user?.id !== reqUserId ||
      sessionRef.current.sessionId !== reqSessionId
    ) {
      return;
    }

    if (res.status === 'success') {
      setSummary(res.data);
      setSummaryStatus('success');
    } else if (res.status === 'error') {
      setSummaryError(res.message);
      setSummaryStatus('error');
    } else {
      setSummary(null);
      setSummaryStatus('error');
    }
  }, [session.status, session.user?.id, session.sessionId]);

  const loadSessions = useCallback(async () => {
    if (session.status !== 'authenticated' || !session.user?.id) return;
    const reqEpoch = sessionEpochRef.current;
    const reqToken = ++sessionsReqRef.current;
    const reqUserId = session.user.id;
    const reqSessionId = session.sessionId;

    setSessionsStatus('loading');
    setSessionsError(null);

    const res = await listUserSessions();

    // Stale response guard: discard if generation changed, unmounted, or session identity changed
    if (
      unmountedRef.current ||
      sessionEpochRef.current !== reqEpoch ||
      sessionsReqRef.current !== reqToken ||
      sessionRef.current.status !== 'authenticated' ||
      sessionRef.current.user?.id !== reqUserId ||
      sessionRef.current.sessionId !== reqSessionId
    ) {
      return;
    }

    if (res.status === 'success') {
      setSessions(res.data);
      setSessionsStatus('success');
    } else if (res.status === 'error') {
      setSessionsError(res.message);
      setSessionsStatus('error');
    } else {
      setSessions([]);
      setSessionsStatus('error');
    }
  }, [session.status, session.user?.id, session.sessionId]);

  const loadEntitlement = useCallback(async () => {
    if (session.status !== 'authenticated' || !session.user?.id) return;
    const reqEpoch = sessionEpochRef.current;
    const reqToken = ++entitlementReqRef.current;
    const reqUserId = session.user.id;
    const reqSessionId = session.sessionId;

    setEntitlementStatus('loading');
    setEntitlementError(null);

    const res = await fetchAccountEntitlement();

    // Stale response guard: discard if generation changed, unmounted, or session identity changed
    if (
      unmountedRef.current ||
      sessionEpochRef.current !== reqEpoch ||
      entitlementReqRef.current !== reqToken ||
      sessionRef.current.status !== 'authenticated' ||
      sessionRef.current.user?.id !== reqUserId ||
      sessionRef.current.sessionId !== reqSessionId
    ) {
      return;
    }

    if (res.status === 'success') {
      setEntitlement(res.data);
      setEntitlementStatus('success');
    } else if (res.status === 'error') {
      setEntitlementError(res.message);
      setEntitlementStatus('error');
    } else {
      setEntitlement(null);
      setEntitlementStatus('error');
    }
  }, [session.status, session.user?.id, session.sessionId]);

  const loadCloudData = useCallback(async () => {
    if (session.status !== 'authenticated' || !session.user?.id) return;
    const reqEpoch = sessionEpochRef.current;
    const reqToken = ++cloudReqRef.current;
    const reqUserId = session.user.id;
    const reqSessionId = session.sessionId;

    const [quotaRes, jobsRes] = await Promise.all([fetchCloudQuota(), listCloudJobs()]);

    if (
      unmountedRef.current ||
      sessionEpochRef.current !== reqEpoch ||
      cloudReqRef.current !== reqToken ||
      sessionRef.current.status !== 'authenticated' ||
      sessionRef.current.user?.id !== reqUserId ||
      sessionRef.current.sessionId !== reqSessionId
    ) {
      return;
    }

    if (quotaRes.status === 'success') {
      setCloudQuota(quotaRes.data);
      setCloudQuotaStatus('success');
      setCloudQuotaError(null);
    } else if (
      quotaRes.code === 'invalid_quota_payload' ||
      quotaRes.code === 'network_error' ||
      quotaRes.httpStatus === 404
    ) {
      setCloudQuota(null);
      setCloudQuotaStatus('idle');
    } else {
      setCloudQuota(null);
      setCloudQuotaError(quotaRes.message);
      setCloudQuotaStatus('error');
    }

    if (jobsRes.status === 'success') {
      setCloudJobs(jobsRes.data);
      setCloudJobsStatus('success');
      setCloudJobsError(null);
    } else if (
      jobsRes.code === 'invalid_jobs_payload' ||
      jobsRes.code === 'network_error' ||
      jobsRes.httpStatus === 404
    ) {
      setCloudJobs([]);
      setCloudJobsStatus('idle');
    } else {
      setCloudJobs([]);
      setCloudJobsError(jobsRes.message);
      setCloudJobsStatus('error');
    }
  }, [session.status, session.user?.id, session.sessionId]);

  const loadAll = useCallback(async () => {
    await Promise.all([loadSummary(), loadSessions(), loadEntitlement(), loadCloudData()]);
  }, [loadSummary, loadSessions, loadEntitlement, loadCloudData]);

  useEffect(() => {
    unmountedRef.current = false;
    if (session.status === 'authenticated' && session.user?.id) {
      void loadAll();
    }
    return () => {
      unmountedRef.current = true;
      sessionEpochRef.current++;
    };
  }, [session.status, session.user?.id, session.sessionId, loadAll]);

  const handleRevokeOtherSessions = async () => {
    const ok = await revokeOtherUserSessions();
    if (ok) {
      await loadSessions();
    } else {
      throw new Error('revoke_others_failed');
    }
  };

  const handleRevokeSession = async (token: string) => {
    const ok = await revokeSingleSession(token);
    if (ok) {
      await loadSessions();
    } else {
      throw new Error('revoke_session_failed');
    }
  };

  const handleDeleteAccount = async () => {
    const ok = await deleteCloudAccount();
    if (ok) {
      await session.refresh();
      onBack();
    } else {
      throw new Error('delete_account_failed');
    }
  };

  const handleDeleteCloudJob = async (jobId: string) => {
    const res = await deleteCloudTranscriptionJob(jobId);
    if (res.status === 'success') {
      setCloudJobs(prev => prev.filter(job => job.id !== jobId));
    } else {
      throw new Error(res.code);
    }
  };

  return (
    <AccountCenterView
      status={session.status}
      user={session.user}
      currentSessionId={session.sessionId}
      summaryStatus={summaryStatus}
      summary={summary}
      summaryError={summaryError}
      entitlementStatus={entitlementStatus}
      entitlement={entitlement}
      entitlementError={entitlementError}
      sessionsStatus={sessionsStatus}
      sessions={sessions}
      sessionsError={sessionsError}
      cloudQuotaStatus={cloudQuotaStatus}
      cloudQuota={cloudQuota}
      cloudQuotaError={cloudQuotaError}
      cloudJobsStatus={cloudJobsStatus}
      cloudJobs={cloudJobs}
      cloudJobsError={cloudJobsError}
      localStats={localStats}
      onBack={onBack}
      onSignOut={session.signOut}
      onRevokeOtherSessions={handleRevokeOtherSessions}
      onRevokeSession={handleRevokeSession}
      onDeleteAccount={handleDeleteAccount}
      onDeleteCloudJob={handleDeleteCloudJob}
      onOpenCloudJob={onOpenCloudJob}
      onRetry={session.refresh}
      onRetrySummary={loadSummary}
      onRetrySessions={loadSessions}
      onRetryEntitlement={loadEntitlement}
      onRetryCloudData={loadCloudData}
      onOpenPricing={onOpenPricing}
      onSignIn={session.signInWithGoogle}
    />
  );
}

export function StandaloneAccountCenter(props: Omit<AccountCenterProps, 'session'>) {
  const session = useAccountSession();
  return <AccountCenter {...props} session={session} />;
}
