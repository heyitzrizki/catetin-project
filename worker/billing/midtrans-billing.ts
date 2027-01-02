import type { Env } from '../env.ts';
import { createAuth } from '../auth.ts';
import { isOriginAllowed, jsonResponse, normalizeOrigin } from '../http.ts';
import { getPlanConfig, type PlanTier } from '../../src/config/pricing-config.ts';
import { recordFunnelEvent } from '../transcription/analytics.ts';
import {
  ALLOWED_PAYMENT_METHODS_BY_TIER,
  assertPaymentMethodAllowedForTier,
  PaymentMethodNotAllowedError,
  type PaymentMethod,
} from '../transcription/payment-boundary.ts';
import { getDefaultEntitlementDurationMs } from '../entitlement.ts';
import { getQuotaSummary, grantPaidCredits } from '../transcription/quota-ledger.ts';

export const MIDTRANS_ENABLED_PAYMENTS_BY_METHOD: Record<PaymentMethod, readonly string[]> = {
  qris: ['other_qris', 'gopay', 'shopeepay'],
  ewallet: ['gopay', 'shopeepay', 'dana'],
  virtual_account: ['bca_va', 'bni_va', 'bri_va', 'echannel', 'permata_va'],
};

const ALLOWED_PAID_TIERS: readonly Exclude<PlanTier, 'free'>[] = ['coba', 'plus', 'pro'];
const ALLOWED_METHODS: readonly PaymentMethod[] = ['qris', 'ewallet', 'virtual_account'];

