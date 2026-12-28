import type { PlanTier } from '../../src/config/pricing-config.ts';

export class PaymentNotActivatedError extends Error {
  readonly code = 'PAYMENT_NOT_ACTIVATED';
  readonly httpStatus = 503;

  constructor() {
    super('Pembayaran belum diaktifkan pada rilis ini.');
    this.name = 'PaymentNotActivatedError';
  }
}

export interface CheckoutRequest {
  userId: string;
  planTier: Exclude<PlanTier, 'free'>;
  idempotencyKey: string;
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
    async createCheckout(): Promise<CheckoutResult> {
      throw new PaymentNotActivatedError();
    },
  };
}
