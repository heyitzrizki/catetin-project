import { ArrowRight } from 'lucide-react';
import { t } from '@/lib/i18n';

const rows = [
  ['Berkas & isi percakapan', 'Diproses di server pemrosesan audio terenkripsi; tidak dibaca tim, tidak dijual, dan tidak dipakai melatih AI Catetin', 'Banyak layanan mewajibkan opt-out manual agar audio tidak dipakai untuk peningkatan model'],
  ['Log & analitik', 'Bebas isi percakapan: teks transkrip, judul, nama berkas, dan pembicara tidak dicatat ke log atau analitik', 'Kerap menyimpan metadata berkas atau log telemetri secara luas'],
  ['Pemisahan pembicara', 'Sudah termasuk dalam kuota menit tanpa pengali 1,5x atau biaya tambahan', 'Sering dihitung terpisah atau menambah pengali biaya per menit'],
  ['Retensi & hapus data', 'Otomatis kedaluwarsa 30 hari (90 hari untuk Pro) dengan tombol hapus permanen kapan saja', 'Masa simpan sering tidak jelas atau menunggu permintaan dukungan manual'],
  ['Struktur biaya', 'Transparan mulai Coba Rp10.000 (Rp99/menit), Plus Rp59.000/10 jam, Pro Rp119.000/25 jam', 'Umumnya menuntut langganan bulanan sejak awal atau kartu kredit internasional'],
  ['Kepemilikan hasil', 'Ekspor penuh ke TXT, SRT bertimestamp, Word (.doc), dan arsip cadangan .catetin', 'Sebagian layanan membatasi format ekspor pada paket tertentu'],
] as const;

export function ComparisonSection() {
  return <section className="lp-compare comparison-section page-container scroll-reveal" aria-labelledby="compare-title">
    <div className="lp-section-head">
      <div><p className="eyebrow">{t('KENAPA CATETIN CLOUD')}</p><h2 id="compare-title">{t('Cepat di cloud,')}<br/>{t('tetap menjaga privasimu.')}</h2></div>
      <p>{t('Lihat perbedaan nyata antara standar penanganan data di Catetin Cloud dengan layanan transkripsi cloud pada umumnya.')}</p>
    </div>
    <div className="comparison-surface">
      <table className="comparison-matrix">
        <caption>{t('Perbandingan standar privasi dan fitur Catetin Cloud dengan layanan transkripsi cloud pada umumnya.')}</caption>
        <thead><tr>
          <th scope="col" className="comparison-criterion">{t('Kriteria')}</th>
          <th scope="col" className="comparison-local">
            <span>{t('PRIVASI TERKENDALI')}</span>
            <strong>{t('Catetin Cloud')}</strong>
            <small>{t('Pratinjau 3 menit · Mulai Rp10.000')}</small>
            <figure className="comparison-scene comparison-image" aria-hidden="true">
              <img src="/illustrations/comparison-local.jpg" alt="" width="960" height="540" loading="lazy" decoding="async"/>
            </figure>
          </th>
          <th scope="col" className="comparison-cloud">
            <span>{t('STANDAR UMUM')}</span>
            <strong>{t('Layanan Cloud Umum')}</strong>
            <small>{t('Kebijakan berbeda tiap layanan')}</small>
            <figure className="comparison-scene comparison-image" aria-hidden="true">
              <img src="/illustrations/comparison-cloud.jpg" alt="" width="960" height="540" loading="lazy" decoding="async"/>
            </figure>
          </th>
        </tr></thead>
        <tbody>{rows.map(([label, catetin, general]) => <tr key={label}>
          <th scope="row" className="comparison-criterion">{t(label)}</th>
          <td className="comparison-local" data-column={t('Catetin Cloud')} aria-label={`${t('Catetin Cloud')}: ${t(catetin)}`}>{t(catetin)}</td>
          <td className="comparison-cloud" data-column={t('Layanan Cloud Umum')} aria-label={`${t('Layanan Cloud Umum')}: ${t(general)}`}>{t(general)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p className="lp-fine">{t('Catatan: Ringkasan kolom kanan menggambarkan pola umum industri transkripsi dan dapat berbeda di setiap layanan. Jalur transkripsi cloud Catetin sedang disiapkan untuk dibuka secara bertahap.')}</p>
    <div className="mt-4">
      <a href="#pricing" className="inline-flex items-center gap-1.5 min-h-[44px] text-sm font-semibold text-[#172f49] hover:underline">
        {t('Lihat rincian paket & arah harga')}
        <ArrowRight className="size-4" aria-hidden="true" />
      </a>
    </div>
  </section>;
}
