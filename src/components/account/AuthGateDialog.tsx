import { useState } from 'react';
import { AlertCircle, Loader2, LogIn, RotateCw } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import type { AccountStatus } from '@/features/account/use-account-session';

export type AuthGateMode = 'signup' | 'login';
export type AuthGateContext = 'default' | 'studio' | 'upload';

export interface AuthGateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: AuthGateMode;
  onModeChange: (mode: AuthGateMode) => void;
  context?: AuthGateContext;
  authStatus: AccountStatus;
  onSignIn: () => void | Promise<void>;
  onRetry?: () => void | Promise<void>;
}

export function AuthGateDialog({
  open,
  onOpenChange,
  mode,
  onModeChange,
  context = 'default',
  authStatus,
  onSignIn,
  onRetry,
}: AuthGateDialogProps) {
  const [busy, setBusy] = useState(false);
  const isSignup = mode === 'signup';

  const subtitle =
    context === 'studio'
      ? t('Buat akun gratis terlebih dulu untuk membuka Studio dan mengedit naskah. Gratis 3 menit pertama.')
      : context === 'upload'
        ? t('Daftar gratis untuk memproses 3 menit pertama rekamanmu lengkap dengan nama pembicara.')
        : isSignup
          ? t('Gratis 3 menit pertama untuk rekaman pertamamu. Tanpa kartu kredit.')
          : t('Lanjutkan mengedit naskah dan rekaman di ruang kerja Studio.');

  const handleGoogleAuth = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onSignIn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm rounded-2xl border border-[#E4E4E7] bg-white p-6 gap-5">
        <DialogHeader className="text-left space-y-1.5">
          <DialogTitle className="salinin-display text-xl text-[#0F1B2D]">
            {isSignup ? t('Buat akun Salinin') : t('Masuk ke Salinin')}
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed text-[#64748B]">
            {subtitle}
          </DialogDescription>
        </DialogHeader>

        <div
          className="grid grid-cols-2 rounded-full p-0.5 border border-[#E4E4E7] bg-[#FAFAFA]"
          role="tablist"
          aria-label={t('Pilih mode akun')}
        >
          <button
            type="button"
            role="tab"
            aria-selected={isSignup}
            onClick={() => onModeChange('signup')}
            className={`py-2 rounded-full text-xs font-medium transition-colors min-h-[38px] ${
              isSignup ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            {t('Daftar gratis')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={!isSignup}
            onClick={() => onModeChange('login')}
            className={`py-2 rounded-full text-xs font-medium transition-colors min-h-[38px] ${
              !isSignup ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            {t('Masuk')}
          </button>
        </div>

        {authStatus === 'unavailable' && (
          <div
            role="status"
            className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-2"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="size-4 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="leading-relaxed">
                {t('Layanan autentikasi akun sedang tidak tersedia. Silakan coba beberapa saat lagi.')}
              </p>
            </div>
            {onRetry && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="min-h-[40px] w-full bg-white border-amber-300 text-amber-900 hover:bg-amber-100 rounded-full"
                onClick={() => void onRetry()}
              >
                <RotateCw className="size-3.5 mr-1.5" aria-hidden="true" />
                {t('Coba lagi')}
              </Button>
            )}
          </div>
        )}

        <Button
          type="button"
          disabled={busy || authStatus === 'unavailable'}
          onClick={() => void handleGoogleAuth()}
          className="w-full min-h-[44px] rounded-full bg-[#0F1B2D] hover:bg-[#16283F] text-white text-sm font-medium gap-2"
        >
          {busy ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <LogIn className="size-4" aria-hidden="true" />
          )}
          <span>{isSignup ? t('Daftar dengan Google') : t('Masuk dengan Google')}</span>
        </Button>

        <p className="text-xs text-center text-[#64748B] leading-relaxed">
          {t('Dengan melanjutkan, kamu menyetujui')}{' '}
          <a href="#terms" className="underline hover:text-[#0F172A]" onClick={() => onOpenChange(false)}>
            {t('Syarat & Ketentuan')}
          </a>{' '}
          {t('dan')}{' '}
          <a href="#privacy" className="underline hover:text-[#0F172A]" onClick={() => onOpenChange(false)}>
            {t('Kebijakan Privasi')}
          </a>
          .
        </p>
      </DialogContent>
    </Dialog>
  );
}
