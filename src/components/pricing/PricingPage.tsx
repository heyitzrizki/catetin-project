import { useCallback, useEffect, useState } from 'react';
import { Check, Clock, HardDrive, Loader2, Mail, RotateCw, ShieldCheck, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import {
  CLOUD_PRIVACY_POLICY,
  PLAN_CATALOG,
  PREVIEW_POLICY,
  type PlanTier,
} from '@/config/pricing-config';
import {
  createBillingCheckout,
  fetchBillingOrderStatus,
  fetchBillingStatus,
  type BillingOrderDto,
  type BillingStatusResponse,
} from '@/features/transcription/cloud-transcription-api';
import { PRODUCT_IDENTITY } from '@/config/product-identity';
import type { PaymentMethod } from '../../../worker/transcription/payment-boundary.ts';

export interface PricingPendingContext {
  contextId?: string;
  jobId?: string;
  title?: string;
}

export interface PricingPageProps {
  onOpenStudio: () => void;
  onGoHome: () => void;
  isAuthenticated?: boolean;
  onSignIn?: () => void;
  initialBillingStatus?: BillingStatusResponse | null;
  returnOrderId?: string | null;
  pendingContext?: PricingPendingContext | null;
  onCheckoutStarted?: (orderId: string) => void;
  onPaymentVerified?: (orderId: string) => void;
  onReturnToRecording?: () => void;
}

const DISABLED_BILLING_STATUS: BillingStatusResponse = {
  enabled: false,
  clientKey: null,
  isProduction: false,
  methodsByTier: {
    coba: ['qris', 'ewallet'],
    plus: ['qris', 'ewallet', 'virtual_account'],
    pro: ['qris', 'ewallet', 'virtual_account'],
  },
};

function formatRupiah(amount: number): string {
  return `Rp${amount.toLocaleString('id-ID')}`;
}

function paymentMethodLabel(method: PaymentMethod): string {
  if (method === 'qris') return 'QRIS';
  if (method === 'ewallet') return 'E-wallet';
  return 'Virtual Account';
}

export function PricingPage({
  onOpenStudio,
  isAuthenticated = false,
  onSignIn,
  initialBillingStatus = null,
  returnOrderId = null,
  pendingContext = null,
  onCheckoutStarted,
  onPaymentVerified,
  onReturnToRecording,
}: PricingPageProps) {
  const [billingStatus, setBillingStatus] = useState<BillingStatusResponse>(
    initialBillingStatus ?? DISABLED_BILLING_STATUS
  );
  const [selectedMethods, setSelectedMethods] = useState<Record<Exclude<PlanTier, 'free'>, PaymentMethod>>({
    coba: 'qris',
    plus: 'qris',
    pro: 'qris',
  });
  const [busyTier, setBusyTier] = useState<Exclude<PlanTier, 'free'> | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [orderCheckState, setOrderCheckState] = useState<'idle' | 'checking' | 'paid' | 'pending' | 'failed' | 'error'>('idle');
  const [verifiedOrder, setVerifiedOrder] = useState<BillingOrderDto | null>(null);
  const [orderCheckError, setOrderCheckError] = useState<string | null>(null);
  const [remindPlan, setRemindPlan] = useState<string | null>(null);

  useEffect(() => {
    if (initialBillingStatus) return;
    let active = true;
    void fetchBillingStatus().then(status => {
      if (active) setBillingStatus(status);
    });
    return () => {
      active = false;
    };
  }, [initialBillingStatus]);

  const billingEnabled = billingStatus.enabled;

  const verifyOrder = useCallback(async (orderId: string) => {
    setOrderCheckState('checking');
    setOrderCheckError(null);
    const res = await fetchBillingOrderStatus(orderId);
    if (res.status === 'error') {
      setOrderCheckState('error');
      setOrderCheckError(res.message);
      return;
    }
    setVerifiedOrder(res.data.order);
    if (res.data.order.status === 'paid') {
      setOrderCheckState('paid');
      onPaymentVerified?.(orderId);
    } else if (res.data.order.status === 'pending') {
      setOrderCheckState('pending');
    } else {
      setOrderCheckState('failed');
    }
  }, [onPaymentVerified]);

  useEffect(() => {
    if (!billingEnabled || !returnOrderId || !isAuthenticated) return;
    void verifyOrder(returnOrderId);
  }, [billingEnabled, returnOrderId, isAuthenticated, verifyOrder]);

  const handlePurchase = async (tier: Exclude<PlanTier, 'free'>) => {
    if (!billingEnabled || busyTier) return;
    if (!isAuthenticated) {
      onSignIn?.();
      return;
    }
    setBusyTier(tier);
    setErrorMessage(null);
    const idempotencyKey = `buy_${tier}_${crypto.randomUUID()}`;
    const result = await createBillingCheckout({
      planTier: tier,
      paymentMethod: selectedMethods[tier],
      idempotencyKey,
    });
    setBusyTier(null);
    if (result.status === 'error') {
      setErrorMessage(result.message);
      return;
    }
    onCheckoutStarted?.(result.data.orderId);
    if (result.data.redirectUrl && typeof window !== 'undefined') {
      window.location.assign(result.data.redirectUrl);
    }
  };

  const handleFreeAction = () => {
    if (isAuthenticated || !onSignIn) {
      onOpenStudio();
    } else {
      onSignIn();
    }
  };

  const mailtoSubject = encodeURIComponent(`Pengingat pembukaan paket ${remindPlan ?? 'Salinin'}`);
  const mailtoBody = encodeURIComponent(
    `Halo tim Salinin, mohon kabari saya saat pembayaran untuk paket ${remindPlan ?? 'Salinin'} sudah dibuka.`
  );

  return (
    <div className="pricing-page min-h-screen bg-white text-[#0F172A]">
      <main id="main-content" tabIndex={-1} className="max-w-6xl mx-auto py-12 sm:py-16 px-4 sm:px-6 space-y-10">
        {/* Header */}
        <div className="max-w-2xl space-y-3">
          {!billingEnabled && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-900 border border-amber-200">
              <Clock className="size-3" aria-hidden="true" />
              {t('Pembayaran segera dibuka')}
            </span>
          )}
          <h1 className="salinin-display text-3xl sm:text-5xl text-[#0F1B2D]">
            {t('Bayar sesuai kebutuhan rekamanmu.')}
          </h1>
          <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
            {t('Pemisahan pembicara otomatis sudah termasuk di semua paket. Daftar akun gratis untuk mencoba 3 menit pertama sebelum memilih paket.')}
          </p>
        </div>

        {billingEnabled && pendingContext && !returnOrderId && (
          <div
            role="status"
            className="rounded-xl border border-[#0D9488]/30 bg-[#F0FDFA] p-4 text-sm text-[#0F1B2D] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <p className="leading-relaxed">
              {pendingContext.title
                ? t('Selesaikan top-up untuk membuka hasil pratinjau atau menambah kuota bagi "{title}".', { title: pendingContext.title })
                : t('Selesaikan top-up untuk membuka hasil pratinjau atau menambah kuota transkripsi.')}
            </p>
            {onReturnToRecording && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="min-h-[44px] shrink-0 bg-white border-[#0D9488]/30 text-[#0F1B2D] rounded-full"
                onClick={onReturnToRecording}
              >
                {t('Kembali ke rekaman di Studio')}
              </Button>
            )}
          </div>
        )}

        {billingEnabled && returnOrderId && (
          <div
            role="status"
            className={`rounded-xl border p-4 text-sm space-y-3 ${
              orderCheckState === 'paid'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                : orderCheckState === 'failed' || orderCheckState === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                  : 'border-[#E4E4E7] bg-[#FAFAFA] text-[#0F1B2D]'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {(orderCheckState === 'checking' || orderCheckState === 'idle') && (
                <Loader2 className="size-4 shrink-0 animate-spin mt-0.5" aria-hidden="true" />
              )}
              {orderCheckState === 'paid' && (
                <Check className="size-4 shrink-0 text-emerald-700 mt-0.5" aria-hidden="true" />
              )}
              {(orderCheckState === 'failed' || orderCheckState === 'error') && (
                <AlertCircle className="size-4 shrink-0 text-rose-700 mt-0.5" aria-hidden="true" />
              )}
              <p className="leading-relaxed">
                {orderCheckState === 'paid'
                  ? t('Pembayaran terverifikasi. Kuota aktif dan hasil pratinjau telah dibuka.')
                  : orderCheckState === 'pending'
                    ? t('Pembayaran masih menunggu konfirmasi dari penyedia pembayaran.')
                    : orderCheckState === 'failed'
                      ? t('Pembayaran tidak selesai atau dibatalkan ({status}). Kamu dapat mencoba lagi kapan saja.', { status: verifiedOrder?.status ?? 'failed' })
                      : orderCheckState === 'error'
                        ? (orderCheckError || t('Status pembayaran belum dapat diverifikasi.'))
                        : t('Memverifikasi pembayaran di server...')}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {orderCheckState === 'paid' ? (
                <Button
                  type="button"
                  size="sm"
                  className="min-h-[44px] rounded-full bg-[#0F1B2D] text-white hover:bg-[#16283F]"
                  onClick={onReturnToRecording ?? onOpenStudio}
                >
                  {t('Kembali ke rekaman di Studio')}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-[44px] rounded-full bg-white"
                  disabled={orderCheckState === 'checking'}
                  onClick={() => void verifyOrder(returnOrderId)}
                >
                  <RotateCw className={`size-3.5 mr-1.5 ${orderCheckState === 'checking' ? 'animate-spin' : ''}`} aria-hidden="true" />
                  {t('Periksa status')}
                </Button>
              )}
            </div>
          </div>
        )}

        {errorMessage && billingEnabled && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 flex items-center gap-2.5"
          >
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Compact 4-Card Grid: Free -> Coba (highlighted) -> Plus -> Pro */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
          {PLAN_CATALOG.map(plan => {
            const isFree = plan.id === 'free';
            const isCoba = plan.id === 'coba';
            const paidTier = !isFree ? (plan.id as Exclude<PlanTier, 'free'>) : null;
            const methods = paidTier ? billingStatus.methodsByTier[paidTier] : [];
            const kicker =
              plan.id === 'free'
                ? t('Uji coba akurasi')
                : plan.id === 'coba'
                  ? t('Sekali bayar')
                  : plan.id === 'plus'
                    ? t('Rutin mingguan')
                    : t('Produksi intensif');

            return (
              <article
                key={plan.id}
                className={`pricing-card salinin-card-lift rounded-2xl bg-white p-5 flex flex-col justify-between gap-5 ${
                  isCoba
                    ? 'border-2 border-[#0F1B2D]'
                    : 'border border-[#E4E4E7]'
                }`}
                style={isCoba ? { boxShadow: '0 14px 30px -20px rgba(15, 27, 45, 0.28)' } : undefined}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-1.5 flex-wrap min-h-[24px]">
                    <p className={`text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap ${isCoba ? 'text-[#0F766E]' : 'text-[#64748B]'}`}>
                      {kicker}
                    </p>
                    {isCoba && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F0FDFA] text-[#0F766E] whitespace-nowrap">
                        {t('Mulai ringan')}
                      </span>
                    )}
                    {!isFree && !isCoba && !billingEnabled && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-900 whitespace-nowrap">
                        {t('Belum dibuka')}
                      </span>
                    )}
                  </div>

                  <div>
                    <h2 className="text-lg font-semibold text-[#0F172A]">{t(plan.name)}</h2>
                    <div className="flex items-baseline gap-1.5 mt-1">
                      <span className="text-3xl font-semibold tracking-tight text-[#0F172A]">
                        {formatRupiah(plan.priceIdr)}
                      </span>
                      {!isFree && !isCoba && (
                        <span className="text-xs text-[#64748B]">{t(plan.billingLabel)}</span>
                      )}
                    </div>
                    <p className="text-xs text-[#64748B] mt-1">{t(plan.quotaLabel)}</p>
                  </div>

                  <ul className="space-y-2 text-xs leading-relaxed pt-3 border-t border-[#E4E4E7] text-[#475569]">
                    {plan.highlights.map(item => (
                      <li key={item} className="flex items-start gap-2">
                        <Check className="size-3.5 shrink-0 text-[#0D9488] mt-0.5" aria-hidden="true" />
                        <span>{t(item)}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {isFree ? (
                  <Button
                    type="button"
                    size="lg"
                    variant="outline"
                    onClick={handleFreeAction}
                    className="salinin-btn-motion w-full min-h-[44px] rounded-full border-[#D4D4D8] bg-white hover:bg-[#F4F4F5] text-[#0F172A] text-xs font-medium"
                  >
                    {isAuthenticated ? t('Buka Studio') : t('Daftar gratis')}
                  </Button>
                ) : billingEnabled && paidTier ? (
                  <div className="space-y-2.5">
                    <fieldset className="flex flex-wrap gap-1.5" aria-label={t('Pilih metode pembayaran {plan}', { plan: isCoba ? 'Coba' : plan.name })}>
                      {methods.map(method => (
                        <button
                          key={method}
                          type="button"
                          aria-pressed={selectedMethods[paidTier] === method}
                          onClick={() => setSelectedMethods(prev => ({ ...prev, [paidTier]: method }))}
                          className={`min-h-[36px] px-2.5 rounded-full text-xs font-medium border transition-colors ${
                            selectedMethods[paidTier] === method
                              ? 'bg-[#0F1B2D] text-white border-[#0F1B2D]'
                              : 'bg-white text-[#475569] border-[#D4D4D8] hover:bg-[#F4F4F5]'
                          }`}
                        >
                          {paymentMethodLabel(method)}
                        </button>
                      ))}
                    </fieldset>
                    <Button
                      type="button"
                      size="lg"
                      disabled={busyTier !== null}
                      onClick={() => void handlePurchase(paidTier)}
                      className="salinin-btn-motion w-full min-h-[44px] rounded-full bg-[#0F1B2D] hover:bg-[#16283F] text-white text-xs font-medium"
                    >
                      {busyTier === paidTier && <Loader2 className="size-4 animate-spin mr-1.5" aria-hidden="true" />}
                      {isCoba
                        ? isAuthenticated
                          ? t('Beli Coba Rp10.000')
                          : t('Masuk untuk beli Coba')
                        : isAuthenticated
                          ? t('Pilih {plan}', { plan: plan.name })
                          : t('Masuk untuk pilih {plan}', { plan: plan.name })}
                    </Button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setRemindPlan(prev => (prev === plan.name ? null : plan.name))}
                    className={`salinin-btn-motion w-full min-h-[44px] rounded-full text-xs font-semibold transition-colors ${
                      isCoba
                        ? 'bg-[#0F1B2D] text-white hover:bg-[#16283F]'
                        : 'border border-[#D4D4D8] bg-white text-[#0F172A] hover:bg-[#F4F4F5]'
                    }`}
                  >
                    {t('Ingatkan saat dibuka')}
                  </button>
                )}
              </article>
            );
          })}
        </div>

        {/* Smoothly Animated Honest Reminder Panel (Real mailto link, zero fake form) */}
        {!billingEnabled && (
          <div className={`salinin-collapse ${remindPlan ? 'is-open' : ''}`}>
            <div className="salinin-collapse-inner">
              <div
                role="status"
                className="rounded-2xl border border-[#D4D4D8] bg-[#FAFAFA] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-[#0F172A]">
                    {t('Pengingat pembukaan untuk {plan}', { plan: remindPlan ?? 'Salinin' })}
                  </p>
                  <p className="text-xs text-[#475569] leading-relaxed">
                    {t('Pembayaran belum dibuka pada tahap ini. Kirim email singkat ke tim kami agar kamu masuk daftar pemberitahuan awal.')}
                  </p>
                </div>
                <a
                  href={`mailto:${PRODUCT_IDENTITY.supportEmail}?subject=${mailtoSubject}&body=${mailtoBody}`}
                  className="salinin-btn-motion shrink-0 inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-full bg-[#0F1B2D] text-white text-xs font-semibold hover:bg-[#16283F]"
                >
                  <Mail className="size-4" aria-hidden="true" />
                  {t('Kirim email pengingat')}
                </a>
              </div>
            </div>
          </div>
        )}

        {/* Honest Summary Line */}
        <p className="text-xs text-[#64748B] leading-relaxed">
          {t('Tidak ada kuota tak terbatas. Pemisahan pembicara sudah termasuk dalam seluruh hitungan menit tanpa pengali 1,5x. Berlaku batas wajar per perangkat dan jaringan untuk pratinjau {minutes} menit (menit 1 terbaca, menit 2 dan 3 terbuka setelah top-up).', {
            minutes: PREVIEW_POLICY.transcribeSeconds / 60,
          })}
        </p>

        {/* Honest Privacy & Retention disclosure */}
        <section
          aria-labelledby="cloud-privacy-heading"
          className="rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7] p-6 sm:p-8 text-[#0F172A]"
        >
          <div className="flex items-start gap-3.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#0F1B2D] text-[#14B8A6]">
              <ShieldCheck className="size-5" aria-hidden="true" />
            </span>
            <div className="space-y-3 text-sm text-[#475569] leading-relaxed">
              <h2 id="cloud-privacy-heading" className="text-base font-semibold text-[#0F172A]">
                {t('Jaminan Privasi & Retensi Data Cloud')}
              </h2>
              <p>
                {t('Audio dikirim melalui koneksi terenkripsi dan diproses secara otomatis di server pemrosesan audio terenkripsi khusus untuk menghasilkan transkripmu. Salinin tidak membaca, menjual, membagikan untuk iklan, atau melatih AI Salinin dari rekamanmu.')}
              </p>
              <p>
                {t('Log server dan analitik Salinin tidak mencatat teks transkrip, judul rekaman, nama berkas, pembicara, maupun pencarianmu.')}
              </p>
              <p>
                {t('Retensi audio cloud bawaan adalah {days} hari ({proDays} hari untuk Pro) dan dapat dihapus permanen kapan saja, dengan masa tenggang {grace} hari setelah paket berakhir.', {
                  days: CLOUD_PRIVACY_POLICY.defaultRetentionDays,
                  proDays: CLOUD_PRIVACY_POLICY.proRetentionDays,
                  grace: CLOUD_PRIVACY_POLICY.paidGracePeriodDays,
                })}
              </p>
              <p className="text-xs text-[#64748B] flex items-start gap-2">
                <HardDrive className="size-4 shrink-0 mt-0.5 text-[#64748B]" aria-hidden="true" />
                <span>{t(CLOUD_PRIVACY_POLICY.providerDeletionNote)}</span>
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
