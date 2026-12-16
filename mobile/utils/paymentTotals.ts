import type { PaymentHistoryItem } from '@/apis/paymentApi';

export const isRefundPurpose = (value?: string): boolean => {
  const normalized = String(value || '').toUpperCase();
  return normalized.includes('REFUND');
};

export const isSuccessfulPayment = (status?: string): boolean => {
  const normalized = String(status || '').toUpperCase();
  return normalized === 'SUCCESS' || normalized === 'PAID';
};

export interface MobilePaymentTotals {
  totalPaid: number;
  totalRefunded: number;
  netSpent: number;
}

/**
 * Matches Web (`frontend/src/features/profile/utils/paymentTotals.ts`):
 * `GET /payments/history` returns both original payments (which carry `refundedAmount`)
 * and separate `DEPOSIT_REFUND` entries. Summing both `refundedAmount` and refund rows
 * double-counts every refund, so only refund-purpose rows contribute to `totalRefunded`.
 */
export function computeMobilePaymentTotals(
  items: Pick<PaymentHistoryItem, 'purpose' | 'status' | 'amount' | 'refundedAmount'>[],
): MobilePaymentTotals {
  let totalPaid = 0;
  let totalRefunded = 0;

  for (const item of items) {
    if (!isSuccessfulPayment(item.status)) continue;
    const amount = Number(item.amount || 0);
    if (isRefundPurpose(item.purpose)) {
      totalRefunded += amount;
    } else {
      totalPaid += amount;
    }
  }

  return {
    totalPaid,
    totalRefunded,
    netSpent: Math.max(0, totalPaid - totalRefunded),
  };
}
