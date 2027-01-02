# Salinin

**Salinin rekamanmu jadi teks.**

Salinin (sebelumnya menggunakan nama repositori dan working brand historis **Catetin**, diganti pada 2 Januari 2027) adalah aplikasi transkripsi cloud privat dan pengeditan naskah percakapan. Draf transkrip, project, folder, tag, dan kutipan dapat diedit di Studio serta dicadangkan secara lokal menggunakan IndexedDB.

## Fitur Utama

- **Studio Transkrip & Kutipan:** Pengeditan segmen dengan pemutar audio sinkron, bagi/gabung segmen, cari & ganti, undo/redo, serta ruang kerja kutipan terstruktur.
- **Portabilitas & Keamanan Data:** Ekspor arsip `.salinin` dengan verifikasi integritas SHA-256, serta dukungan impor mundur untuk arsip lama `.catetin`.
- **Account Foundation:** Autentikasi akun Google opsional via Cloudflare Worker, Better Auth, dan Cloudflare D1. Mode guest tetap berfungsi penuh untuk mencoba Studio.
- **Jalur Cloud Privat (Dalam Persiapan Rilis):** Rencana transkripsi cloud dengan pemisahan pembicara otomatis masih di-gate nonaktif sampai penyelesaian perbaikan Phase 1.

## Panduan Operasional

- Ringkasan status dan urutan baca handoff: [`docs/handoff/README.md`](docs/handoff/README.md)
- Panduan konfigurasi Cloudflare D1, Worker secrets, dan Google OAuth: [`docs/account-foundation-operations.md`](docs/account-foundation-operations.md)
- Identitas visual & master SVG: [`docs/brand/salinin/README.md`](docs/brand/salinin/README.md)

## Pengembangan Lokal

```bash
# Pasang dependensi
npm install

# Terminal 1: Jalankan Worker lokal (port 8787)
npx wrangler dev --port 8787

# Terminal 2: Jalankan server pengembangan Vite (port 3000, proxy /api)
npm run dev

# Jalankan pengujian unit
npm test

# Verifikasi tipe dan quality gates
npm run lint
npm run audit:gates

# Buat berkas build produksi
npm run build
```