interface PaymentOrderRow {
  id: string;
  user_id: string;
  order_id: string;
  idempotency_key: string;
  plan_tier: Exclude<PlanTier, 'free'>;
  amount_idr: number;
  minutes_granted: number;
  payment_method: PaymentMethod;
  status: 'pending' | 'paid' | 'failed' | 'expired' | 'cancelled';
  snap_token: string | null;
  redirect_url: string | null;
  midtrans_transaction_id: string | null;
  midtrans_payment_type: string | null;
  paid_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface BillingApiDependencies {
  fetchImpl?: typeof fetch;
  now?: () => number;
}

function apiJson(data: unknown, status = 200): Response {
  return jsonResponse(data, status, {
    'Cache-Control': 'no-store',
    Vary: 'Cookie, Origin',
  });
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export async function computeMidtransSignatureHex(
  orderId: string,
  statusCode: string,
  grossAmount: string,
  serverKey: string
): Promise<string> {
  const input = `${orderId}${statusCode}${grossAmount}${serverKey}`;
  const digest = await crypto.subtle.digest('SHA-512', new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(digest));
}

export function timingSafeEqualHex(expectedHex: string, receivedHex: string): boolean {
  const a = expectedHex.trim().toLowerCase();
  const b = receivedHex.trim().toLowerCase();
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function isBillingActive(env: Env): boolean {
  return env.PAYMENT_ENABLED === 'true' && Boolean(env.MIDTRANS_SERVER_KEY?.trim());
}

function getSnapBaseUrl(env: Env): string {
  return env.MIDTRANS_IS_PRODUCTION === 'true'
    ? 'https://app.midtrans.com/snap/v1/transactions'
    : 'https://app.sandbox.midtrans.com/snap/v1/transactions';
}

function serializeOrder(row: PaymentOrderRow) {
  return {
    id: row.id,
    orderId: row.order_id,
    planTier: row.plan_tier,
    amountIdr: row.amount_idr,
    minutesGranted: row.minutes_granted,
    paymentMethod: row.payment_method,
    status: row.status,
    snapToken: row.snap_token,
    redirectUrl: row.redirect_url,
    paidAt: row.paid_at,
    createdAt: row.created_at,
  };
}

export async function handleBillingRequest(
  request: Request,
  env: Env,
  deps?: BillingApiDependencies
): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const nowMs = deps?.now ? deps.now() : Date.now();
  const fetchFn = deps?.fetchImpl ?? fetch;

  // 1. Public billing status (never exposes server key)
  if (pathname === '/api/billing/status') {
    if (request.method !== 'GET') return apiJson({ error: 'method_not_allowed' }, 405);
    const enabled = isBillingActive(env);
    return apiJson({
      enabled,
      clientKey: enabled ? env.MIDTRANS_CLIENT_KEY?.trim() || null : null,
      isProduction: env.MIDTRANS_IS_PRODUCTION === 'true',
      methodsByTier: ALLOWED_PAYMENT_METHODS_BY_TIER,
    });
  }

  // 2. Midtrans server-to-server webhook (NO session cookie, NO Origin header check)
  if (pathname === '/api/billing/midtrans/webhook') {
    if (request.method !== 'POST') return apiJson({ error: 'method_not_allowed' }, 405);
    if (!isBillingActive(env)) {
      return apiJson(
        { error: 'PAYMENT_NOT_ACTIVATED', message: 'Pembayaran belum diaktifkan.' },
        503
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiJson({ error: 'invalid_json' }, 400);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return apiJson({ error: 'invalid_payload' }, 400);
    }

    const payload = body as Record<string, unknown>;
    const orderId = typeof payload.order_id === 'string' ? payload.order_id.trim() : '';
    const statusCode =
      payload.status_code !== undefined && payload.status_code !== null
        ? String(payload.status_code).trim()
        : '';
    const grossAmount =
      payload.gross_amount !== undefined && payload.gross_amount !== null
        ? String(payload.gross_amount).trim()
        : '';
    const signatureKey =
      typeof payload.signature_key === 'string' ? payload.signature_key.trim() : '';
    const transactionStatus =
      typeof payload.transaction_status === 'string'
        ? payload.transaction_status.trim().toLowerCase()
        : '';
    const fraudStatus =
      typeof payload.fraud_status === 'string' ? payload.fraud_status.trim().toLowerCase() : '';
    const transactionId =
      typeof payload.transaction_id === 'string' ? payload.transaction_id.trim() : null;
    const paymentType =
      typeof payload.payment_type === 'string' ? payload.payment_type.trim() : null;

    if (!orderId || !statusCode || !grossAmount || !signatureKey) {
      return apiJson({ error: 'MISSING_WEBHOOK_FIELDS' }, 400);
    }

    const expectedSig = await computeMidtransSignatureHex(
      orderId,
      statusCode,
      grossAmount,
      env.MIDTRANS_SERVER_KEY!.trim()
    );
    if (!timingSafeEqualHex(expectedSig, signatureKey)) {
      return apiJson({ error: 'INVALID_SIGNATURE' }, 403);
    }

    const orderRes = await env.DB.prepare(`SELECT * FROM payment_order WHERE order_id = ?`)
      .bind(orderId)
      .all<PaymentOrderRow>();
    const order = orderRes.results[0];
    if (!order) {
      return apiJson({ error: 'ORDER_NOT_FOUND' }, 404);
    }

    const numericGross = Number(grossAmount);
    if (!Number.isFinite(numericGross) || Math.round(numericGross) !== order.amount_idr) {
      return apiJson({ error: 'AMOUNT_MISMATCH' }, 400);
    }

    const isSettled =
      transactionStatus === 'settlement' ||
      (transactionStatus === 'capture' && (!fraudStatus || fraudStatus === 'accept'));

    if (isSettled) {
      const creditIdempotencyKey = `midtrans:${order.order_id}`;
      const existingLedgerRes = await env.DB.prepare(
        `SELECT id FROM transcription_quota_ledger WHERE idempotency_key = ?`
      )
        .bind(creditIdempotencyKey)
        .all<{ id: string }>();
      const alreadyCredited = existingLedgerRes.results.length > 0;

      if (order.status === 'paid' && alreadyCredited) {
        return apiJson({ ok: true, idempotent: true, status: 'paid' });
      }

      const wasAlreadyPaid = order.status === 'paid';
      const priorRes = await env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM payment_order WHERE user_id = ? AND status = 'paid' AND order_id != ?`
      )
        .bind(order.user_id, order.order_id)
        .all<{ cnt: number }>();
      const priorPaidCount = Number(priorRes.results[0]?.cnt ?? 0);

      const endsAtMs = nowMs + getDefaultEntitlementDurationMs(order.plan_tier);

      // Grant credits and upsert entitlement BEFORE marking order paid so a mid-flight failure
      // can always be safely reconciled on webhook retry without leaving paid-without-credit.
      await grantPaidCredits(env.DB, {
        userId: order.user_id,
        planTier: order.plan_tier,
        addSeconds: order.minutes_granted * 60,
        idempotencyKey: creditIdempotencyKey,
        source: 'midtrans',
        endsAtMs,
        nowMs,
      });

      const isoNow = new Date(nowMs).toISOString();
      const isoEndsAt = new Date(endsAtMs).toISOString();

      await env.DB.prepare(
        `INSERT INTO "account_entitlement" (
          "userId", "plan", "status", "source", "startsAt", "endsAt", "createdAt", "updatedAt"
        ) VALUES (?, ?, 'active', 'midtrans', ?, ?, ?, ?)
        ON CONFLICT("userId") DO UPDATE SET
          "plan" = excluded."plan",
          "status" = 'active',
          "source" = 'midtrans',
          "startsAt" = excluded."startsAt",
          "endsAt" = excluded."endsAt",
          "updatedAt" = excluded."updatedAt"`
      )
        .bind(order.user_id, order.plan_tier, isoNow, isoEndsAt, isoNow, isoNow)
        .run();

      if (!wasAlreadyPaid) {
        await env.DB.prepare(
          `UPDATE payment_order
           SET status = 'paid',
               midtrans_transaction_id = COALESCE(?, midtrans_transaction_id),
               midtrans_payment_type = COALESCE(?, midtrans_payment_type),
               paid_at = COALESCE(paid_at, ?),
               updated_at = ?
           WHERE order_id = ? AND status != 'paid'`
        )
          .bind(transactionId, paymentType, nowMs, nowMs, order.order_id)
          .run();

        await recordFunnelEvent(env.DB, {
          userId: order.user_id,
          eventName: 'payment_completed',
          planTier: order.plan_tier,
          nowMs,
        });
        if (order.plan_tier === 'plus' || order.plan_tier === 'pro') {
          await recordFunnelEvent(env.DB, {
            userId: order.user_id,
            eventName: 'subscription_started',
            planTier: order.plan_tier,
            nowMs,
          });
        }
        if (priorPaidCount > 0) {
          await recordFunnelEvent(env.DB, {
            userId: order.user_id,
            eventName: 'repeat_purchase',
            planTier: order.plan_tier,
            nowMs,
          });
        }
        return apiJson({ ok: true, status: 'paid' });
      }

      return apiJson({ ok: true, idempotent: true, reconciled: true, status: 'paid' });
    }

    if (
      transactionStatus === 'chargeback' ||
      transactionStatus === 'partial_chargeback' ||
      transactionStatus === 'refund' ||
      transactionStatus === 'partial_refund'
    ) {
      if (order.status === 'paid') {
        const isoNow = new Date(nowMs).toISOString();
        await env.DB.batch([
          env.DB.prepare(
            `UPDATE "account_entitlement"
             SET "status" = 'revoked', "updatedAt" = ?
             WHERE "userId" = ?`
          ).bind(isoNow, order.user_id),
          env.DB.prepare(
            `UPDATE payment_order
             SET status = 'cancelled',
                 midtrans_transaction_id = COALESCE(?, midtrans_transaction_id),
                 midtrans_payment_type = COALESCE(?, midtrans_payment_type),
                 updated_at = ?
             WHERE order_id = ?`
          ).bind(transactionId, paymentType, nowMs, order.order_id),
        ]);
        return apiJson({ ok: true, status: 'revoked' });
      }
      await env.DB.prepare(
        `UPDATE payment_order
         SET status = 'cancelled',
             midtrans_transaction_id = COALESCE(?, midtrans_transaction_id),
             midtrans_payment_type = COALESCE(?, midtrans_payment_type),
             updated_at = ?
         WHERE order_id = ? AND status != 'paid'`
      )
        .bind(transactionId, paymentType, nowMs, order.order_id)
        .run();
      return apiJson({ ok: true, status: 'cancelled' });
    }

    if (
      transactionStatus === 'deny' ||
      transactionStatus === 'cancel' ||
      transactionStatus === 'expire' ||
      transactionStatus === 'failure'
    ) {
      if (order.status === 'paid') {
        return apiJson({ ok: true, status: 'paid' });
      }
      const mappedStatus =
        transactionStatus === 'expire'
          ? 'expired'
          : transactionStatus === 'cancel'
            ? 'cancelled'
            : 'failed';
      await env.DB.prepare(
        `UPDATE payment_order
         SET status = ?,
             midtrans_transaction_id = COALESCE(?, midtrans_transaction_id),
             midtrans_payment_type = COALESCE(?, midtrans_payment_type),
             updated_at = ?
         WHERE order_id = ? AND status != 'paid'`
      )
        .bind(mappedStatus, transactionId, paymentType, nowMs, order.order_id)
        .run();
      return apiJson({ ok: true, status: mappedStatus });
    }

    return apiJson({ ok: true, status: 'pending' });
  }

  // Authenticated billing endpoints
  const canonical = normalizeOrigin(env.APP_ORIGIN || 'http://localhost:3000');
  if (request.method === 'POST') {
    const origin = request.headers.get('Origin');
    if (!origin || !isOriginAllowed(origin, canonical)) {
      return apiJson({ error: 'untrusted_origin' }, 403);
    }
  }

  let sessionResult;
  try {
    const auth = createAuth(env);
    sessionResult = await auth.api.getSession({ headers: request.headers });
  } catch {
    return apiJson({ error: 'auth_error' }, 500);
  }

  if (!sessionResult?.user?.id) {
    return apiJson({ error: 'unauthorized' }, 401);
  }

  const userId = sessionResult.user.id;
  const userEmail = sessionResult.user.email ?? undefined;
  const userName = sessionResult.user.name ?? undefined;

  // 3. GET /api/billing/orders
  if (pathname === '/api/billing/orders') {
    if (request.method !== 'GET') return apiJson({ error: 'method_not_allowed' }, 405);
    const res = await env.DB.prepare(
      `SELECT * FROM payment_order
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 20`
    )
      .bind(userId)
      .all<PaymentOrderRow>();
    return apiJson({ orders: res.results.map(serializeOrder) });
  }

  // 3b. GET /api/billing/orders/:orderId (server-authoritative return verification)
  const orderMatch = pathname.match(/^\/api\/billing\/orders\/([^/]+)$/);
  if (orderMatch) {
    if (request.method !== 'GET') return apiJson({ error: 'method_not_allowed' }, 405);
    const requestedOrderId = decodeURIComponent(orderMatch[1]);
    const res = await env.DB.prepare(
      `SELECT * FROM payment_order WHERE order_id = ? AND user_id = ?`
    )
      .bind(requestedOrderId, userId)
      .all<PaymentOrderRow>();
    const foundOrder = res.results[0];
    if (!foundOrder) {
      return apiJson({ error: 'ORDER_NOT_FOUND' }, 404);
    }
    const quota = await getQuotaSummary(env.DB, userId, nowMs);
    return apiJson({ order: serializeOrder(foundOrder), quota });
  }

  // 4. POST /api/billing/checkout
  if (pathname === '/api/billing/checkout') {
    if (request.method !== 'POST') return apiJson({ error: 'method_not_allowed' }, 405);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiJson({ error: 'invalid_json' }, 400);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return apiJson({ error: 'invalid_payload' }, 400);
    }

    const payload = body as Record<string, unknown>;
    const planTier = payload.planTier as Exclude<PlanTier, 'free'>;
    const paymentMethod = payload.paymentMethod as PaymentMethod;
    const idempotencyKey =
      typeof payload.idempotencyKey === 'string' ? payload.idempotencyKey.trim() : '';

    if (!ALLOWED_PAID_TIERS.includes(planTier)) {
      return apiJson({ error: 'INVALID_PLAN_TIER', message: 'Paket pembayaran tidak valid.' }, 400);
    }
    if (!ALLOWED_METHODS.includes(paymentMethod)) {
      return apiJson({ error: 'INVALID_PAYMENT_METHOD', message: 'Metode pembayaran tidak valid.' }, 400);
    }
    if (!idempotencyKey || idempotencyKey.length > 128) {
      return apiJson({ error: 'INVALID_IDEMPOTENCY_KEY', message: 'idempotencyKey wajib diisi.' }, 400);
    }

    // Enforce tier-specific payment method guardrails (blocks Virtual Account on Coba Rp10.000)
    try {
      assertPaymentMethodAllowedForTier(planTier, paymentMethod);
    } catch (err) {
      if (err instanceof PaymentMethodNotAllowedError) {
        return apiJson({ error: err.code, message: err.message }, err.httpStatus);
      }
      throw err;
    }

    // Fail closed until payments are explicitly activated with server key
    if (!isBillingActive(env)) {
      return apiJson(
        {
          error: 'PAYMENT_NOT_ACTIVATED',
          message: 'Pembayaran belum diaktifkan pada rilis ini.',
        },
        503
      );
    }

    const existingRes = await env.DB.prepare(
      `SELECT * FROM payment_order WHERE idempotency_key = ?`
    )
      .bind(idempotencyKey)
      .all<PaymentOrderRow>();
    const existing = existingRes.results[0];
    if (existing) {
      if (
        existing.user_id !== userId ||
        existing.plan_tier !== planTier ||
        existing.payment_method !== paymentMethod
      ) {
        return apiJson({ error: 'IDEMPOTENCY_CONFLICT' }, 409);
      }
      return apiJson({ ...serializeOrder(existing), idempotent: true }, 200);
    }

    const planConfig = getPlanConfig(planTier);
    const amountIdr = planConfig.priceIdr;
    const minutesGranted = planConfig.includedMinutes;
    const rowId = `ord_${crypto.randomUUID()}`;
    const orderId = `CTN-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const enabledPayments = [...MIDTRANS_ENABLED_PAYMENTS_BY_METHOD[paymentMethod]];
    const authHeader = `Basic ${btoa(`${env.MIDTRANS_SERVER_KEY!.trim()}:`)}`;

    let snapToken: string | null = null;
    let redirectUrl: string | null = null;
    try {
      const snapRes = await fetchFn(getSnapBaseUrl(env), {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          transaction_details: {
            order_id: orderId,
            gross_amount: amountIdr,
          },
          item_details: [
            {
              id: planTier,
              price: amountIdr,
              quantity: 1,
              name: planConfig.name,
            },
          ],
          customer_details: {
            ...(userName ? { first_name: userName.slice(0, 64) } : {}),
            ...(userEmail ? { email: userEmail } : {}),
          },
          enabled_payments: enabledPayments,
          callbacks: {
            finish: `${canonical}/#pricing?payment_return=1&order_id=${encodeURIComponent(orderId)}`,
          },
        }),
      });
      if (!snapRes.ok) {
        return apiJson({ error: 'PAYMENT_GATEWAY_ERROR', message: 'Gagal membuat transaksi pembayaran.' }, 502);
      }
      const snapData = (await snapRes.json()) as Record<string, unknown>;
      snapToken = typeof snapData.token === 'string' ? snapData.token : null;
      redirectUrl = typeof snapData.redirect_url === 'string' ? snapData.redirect_url : null;
    } catch {
      return apiJson({ error: 'PAYMENT_GATEWAY_ERROR', message: 'Gagal menghubungi layanan pembayaran.' }, 502);
    }

    await env.DB.prepare(
      `INSERT INTO payment_order (
        id, user_id, order_id, idempotency_key, plan_tier,
        amount_idr, minutes_granted, payment_method, status,
        snap_token, redirect_url, midtrans_transaction_id, midtrans_payment_type,
        paid_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL, NULL, NULL, ?, ?)`
    )
      .bind(
        rowId,
        userId,
        orderId,
        idempotencyKey,
        planTier,
        amountIdr,
        minutesGranted,
        paymentMethod,
        snapToken,
        redirectUrl,
        nowMs,
        nowMs
      )
      .run();

    await recordFunnelEvent(env.DB, {
      userId,
      eventName: 'checkout_started',
      planTier,
      nowMs,
    });

    return apiJson(
      {
        orderId,
        planTier,
        amountIdr,
        minutesGranted,
        paymentMethod,
        snapToken,
        redirectUrl,
      },
      201
    );
  }

  return apiJson({ error: 'not_found' }, 404);
}
