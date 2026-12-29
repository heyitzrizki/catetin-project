import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createInterleavingD1Adapter } from '../cloud-model/test-db-helper.ts';
import type { D1Database, Env } from '../../worker/env.ts';
import {
  computeMidtransSignatureHex,
  handleBillingRequest,
  timingSafeEqualHex,
} from '../../worker/billing/midtrans-billing.ts';
import {
  reserveJobQuotaAtomically,
  settleJobQuotaAtomically,
} from '../../worker/transcription/quota-ledger.ts';

const TEST_SECRET = 'test-secret-at-least-32-chars-long-1234567890';
const MIDTRANS_KEY = 'SB-Mid-server-test-secret-key';
const APP_ORIGIN = 'http://localhost:3000';

async function signCookieValue(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
  const b64 = btoa(String.fromCharCode(...new Uint8Array(sig)));
  return encodeURIComponent(`${value}.${b64}`);
}

function setupEnv(overrides?: Partial<Env>) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  for (const file of [
    '0001_better_auth.sql',
    '0002_account_usage.sql',
    '0003_account_entitlement.sql',
    '0004_cloud_workspace_data_model.sql',
    '0005_cloud_transcription_and_quota.sql',
    '0006_billing_entitlement_and_r2_upload.sql',
  ]) {
    sqlite.exec(fs.readFileSync(path.resolve(process.cwd(), 'migrations', file), 'utf8'));
  }
  const db = createInterleavingD1Adapter(sqlite) as unknown as D1Database;
  const env: Env = {
    ASSETS: { fetch: async () => new Response('ok') },
    DB: db,
    BETTER_AUTH_SECRET: TEST_SECRET,
    GOOGLE_CLIENT_ID: 'g',
    GOOGLE_CLIENT_SECRET: 's',
    APP_ORIGIN,
    ...overrides,
  };
  return { sqlite, db, env };
}

async function createSessionCookie(sqlite: DatabaseSync, userId: string, email: string): Promise<string> {
  const now = new Date().toISOString();
  sqlite
    .prepare('INSERT INTO "user" ("id", "name", "email", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, ?)')
    .run(userId, 'User', email, now, now);
  const token = `tok_${userId}_${Math.random().toString(36).slice(2)}`;
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  sqlite
    .prepare('INSERT INTO "session" ("id", "expiresAt", "token", "createdAt", "updatedAt", "userId") VALUES (?, ?, ?, ?, ?, ?)')
    .run(`sess_${userId}`, expiresAt, token, now, now, userId);
  const signed = await signCookieValue(token, TEST_SECRET);
  return `better-auth.session_token=${signed}`;
}

