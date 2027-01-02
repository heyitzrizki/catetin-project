import { useRef, useState } from 'react';
import { ChevronRight, Play } from 'lucide-react';
import { t, useLanguage } from '@/lib/i18n';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { recordings } from '@/lib/transcript';
import { ComparisonSection } from '@/components/landing/ComparisonSection';
import { ClosingCTA } from '@/components/landing/ClosingCTA';
import { HeroSilkCanvas } from '@/components/landing/HeroSilkCanvas';
import { HeroAcousticStage } from '@/components/landing/HeroAcousticStage';
import {
  PrivacyGuaranteeIcon,
  PrivacyPrismVaultSvg,
  PrivacyTrustRibbon,
  WorkflowStageSvg,
} from '@/components/landing/WorkflowIllustrations';
import { useLandingMotion } from '@/hooks/use-scroll-reveal';
import type { AuthGateContext, AuthGateMode } from '@/components/account/AuthGateDialog';

export interface LandingPageProps {
  onOpenStudio: (sampleId?: string) => void;
  onOpenRecording: () => void;
  onRequireAuth?: (mode?: AuthGateMode, context?: AuthGateContext) => void;
  isAuthenticated?: boolean;
  cloudEnabled?: boolean;
}

export const questions = [
  [
    'Apakah Salinin membaca atau melatih model dari rekaman saya?',
    'Tidak. Rekaman hanya diproses melalui jalur terenkripsi untuk menghasilkan transkrip. Isi percakapan tidak dibaca, tidak dijual, dan tidak digunakan untuk melatih model kami.',
  ],
  [
    'Bagaimana cara kerja pratinjau gratis?',
    'Buat akun gratis lalu unggah rekamanmu untuk mencoba 3 menit pertama. Menit ke-1 langsung terbaca penuh lengkap dengan nama pembicara; menit ke-2, ke-3, dan ekspor terbuka setelah top-up Coba Rp10.000.',
  ],
  [
    'Format rekaman apa saja yang bisa diunggah dan diekspor?',
    'Kamu bisa mengunggah MP3, WAV, M4A, atau WebM, atau merekam langsung dari mikrofon. Hasilnya bisa diunduh ke TXT, SRT bertimestamp, dokumen Word (.doc), atau arsip proyek (.salinin).',
  ],
  [
    'Bisakah saya menghapus rekaman dan transkrip saya kapan saja?',
    'Ya. Kamu bisa menghapus rekaman dan transkrip secara permanen kapan saja dengan satu klik. Jika tidak dihapus manual, audio otomatis kedaluwarsa setelah 30 hari (90 hari untuk Pro).',
  ],
] as const;

const stages = [
  {
    num: '01',
    title: 'Dengarkan & sinkronkan',
    body: 'Atur kecepatan putar, klik kalimat mana pun untuk memutar detik yang tepat, dan cek konteks asli tanpa bolak-balik menggeser audio.',
  },
  {
    num: '02',
    title: 'Edit & rapikan pembicara',
    body: 'Perbaiki istilah langsung di dalam naskah, cari dan ganti kata seketika, serta ubah label Pembicara 1 menjadi nama asli di seluruh dokumen.',
  },
  {
    num: '03',
    title: 'Kutip & ekspor',
    body: 'Tandai kutipan penting untuk artikel atau riset, lalu ekspor naskah akhir ke TXT, SRT bertimestamp, dokumen Word (.doc), atau arsip .salinin.',
  },
] as const;

const guarantees = [
  {
    num: '01',
    accent: '#14B8A6',
    numColor: '#14B8A6',
    title: 'Tidak diambil, dijual, atau melatih model kami',
    body: 'Audio hanya dipakai untuk menyusun transkripmu. Isi percakapan tidak dibaca, tidak dijual, dan tidak dipakai melatih model kami.',
  },
  {
    num: '02',
    accent: '#0E9F6E',
    numColor: '#34D399',
    title: 'Log & analitik tanpa isi percakapan',
    body: 'Isi transkrip, judul rekaman, nama berkas, nama pembicara, dan kata kunci pencarian tidak dicatat ke dalam log operasional.',
  },
  {
    num: '03',
    accent: '#F59E0B',
    numColor: '#FBBF24',
    title: 'Kedaluwarsa otomatis & hapus permanen',
    body: 'Audio cloud otomatis terhapus setelah 30 hari (90 hari untuk Pro), atau bisa kamu hapus permanen kapan saja dengan satu klik.',
  },
] as const;

