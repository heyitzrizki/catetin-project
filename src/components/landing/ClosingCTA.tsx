import { ArrowRight } from 'lucide-react';
import { t } from '@/lib/i18n';
import type { Recording } from '@/lib/transcript';
import type { AuthGateContext, AuthGateMode } from '@/components/account/AuthGateDialog';

export interface ClosingCTAProps {
  recording: Recording;
  onOpenStudio: (sampleId: string) => void;
  isAuthenticated?: boolean;
  onRequireAuth?: (mode?: AuthGateMode, context?: AuthGateContext) => void;
}

export function ClosingCTA({
  recording,
  onOpenStudio,
  isAuthenticated = false,
  onRequireAuth,
}: ClosingCTAProps) {
  const handlePrimary = () => {
    if (isAuthenticated || !onRequireAuth) {
      onOpenStudio(recording.id);
    } else {
      onRequireAuth('signup', 'default');
    }
  };

  return (
    <section
      id="mulai"
      className="max-w-6xl mx-auto px-4 sm:px-6 pb-16 scroll-reveal"
      aria-labelledby="closing-title"
    >
      <div className="lp-closing salinin-closing-v4">
        <div className="space-y-3 max-w-xl">
          <div className="inline-flex items-center gap-1.5 mb-1" aria-hidden="true">
            <span className="w-1.5 h-4 rounded-full bg-[#14B8A6]" />
            <span className="w-1.5 h-6 rounded-full bg-[#14B8A6]" />
            <span className="w-1.5 h-8 rounded-full bg-[#0E9F6E]" />
            <span className="w-1.5 h-5 rounded-full bg-[#F59E0B]" />
            <span className="w-1.5 h-3 rounded-full bg-[#F59E0B]" />
          </div>
          <h2 id="closing-title" className="salinin-display text-3xl sm:text-4xl text-white">
            {t('Siap merapikan rekaman pertamamu?')}
          </h2>
          <p className="text-sm sm:text-base text-[#9FB3C8] leading-relaxed">
            {t('Buat akun gratis dalam hitungan detik untuk mencoba pratinjau 3 menit pertama lengkap dengan label pembicara.')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            data-primary-cta="true"
            onClick={handlePrimary}
            className="salinin-btn-motion px-6 py-3 rounded-full text-sm font-semibold bg-white text-[#0F1B2D] hover:bg-[#F4F4F5] min-h-[44px] inline-flex items-center gap-2"
          >
            {isAuthenticated ? t('Buka Studio') : t('Daftar gratis')}
            <ArrowRight className="size-4" aria-hidden="true" />
          </button>
          <a
            href="#pricing"
            className="salinin-btn-motion px-6 py-3 rounded-full text-sm font-medium border border-white/20 text-white hover:bg-white/10 min-h-[44px] inline-flex items-center justify-center"
          >
            {t('Lihat harga')}
          </a>
        </div>
      </div>
    </section>
  );
}
