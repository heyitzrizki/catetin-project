import { PREVIEW_POLICY } from '../../src/config/pricing-config.ts';

export class AbuseControlError extends Error {
  readonly code:
    | 'DISPOSABLE_EMAIL_BLOCKED'
    | 'TURNSTILE_REQUIRED'
    | 'TURNSTILE_FAILED'
    | 'RATE_LIMITED'
    | 'URL_IMPORT_NOT_ALLOWED'
    | 'ACCOUNT_SUSPENDED';
  readonly httpStatus: number;

  constructor(code: AbuseControlError['code'], message: string, httpStatus: number) {
    super(message);
    this.name = 'AbuseControlError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com',
  '10minutemail.com',
  'guerrillamail.com',
  'guerrillamail.net',
  'tempmail.com',
  'temp-mail.org',
  'yopmail.com',
  'throwawaymail.com',
  'getnada.com',
  'trashmail.com',
  'sharklasers.com',
  'dispostable.com',
  'fakeinbox.com',
  'maildrop.cc',
  'mohmal.com',
  'mintemail.com',
]);

export function isDisposableEmail(email: string | null | undefined): boolean {
  if (!email || typeof email !== 'string') return false;
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.lastIndexOf('@');
  if (atIndex === -1 || atIndex === trimmed.length - 1) return false;
  const domain = trimmed.slice(atIndex + 1);
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) return true;
  // Subdomain of a disposable domain should also be blocked.
  for (const blocked of DISPOSABLE_EMAIL_DOMAINS) {
    if (domain.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

export function assertNoUrlImport(payload: Record<string, unknown>): void {
  const forbiddenKeys = ['audioUrl', 'sourceUrl', 'url', 'remoteUrl', 'importUrl'];
  for (const key of forbiddenKeys) {
    if (key in payload && payload[key] !== undefined && payload[key] !== null && payload[key] !== '') {
      throw new AbuseControlError(
        'URL_IMPORT_NOT_ALLOWED',
        'Impor audio dari URL tidak diizinkan.',
        400
      );
    }
  }
}

export interface TurnstileVerificationResult {
  success: boolean;
}

export interface TurnstileVerifier {
  verify(token: string, remoteIp?: string | null): Promise<TurnstileVerificationResult>;
}

export function createHttpTurnstileVerifier(
  secretKey: string,
  fetchImpl: typeof fetch = fetch
): TurnstileVerifier {
  return {
    async verify(token: string, remoteIp?: string | null): Promise<TurnstileVerificationResult> {
      if (!secretKey || !token || !token.trim()) {
        return { success: false };
      }
      try {
        const body = new URLSearchParams();
        body.set('secret', secretKey);
        body.set('response', token.trim());
        if (remoteIp && remoteIp.trim()) {
          body.set('remoteip', remoteIp.trim());
        }
        const res = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        });
        if (!res.ok) return { success: false };
        const json = (await res.json()) as { success?: unknown };
        return { success: json.success === true };
      } catch {
        // Fail closed on verification errors.
        return { success: false };
      }
    },
  };
}

export async function enforceTurnstileCheck(params: {
  token: string | null | undefined;
  verifier?: TurnstileVerifier;
  required: boolean;
  remoteIp?: string | null;
}): Promise<void> {
  if (!params.required) return;
  if (!params.token || !params.token.trim()) {
    throw new AbuseControlError('TURNSTILE_REQUIRED', 'Verifikasi keamanan diperlukan.', 403);
  }
  if (!params.verifier) {
    throw new AbuseControlError('TURNSTILE_FAILED', 'Verifikasi keamanan tidak tersedia.', 403);
  }
  const result = await params.verifier.verify(params.token, params.remoteIp);
  if (!result.success) {
    throw new AbuseControlError('TURNSTILE_FAILED', 'Verifikasi keamanan gagal.', 403);
  }
}

export interface VelocityCheckResult {
  allowed: boolean;
  scope?: 'user' | 'device' | 'ip';
}

export interface VelocityLimiter {
  checkAndConsume(input: {
    userId: string;
    deviceId?: string | null;
    ipKey?: string | null;
    mode: 'preview' | 'paid';
    nowMs?: number;
  }): VelocityCheckResult;
}

export interface VelocityLimitsConfig {
  windowMs: number;
  maxPerUserPreview: number;
  maxPerUserPaid: number;
  maxPerDevice: number;
  /** Intentionally higher than per-user/device to avoid false positives on shared NAT networks. */
  maxPerIpSharedNat: number;
}

export const DEFAULT_VELOCITY_LIMITS: VelocityLimitsConfig = {
  windowMs: 60 * 60 * 1000, // 1 hour
  maxPerUserPreview: 3,
  maxPerUserPaid: 30,
  maxPerDevice: 5,
  maxPerIpSharedNat: 25,
};