export function LandingPage({
  onOpenStudio,
  onOpenRecording,
  onRequireAuth,
  isAuthenticated = false,
  cloudEnabled = false,
}: LandingPageProps) {
  useLanguage();
  const mainRef = useRef<HTMLElement | null>(null);
  const heroBandRef = useRef<HTMLDivElement | null>(null);
  useLandingMotion(mainRef);

  const [stage, setStage] = useState<0 | 1 | 2>(0);
  const [heroPlaying, setHeroPlaying] = useState(false);
  const [playTrigger, setPlayTrigger] = useState(0);

  const handlePrimaryCta = () => {
    if (isAuthenticated || !onRequireAuth) {
      if (cloudEnabled) onOpenRecording();
      else onOpenStudio();
    } else {
      onRequireAuth('signup', 'default');
    }
  };

  const handleTrySample = () => {
    setPlayTrigger((prev) => prev + 1);
    const el = document.getElementById('contoh');
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const primaryCtaLabel = isAuthenticated
    ? cloudEnabled
      ? t('Transkripsikan rekaman')
      : t('Buka Studio')
    : t('Daftar gratis');

  return (
    <main ref={mainRef} id="main-content" className="lp bg-white text-[#0F172A]" tabIndex={-1}>
      {/* Asymmetric Editorial Hero with Minimalist Acoustic Silk Mesh Background */}
      <div ref={heroBandRef} id="hero-band" className="relative overflow-hidden bg-white">
        <HeroSilkCanvas isPlaying={heroPlaying} containerRef={heroBandRef} />
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none z-[1]"
          style={{
            background:
              'radial-gradient(ellipse 68% 60% at 14% 24%, rgba(255,255,255,0.88) 0%, rgba(255,255,255,0.42) 55%, rgba(255,255,255,0) 100%), linear-gradient(180deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0) 26%, rgba(255,255,255,0.5) 78%, rgba(255,255,255,1) 100%)',
          }}
        />

        <section
          aria-labelledby="hero-title"
          className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 pt-12 pb-12 sm:pt-20 sm:pb-16"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-end">
            <div className="lg:col-span-7">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] mb-4 text-[#0F766E]">
                {t('Salinin rekamanmu jadi teks.')}
              </p>
              <h1
                id="hero-title"
                className="salinin-display text-4xl sm:text-5xl lg:text-[54px] text-[#0F1B2D]"
              >
                {t('Ubah rekaman panjang menjadi transkrip yang siap diedit.')}
              </h1>
            </div>
            <div className="lg:col-span-5 lg:pb-1 space-y-6">
              <p className="text-base leading-relaxed text-[#475569]">
                {t('Dengarkan rekamannya, rapikan pembicaranya, lalu ekspor ke Word, SRT, atau arsip kerja. Diproses terenkripsi tanpa membaca, menjual, atau melatih model dari rekamanmu.')}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handlePrimaryCta}
                  className="salinin-btn-motion px-6 py-3 rounded-full text-sm font-medium bg-[#0F1B2D] text-white inline-flex items-center gap-2 hover:opacity-95 min-h-[44px]"
                >
                  {primaryCtaLabel}
                </button>
                <button
                  type="button"
                  onClick={handleTrySample}
                  className="salinin-btn-motion px-6 py-3 rounded-full text-sm font-medium border border-[#D4D4D8] bg-white/90 hover:bg-[#F4F4F5] text-[#0F172A] inline-flex items-center gap-2 min-h-[44px]"
                >
                  <Play className="size-3.5 fill-current" aria-hidden="true" />
                  {t('Coba contoh suara')}
                </button>
              </div>
            </div>
          </div>

          <HeroAcousticStage
            isAuthenticated={isAuthenticated}
            onRequireAuth={onRequireAuth}
            onOpenStudio={onOpenStudio}
            onOpenRecording={onOpenRecording}
            playTrigger={playTrigger}
            onPlayingChange={setHeroPlaying}
          />
        </section>
      </div>

      {/* 3-Step Workflow Section with Smooth Animated Accordion & Bespoke SVGs */}
      <section id="cara-kerja" className="border-t border-[#E4E4E7] bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-22">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-5 space-y-6 scroll-reveal">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] mb-2 text-[#0F766E]">
                  {t('DARI REKAMAN KE NASKAH')}
                </p>
                <h2 className="salinin-display text-3xl sm:text-4xl text-[#0F1B2D]">
                  {t('Tiga langkah kerja yang tenang.')}
                </h2>
              </div>

              <div className="divide-y divide-[#E4E4E7] border-y border-[#E4E4E7]">
                {stages.map((s, idx) => {
                  const open = stage === idx;
                  return (
                    <div key={s.num} className="py-1">
                      <button
                        type="button"
                        aria-expanded={open}
                        aria-controls={`stage-panel-${s.num}`}
                        onClick={() => setStage(idx as 0 | 1 | 2)}
                        className="w-full text-left py-3.5 flex items-center justify-between gap-4 min-h-[48px]"
                      >
                        <div className="flex items-center gap-3">
                          <span
                            className={`text-xs font-mono font-semibold ${
                              open ? 'text-[#0F766E]' : 'text-[#64748B]'
                            }`}
                          >
                            {s.num}
                          </span>
                          <span
                            className={`text-base font-semibold transition-colors ${
                              open ? 'text-[#0F172A]' : 'text-[#475569]'
                            }`}
                          >
                            {t(s.title)}
                          </span>
                        </div>
                        <ChevronRight
                          className={`size-4 shrink-0 transition-transform duration-250 ${
                            open ? 'rotate-90 text-[#0F172A]' : 'text-[#64748B]'
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                      <div
                        id={`stage-panel-${s.num}`}
                        className={`salinin-collapse ${open ? 'is-open' : ''}`}
                      >
                        <div className="salinin-collapse-inner">
                          <p className="text-sm leading-relaxed pb-4 pl-7 text-[#475569]">
                            {t(s.body)}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-7 scroll-reveal scroll-reveal-child-illustration">
              <div className="rounded-3xl p-4 sm:p-6 border border-[#E4E4E7] bg-[#F7F7F5]">
                <WorkflowStageSvg stage={stage} />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Single High-Contrast Deep Ink Privacy Band with Gallery-Grade SVG Vault */}
      <section id="privasi" className="relative overflow-hidden bg-[#0F1B2D] text-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-5 space-y-5 scroll-reveal">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#14B8A6]">
                {t('JAMINAN PRIVASI SALININ')}
              </p>
              <h2 className="salinin-display text-3xl sm:text-4xl text-white">
                {t('Diproses di cloud,')}
                <br />
                {t('datamu tetap milikmu.')}
              </h2>
              <p className="text-base leading-relaxed text-[#9FB3C8]">
                {t('Salinin dirancang agar kamu mendapat hasil transkrip yang rapi tanpa mengorbankan kendali atas rekaman pribadi maupun narasumber.')}
              </p>
            </div>

            <div className="lg:col-span-7 space-y-3 scroll-reveal scroll-reveal-child-illustration">
              <PrivacyPrismVaultSvg />
              <PrivacyTrustRibbon />
            </div>
          </div>

          <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-5">
            {guarantees.map((item, idx) => (
              <article
                key={item.num}
                className="salinin-card-lift scroll-reveal rounded-2xl border border-white/15 p-6 space-y-4 overflow-hidden relative bg-[#16283F]"
              >
                <div
                  className="absolute top-0 left-0 right-0 h-[2px]"
                  style={{ backgroundColor: item.accent }}
                />
                <div className="flex items-center justify-between">
                  <PrivacyGuaranteeIcon index={idx as 0 | 1 | 2} />
                  <span
                    className="text-xs font-mono font-semibold"
                    style={{ color: item.numColor }}
                  >
                    {item.num}
                  </span>
                </div>
                <h3 className="text-base font-semibold text-white">{t(item.title)}</h3>
                <p className="text-sm leading-relaxed text-[#9FB3C8]">{t(item.body)}</p>
              </article>
            ))}
          </div>

          <p className="mt-8 text-xs text-[#9FB3C8] scroll-reveal">
            {t('Kami tidak mengklaim sertifikasi keamanan yang belum kami miliki. Setiap batasan penyimpanan dan retensi ditulis terbuka.')}
          </p>
        </div>
      </section>

      <ComparisonSection />

      {/* Smooth Animated FAQ Accordion */}
      <section
        id="pertanyaan"
        className="max-w-4xl mx-auto px-4 sm:px-6 pb-16 sm:pb-24 scroll-reveal"
      >
        <div className="mb-8 space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0F766E]">
            {t('PERTANYAAN UMUM')}
          </p>
          <h2 className="salinin-display text-3xl text-[#0F1B2D]">{t('Sebelum mulai.')}</h2>
        </div>

        <Accordion type="single" collapsible className="border-t border-[#E4E4E7]">
          {questions.map(([q, a], i) => (
            <AccordionItem key={q} value={`q-${i}`} className="border-[#E4E4E7]">
              <AccordionTrigger className="py-5 text-base font-medium text-[#0F172A] hover:no-underline hover:text-[#0F766E]">
                {t(q)}
              </AccordionTrigger>
              <AccordionContent className="pb-5 text-sm leading-relaxed text-[#475569]">
                {t(a)}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </section>

      <ClosingCTA
        recording={recordings[0]}
        onOpenStudio={onOpenStudio}
        isAuthenticated={isAuthenticated}
        onRequireAuth={onRequireAuth}
      />
    </main>
  );
}
