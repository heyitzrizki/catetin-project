import { ArrowRight, Check, Minus } from 'lucide-react';
import { t } from '@/lib/i18n';

const rows = [
  ['Pemisahan pembicara', 'Otomatis & bisa ganti nama massal', 'Diketik satu per satu sambil memutar ulang'],
  ['Verifikasi kutipan asli', 'Klik kalimat langsung memutar detik audio terkait', 'Mencari manual di garis waktu pemutar audio'],
  ['Privasi & pelatihan model', 'Tidak dibaca, dijual, atau dipakai melatih model kami', 'Tersebar di berbagai aplikasi catatan dan chat'],
  ['Format ekspor siap pakai', 'TXT, SRT, Word (.doc), dan arsip .salinin', 'Harus format ulang manual ke dokumen atau subtitle'],
  ['Kontrol retensi data', 'Hapus permanen 1 klik atau otomatis 30/90 hari', 'Tersimpan manual di banyak folder perangkat'],
  ['Struktur biaya', 'Pratinjau 3 menit gratis, lanjut mulai Rp10.000', 'Menyita jam kerja editing tanpa alat sinkronisasi'],
] as const;

export function ComparisonSection() {
  return (
    <section
      className="max-w-5xl mx-auto px-4 sm:px-6 py-16 sm:py-24 scroll-reveal"
      aria-labelledby="compare-title"
    >
      <div className="mb-8 space-y-2">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0F766E]">
          {t('PERBANDINGAN PRAKTIS')}
        </p>
        <h2 id="compare-title" className="salinin-display text-3xl text-[#0F1B2D]">
          {t('Kenapa beralih dari ketik manual?')}
        </h2>
      </div>

      <div
        className="rounded-3xl border border-[#D4D4D8] overflow-x-auto bg-white"
        style={{ boxShadow: '0 20px 50px -30px rgba(15, 27, 45, 0.22)' }}
      >
        <table className="w-full text-left border-collapse min-w-[580px]">
          <caption className="sr-only">
            {t('Perbandingan alur kerja dan privasi antara Salinin dan transkrip manual.')}
          </caption>
          <thead>
            <tr>
              <th
                scope="col"
                className="py-5 px-6 text-xs font-semibold uppercase tracking-wider border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#475569] w-[28%]"
              >
                {t('Kriteria')}
              </th>
              <th
                scope="col"
                className="py-5 px-6 w-[38%] border-b border-[#14B8A6]/30 bg-[#0F1B2D] text-white"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-base font-bold tracking-tight">{t('Salinin')}</span>
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#F59E0B] text-[#0F1B2D]">
                    {t('Lebih cepat & rapi')}
                  </span>
                </div>
              </th>
              <th
                scope="col"
                className="py-5 px-6 text-sm font-semibold border-b border-[#E4E4E7] bg-[#F4F4F5] text-[#475569] w-[34%]"
              >
                {t('Transkrip Manual')}
              </th>
            </tr>
          </thead>
          <tbody className="text-sm">
            {rows.map(([label, salinin, manual], idx) => {
              const isLast = idx === rows.length - 1;
              return (
                <tr key={label} className="salinin-cmp-row">
                  <th
                    scope="row"
                    className={`py-5 px-6 font-semibold text-[#0F172A] ${isLast ? '' : 'border-b border-[#E4E4E7]'}`}
                  >
                    {t(label)}
                  </th>
                  <td
                    className={`salinin-cmp-salinin py-5 px-6 bg-[#0F1B2D] text-white transition-colors ${
                      isLast ? '' : 'border-b border-white/10'
                    }`}
                    aria-label={`${t('Salinin')}: ${t(salinin)}`}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className="w-5 h-5 rounded-full shrink-0 mt-0.5 inline-flex items-center justify-center bg-[#14B8A6] text-[#0F1B2D]"
                        aria-hidden="true"
                      >
                        <Check className="size-3 stroke-[3]" />
                      </span>
                      <span className="font-medium leading-relaxed">{t(salinin)}</span>
                    </div>
                  </td>
                  <td
                    className={`salinin-cmp-manual py-5 px-6 bg-white text-[#475569] transition-colors ${
                      isLast ? '' : 'border-b border-[#E4E4E7]'
                    }`}
                    aria-label={`${t('Transkrip Manual')}: ${t(manual)}`}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className="w-5 h-5 rounded-full shrink-0 mt-0.5 inline-flex items-center justify-center bg-[#FEE2E2] text-[#991B1B]"
                        aria-hidden="true"
                      >
                        <Minus className="size-3 stroke-[3]" />
                      </span>
                      <span className="leading-relaxed">{t(manual)}</span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-5">
        <a
          href="#pricing"
          className="inline-flex items-center gap-1.5 min-h-[44px] text-sm font-semibold text-[#0F1B2D] hover:text-[#0F766E] transition-colors"
        >
          {t('Lihat rincian paket & harga')}
          <ArrowRight className="size-4" aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}
