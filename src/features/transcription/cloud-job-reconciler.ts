import type { DialogSegment } from '../../lib/transcript.ts';

export type ReconcileResult =
  | { action: 'replace'; segments: DialogSegment[] }
  | { action: 'merge_unlock'; segments: DialogSegment[] }
  | { action: 'conflict'; segments: DialogSegment[]; pendingSegments: DialogSegment[] };

/**
 * Reconciles incoming cloud transcript segments with an existing local draft
 * without ever silently discarding manual user edits.
 */
export function reconcileCloudTranscriptDraft(
  existingSegments: DialogSegment[],
  incomingSegments: DialogSegment[],
  options: {
    userEdited?: boolean;
    previousPreviewLocked?: boolean;
    nowUnlocked?: boolean;
  } = {}
): ReconcileResult {
  if (!options.userEdited || existingSegments.length === 0) {
    return { action: 'replace', segments: incomingSegments };
  }

  // When a previously locked preview unlocks, preserve the user's edited readable segments
  // and append the newly unlocked segments beyond the existing unlocked boundary.
  if (options.previousPreviewLocked && options.nowUnlocked) {
    const keptUnlocked = existingSegments.filter(seg => !seg.locked);
    const maxUnlockedEnd = keptUnlocked.reduce((max, seg) => {
      const end =
        typeof seg.endSeconds === 'number' && Number.isFinite(seg.endSeconds) && seg.endSeconds > seg.seconds
          ? seg.endSeconds
          : seg.seconds + 1;
      return Math.max(max, end);
    }, 0);
    const maxId = keptUnlocked.reduce((max, seg) => Math.max(max, seg.id), 0);
    const newlyUnlocked = incomingSegments
      .filter(seg => !seg.locked && seg.seconds >= Math.max(0, maxUnlockedEnd - 0.5))
      .map((seg, idx) => ({ ...seg, id: maxId + idx + 1 }));
    return {
      action: 'merge_unlock',
      segments: [...keptUnlocked, ...newlyUnlocked],
    };
  }

  return {
    action: 'conflict',
    segments: existingSegments,
    pendingSegments: incomingSegments,
  };
}

const POLL_BACKOFF_STEPS_MS = [3_000, 5_000, 8_000, 12_000, 15_000] as const;

export function getNextPollDelayMs(attemptIndex: number): number {
  const safeIdx = Math.max(0, Math.floor(Number.isFinite(attemptIndex) ? attemptIndex : 0));
  return POLL_BACKOFF_STEPS_MS[Math.min(safeIdx, POLL_BACKOFF_STEPS_MS.length - 1)];
}

export interface PendingCloudIntent {
  recordingId?: string;
  projectId?: string;
  mode: 'preview' | 'paid';
  filename?: string;
  createdAt: number;
}

export interface PendingCheckoutContext {
  recordingId?: string;
  jobId?: string;
  recordingTitle?: string;
  orderId?: string;
  createdAt: number;
}

const PENDING_INTENT_KEY = 'catetin-pending-cloud-intent';
const PENDING_CHECKOUT_KEY = 'catetin-pending-checkout-context';
const CONTEXT_TTL_MS = 2 * 60 * 60 * 1000;

function readSessionJson<T extends { createdAt: number }>(key: string): T | null {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as T;
    if (!parsed || typeof parsed.createdAt !== 'number') return null;
    if (Date.now() - parsed.createdAt > CONTEXT_TTL_MS) {
      sessionStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeSessionJson(key: string, value: unknown): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be disabled in private browsing contexts.
  }
}

function removeSessionKey(key: string): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Ignore storage removal errors.
  }
}

export function savePendingCloudIntent(intent: Omit<PendingCloudIntent, 'createdAt'>): void {
  writeSessionJson(PENDING_INTENT_KEY, {
    recordingId: intent.recordingId,
    projectId: intent.projectId,
    mode: intent.mode,
    filename: intent.filename,
    createdAt: Date.now(),
  });
}

export function loadPendingCloudIntent(): PendingCloudIntent | null {
  return readSessionJson<PendingCloudIntent>(PENDING_INTENT_KEY);
}

export function clearPendingCloudIntent(): void {
  removeSessionKey(PENDING_INTENT_KEY);
}

export function savePendingCheckoutContext(ctx: Omit<PendingCheckoutContext, 'createdAt'>): void {
  writeSessionJson(PENDING_CHECKOUT_KEY, {
    recordingId: ctx.recordingId,
    jobId: ctx.jobId,
    recordingTitle: ctx.recordingTitle,
    orderId: ctx.orderId,
    createdAt: Date.now(),
  });
}

export function loadPendingCheckoutContext(): PendingCheckoutContext | null {
  return readSessionJson<PendingCheckoutContext>(PENDING_CHECKOUT_KEY);
}

export function clearPendingCheckoutContext(): void {
  removeSessionKey(PENDING_CHECKOUT_KEY);
}
