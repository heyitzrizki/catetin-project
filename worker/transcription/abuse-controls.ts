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
