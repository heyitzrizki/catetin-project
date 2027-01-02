import type { CloudTranscriptionProviderId } from '../lib/cloud-transcript.ts';

export type PlanTier = 'free' | 'coba' | 'plus' | 'pro';

export interface PreviewPolicy {
  maxPreviewsPerAccount: number;
  transcribeSeconds: number;
  readableSeconds: number;
  exportLocked: boolean;
  providerId: CloudTranscriptionProviderId;
  estimatedCostIdrPerPreview: number;
  maxConcurrentJobs: number;
  maxPreviewsPerIp24h: number;
  ipWindowHours: number;
  maxPreviewsPerDevice30d: number;
  deviceWindowDays: number;
}

export const PREVIEW_POLICY: PreviewPolicy = {
  maxPreviewsPerAccount: 1,
  transcribeSeconds: 180,
  readableSeconds: 60,
  exportLocked: true,
  providerId: 'assemblyai-universal-2',
  estimatedCostIdrPerPreview: 157,
  maxConcurrentJobs: 1,
  maxPreviewsPerIp24h: 3,
  ipWindowHours: 24,
  maxPreviewsPerDevice30d: 1,
  deviceWindowDays: 30,
};

export interface PlanPricingEntry {
  id: PlanTier;
  name: string;
  priceIdr: number;
  billingLabel: string;
  quotaLabel: string;
  includedMinutes: number;
  payAsYouGoRateIdrPerMinute?: number;
  diarizationIncluded: boolean;
  retentionSummary: string;
  availability: 'active' | 'not_yet_open';
  ctaLabel: string;
  description: string;
  highlights: string[];
}

export const PLAN_CATALOG: readonly PlanPricingEntry[] = [
  {
    id: 'free',
    name: 'Pratinjau Gratis',
    priceIdr: 0,
    billingLabel: '/ akun (1x coba)',
    quotaLabel: '3 menit pertama (menit 1 terbaca)',
    includedMinutes: 0,
    diarizationIncluded: true,
    retentionSummary: 'Diproses di server pemrosesan audio terenkripsi dengan retensi otomatis 30 hari dan dapat dihapus kapan saja.',
    availability: 'active',
    ctaLabel: 'Daftar gratis',
    description: 'Uji akurasi transkripsi cloud dan pemisahan pembicara pada 3 menit pertama dari satu rekamanmu sebelum top-up.',
    highlights: [
      '1x pratinjau cloud untuk 3 menit pertama per akun',
      'Label pemisahan pembicara langsung terlihat',
      'Menit pertama terbaca penuh; menit 2 dan 3 terbuka setelah top-up Coba',
      'Akses penuh editor naskah dan contoh interaktif di Studio setelah daftar gratis',
    ],
  },
  {
    id: 'coba',
    name: 'Coba Top-up',
    priceIdr: 10000,
    billingLabel: 'sekali top-up',
    quotaLabel: 'Sekitar 100 menit (Rp99/menit)',
    includedMinutes: 100,
    payAsYouGoRateIdrPerMinute: 99,
    diarizationIncluded: true,
    retentionSummary: 'Retensi audio cloud otomatis 30 hari, dapat dihapus permanen kapan saja.',
    availability: 'not_yet_open',
    ctaLabel: 'Pembayaran belum dibuka',
    description: 'Bayar sesuai pakai untuk membuka transkrip penuh dan ekspor dari pratinjau gratis tanpa langganan.',
    highlights: [
      'Tarif Rp99/menit, tanpa pengali tambahan untuk pemisahan pembicara',
      'Membuka teks menit 2 dan 3 serta fitur ekspor pratinjau',
      'Arah pembayaran QRIS dan e-wallet tanpa kartu kredit',
      'Audio otomatis kedaluwarsa 30 hari atau hapus permanen kapan saja',
    ],
  },
  {
    id: 'plus',
    name: 'Salinin Plus',
    priceIdr: 59000,
    billingLabel: '/ bulan',
    quotaLabel: '10 jam / bulan (600 menit)',
    includedMinutes: 600,
    diarizationIncluded: true,
    retentionSummary: 'Retensi audio cloud otomatis 30 hari dengan hapus permanen kapan saja.',
    availability: 'not_yet_open',
    ctaLabel: 'Plus belum dibuka',
    description: 'Untuk wawancara rutin, catatan kuliah, tugas skripsi, dan diskusi kelompok.',
    highlights: [
      '600 menit transkripsi cloud per bulan',
      'Pemisahan pembicara termasuk dalam kuota menit',
      'Antrean prioritas berbayar di atas antrean pratinjau',
      'Penyimpanan audio cloud privat 30 hari dengan kontrol hapus permanen',
    ],
  },
  {
    id: 'pro',
    name: 'Salinin Pro',
    priceIdr: 119000,
    billingLabel: '/ bulan',
    quotaLabel: '25 jam / bulan (1.500 menit)',
    includedMinutes: 1500,
    diarizationIncluded: true,
    retentionSummary: 'Retensi audio cloud 90 hari dengan masa tenggang 30 hari setelah paket berakhir.',
    availability: 'not_yet_open',
    ctaLabel: 'Pro belum dibuka',
    description: 'Untuk peneliti, jurnalis, dan tim kecil yang memproses banyak rekaman panjang.',
    highlights: [
      '1.500 menit transkripsi cloud per bulan',
      'Pemisahan pembicara termasuk tanpa pengali kuota',
      'Antrean prioritas berbayar dan dukungan berkas hingga 2 GiB / 4 jam',
      'Retensi audio cloud 90 hari plus masa tenggang 30 hari dan hapus permanen',
    ],
  },
] as const;