export class MemoryVelocityLimiter implements VelocityLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly config: VelocityLimitsConfig;

  constructor(config: Partial<VelocityLimitsConfig> = {}) {
    this.config = { ...DEFAULT_VELOCITY_LIMITS, ...config };
  }

  private prune(key: string, nowMs: number): number[] {
    const cutoff = nowMs - this.config.windowMs;
    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter(ts => ts > cutoff);
    this.buckets.set(key, active);
    return active;
  }

  checkAndConsume(input: {
    userId: string;
    deviceId?: string | null;
    ipKey?: string | null;
    mode: 'preview' | 'paid';
    nowMs?: number;
  }): VelocityCheckResult {
    const nowMs = input.nowMs ?? Date.now();
    const userLimit =
      input.mode === 'preview' ? this.config.maxPerUserPreview : this.config.maxPerUserPaid;

    const checks: Array<{ scope: 'user' | 'device' | 'ip'; key: string; limit: number }> = [
      { scope: 'user', key: `u:${input.mode}:${input.userId}`, limit: userLimit },
    ];
    if (input.deviceId && input.deviceId.trim()) {
      checks.push({
        scope: 'device',
        key: `d:${input.deviceId.trim()}`,
        limit: this.config.maxPerDevice,
      });
    }
    if (input.ipKey && input.ipKey.trim()) {
      checks.push({
        scope: 'ip',
        key: `ip:${input.ipKey.trim()}`,
        limit: this.config.maxPerIpSharedNat,
      });
    }

    // Check all scopes before consuming any slot.
    for (const c of checks) {
      const active = this.prune(c.key, nowMs);
      if (active.length >= c.limit) {
        return { allowed: false, scope: c.scope };
      }
    }
    for (const c of checks) {
      const active = this.buckets.get(c.key) ?? [];
      active.push(nowMs);
      this.buckets.set(c.key, active);
    }
    return { allowed: true };
  }
}

export interface SpendCapEvaluation {
  withinCap: boolean;
  alertTriggered: boolean;
  utilizationRatio: number;
}

export function evaluateSpendCap(
  spent: number,
  limit: number,
  alertThreshold = 0.8
): SpendCapEvaluation {
  if (!Number.isFinite(limit) || limit <= 0) {
    return { withinCap: false, alertTriggered: true, utilizationRatio: 1 };
  }
  const safeSpent = Math.max(0, Number.isFinite(spent) ? spent : 0);
  const ratio = safeSpent / limit;
  return {
    withinCap: safeSpent < limit,
    alertTriggered: ratio >= alertThreshold,
    utilizationRatio: Math.round(ratio * 10000) / 10000,
  };
}

export const PREVIEW_DEVICE_COOKIE_NAME = 'catetin_preview_device';
export const PREVIEW_IP_WINDOW_MS = PREVIEW_POLICY.ipWindowHours * 60 * 60 * 1000;
export const PREVIEW_MAX_PER_IP_24H = PREVIEW_POLICY.maxPreviewsPerIp24h;
export const PREVIEW_DEVICE_WINDOW_MS = PREVIEW_POLICY.deviceWindowDays * 24 * 60 * 60 * 1000;
export const PREVIEW_MAX_PER_DEVICE_30D = PREVIEW_POLICY.maxPreviewsPerDevice30d;

const DEVICE_TOKEN_PATTERN = /^[a-zA-Z0-9_-]{16,128}$/;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!/^[a-zA-Z0-9_-]+$/.test(input)) return null;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function importPreviewCookieKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export function parseCookieHeader(cookieHeader: string | null): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).trim();
    if (name && !cookies.has(name)) {
      cookies.set(name, value);
    }
  }
  return cookies;
}

export async function signPreviewDeviceToken(deviceToken: string, secret: string): Promise<string> {
  const key = await importPreviewCookieKey(secret);
  const payload = new TextEncoder().encode(`catetin-preview-device-v1:${deviceToken}`);
  const sig = await crypto.subtle.sign('HMAC', key, payload);
  return `${deviceToken}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

export async function verifyPreviewDeviceToken(signedValue: string, secret: string): Promise<string | null> {
  if (!secret || !signedValue) return null;
  const dotIdx = signedValue.indexOf('.');
  if (dotIdx <= 0 || dotIdx !== signedValue.lastIndexOf('.')) return null;
  const deviceToken = signedValue.slice(0, dotIdx);
  const sigB64Url = signedValue.slice(dotIdx + 1);
  if (!DEVICE_TOKEN_PATTERN.test(deviceToken)) return null;
  const sigBytes = base64UrlToBytes(sigB64Url);
  if (!sigBytes || sigBytes.byteLength !== 32) return null;
  try {
    const key = await importPreviewCookieKey(secret);
    const payload = new TextEncoder().encode(`catetin-preview-device-v1:${deviceToken}`);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength) as ArrayBuffer,
      payload
    );
    return valid ? deviceToken : null;
  } catch {
    return null;
  }
}

export function buildPreviewDeviceSetCookieHeader(signedValue: string, isHttps: boolean): string {
  const maxAgeSeconds = Math.floor(PREVIEW_DEVICE_WINDOW_MS / 1000);
  return `${PREVIEW_DEVICE_COOKIE_NAME}=${signedValue}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${isHttps ? '; Secure' : ''}`;
}
