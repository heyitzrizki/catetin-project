import type { CloudTranscript } from '@/lib/cloud-transcript';
import type { PlanTier } from '@/config/pricing-config';
import type { PaymentMethod } from '../../../worker/transcription/payment-boundary.ts';

export interface CloudRuntimeConfig {
  cloudEnabled: boolean;
  previewAvailable: boolean;
  r2UploadEnabled: boolean;
  turnstileSiteKey: string | null;
  paymentEnabled: boolean;
}

export interface CloudQuotaSummary {
  planTier: PlanTier;
  availableSeconds: number;
  reservedSeconds: number;
  remainingSpendableSeconds: number;
  lifetimeUsedSeconds: number;
  previewUsed: boolean;
  activePreviewJobs: number;
  activePaidJobs: number;
  isSuspended: boolean;
  retentionGraceUntil: number | null;
}

export interface CloudJobDto {
  id: string;
  workspaceId: string | null;
  recordingId: string | null;
  mode: 'preview' | 'paid';
  status: 'queued' | 'uploading' | 'transcribing' | 'ready' | 'failed' | 'expired' | 'deleted';
  provider: string | null;
  fallbackUsed: boolean;
  mimeType: string;
  sizeBytes: number;
  probedDurationSeconds: number;
  reservedSeconds: number;
  settledSeconds: number;
  previewUnlocked: boolean;
  errorCode: string | null;
  retentionExpiresAt: number | null;
  providerDeletedAt: number | null;
  providerDeletionNote: string | null;
  createdAt: number;
  completedAt: number | null;
  transcript: CloudTranscript | null;
}

export interface BillingOrderDto {
  id: string;
  orderId: string;
  planTier: Exclude<PlanTier, 'free'>;
  amountIdr: number;
  minutesGranted: number;
  paymentMethod: PaymentMethod;
  status: 'pending' | 'paid' | 'failed' | 'expired' | 'cancelled';
  snapToken: string | null;
  redirectUrl: string | null;
  paidAt: number | null;
  createdAt: number;
}

export interface PaidQuotaPreflight {
  sufficient: boolean;
  requiredMinutes: number | null;
  availableMinutes: number;
  shortfallMinutes: number;
  durationUncertain: boolean;
}

export function evaluatePaidQuotaPreflight(input: {
  durationSeconds: number | null | undefined;
  remainingSpendableSeconds: number;
}): PaidQuotaPreflight {
  const safeRemaining = Math.max(0, Math.floor(input.remainingSpendableSeconds || 0));
  const availableMinutes = Math.floor(safeRemaining / 60);
  if (
    typeof input.durationSeconds !== 'number' ||
    !Number.isFinite(input.durationSeconds) ||
    input.durationSeconds <= 0
  ) {
    return {
      sufficient: safeRemaining > 0,
      requiredMinutes: null,
      availableMinutes,
      shortfallMinutes: 0,
      durationUncertain: true,
    };
  }
  const requiredSeconds = Math.ceil(input.durationSeconds);
  const requiredMinutes = Math.ceil(requiredSeconds / 60);
  const sufficient = safeRemaining >= requiredSeconds;
  const shortfallMinutes = sufficient ? 0 : Math.ceil((requiredSeconds - safeRemaining) / 60);
  return {
    sufficient,
    requiredMinutes,
    availableMinutes,
    shortfallMinutes,
    durationUncertain: false,
  };
}

export interface BillingStatusResponse {
  enabled: boolean;
  clientKey: string | null;
  isProduction: boolean;
  methodsByTier: Record<Exclude<PlanTier, 'free'>, readonly PaymentMethod[]>;
}

export interface BillingCheckoutResponse {
  orderId: string;
  planTier: Exclude<PlanTier, 'free'>;
  amountIdr: number;
  minutesGranted: number;
  paymentMethod: PaymentMethod;
  snapToken: string | null;
  redirectUrl: string | null;
}

export type CloudApiResult<T> =
  | { status: 'success'; data: T }
  | { status: 'error'; code: string; message: string; httpStatus: number };

