import { useCallback, useEffect, useState } from 'react';
import { Check, Clock, HardDrive, Loader2, RotateCw, ShieldCheck, AlertCircle } from 'lucide-react';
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

  const freePlan = PLAN_CATALOG.find(plan => plan.id === 'free')!;
  const cobaPlan = PLAN_CATALOG.find(plan => plan.id === 'coba')!;
  const plusPlan = PLAN_CATALOG.find(plan => plan.id === 'plus')!;
  const proPlan = PLAN_CATALOG.find(plan => plan.id === 'pro')!;
  const cloudPaidPlans = [plusPlan, proPlan];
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

  return (
    <div className="pricing-page min-h-screen bg-[#fcfbf7] text-stone-900">
      <main id="main-content" tabIndex={-1} className="page-container py-12 sm:py-16 px-4 sm:px-6 max-w-6xl mx-auto">
        {/* Header */}
        <div className="max-w-3xl mx-auto text-center mb-10 sm:mb-12">
          <p className="eyebrow text-xs font-semibold tracking-widest uppercase text-stone-600 mb-2">
            {t('PILIHAN PAKET')}
          </p>
          <h1 className="text-3xl sm:text-4xl font-serif text-stone-900 tracking-tight mb-3">
            {t('Harga transparan untuk transkripsi cloud privat.')}
          </h1>
          <p className="text-base text-stone-700 leading-relaxed">
            {t('Mulai dari pratinjau gratis 3 menit, lanjut ke top-up Coba Rp10.000 tanpa langganan, atau pilih paket bulanan saat jalur cloud dibuka.')}
          </p>
        </div>

        {billingEnabled && pendingContext && !returnOrderId && (
          <div
            role="status"
            className="mb-6 rounded-xl border border-blue-200 bg-blue-50/80 p-4 text-sm text-[#172f49] flex flex-col sm:flex-row sm:items-center justify-between gap-3 max-w-3xl mx-auto"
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
                className="min-h-[44px] shrink-0 bg-white border-blue-200 text-[#172f49]"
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
            className={`mb-6 rounded-xl border p-4 text-sm max-w-3xl mx-auto space-y-3 ${
              orderCheckState === 'paid'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                : orderCheckState === 'failed' || orderCheckState === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                  : 'border-blue-200 bg-blue-50 text-[#172f49]'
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
                  className="min-h-[44px] bg-[#172f49] text-white hover:bg-[#102236]"
                  onClick={onReturnToRecording ?? onOpenStudio}
                >
                  {t('Kembali ke rekaman di Studio')}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-[44px] bg-white"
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
            className="mb-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 flex items-center gap-2.5 max-w-3xl mx-auto"
          >
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Primary row: Pratinjau Gratis + Coba Top-up */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch mb-8">
          {/* Free 3-minute preview card */}
          <section className="pricing-card rounded-2xl border border-stone-200 bg-white p-6 sm:p-8 flex flex-col justify-between shadow-sm">
            <div>
              <div className="flex items-center justify-between gap-3 mb-4">
                <span className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                  {t('UJI COBA AKURASI')}
                </span>
                <span className="text-xs font-medium text-stone-700 bg-stone-100 px-2.5 py-1 rounded">
                  {t(freePlan.quotaLabel)}
                </span>
              </div>
              <h2 className="text-2xl font-serif text-stone-900 mb-1">{t(freePlan.name)}</h2>
              <p className="text-sm text-stone-700 mb-6 leading-relaxed">
                {t(freePlan.description)}
              </p>

              <div className="mb-6 pb-6 border-b border-stone-100">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-3xl sm:text-4xl font-bold text-stone-900">{formatRupiah(freePlan.priceIdr)}</span>
                  <span className="text-sm text-stone-600">{t(freePlan.billingLabel)}</span>
                </div>
                <p className="text-xs text-stone-600 mt-1 leading-relaxed">
                  {t('Tanpa kartu kredit. Berlaku 1x per akun untuk {minutes} menit pertama dengan batas wajar per perangkat dan jaringan. Tidak ada paket cloud gratis permanen.', { minutes: PREVIEW_POLICY.transcribeSeconds / 60 })}
                </p>
              </div>

              <div className="space-y-3 mb-8">
                <p className="text-xs font-semibold text-stone-800 uppercase tracking-wider">
                  {t('Yang termasuk di Pratinjau Gratis:')}
                </p>
                <ul className="space-y-2.5 text-sm text-stone-700">
                  {freePlan.highlights.map(item => (
                    <li key={item} className="flex items-start gap-2.5">
                      <Check className="size-4 shrink-0 text-emerald-700 mt-0.5" aria-hidden="true" />
                      <span>{t(item)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <Button
              size="lg"
              onClick={onOpenStudio}
              className="w-full min-h-[44px] bg-stone-900 hover:bg-stone-800 text-white font-medium py-3 rounded-xl"
            >
              {t(freePlan.ctaLabel)}
            </Button>
          </section>

          {/* Coba Top-up card */}
          <section className="pricing-card rounded-2xl border-2 border-[#172f49] bg-white p-6 sm:p-8 flex flex-col justify-between shadow-md">
            <div>
              <div className="flex items-center justify-between gap-3 mb-4">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#172f49]">
                  {t('PEMBELIAN PERTAMA')}
                </span>
                <span className={`text-xs font-semibold px-2.5 py-1 rounded ${
                  billingEnabled
                    ? 'text-emerald-900 bg-emerald-100'
                    : 'text-amber-900 bg-amber-100'
                }`}>
                  {billingEnabled ? t('Tersedia') : t('Segera dibuka')}
                </span>
              </div>
              <h2 className="text-2xl font-serif text-stone-900 mb-1">{t(cobaPlan.name)}</h2>
              <p className="text-sm text-stone-700 mb-6 leading-relaxed">
                {t(cobaPlan.description)}
              </p>

              <div className="mb-6 pb-6 border-b border-stone-100">
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl sm:text-4xl font-bold text-stone-900">{formatRupiah(cobaPlan.priceIdr)}</span>
                  <span className="text-sm text-stone-600">{t(cobaPlan.billingLabel)}</span>
                </div>
                <p className="text-xs font-medium text-[#172f49] mt-1">
                  {t('Rp99/menit, sekitar 100 menit audio termasuk pemisahan pembicara.')}
                </p>
                <p className="text-xs text-stone-600 mt-1">
                  {t('Arah pembayaran QRIS dan e-wallet, tanpa kartu kredit.')}
                </p>
              </div>

              <div className="space-y-3 mb-8">
                <p className="text-xs font-semibold text-stone-800 uppercase tracking-wider">
                  {t('Yang terbuka dengan Coba:')}
                </p>
                <ul className="space-y-2.5 text-sm text-stone-700">
                  {cobaPlan.highlights.map(item => (
                    <li key={item} className="flex items-start gap-2.5">
                      <Check className="size-4 shrink-0 text-[#172f49] mt-0.5" aria-hidden="true" />
                      <span>{t(item)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {billingEnabled ? (
              <div className="space-y-3">
                <fieldset className="flex flex-wrap gap-2" aria-label={t('Pilih metode pembayaran Coba')}>
                  {billingStatus.methodsByTier.coba.map(method => (
                    <button
                      key={method}
                      type="button"
                      aria-pressed={selectedMethods.coba === method}
                      onClick={() => setSelectedMethods(prev => ({ ...prev, coba: method }))}
                      className={`min-h-[44px] px-3 rounded-lg text-xs font-medium border transition-colors ${
                        selectedMethods.coba === method
                          ? 'bg-[#172f49] text-white border-[#172f49]'
                          : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
                      }`}
                    >
                      {paymentMethodLabel(method)}
                    </button>
                  ))}
                </fieldset>
                <Button
                  size="lg"
                  disabled={busyTier !== null}
                  onClick={() => void handlePurchase('coba')}
                  className="w-full min-h-[44px] bg-[#172f49] hover:bg-[#102236] text-white font-medium py-3 rounded-xl"
                >
                  {busyTier === 'coba' && <Loader2 className="size-4 animate-spin mr-2" aria-hidden="true" />}
                  {isAuthenticated ? t('Beli Coba Rp10.000') : t('Masuk untuk beli Coba')}
                </Button>
              </div>
            ) : (
              <div>
                <Button
                  size="lg"
                  disabled
                  aria-disabled="true"
                  className="w-full min-h-[44px] bg-stone-200 text-stone-600 font-medium py-3 rounded-xl cursor-not-allowed border border-stone-300"
                >
                  {t(cobaPlan.ctaLabel)}
                </Button>
                <p className="text-xs text-stone-600 text-center mt-2 leading-relaxed">
                  {t('Pembelian cloud belum dibuka pada tahap ini. Anda belum perlu membayar atau memasukkan data pembayaran.')}
                </p>
              </div>
            )}
          </section>
        </div>

        {/* Subscription row: Plus BELOW Pro */}
        <section aria-labelledby="monthly-plans-heading" className="mb-12">
          <div className="mb-5">
            <h2 id="monthly-plans-heading" className="text-xl font-serif text-stone-900">
              {t('Paket Bulanan Cloud (Arah Harga)')}
            </h2>
            <p className="text-sm text-stone-700 mt-1">
              {t('Tidak ada kuota tak terbatas. Pemisahan pembicara sudah termasuk dalam seluruh hitungan menit tanpa pengali 1,5x.')}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
            {cloudPaidPlans.map(plan => {
              const tier = plan.id as 'plus' | 'pro';
              const isPro = tier === 'pro';
              const methods = billingStatus.methodsByTier[tier];
              return (
                <article
                  key={plan.id}
                  className={`pricing-card rounded-2xl border bg-white p-6 sm:p-7 flex flex-col justify-between ${
                    isPro ? 'border-[#172f49] shadow-sm' : 'border-stone-200'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <span className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                        {isPro ? t('TIM & VOLUME TINGGI') : t('INDIVIDU RUTIN')}
                      </span>
                      <span className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded ${
                        billingEnabled
                          ? 'text-emerald-900 bg-emerald-100'
                          : 'text-amber-900 bg-amber-100'
                      }`}>
                        {!billingEnabled && <Clock className="size-3" aria-hidden="true" />}
                        {billingEnabled ? t('Tersedia') : t('Belum dibuka')}
                      </span>
                    </div>

                    <h3 className="text-2xl font-serif text-stone-900 mb-1">{t(plan.name)}</h3>
                    <p className="text-sm text-stone-700 mb-5 leading-relaxed">{t(plan.description)}</p>

                    <div className="mb-5 pb-5 border-b border-stone-100">
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-3xl font-bold text-stone-900">{formatRupiah(plan.priceIdr)}</span>
                        <span className="text-sm text-stone-600">{t(plan.billingLabel)}</span>
                      </div>
                      <p className="text-xs font-medium text-[#172f49] mt-1">{t(plan.quotaLabel)}</p>
                      <p className="text-xs text-stone-600 mt-1">{t('Arah pembayaran QRIS, e-wallet, dan transfer Virtual Account.')}</p>
                    </div>

                    <ul className="space-y-2.5 text-sm text-stone-700 mb-7">
                      {plan.highlights.map(item => (
                        <li key={item} className="flex items-start gap-2.5">
                          <Check className="size-4 shrink-0 text-[#172f49] mt-0.5" aria-hidden="true" />
                          <span>{t(item)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {billingEnabled ? (
                    <div className="space-y-3">
                      <fieldset className="flex flex-wrap gap-2" aria-label={t('Pilih metode pembayaran {plan}', { plan: plan.name })}>
                        {methods.map(method => (
                          <button
                            key={method}
                            type="button"
                            aria-pressed={selectedMethods[tier] === method}
                            onClick={() => setSelectedMethods(prev => ({ ...prev, [tier]: method }))}
                            className={`min-h-[44px] px-3 rounded-lg text-xs font-medium border transition-colors ${
                              selectedMethods[tier] === method
                                ? 'bg-[#172f49] text-white border-[#172f49]'
                                : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
                            }`}
                          >
                            {paymentMethodLabel(method)}
                          </button>
                        ))}
                      </fieldset>
                      <Button
                        size="lg"
                        disabled={busyTier !== null}
                        onClick={() => void handlePurchase(tier)}
                        className="w-full min-h-[44px] bg-[#172f49] hover:bg-[#102236] text-white font-medium py-3 rounded-xl"
                      >
                        {busyTier === tier && <Loader2 className="size-4 animate-spin mr-2" aria-hidden="true" />}
                        {isAuthenticated
                          ? t('Pilih {plan}', { plan: plan.name })
                          : t('Masuk untuk pilih {plan}', { plan: plan.name })}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      size="lg"
                      disabled
                      aria-disabled="true"
                      className="w-full min-h-[44px] bg-stone-200 text-stone-600 font-medium py-3 rounded-xl cursor-not-allowed border border-stone-300"
                    >
                      {t(plan.ctaLabel)}
                    </Button>
                  )}
                </article>
              );
            })}
          </div>
        </section>

        {/* Honest Privacy & Retention disclosure */}
        <section
          aria-labelledby="cloud-privacy-heading"
          className="rounded-2xl bg-amber-50/80 border border-amber-200 p-6 sm:p-8 text-stone-900"
        >
          <div className="flex items-start gap-3.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-900">
              <ShieldCheck className="size-5" aria-hidden="true" />
            </span>
            <div className="space-y-3 text-sm text-stone-700 leading-relaxed">
              <h2 id="cloud-privacy-heading" className="text-base font-semibold text-stone-900">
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
              <p className="text-xs text-stone-700 flex items-start gap-2">
                <HardDrive className="size-4 shrink-0 mt-0.5 text-stone-600" aria-hidden="true" />
                <span>{t(CLOUD_PRIVACY_POLICY.providerDeletionNote)}</span>
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