export const ACCEPTED_CLOUD_MIME_TYPES = [
  'audio/wav',
  'audio/mpeg',
  'audio/mp4',
  'audio/webm',
] as const;

export type AcceptedCloudMimeType = (typeof ACCEPTED_CLOUD_MIME_TYPES)[number];

export interface MediaCapPolicy {
  maxFileBytes: number;
  maxDurationSeconds: number;
}

export const PLAN_MEDIA_CAPS: Record<PlanTier | 'preview', MediaCapPolicy> = {
  preview: {
    maxFileBytes: 100 * 1024 * 1024, // 100 MiB upload limit; server transcribes first 180s only
    maxDurationSeconds: 4 * 3600,
  },
  free: {
    maxFileBytes: 40 * 1024 * 1024,
    maxDurationSeconds: 20 * 60,
  },
  coba: {
    maxFileBytes: 500 * 1024 * 1024,
    maxDurationSeconds: 2 * 3600,
  },
  plus: {
    maxFileBytes: 1024 * 1024 * 1024,
    maxDurationSeconds: 3 * 3600,
  },
  pro: {
    maxFileBytes: 2 * 1024 * 1024 * 1024,
    maxDurationSeconds: 4 * 3600,
  },
};

export const CLOUD_PRIVACY_POLICY = {
  defaultRetentionDays: 30,
  proRetentionDays: 90,
  paidGracePeriodDays: 30,
  noDataHarvesting: true,
  contentFreeLogsAndAnalytics: true,
  providerDeletionNote:
    'Permintaan hapus menghapus audio dan transkrip dari server Salinin secara permanen serta meminta pembersihan artefak pada server pemrosesan audio terenkripsi tempat berkas diproses.',
} as const;

export function getRetentionDaysForPlan(planTier: PlanTier): number {
  return planTier === 'pro'
    ? CLOUD_PRIVACY_POLICY.proRetentionDays
    : CLOUD_PRIVACY_POLICY.defaultRetentionDays;
}

export function getPlanConfig(tier: PlanTier): PlanPricingEntry {
  return PLAN_CATALOG.find(entry => entry.id === tier) ?? PLAN_CATALOG[0];
}