const DEFAULT_CONFIG: CloudRuntimeConfig = {
  cloudEnabled: false,
  previewAvailable: false,
  r2UploadEnabled: false,
  turnstileSiteKey: null,
  paymentEnabled: false,
};

const DEFAULT_BILLING_STATUS: BillingStatusResponse = {
  enabled: false,
  clientKey: null,
  isProduction: false,
  methodsByTier: {
    coba: ['qris', 'ewallet'],
    plus: ['qris', 'ewallet', 'virtual_account'],
    pro: ['qris', 'ewallet', 'virtual_account'],
  },
};

export async function fetchCloudConfig(fetchImpl: typeof fetch = fetch): Promise<CloudRuntimeConfig> {
  try {
    const res = await fetchImpl('/api/transcription/config', {
      method: 'GET',
      credentials: 'include',
    });
    if (!res.ok) return DEFAULT_CONFIG;
    const data = (await res.json()) as Partial<CloudRuntimeConfig>;
    return {
      cloudEnabled: Boolean(data.cloudEnabled),
      previewAvailable: Boolean(data.previewAvailable),
      r2UploadEnabled: Boolean(data.r2UploadEnabled),
      turnstileSiteKey: typeof data.turnstileSiteKey === 'string' && data.turnstileSiteKey.trim()
        ? data.turnstileSiteKey.trim()
        : null,
      paymentEnabled: Boolean(data.paymentEnabled),
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export async function fetchCloudQuota(
  fetchImpl: typeof fetch = fetch
): Promise<CloudApiResult<CloudQuotaSummary>> {
  try {
    const res = await fetchImpl('/api/transcription/quota', {
      method: 'GET',
      credentials: 'include',
    });
    if (!res.ok) {
      return {
        status: 'error',
        code: res.status === 401 ? 'unauthorized' : 'quota_fetch_failed',
        message: 'Gagal memuat kuota cloud.',
        httpStatus: res.status,
      };
    }
    const data = (await res.json()) as { quota?: CloudQuotaSummary };
    if (!data?.quota || typeof data.quota.remainingSpendableSeconds !== 'number') {
      return {
        status: 'error',
        code: 'invalid_quota_payload',
        message: 'Data kuota cloud belum tersedia.',
        httpStatus: res.status,
      };
    }
    return { status: 'success', data: data.quota };
  } catch {
    return {
      status: 'error',
      code: 'network_error',
      message: 'Tidak dapat terhubung ke layanan kuota cloud.',
      httpStatus: 0,
    };
  }
}

export async function listCloudJobs(
  fetchImpl: typeof fetch = fetch
): Promise<CloudApiResult<CloudJobDto[]>> {
  try {
    const res = await fetchImpl('/api/transcription/jobs', {
      method: 'GET',
      credentials: 'include',
    });
    if (!res.ok) {
      return {
        status: 'error',
        code: res.status === 401 ? 'unauthorized' : 'jobs_fetch_failed',
        message: 'Gagal memuat riwayat transkripsi cloud.',
        httpStatus: res.status,
      };
    }
    const data = (await res.json()) as { jobs?: CloudJobDto[] };
    if (!Array.isArray(data?.jobs)) {
      return {
        status: 'error',
        code: 'invalid_jobs_payload',
        message: 'Data riwayat transkripsi cloud belum tersedia.',
        httpStatus: res.status,
      };
    }
    return { status: 'success', data: data.jobs };
  } catch {
    return {
      status: 'error',
      code: 'network_error',
      message: 'Tidak dapat terhubung ke layanan transkripsi cloud.',
      httpStatus: 0,
    };
  }
}

export async function submitCloudTranscriptionJob(
  input:
    | {
        mode: 'preview' | 'paid';
        idempotencyKey: string;
        uploadSessionId: string;
        recordingId?: string | null;
        workspaceId?: string | null;
        language?: string;
        turnstileToken?: string | null;
        async?: boolean;
      }
    | {
        mode: 'preview' | 'paid';
        idempotencyKey: string;
        file: Blob;
        filename?: string;
        mimeType?: string;
        durationSeconds?: number;
        recordingId?: string | null;
        workspaceId?: string | null;
        language?: string;
        turnstileToken?: string | null;
      },
  fetchImpl: typeof fetch = fetch
): Promise<CloudApiResult<{ job: CloudJobDto; async: boolean }>> {
  try {
    let res: Response;
    if ('uploadSessionId' in input) {
      res = await fetchImpl('/api/transcription/jobs', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: input.mode,
          idempotencyKey: input.idempotencyKey,
          uploadSessionId: input.uploadSessionId,
          recordingId: input.recordingId ?? undefined,
          workspaceId: input.workspaceId ?? undefined,
          language: input.language ?? 'id',
          turnstileToken: input.turnstileToken ?? undefined,
          async: input.async ?? false,
        }),
      });
    } else {
      const form = new FormData();
      form.append('mode', input.mode);
      form.append('idempotencyKey', input.idempotencyKey);
      form.append('language', input.language ?? 'id');
      if (input.recordingId) form.append('recordingId', input.recordingId);
      if (input.workspaceId) form.append('workspaceId', input.workspaceId);
      if (input.mimeType) form.append('mimeType', input.mimeType);
      if (typeof input.durationSeconds === 'number' && input.durationSeconds > 0) {
        form.append('durationSeconds', String(input.durationSeconds));
      }
      if (input.turnstileToken) form.append('turnstileToken', input.turnstileToken);
      form.append('file', input.file, input.filename || 'recording.mp3');
      res = await fetchImpl('/api/transcription/jobs', {
        method: 'POST',
        credentials: 'include',
        body: form,
      });
    }

    const body = (await res.json().catch(() => ({}))) as {
      job?: CloudJobDto;
      async?: boolean;
      error?: string;
      message?: string;
    };
    if (!res.ok || !body.job) {
      return {
        status: 'error',
        code: body.error || 'transcription_submit_failed',
        message: body.message || 'Gagal memulai transkripsi cloud.',
        httpStatus: res.status,
      };
    }
    return {
      status: 'success',
      data: { job: body.job, async: res.status === 202 || Boolean(body.async) },
    };
  } catch {
    return {
      status: 'error',
      code: 'network_error',
      message: 'Koneksi terputus saat mengirim audio.',
      httpStatus: 0,
    };
  }
}

