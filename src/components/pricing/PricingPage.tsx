import { Check, Clock, HardDrive, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { CLOUD_PRIVACY_POLICY, PLAN_CATALOG, PREVIEW_POLICY } from '@/config/pricing-config';
import { FEATURE_CATALOG } from '@/features/account/feature-catalog';

export interface PricingPageProps {
  onOpenStudio: () => void;
  onGoHome: () => void;
}

function formatRupiah(amount: number): string {
  return `Rp${amount.toLocaleString('id-ID')}`;
}

export function PricingPage({ onOpenStudio }: PricingPageProps) {
  const freePlan = PLAN_CATALOG.find(plan => plan.id === 'free')!;
  const cobaPlan = PLAN_CATALOG.find(plan => plan.id === 'coba')!;
  const plusPlan = PLAN_CATALOG.find(plan => plan.id === 'plus')!;
  const proPlan = PLAN_CATALOG.find(plan => plan.id === 'pro')!;
  const cloudPaidPlans = [plusPlan, proPlan];

  return (
    <div className="pricing-page min-h-screen bg-[#fcfbf7] text-stone-900">
      <main id="main-content" tabIndex={-1} className="page-container py-12 sm:py-16 px-4 sm:px-6 max-w-6xl mx-auto">
        {/* Header */}
        <div className="max-w-3xl mx-auto text-center mb-10 sm:mb-12">
          <p className="eyebrow text-xs font-semibold tracking-widest uppercase text-stone-600 mb-2">
            {t('PILIHAN PAKET')}
          </p>
          <h1 className="text-3xl sm:text-4xl font-serif text-stone-900 tracking-tight mb-3">
            {t('Pilih mode lokal gratis atau transkripsi cloud.')}
          </h1>
          <p className="text-base text-stone-700 leading-relaxed">
            {t('Mode lokal tetap gratis di perangkat Anda tanpa akun. Untuk audio panjang dengan pemisahan pembicara otomatis, berikut arah harga cloud saat dibuka.')}
          </p>
        </div>

        {/* Honest 3-minute free preview explanation */}
        <section
          aria-labelledby="preview-policy-heading"
          className="mb-10 rounded-2xl border border-[#172f49]/20 bg-[#f1f5f9] p-6 sm:p-7"
        >
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="space-y-1.5 max-w-3xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#172f49]">
                {t('PRATINJAU CLOUD GRATIS')}
              </p>
              <h2 id="preview-policy-heading" className="text-xl font-serif text-stone-900">
                {t('1x pratinjau 3 menit pertama per akun')}
              </h2>
              <p className="text-sm text-stone-700 leading-relaxed">
                {t('Label pembicara langsung terlihat di pratinjau. Hanya menit pertama yang ditampilkan dalam teks penuh; menit 2 dan 3 serta fitur ekspor terkunci di server sampai Anda membuka dengan top-up Coba Rp10.000.')}
              </p>
              <p className="text-xs text-stone-600">
                {t('Tidak ada paket cloud gratis permanen dan tidak ada uji coba penuh. Pemrosesan pratinjau menggunakan AssemblyAI ({minutes} menit pertama) dengan batas wajar per perangkat dan jaringan.', { minutes: PREVIEW_POLICY.transcribeSeconds / 60 })}
              </p>
            </div>
            <div className="shrink-0">
              <Button
                size="lg"
                onClick={onOpenStudio}
                className="min-h-[44px] w-full md:w-auto bg-[#172f49] hover:bg-[#102236] text-white font-medium rounded-xl px-5"
              >
                {t('Buka Studio Lokal')}
              </Button>
            </div>
          </div>
        </section>

        {/* Primary row: Local Free + Coba Top-up */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch mb-8">
          {/* Free local card */}
          <section className="pricing-card rounded-2xl border border-stone-200 bg-white p-6 sm:p-8 flex flex-col justify-between shadow-sm">
            <div>
              <div className="flex items-center justify-between gap-3 mb-4">
                <span className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                  {t('AKTIF SEKARANG')}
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
                <p className="text-xs text-stone-600 mt-1">
                  {t('Tidak memerlukan kartu kredit atau akun cloud untuk mulai.')}
                </p>
              </div>

              <div className="space-y-3 mb-8">
                <p className="text-xs font-semibold text-stone-800 uppercase tracking-wider">
                  {t('Termasuk dalam Gratis Lokal:')}
                </p>
                <ul className="space-y-2.5 text-sm text-stone-700">
                  <li className="flex items-start gap-2.5">
                    <Check className="size-4 shrink-0 text-emerald-700 mt-0.5" aria-hidden="true" />
                    <span>{t(FEATURE_CATALOG.local_workspace.name)}</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="size-4 shrink-0 text-emerald-700 mt-0.5" aria-hidden="true" />
                    <span>{t(FEATURE_CATALOG.local_transcription.name)}</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="size-4 shrink-0 text-emerald-700 mt-0.5" aria-hidden="true" />
                    <span>{t(FEATURE_CATALOG.standard_exports.name)}</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="size-4 shrink-0 text-emerald-700 mt-0.5" aria-hidden="true" />
                    <span>{t(FEATURE_CATALOG.local_backup.name)}</span>
                  </li>
                </ul>
              </div>
            </div>

            <Button
              size="lg"
              onClick={onOpenStudio}
              className="w-full min-h-[44px] bg-stone-900 hover:bg-stone-800 text-white font-medium py-3 rounded-xl"
            >
              {t('Buka Studio Lokal')}
            </Button>
          </section>

          {/* Coba Top-up card */}
          <section className="pricing-card rounded-2xl border-2 border-[#172f49] bg-white p-6 sm:p-8 flex flex-col justify-between shadow-md">
            <div>
              <div className="flex items-center justify-between gap-3 mb-4">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#172f49]">
                  {t('PEMBELIAN PERTAMA')}
                </span>
                <span className="text-xs font-semibold text-amber-900 bg-amber-100 px-2.5 py-1 rounded">
                  {t('Segera dibuka')}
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
              const isPro = plan.id === 'pro';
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
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-900 bg-amber-100 px-2 py-0.5 rounded">
                        <Clock className="size-3" aria-hidden="true" />
                        {t('Belum dibuka')}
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

                  <Button
                    size="lg"
                    disabled
                    aria-disabled="true"
                    className="w-full min-h-[44px] bg-stone-200 text-stone-600 font-medium py-3 rounded-xl cursor-not-allowed border border-stone-300"
                  >
                    {t(plan.ctaLabel)}
                  </Button>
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
                {t('Privasi, Penyedia Cloud, dan Retensi Data')}
              </h2>
              <p>
                {t('Mode lokal di browser tetap bekerja tanpa akun dan tanpa mengunggah audio ke server. Saat Anda memilih transkripsi cloud, audio diproses oleh penyedia pihak ketiga yaitu ElevenLabs dan/atau AssemblyAI.')}
              </p>
              <p>
                {t('Retensi audio cloud bawaan adalah {days} hari ({proDays} hari untuk Pro) dan dapat dihapus pengguna kapan saja, dengan masa tenggang {grace} hari setelah paket berakhir.', {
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
