import { ArrowLeft, ShieldCheck, FileText, Trash2, Lock } from 'lucide-react';
import { t } from '@/lib/i18n';
import { CLOUD_PRIVACY_POLICY } from '@/config/pricing-config';

export interface LegalPageProps {
  onBack: () => void;
  onOpenPricing?: () => void;
}

export function PrivacyPolicyPage({ onBack, onOpenPricing }: LegalPageProps) {
  return (
    <div className="legal-page min-h-screen bg-[#fcfbf7] text-stone-900">
      <main
        id="main-content"
        tabIndex={-1}
        className="page-container py-10 sm:py-14 px-4 sm:px-6 max-w-3xl mx-auto"
      >
        <div className="mb-8">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 min-h-[44px] text-sm font-medium text-stone-700 hover:text-stone-900 transition-colors"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>{t('Kembali')}</span>
          </button>
        </div>

        <header className="mb-10 border-b border-stone-200 pb-6">
          <p className="text-xs font-semibold uppercase tracking-widest text-stone-600 mb-2">
            {t('PRIVASI & PERLINDUNGAN DATA')}
          </p>
          <h1 className="text-3xl sm:text-4xl font-serif text-stone-900 tracking-tight mb-3">
            {t('Kebijakan Privasi Salinin')}
          </h1>
          <p className="text-sm text-stone-600">
            {t('Diperbarui: 28 Desember 2026. Mengacu pada prinsip transparansi dan Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi (UU PDP) di Indonesia.')}
          </p>
        </header>

        <div className="space-y-8 text-sm text-stone-700 leading-relaxed">
          <section className="rounded-2xl border border-stone-200 bg-white p-6 space-y-3">
            <h2 className="text-lg font-serif text-stone-900 flex items-center gap-2">
              <ShieldCheck className="size-5 text-emerald-700 shrink-0" aria-hidden="true" />
              <span>{t('1. Jaminan Privasi Salinin')}</span>
            </h2>
            <p>
              {t('Salinin dirancang agar rekaman suara dan transkrip Anda tetap menjadi milik Anda. Kami tidak membaca, menjual, membagikan untuk iklan, atau melatih model AI Salinin dari rekaman maupun naskah Anda.')}
            </p>
            <p>
              {t('Audio dikirim melalui koneksi terenkripsi dan diproses secara otomatis di server pemrosesan audio terenkripsi khusus untuk menghasilkan transkrip beserta pemisahan pembicara.')}
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-serif text-stone-900">
              {t('2. Data yang Kami Kumpulkan dan Tujuannya')}
            </h2>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                {t('Data akun (nama, alamat email, foto profil dari Google Sign-In) untuk autentikasi, manajemen sesi aktif, dan penautan kuota paket.')}
              </li>
              <li>
                {t('Data audio dan hasil transkrip cloud yang Anda unggah secara sadar untuk diproses menjadi naskah terpisah per pembicara dan dapat Anda ekspor.')}
              </li>
              <li>
                {t('Metadata teknis minimal (format berkas, ukuran byte, durasi, hash pencegahan duplikasi, status transaksi pembayaran, dan jumlah menit kuota).')}
              </li>
              <li>
                {t('Perlindungan penyalahgunaan pratinjau gratis menggunakan nilai hash satu arah (bukan alamat IP mentah) dan kuki perangkat bertanda tangan kriptografis.')}
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-serif text-stone-900 flex items-center gap-2">
              <Lock className="size-5 text-[#172f49] shrink-0" aria-hidden="true" />
              <span>{t('3. Log & Analitik Tanpa Isi Konten')}</span>
            </h2>
            <p>
              {t('Log server dan analitik Salinin tidak mencatat teks transkrip, judul rekaman, nama berkas, nama pembicara, maupun kata kunci pencarian Anda. Kami hanya mencatat peristiwa operasional seperti pratinjau dimulai, selesai, gagal, ekspor dilakukan, atau pembayaran berhasil.')}
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-serif text-stone-900">
              {t('4. Retensi Data & Pembersihan Otomatis')}
            </h2>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                {t('Retensi audio dan transkrip cloud bawaan adalah {days} hari untuk Pratinjau, Coba Top-up, dan Plus.', {
                  days: CLOUD_PRIVACY_POLICY.defaultRetentionDays,
                })}
              </li>
              <li>
                {t('Retensi audio dan transkrip cloud untuk paket Pro adalah {proDays} hari.', {
                  proDays: CLOUD_PRIVACY_POLICY.proRetentionDays,
                })}
              </li>
              <li>
                {t('Setelah paket berbayar berakhir, Anda memperoleh masa tenggang {grace} hari sebelum berkas kedaluwarsa dibersihkan secara otomatis.', {
                  grace: CLOUD_PRIVACY_POLICY.paidGracePeriodDays,
                })}
              </li>
              <li>
                {t('Sesi unggahan yang tidak diselesaikan dibatalkan otomatis dalam 24 jam dan objek yatim dibersihkan melalui antrean pembersihan terjadwal.')}
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-serif text-stone-900 flex items-center gap-2">
              <Trash2 className="size-5 text-rose-700 shrink-0" aria-hidden="true" />
              <span>{t('5. Hak Anda atas Data (UU PDP)')}</span>
            </h2>
            <p>
              {t('Sesuai hak subjek data pribadi pada UU PDP, Anda dapat mengakses, memperbarui, mengekspor, serta meminta penghapusan data pribadi Anda kapan saja.')}
            </p>
            <p>
              {t(CLOUD_PRIVACY_POLICY.providerDeletionNote)}
            </p>
            <p>
              {t('Penghapusan akun melalui Pusat Akun akan menghapus profil akun, seluruh sesi aktif, riwayat hitungan, serta data transkripsi cloud Anda secara permanen. Draf sementara yang tersimpan di peramban perangkat Anda tetap terpisah di perangkat Anda.')}
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-serif text-stone-900">
              {t('6. Keamanan Teknis & Kejujuran Cakupan')}
            </h2>
            <p>
              {t('Seluruh lalu lintas menggunakan HTTPS terenkripsi, penyimpanan objek bersifat privat dengan kunci acak tanpa nama berkas atau identitas pribadi, dan setiap permintaan hapus serta pembayaran diverifikasi menggunakan tanda tangan kriptografis.')}
            </p>
            <p className="text-xs text-stone-600">
              {t('Catatan jujur: Salinin tidak mengklaim sertifikasi keamanan pihak ketiga yang belum kami peroleh secara resmi. Apabila di kemudian hari kebijakan ini berubah, tanggal pembaruan di atas akan disesuaikan.')}
            </p>
          </section>

          <section className="border-t border-stone-200 pt-6 flex flex-wrap items-center justify-between gap-4">
            <a
              href="#terms"
              className="text-sm font-medium text-[#172f49] hover:underline min-h-[44px] inline-flex items-center"
            >
              {t('Baca Syarat & Ketentuan')}
            </a>
            {onOpenPricing && (
              <button
                type="button"
                onClick={onOpenPricing}
                className="text-sm font-medium text-[#172f49] hover:underline min-h-[44px] inline-flex items-center"
              >
                {t('Lihat paket & harga')}
              </button>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}

export function TermsOfServicePage({ onBack, onOpenPricing }: LegalPageProps) {
  return (
    <div className="legal-page min-h-screen bg-[#fcfbf7] text-stone-900">
      <main
        id="main-content"
        tabIndex={-1}
        className="page-container py-10 sm:py-14 px-4 sm:px-6 max-w-3xl mx-auto"
      >
        <div className="mb-8">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 min-h-[44px] text-sm font-medium text-stone-700 hover:text-stone-900 transition-colors"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>{t('Kembali')}</span>
          </button>
        </div>

        <header className="mb-10 border-b border-stone-200 pb-6">
          <p className="text-xs font-semibold uppercase tracking-widest text-stone-600 mb-2">
            {t('KETENTUAN LAYANAN')}
          </p>
          <h1 className="text-3xl sm:text-4xl font-serif text-stone-900 tracking-tight mb-3">
            {t('Syarat & Ketentuan Salinin')}
          </h1>
          <p className="text-sm text-stone-600">
            {t('Diperbarui: 28 Desember 2026. Berlaku bagi seluruh pengguna situs dan Studio Salinin.')}
          </p>
        </header>

        <div className="space-y-8 text-sm text-stone-700 leading-relaxed">
          <section className="rounded-2xl border border-stone-200 bg-white p-6 space-y-3">
            <h2 className="text-lg font-serif text-stone-900 flex items-center gap-2">
              <FileText className="size-5 text-[#172f49] shrink-0" aria-hidden="true" />
              <span>{t('1. Ruang Lingkup Layanan')}</span>
            </h2>
            <p>
              {t('Salinin menyediakan editor naskah percakapan di peramban serta layanan transkripsi cloud privat dengan pemisahan pembicara otomatis saat jalur cloud diaktifkan.')}
            </p>
            <p>
              {t('Seluruh paket berbayar memiliki kuota menit terukur tanpa klaim kuota tak terbatas. Pemisahan pembicara sudah termasuk dalam seluruh hitungan menit.')}
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-serif text-stone-900">
              {t('2. Pratinjau Gratis & Batas Penggunaan Wajar')}
            </h2>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                {t('Pratinjau Gratis berlaku 1x per akun untuk 3 menit pertama dari satu rekaman (menit pertama terbaca penuh; menit kedua dan ketiga serta ekspor terbuka setelah top-up Coba).')}
              </li>
              <li>
                {t('Untuk menjaga keberlanjutan layanan, pratinjau gratis dibatasi per perangkat dan per jaringan serta tidak tersedia untuk alamat email sementara.')}
              </li>
              <li>
                {t('Tidak ada paket cloud gratis permanen. Pemrosesan berdurasi penuh memerlukan kuota Coba Top-up, Plus, atau Pro.')}
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-serif text-stone-900">
              {t('3. Pembayaran, Kuota & Pengembalian Kredit Otomatis')}
            </h2>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                {t('Paket Coba Top-up (Rp10.000) menggunakan pembayaran QRIS atau e-wallet tanpa kartu kredit. Paket Plus (Rp59.000/bulan, 10 jam) dan Pro (Rp119.000/bulan, 25 jam) mendukung QRIS, e-wallet, dan transfer Virtual Account saat pembayaran dibuka.')}
              </li>
              <li>
                {t('Kredit dihitung berdasarkan durasi audio yang berhasil diproses. Apabila tugas transkripsi gagal karena kesalahan sistem atau server pemrosesan, kuota yang dicadangkan akan dikembalikan otomatis ke saldo akun Anda.')}
              </li>
              <li>
                {t('Hasil transkripsi otomatis dapat dipengaruhi kualitas audio, kebisingan latar, atau aksen. Anda bertanggung jawab meninjau naskah sebelum dipublikasikan atau dijadikan dokumen resmi.')}
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-serif text-stone-900">
              {t('4. Konten Pengguna & Penggunaan yang Dilarang')}
            </h2>
            <p>
              {t('Anda menyatakan memiliki izin atau dasar hukum atas setiap rekaman suara yang diunggah ke Salinin. Dilarang menggunakan layanan untuk melanggar hukum, merekam tanpa izin di wilayah yang melarangnya, atau mencoba melewati pembatasan kuota dan keamanan sistem.')}
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-serif text-stone-900">
              {t('5. Penghapusan & Ketersediaan Layanan')}
            </h2>
            <p>
              {t('Anda dapat menghapus transkripsi cloud maupun seluruh akun cloud kapan saja melalui Studio atau Pusat Akun. Kami dapat menangguhkan sementara jalur pratinjau gratis apabila terjadi penyalahgunaan ekstrem atau lonjakan biaya tidak wajar, tanpa memengaruhi kuota berbayar yang sudah Anda miliki.')}
            </p>
          </section>

          <section className="border-t border-stone-200 pt-6 flex flex-wrap items-center justify-between gap-4">
            <a
              href="#privacy"
              className="text-sm font-medium text-[#172f49] hover:underline min-h-[44px] inline-flex items-center"
            >
              {t('Baca Kebijakan Privasi')}
            </a>
            {onOpenPricing && (
              <button
                type="button"
                onClick={onOpenPricing}
                className="text-sm font-medium text-[#172f49] hover:underline min-h-[44px] inline-flex items-center"
              >
                {t('Lihat paket & harga')}
              </button>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