export async function getCloudTranscriptionJob(
  jobId: string,
  fetchImpl: typeof fetch = fetch
): Promise<CloudApiResult<CloudJobDto>> {
  try {
    const res = await fetchImpl(`/api/transcription/jobs/${encodeURIComponent(jobId)}`, {
      method: 'GET',
      credentials: 'include',
    });
    const body = (await res.json().catch(() => ({}))) as {
      job?: CloudJobDto;
      error?: string;
      message?: string;
    };
    if (!res.ok || !body.job) {
      return {
        status: 'error',
        code: body.error || 'job_poll_failed',
        message: body.message || 'Gagal memeriksa status transkripsi.',
        httpStatus: res.status,
      };
    }
    return { status: 'success', data: body.job };
  } catch {
    return {
      status: 'error',
      code: 'network_error',
      message: 'Koneksi terputus saat memeriksa status transkripsi.',
      httpStatus: 0,
    };
  }
}

export async function deleteCloudTranscriptionJob(
  jobId: string,
  fetchImpl: typeof fetch = fetch
): Promise<CloudApiResult<{ deleted: boolean }>> {
  try {
    const res = await fetchImpl(`/api/transcription/jobs/${encodeURIComponent(jobId)}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      return {
        status: 'error',
        code: body.error || 'delete_failed',
        message: body.message || 'Gagal menghapus transkripsi dari cloud.',
        httpStatus: res.status,
      };
    }
    return { status: 'success', data: { deleted: true } };
  } catch {
    return {
      status: 'error',
      code: 'network_error',
      message: 'Koneksi terputus saat menghapus transkripsi.',
      httpStatus: 0,
    };
  }
}

export async function fetchBillingStatus(
  fetchImpl: typeof fetch = fetch
): Promise<BillingStatusResponse> {
  try {
    const res = await fetchImpl('/api/billing/status', {
      method: 'GET',
      credentials: 'include',
    });
    if (!res.ok) return DEFAULT_BILLING_STATUS;
    const data = (await res.json()) as Partial<BillingStatusResponse>;
    return {
      enabled: Boolean(data.enabled),
      clientKey: typeof data.clientKey === 'string' && data.clientKey.trim()
        ? data.clientKey.trim()
        : null,
      isProduction: Boolean(data.isProduction),
      methodsByTier: data.methodsByTier ?? DEFAULT_BILLING_STATUS.methodsByTier,
    };
  } catch {
    return DEFAULT_BILLING_STATUS;
  }
}

export async function createBillingCheckout(
  input: {
    planTier: Exclude<PlanTier, 'free'>;
    paymentMethod: PaymentMethod;
    idempotencyKey: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<CloudApiResult<BillingCheckoutResponse>> {
  try {
    const res = await fetchImpl('/api/billing/checkout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const body = (await res.json().catch(() => ({}))) as Partial<BillingCheckoutResponse> & {
      error?: string;
      message?: string;
    };
    if (!res.ok || !body.orderId) {
      return {
        status: 'error',
        code: body.error || 'checkout_failed',
        message: body.message || 'Gagal memulai transaksi pembayaran.',
        httpStatus: res.status,
      };
    }
    return {
      status: 'success',
      data: {
        orderId: body.orderId,
        planTier: body.planTier ?? input.planTier,
        amountIdr: body.amountIdr ?? 0,
        minutesGranted: body.minutesGranted ?? 0,
        paymentMethod: body.paymentMethod ?? input.paymentMethod,
        snapToken: body.snapToken ?? null,
        redirectUrl: body.redirectUrl ?? null,
      },
    };
  } catch {
    return {
      status: 'error',
      code: 'network_error',
      message: 'Koneksi terputus saat menghubungi layanan pembayaran.',
      httpStatus: 0,
    };
  }
}

export async function fetchBillingOrderStatus(
  orderId: string,
  fetchImpl: typeof fetch = fetch
): Promise<CloudApiResult<{ order: BillingOrderDto; quota: CloudQuotaSummary }>> {
  try {
    const res = await fetchImpl(`/api/billing/orders/${encodeURIComponent(orderId)}`, {
      method: 'GET',
      credentials: 'include',
    });
    const body = (await res.json().catch(() => ({}))) as {
      order?: BillingOrderDto;
      quota?: CloudQuotaSummary;
      error?: string;
      message?: string;
    };
    if (!res.ok || !body.order || !body.quota) {
      return {
        status: 'error',
        code: body.error || 'order_fetch_failed',
        message: body.message || 'Status pembayaran belum dapat diverifikasi.',
        httpStatus: res.status,
      };
    }
    return { status: 'success', data: { order: body.order, quota: body.quota } };
  } catch {
    return {
      status: 'error',
      code: 'network_error',
      message: 'Koneksi terputus saat memverifikasi pembayaran.',
      httpStatus: 0,
    };
  }
}

export async function fetchBillingOrders(
  fetchImpl: typeof fetch = fetch
): Promise<CloudApiResult<BillingOrderDto[]>> {
  try {
    const res = await fetchImpl('/api/billing/orders', {
      method: 'GET',
      credentials: 'include',
    });
    const body = (await res.json().catch(() => ({}))) as {
      orders?: BillingOrderDto[];
      error?: string;
      message?: string;
    };
    if (!res.ok || !Array.isArray(body.orders)) {
      return {
        status: 'error',
        code: body.error || 'orders_fetch_failed',
        message: body.message || 'Gagal memuat riwayat pesanan.',
        httpStatus: res.status,
      };
    }
    return { status: 'success', data: body.orders };
  } catch {
    return {
      status: 'error',
      code: 'network_error',
      message: 'Koneksi terputus saat memuat riwayat pesanan.',
      httpStatus: 0,
    };
  }
}
