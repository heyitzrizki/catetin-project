import type { PlanTier } from '../../src/config/pricing-config.ts';

export class PaymentNotActivatedError extends Error {
  readonly code = 'PAYMENT_NOT_ACTIVATED';
  readonly httpStatus = 503;

  constructor() {
    super('Pembayaran belum diaktifkan pada rilis ini.');
    this.name = 'PaymentNotActivatedError';
  }
}

export type PaymentMethod = 'qris' | 'ewallet' | 'virtual_account';

/**
 * Payment method guardrails per tier.
 * Coba (Rp10.000) disallows flat-fee Virtual Account so transaction fees cannot erase margin.
 */
export const ALLOWED_PAYMENT_METHODS_BY_TIER: Record<Exclude<PlanTier, 'free'>, readonly PaymentMethod[]> = {
  coba: ['qris', 'ewallet'],
  plus: ['qris', 'ewallet', 'virtual_account'],
  pro: ['qris', 'ewallet', 'virtual_account'],
};

export class PaymentMethodNotAllowedError extends Error {
  readonly code = 'PAYMENT_METHOD_NOT_ALLOWED';
  readonly httpStatus = 400;

  constructor(planTier: Exclude<PlanTier, 'free'>, paymentMethod: PaymentMethod) {
    super(`Metode pembayaran ${paymentMethod} tidak tersedia untuk paket ${planTier}.`);
    this.name = 'PaymentMethodNotAllowedError';
  }
}

export function assertPaymentMethodAllowedForTier(
  planTier: Exclude<PlanTier, 'free'>,
  paymentMethod: PaymentMethod
): void {
  const allowed = ALLOWED_PAYMENT_METHODS_BY_TIER[planTier];
  if (!allowed || !allowed.includes(paymentMethod)) {
    throw new PaymentMethodNotAllowedError(planTier, paymentMethod);
  }
}

export interface CheckoutRequest {
  userId: string;
  planTier: Exclude<PlanTier, 'free'>;
  idempotencyKey: string;
  paymentMethod?: PaymentMethod;
}

export interface CheckoutResult {
  checkoutId: string;
  provider: 'disabled' | 'midtrans';
  status: 'pending' | 'paid' | 'failed';
  redirectUrl?: string;
}

export interface PaymentGatewayBoundary {
  readonly enabled: boolean;
  createCheckout(request: CheckoutRequest): Promise<CheckoutResult>;
}

/**
 * Default boundary keeping live payment activation disabled until explicitly approved.
 */
export function createDisabledPaymentBoundary(): PaymentGatewayBoundary {
  return {
    enabled: false,
    async createCheckout(request: CheckoutRequest): Promise<CheckoutResult> {
      if (request.paymentMethod) {
        assertPaymentMethodAllowedForTier(request.planTier, request.paymentMethod);
      }
      throw new PaymentNotActivatedError();
    },
  };
}
