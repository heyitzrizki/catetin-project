import { ArrowRight } from 'lucide-react';
import { t } from '@/lib/i18n';

const rows = [
  ['Berkas audio', 'Dibuka dan diproses di browser perangkatmu', 'Dikirim ke ElevenLabs atau AssemblyAI atas pilihanmu'],
  ['Transkripsi & pembicara', 'Whisper di perangkat (tanpa pemisahan pembicara otomatis)', 'Pemisahan pembicara otomatis termasuk tanpa pengali kuota'],
  ['Durasi & ukuran berkas', 'Mengikuti batas perangkat dan format lokal', 'Mendukung rekaman panjang hingga 2 sampai 4 jam sesuai paket'],
  ['Penyimpanan & retensi', 'Disimpan di penyimpanan browser perangkatmu', 'Retensi cloud 30 hari (90 hari untuk Pro), dapat dihapus kapan saja'],
  ['Akun & biaya', 'Gratis selamanya tanpa wajib akun', 'Pratinjau 3 menit, Coba Rp10.000, Plus Rp59.000, Pro Rp119.000'],
  ['Koneksi internet', 'Hanya untuk membuka aplikasi dan unduhan awal model', 'Diperlukan untuk mengunggah audio dan menerima hasil transkrip'],
] as const;

export function ComparisonSection() {
  return <section className="lp-compare comparison-section page-container scroll-reveal" aria-labelledby="compare-title">
    <div className="lp-section-head">
      <div><p className="eyebrow">{t('LOKAL ATAU CLOUD')}</p><h2 id="compare-title">{t('Pilih tempat rekamanmu')}<br/>{t('diproses.')}</h2></div>
      <p>{t('Bandingkan mode lokal gratis yang aktif sekarang dengan mode cloud Catetin yang sedang disiapkan.')}</p>
    </div>
    <div className="comparison-surface">
      <table className="comparison-matrix">
        <caption>{t('Perbandingan Catetin Mode Lokal dan Catetin Mode Cloud.')}</caption>
        <thead><tr>
          <th scope="col" className="comparison-criterion">{t('Kriteria')}</th>
          <th scope="col" className="comparison-local">
            <span>{t('DI PERANGKATMU')}</span>
            <strong>{t('Catetin Lokal')}</strong>
            <small>{t('Aktif sekarang · Gratis')}</small>
            <figure className="comparison-scene comparison-image" aria-hidden="true">
              <img src="/illustrations/comparison-local.jpg" alt="" width="960" height="540" loading="lazy" decoding="async"/>
            </figure>
          </th>
          <th scope="col" className="comparison-cloud">
            <span>{t('DI SERVER CLOUD')}</span>
            <strong>{t('Catetin Cloud')}</strong>
            <small>{t('Segera hadir · Mulai Rp10.000')}</small>
            <figure className="comparison-scene comparison-image" aria-hidden="true">
              <img src="/illustrations/comparison-cloud.jpg" alt="" width="960" height="540" loading="lazy" decoding="async"/>
            </figure>
          </th>
        </tr></thead>
        <tbody>{rows.map(([label, local, cloud]) => <tr key={label}>
          <th scope="row" className="comparison-criterion">{t(label)}</th>
          <td className="comparison-local" data-column={t('Catetin Lokal')} aria-label={`${t('Catetin Lokal')}: ${t(local)}`}>{t(local)}</td>
          <td className="comparison-cloud" data-column={t('Catetin Cloud')} aria-label={`${t('Catetin Cloud')}: ${t(cloud)}`}>{t(cloud)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p className="lp-fine">{t('Mode lokal di perangkat aktif sekarang tanpa akun. Untuk mode cloud yang sedang disiapkan, audio diproses melalui ElevenLabs dan/atau AssemblyAI dengan retensi bawaan 30 hari (90 hari untuk Pro) dan kontrol hapus pengguna.')}</p>
    <div className="mt-4">
      <a href="#pricing" className="inline-flex items-center gap-1.5 min-h-[44px] text-sm font-semibold text-[#172f49] hover:underline">
        {t('Lihat rincian paket & arah harga')}
        <ArrowRight className="size-4" aria-hidden="true" />
      </a>
    </div>
  </section>;
}