test('GET /api/billing/status is fail-closed when disabled and never exposes MIDTRANS_SERVER_KEY', async () => {
  const { sqlite, env } = setupEnv({
    PAYMENT_ENABLED: 'false',
    MIDTRANS_SERVER_KEY: MIDTRANS_KEY,
    MIDTRANS_CLIENT_KEY: 'SB-Mid-client-123',
  });
  try {
    const res = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/status`, { method: 'GET' }),
      env
    );
    assert.equal(res.status, 200);
    const raw = await res.text();
    const data = JSON.parse(raw) as any;
    assert.equal(data.enabled, false);
    assert.equal(data.clientKey, null);
    assert.equal(raw.includes(MIDTRANS_KEY), false);
    assert.deepEqual(data.methodsByTier.coba, ['qris', 'ewallet']);
    assert.ok(data.methodsByTier.plus.includes('virtual_account'));
  } finally {
    sqlite.close();
  }
});

test('POST /api/billing/checkout blocks VA on coba, returns 503 when disabled, and creates idempotent Snap order when enabled', async () => {
  const { sqlite, env } = setupEnv({
    PAYMENT_ENABLED: 'false',
    MIDTRANS_SERVER_KEY: MIDTRANS_KEY,
  });
  try {
    const cookie = await createSessionCookie(sqlite, 'u_pay', 'pay@example.com');

    // VA on Coba must be rejected with 400
    const vaRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/checkout`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planTier: 'coba',
          paymentMethod: 'virtual_account',
          idempotencyKey: 'idem_va_coba',
        }),
      }),
      env
    );
    assert.equal(vaRes.status, 400);
    assert.equal(((await vaRes.json()) as any).error, 'PAYMENT_METHOD_NOT_ALLOWED');

    // Valid method still fails closed 503 while PAYMENT_ENABLED !== 'true'
    const disabledRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/checkout`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planTier: 'coba',
          paymentMethod: 'qris',
          idempotencyKey: 'idem_disabled',
        }),
      }),
      env
    );
    assert.equal(disabledRes.status, 503);
    assert.equal(((await disabledRes.json()) as any).error, 'PAYMENT_NOT_ACTIVATED');

    // Enable payments with mocked Midtrans Snap API
    const enabledEnv: Env = {
      ...env,
      PAYMENT_ENABLED: 'true',
      MIDTRANS_SERVER_KEY: MIDTRANS_KEY,
      MIDTRANS_CLIENT_KEY: 'SB-Mid-client-123',
      MIDTRANS_IS_PRODUCTION: 'false',
    };
    let capturedBody: any = null;
    const mockFetch: typeof fetch = async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(
        JSON.stringify({ token: 'snap-tok-1', redirect_url: 'https://app.sandbox.midtrans.com/snap/v2/vtweb/snap-tok-1' }),
        { status: 201 }
      );
    };

    const checkoutRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/checkout`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planTier: 'plus',
          paymentMethod: 'virtual_account',
          idempotencyKey: 'idem_plus_1',
        }),
      }),
      enabledEnv,
      { fetchImpl: mockFetch, now: () => 1_700_000_000_000 }
    );
    assert.equal(checkoutRes.status, 201);
    const created = (await checkoutRes.json()) as any;
    assert.equal(created.amountIdr, 59000);
    assert.equal(created.minutesGranted, 600);
    assert.equal(capturedBody.transaction_details.gross_amount, 59000);
    assert.ok(capturedBody.enabled_payments.includes('bca_va'));

    // Idempotency replay returns same orderId
    const replayRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/checkout`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planTier: 'plus',
          paymentMethod: 'virtual_account',
          idempotencyKey: 'idem_plus_1',
        }),
      }),
      enabledEnv,
      { fetchImpl: mockFetch }
    );
    assert.equal(replayRes.status, 200);
    const replay = (await replayRes.json()) as any;
    assert.equal(replay.idempotent, true);
    assert.equal(replay.orderId, created.orderId);
  } finally {
    sqlite.close();
  }
});

test('POST /api/billing/midtrans/webhook verifies SHA-512 signature, rejects tampering/mismatch, and idempotently grants credits + entitlement + unlocks preview', async () => {
  const { sqlite, db, env } = setupEnv({
    PAYMENT_ENABLED: 'true',
    MIDTRANS_SERVER_KEY: MIDTRANS_KEY,
  });
  try {
    await createSessionCookie(sqlite, 'u_wh', 'wh@example.com');
    const nowMs = Date.UTC(2026, 11, 28, 7, 0, 0);

    // Seed a locked preview job to verify automatic unlock upon paid settlement
    const reserved = await reserveJobQuotaAtomically(db, {
      userId: 'u_wh',
      idempotencyKey: 'prev_1',
      requestHash: 'rh_1',
      fileSha256: 'e'.repeat(64),
      mode: 'preview',
      mimeType: 'audio/mpeg',
      sizeBytes: 2048,
      probedDurationSeconds: 180,
      nowMs,
    });
    await settleJobQuotaAtomically(db, {
      jobId: reserved.job.id,
      userId: 'u_wh',
      actualDurationSeconds: 180,
      provider: 'assemblyai-universal-2',
      fallbackUsed: false,
      externalJobId: 'ext_prev_1',
      transcriptJson: JSON.stringify({
        provider: 'assemblyai-universal-2',
        language: 'id',
        durationSeconds: 180,
        segments: [{ speaker: 'Pembicara 1', startSeconds: 0, endSeconds: 180, text: 'Full' }],
      }),
      nowMs,
    });

    // Seed pending payment_order for Coba Rp10.000
    const orderId = 'CTN-TEST-COBA-1';
    sqlite
      .prepare(
        `INSERT INTO payment_order (
          id, user_id, order_id, idempotency_key, plan_tier,
          amount_idr, minutes_granted, payment_method, status, created_at, updated_at
        ) VALUES ('ord_1', 'u_wh', ?, 'ik_1', 'coba', 10000, 100, 'qris', 'pending', ?, ?)`
      )
      .run(orderId, nowMs, nowMs);

    // 1. Spoofed signature rejected 403
    const badSigRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/midtrans/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: orderId,
          status_code: '200',
          gross_amount: '10000.00',
          signature_key: '0'.repeat(128),
          transaction_status: 'settlement',
        }),
      }),
      env
    );
    assert.equal(badSigRes.status, 403);

    // 2. Amount mismatch rejected 400
    const wrongAmtSig = await computeMidtransSignatureHex(orderId, '200', '5000.00', MIDTRANS_KEY);
    const badAmtRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/midtrans/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: orderId,
          status_code: '200',
          gross_amount: '5000.00',
          signature_key: wrongAmtSig,
          transaction_status: 'settlement',
        }),
      }),
      env
    );
    assert.equal(badAmtRes.status, 400);

    // 3. Valid settlement (no session cookie / no Origin header required)
    const validSig = await computeMidtransSignatureHex(orderId, '200', '10000.00', MIDTRANS_KEY);
    assert.equal(timingSafeEqualHex(validSig, validSig.toUpperCase()), true);

    const settleRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/midtrans/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: orderId,
          status_code: '200',
          gross_amount: '10000.00',
          signature_key: validSig,
          transaction_status: 'settlement',
          transaction_id: 'tx_mid_1',
          payment_type: 'qris',
        }),
      }),
      env,
      { now: () => nowMs + 1000 }
    );
    assert.equal(settleRes.status, 200);
    assert.equal(((await settleRes.json()) as any).status, 'paid');

    const acctRow = sqlite
      .prepare('SELECT plan_tier, available_seconds FROM transcription_quota_account WHERE user_id = ?')
      .get('u_wh') as { plan_tier: string; available_seconds: number };
    assert.equal(acctRow.plan_tier, 'coba');
    assert.equal(acctRow.available_seconds, 6000);

    const entRow = sqlite
      .prepare('SELECT "plan", "status", "source" FROM "account_entitlement" WHERE "userId" = ?')
      .get('u_wh') as { plan: string; status: string; source: string };
    assert.equal(entRow.plan, 'coba');
    assert.equal(entRow.status, 'active');
    assert.equal(entRow.source, 'midtrans');

    const prevJobRow = sqlite
      .prepare('SELECT preview_unlocked FROM transcription_job WHERE id = ?')
      .get(reserved.job.id) as { preview_unlocked: number };
    assert.equal(prevJobRow.preview_unlocked, 1);

    // 4. Duplicate webhook replay is idempotent (no double credit grant)
    const replayRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/midtrans/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: orderId,
          status_code: '200',
          gross_amount: '10000.00',
          signature_key: validSig,
          transaction_status: 'settlement',
        }),
      }),
      env
    );
    assert.equal(replayRes.status, 200);
    assert.equal(((await replayRes.json()) as any).idempotent, true);
    const acctAfter = sqlite
      .prepare('SELECT available_seconds FROM transcription_quota_account WHERE user_id = ?')
      .get('u_wh') as { available_seconds: number };
    assert.equal(acctAfter.available_seconds, 6000);

    // 5. Expired order grants zero credits
    const expOrder = 'CTN-EXP-1';
    sqlite
      .prepare(
        `INSERT INTO payment_order (
          id, user_id, order_id, idempotency_key, plan_tier,
          amount_idr, minutes_granted, payment_method, status, created_at, updated_at
        ) VALUES ('ord_2', 'u_wh', ?, 'ik_2', 'plus', 59000, 600, 'qris', 'pending', ?, ?)`
      )
      .run(expOrder, nowMs, nowMs);
    const expSig = await computeMidtransSignatureHex(expOrder, '202', '59000.00', MIDTRANS_KEY);
    const expRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/midtrans/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: expOrder,
          status_code: '202',
          gross_amount: '59000.00',
          signature_key: expSig,
          transaction_status: 'expire',
        }),
      }),
      env
    );
    assert.equal(expRes.status, 200);
    const acctFinal = sqlite
      .prepare('SELECT available_seconds FROM transcription_quota_account WHERE user_id = ?')
      .get('u_wh') as { available_seconds: number };
    assert.equal(acctFinal.available_seconds, 6000);
  } finally {
    sqlite.close();
  }
});

test('Snap checkout sets callbacks.finish, GET /api/billing/orders/:orderId isolates owners, and webhook reconciles paid order missing ledger entry', async () => {
  const { sqlite, env } = setupEnv({
    PAYMENT_ENABLED: 'true',
    MIDTRANS_SERVER_KEY: MIDTRANS_KEY,
    MIDTRANS_CLIENT_KEY: 'SB-Mid-client-123',
  });
  try {
    const ownerCookie = await createSessionCookie(sqlite, 'u_own', 'own@example.com');
    const otherCookie = await createSessionCookie(sqlite, 'u_oth', 'oth@example.com');

    let capturedBody: any = null;
    const mockFetch: typeof fetch = async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(
        JSON.stringify({ token: 'snap-tok-cb', redirect_url: 'https://app.sandbox.midtrans.com/snap/v2/vtweb/snap-tok-cb' }),
        { status: 201 }
      );
    };

    const checkoutRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/checkout`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: ownerCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planTier: 'coba',
          paymentMethod: 'qris',
          idempotencyKey: 'idem_cb_1',
        }),
      }),
      env,
      { fetchImpl: mockFetch, now: () => 1_700_000_000_000 }
    );
    assert.equal(checkoutRes.status, 201);
    const created = (await checkoutRes.json()) as any;
    assert.ok(
      typeof capturedBody?.callbacks?.finish === 'string' &&
        capturedBody.callbacks.finish.includes('/#pricing?payment_return=1&order_id=' + encodeURIComponent(created.orderId)),
      'Snap payload must include callbacks.finish pointing to payment return URL'
    );

    // Owner can inspect order status + quota
    const ownOrderRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/orders/${encodeURIComponent(created.orderId)}`, {
        method: 'GET',
        headers: { Cookie: ownerCookie },
      }),
      env
    );
    assert.equal(ownOrderRes.status, 200);
    const ownOrderBody = (await ownOrderRes.json()) as any;
    assert.equal(ownOrderBody.order.orderId, created.orderId);
    assert.equal(ownOrderBody.order.status, 'pending');
    assert.equal(typeof ownOrderBody.quota.remainingSpendableSeconds, 'number');

    // Cross-user and unknown order IDs return 404
    const otherOrderRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/orders/${encodeURIComponent(created.orderId)}`, {
        method: 'GET',
        headers: { Cookie: otherCookie },
      }),
      env
    );
    assert.equal(otherOrderRes.status, 404);
    assert.equal(((await otherOrderRes.json()) as any).error, 'ORDER_NOT_FOUND');

    const missingOrderRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/orders/CTN-MISSING-999`, {
        method: 'GET',
        headers: { Cookie: ownerCookie },
      }),
      env
    );
    assert.equal(missingOrderRes.status, 404);

    // Simulate crash recovery: order stuck 'paid' without transcription_quota_ledger grant
    sqlite
      .prepare("UPDATE payment_order SET status = 'paid' WHERE order_id = ?")
      .run(created.orderId);
    const sig = await computeMidtransSignatureHex(created.orderId, '200', '10000.00', MIDTRANS_KEY);
    const reconcileRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/midtrans/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: created.orderId,
          status_code: '200',
          gross_amount: '10000.00',
          signature_key: sig,
          transaction_status: 'settlement',
        }),
      }),
      env
    );
    assert.equal(reconcileRes.status, 200);
    const recBody = (await reconcileRes.json()) as any;
    assert.equal(recBody.status, 'paid');
    assert.equal(recBody.reconciled, true);

    const acctAfterReconcile = sqlite
      .prepare('SELECT plan_tier, available_seconds FROM transcription_quota_account WHERE user_id = ?')
      .get('u_own') as { plan_tier: string; available_seconds: number };
    assert.equal(acctAfterReconcile.plan_tier, 'coba');
    assert.equal(acctAfterReconcile.available_seconds, 6000);

    const entAfterReconcile = sqlite
      .prepare('SELECT "plan", "status" FROM "account_entitlement" WHERE "userId" = ?')
      .get('u_own') as { plan: string; status: string };
    assert.equal(entAfterReconcile.plan, 'coba');
    assert.equal(entAfterReconcile.status, 'active');

    // Replaying webhook again is purely idempotent (zero double credit)
    const replayRes = await handleBillingRequest(
      new Request(`${APP_ORIGIN}/api/billing/midtrans/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: created.orderId,
          status_code: '200',
          gross_amount: '10000.00',
          signature_key: sig,
          transaction_status: 'settlement',
        }),
      }),
      env
    );
    assert.equal(replayRes.status, 200);
    const replayBody = (await replayRes.json()) as any;
    assert.equal(replayBody.idempotent, true);
    assert.equal(replayBody.reconciled, undefined);
    const acctFinal = sqlite
      .prepare('SELECT available_seconds FROM transcription_quota_account WHERE user_id = ?')
      .get('u_own') as { available_seconds: number };
    assert.equal(acctFinal.available_seconds, 6000);
  } finally {
    sqlite.close();
  }
});
