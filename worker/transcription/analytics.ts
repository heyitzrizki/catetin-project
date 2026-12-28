import type { D1Database } from '../env.ts';
import type { CloudTranscriptionProviderId } from '../../src/lib/cloud-transcript.ts';
import type { PlanTier } from '../../src/config/pricing-config.ts';

export const FUNNEL_EVENT_NAMES = [
  'preview_started',
  'preview_completed',
  'preview_failed',
  'unlock_clicked',
  'checkout_started',
  'payment_completed',
  'transcript_exported',
  'repeat_purchase',
  'subscription_started',
  'subscription_cancelled',
] as const;

export type FunnelEventName = (typeof FUNNEL_EVENT_NAMES)[number];

const ALLOWED_PLAN_TIERS: readonly PlanTier[] = ['free', 'coba', 'plus', 'pro'];
const ALLOWED_PROVIDERS: readonly CloudTranscriptionProviderId[] = [
  'elevenlabs-scribe',
  'assemblyai-universal-2',
];

export class AnalyticsValidationError extends Error {
  readonly code = 'INVALID_ANALYTICS_PAYLOAD';
  readonly httpStatus = 400;

  constructor(message: string) {
    super(message);
    this.name = 'AnalyticsValidationError';
  }
}

export interface ValidatedFunnelEventPayload {
  eventName: FunnelEventName;
  planTier?: PlanTier;
  provider?: CloudTranscriptionProviderId;
}

export function isAllowedFunnelEventName(val: unknown): val is FunnelEventName {
  return typeof val === 'string' && (FUNNEL_EVENT_NAMES as readonly string[]).includes(val);
}

/**
 * Strictly parses zero-content funnel analytics payloads.
 * Rejects any unexpected field so filenames, titles, speakers, transcript text, or queries
 * can never enter analytics storage.
 */
export function parseFunnelEventPayload(raw: unknown): ValidatedFunnelEventPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AnalyticsValidationError('Payload analitik harus berupa objek JSON.');
  }
  const obj = raw as Record<string, unknown>;
  const allowedKeys = new Set(['eventName', 'planTier', 'provider']);
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) {
      throw new AnalyticsValidationError(`Field analitik tidak diizinkan: ${key}`);
    }
  }
  if (!isAllowedFunnelEventName(obj.eventName)) {
    throw new AnalyticsValidationError('Nama event analitik tidak valid.');
  }

  const parsed: ValidatedFunnelEventPayload = { eventName: obj.eventName };
  if (obj.planTier !== undefined) {
    if (typeof obj.planTier !== 'string' || !ALLOWED_PLAN_TIERS.includes(obj.planTier as PlanTier)) {
      throw new AnalyticsValidationError('planTier analitik tidak valid.');
    }
    parsed.planTier = obj.planTier as PlanTier;
  }
  if (obj.provider !== undefined) {
    if (
      typeof obj.provider !== 'string' ||
      !ALLOWED_PROVIDERS.includes(obj.provider as CloudTranscriptionProviderId)
    ) {
      throw new AnalyticsValidationError('provider analitik tidak valid.');
    }
    parsed.provider = obj.provider as CloudTranscriptionProviderId;
  }
  return parsed;
}

export async function hashUserIdForAnalytics(userId: string): Promise<string> {
  const bytes = new TextEncoder().encode(`catetin-funnel-v1:${userId}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function recordFunnelEvent(
  db: D1Database,
  input: {
    userId?: string | null;
    eventName: FunnelEventName;
    planTier?: PlanTier;
    provider?: CloudTranscriptionProviderId;
    nowMs?: number;
  }
): Promise<void> {
  const nowMs = input.nowMs ?? Date.now();
  const eventDate = new Date(nowMs).toISOString().slice(0, 10);
  const userHash = input.userId ? await hashUserIdForAnalytics(input.userId) : null;
  const id = `fev_${crypto.randomUUID()}`;

  await db
    .prepare(
      `INSERT INTO funnel_analytics_event (
        id, event_date, user_hash, event_name, plan_tier, provider, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      eventDate,
      userHash,
      input.eventName,
      input.planTier ?? null,
      input.provider ?? null,
      nowMs
    )
    .run();
}
