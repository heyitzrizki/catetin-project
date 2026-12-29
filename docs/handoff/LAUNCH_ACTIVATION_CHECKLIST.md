# Checklist Aktivasi Peluncuran Catetin Cloud

Dokumen ini merangkum **hanya langkah eksternal** yang memerlukan akun, kredensial, atau persetujuan Rizki agar jalur transkripsi cloud dan pembayaran Catetin dapat aktif di produksi. Seluruh kode backend, migrasi lokal `0006`, R3B multipart upload, cron cleanup, billing Midtrans (default OFF), P0 (Commercial Readiness), P1 (Professional Studio), P2 (Evidence & Quote Workspace), HTTP security headers di Worker, pipeline GitHub Actions CI, audit kualitas otomatis (`npm run audit:gates`), code-splitting frontend, UI Studio/Account/Pricing, serta halaman Kebijakan Privasi & Syarat Ketentuan sudah selesai dibangun dan lulus pengujian lokal.

---

## 1. Uji Akurasi & Persetujuan Privasi Server Pemrosesan Audio

1. Siapkan sampel audio Bahasa Indonesia berdurasi pendek (campuran istilah teknis, beberapa pembicara, ada sedikit bising ruangan).
2. Bandingkan hasil transkripsi dan pemisahan pembicara antara dua jalur API berbayar dengan skrip siap pakai (kunci dibaca hanya dari environment lokal Anda):
   ```bash
   ELEVENLABS_API_KEY=... ASSEMBLYAI_API_KEY=... node scripts/eval-transcription-sample.mjs ./sample.wav
   ```
3. Aktifkan opsi **Zero Data Retention / Opt-out Training** pada dashboard akun API komersial yang dipilih sebelum trafik pengguna nyata masuk.
4. Simpan kunci API hanya melalui `wrangler secret put` (bukan di kode sumber):
   ```bash
   npx wrangler secret put ELEVENLABS_API_KEY
   npx wrangler secret put ASSEMBLYAI_API_KEY
   ```

## 2. Provisioning Cloudflare R2 Bucket & CORS

1. Buat bucket privat (tanpa akses publik) di Cloudflare R2, misalnya `workspace-audio-prod`.
2. Atur **Lifecycle Rule**: *Abort Incomplete Multipart Uploads* setelah **7 hari**.
3. Atur **CORS Policy** pada bucket agar browser dapat membaca header `ETag` saat upload multipart langsung:
   ```json
   [
     {
       "AllowedOrigins": ["https://catetin.com", "https://catetin-project.anwars-rizki.workers.dev"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["Content-Type"],
       "ExposeHeaders": ["ETag", "Content-Length", "Content-Range", "Accept-Ranges"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```
4. Buat token API R2 (S3-compatible Read/Write terbatas pada bucket tersebut), lalu simpan secret:
   ```bash
   npx wrangler secret put R2_ACCOUNT_ID
   npx wrangler secret put R2_BUCKET_NAME
   npx wrangler secret put R2_ACCESS_KEY_ID
   npx wrangler secret put R2_SECRET_ACCESS_KEY
   ```
5. Tambahkan 4 baris binding berikut ke `wrangler.jsonc` **setelah** bucket benar-benar dibuat:
   ```jsonc
   "r2_buckets": [
     { "binding": "AUDIO_BUCKET", "bucket_name": "workspace-audio-prod" }
   ]
   ```
6. Jalankan *interoperability spike* singkat dengan 1 berkas ~18 MiB (2 part x 8 MiB + 1 part x 2 MiB) untuk memastikan `ETag` dan `HEAD` size sesuai di jaringan Cloudflare nyata.

## 3. Cloudflare Turnstile (Anti-Bot Pratinjau Gratis)

1. Buat widget Turnstile (Managed) untuk domain `catetin.com` dan domain workers.dev.
2. Simpan `TURNSTILE_SITE_KEY` sebagai var publik dan `TURNSTILE_SECRET_KEY` sebagai secret:
   ```bash
   npx wrangler secret put TURNSTILE_SECRET_KEY
   ```
   (Tambahkan `"TURNSTILE_SITE_KEY": "..."` di `vars` pada `wrangler.jsonc`.)

## 4. Verifikasi Merchant & Webhook Midtrans

1. Selesaikan registrasi & verifikasi merchant Midtrans (QRIS, e-wallet seperti GoPay/ShopeePay/DANA, serta Virtual Account untuk Plus/Pro).
2. Pastikan metode Virtual Account **tetap nonaktif** pada paket Coba Rp10.000 (sudah dikunci otomatis di backend dan frontend).
3. Uji terlebih dahulu di mode **Sandbox** (`MIDTRANS_IS_PRODUCTION=false`):
   - Atur **Payment Notification URL** di dashboard Midtrans ke:
     `https://<domain-produksi>/api/billing/midtrans/webhook`
   - Simpan kunci:
     ```bash
     npx wrangler secret put MIDTRANS_SERVER_KEY
     npx wrangler secret put MIDTRANS_CLIENT_KEY
     ```
4. Setelah transaksi uji Sandbox sukses memicu webhook, menambah menit kuota, dan membuka kunci pratinjau, baru beralih ke Production (`MIDTRANS_IS_PRODUCTION=true` dan `PAYMENT_ENABLED=true`).

## 5. Terapkan Migrasi D1 Jarak Jauh & Deploy Worker

> Lakukan hanya setelah backup D1 dan persetujuan eksplisit.

1. Terapkan migrasi `0005` dan `0006` ke database D1 remote `catetin-account`:
   ```bash
   npx wrangler d1 migrations apply catetin-account --remote
   ```
2. Verifikasi `APP_ORIGIN` di `wrangler.jsonc` sudah menunjuk ke domain final (`https://catetin.com` bila custom domain sudah terhubung).
3. Aktifkan feature flag cloud di `wrangler.jsonc` (`vars`):
   - `"CLOUD_TRANSCRIPTION_ENABLED": "true"` (saat API audio & R2 sudah siap)
   - `"PAYMENT_ENABLED": "true"` (saat Midtrans sudah diverifikasi)
4. Build dan deploy:
   ```bash
   npm run build
   npx wrangler deploy
   ```
5. Pastikan Cron Trigger `0 */6 * * *` aktif di tab *Triggers* Worker Cloudflare untuk pembersihan retensi otomatis, pembatalan sesi upload basi >24 jam, dan sweep outbox R2.

## 6. Custom Domain & Pemeriksaan Akhir Produksi

1. Hubungkan `catetin.com` ke Cloudflare Worker dan perbarui Google OAuth **Authorized JavaScript origins** & **Authorized redirect URIs**.
2. Jalankan skrip pemeriksaan asap otomatis:
   ```bash
   node scripts/smoke-check.mjs https://catetin.com
   ```
   Skrip ini memverifikasi `GET /api/health`, `GET /api/transcription/config`, `GET /api/billing/status`, halaman utama `/`, seluruh HTTP security headers, `Cache-Control: no-store` pada API, dan ketiadaan kebocoran nama secret.
3. Lanjutkan pemeriksaan manual:
   - Uji 1x pratinjau 3 menit, pastikan menit 2 dan 3 terkunci, lalu uji 1x hapus permanen dari Cloud.
   - Uji buka `#privacy`, `#terms`, `#pricing`, `#studio`, dan `#studio/quotes` di mode ID dan EN.
