import { describe, expect, it } from 'vitest';
import { computeMonthlyNetSpending, computePaymentTotals } from '../src/features/profile/utils/paymentTotals';

const payments = [
  // Rental paid in full (price 500k + refundable deposit 2M), deposit returned after the return.
  { purpose: 'FULL_PAYMENT', status: 'SUCCESS', amount: 2_500_000, paidAt: '2026-07-03T10:00:00Z' },
  { purpose: 'DEPOSIT_REFUND', status: 'SUCCESS', amount: 2_000_000, paidAt: '2026-07-08T10:00:00Z' },
  // Booking cancelled: the deposit was paid, then fully refunded.
  { purpose: 'DEPOSIT_PAYMENT', status: 'PAID', amount: 300_000, paidAt: '2026-12-01T10:00:00Z' },
  { purpose: 'DEPOSIT_REFUND', status: 'SUCCESS', amount: 300_000, paidAt: '2026-12-02T10:00:00Z' },
  // Failed / cancelled attempts never count.
  { purpose: 'DEPOSIT_PAYMENT', status: 'CANCELLED', amount: 15_999, createdAt: '2026-12-02T10:00:00Z' },
  { purpose: 'DEPOSIT_REFUND', status: 'PENDING', amount: 100_000, createdAt: '2026-12-02T10:00:00Z' },
];

describe('Customer spending (profile overview and payments tab)', () => {
  it('counts only successful payments and refunds, and spending is paid minus refunded', () => {
    expect(computePaymentTotals(payments)).toEqual({
      totalPaid: 2_800_000,
      totalRefunded: 2_300_000,
      netSpent: 500_000,
      successfulPaymentCount: 2,
      successfulRefundCount: 2,
    });
  });

  it('spreads net spending over the months the money moved, never below zero', () => {
    const months = computeMonthlyNetSpending(payments, 2026);
    expect(months[6]).toBe(500_000); // July: 2.5M paid, 2M deposit returned
    expect(months[11]).toBe(0); // December: cancelled booking, fully refunded
    expect(months.reduce((a, b) => a + b, 0)).toBe(500_000);
    expect(computeMonthlyNetSpending(payments, 2025).every((m) => m === 0)).toBe(true);
  });
});
