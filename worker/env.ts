export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = unknown>(): Promise<{ results: T[]; meta: Record<string, unknown> }>;
  run<T = unknown>(): Promise<{ results?: T[]; meta: Record<string, unknown>; success?: boolean }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<{ results: T[]; meta: Record<string, unknown> }[]>;
  exec(query: string): Promise<unknown>;
}

export interface Fetcher {
  fetch(request: Request | string, init?: RequestInit): Promise<Response>;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export interface R2UploadedPart {
  partNumber: number;
  etag: string;
}

export interface R2MultipartUpload {
  key: string;
  uploadId: string;
  complete(uploadedParts: R2UploadedPart[]): Promise<unknown>;
  abort(): Promise<void>;
}

export interface R2ObjectHead {
  key: string;
  size: number;
  etag?: string;
}

export interface R2ObjectBodyLike {
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface R2BucketLike {
  createMultipartUpload(
    key: string,
    options?: { httpMetadata?: { contentType?: string } }
  ): Promise<R2MultipartUpload>;
  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUpload;
  head(key: string): Promise<R2ObjectHead | null>;
  get?(key: string): Promise<R2ObjectBodyLike | null>;
  delete(keys: string | string[]): Promise<void>;
}

export interface ScheduledController {
  scheduledTime: number;
  cron: string;
  noRetry?: () => void;
}

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  AUDIO_BUCKET?: R2BucketLike;
  BETTER_AUTH_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  APP_ORIGIN?: string;
  ELEVENLABS_API_KEY?: string;
  ASSEMBLYAI_API_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  CLOUD_TRANSCRIPTION_ENABLED?: string;
  PREVIEW_KILL_SWITCH?: string;
  PREVIEW_DAILY_BUDGET_IDR?: string;
  PAID_DAILY_SPEND_CAP_USD?: string;
  R2_ACCOUNT_ID?: string;
  R2_BUCKET_NAME?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  PAYMENT_ENABLED?: string;
  MIDTRANS_SERVER_KEY?: string;
  MIDTRANS_CLIENT_KEY?: string;
  MIDTRANS_IS_PRODUCTION?: string;
}
