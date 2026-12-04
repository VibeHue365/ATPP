/**
 * One definition of "money spent" for the customer profile, shared by the overview (total spending,
 * monthly chart, membership tier) and the payments tab.
 *
 * Spent = successful payments - successful refunds (deposit returns and cancellation refunds).
 * Booking totals are not used: they include the rental deposit that is refunded after the return,
 * and a booking that is only deposit-paid would count at its full price.
 */

export interface PaymentRecord {
  purpose?: string;
  status?: string;
  amount?: number;
  paidAt?: string | Date | null;
  createdAt?: string | Date | null;
}

export const isRefundPayment = (p: PaymentRecord) => p.purpose === 'DEPOSIT_REFUND';
export const isSuccessfulPayment = (p: PaymentRecord) => p.status === 'SUCCESS' || p.status === 'PAID';

export interface PaymentTotals {
  totalPaid: number;
  totalRefunded: number;
  netSpent: number;
  successfulPaymentCount: number;
  successfulRefundCount: number;
}

export function computePaymentTotals(payments: PaymentRecord[]): PaymentTotals {
  let totalPaid = 0;
  let totalRefunded = 0;
  let successfulPaymentCount = 0;
  let successfulRefundCount = 0;
  for (const p of payments) {
    if (!isSuccessfulPayment(p)) continue;
    const amount = Number(p.amount) || 0;
    if (isRefundPayment(p)) {
      totalRefunded += amount;
      successfulRefundCount += 1;
    } else {
      totalPaid += amount;
      successfulPaymentCount += 1;
    }
  }
  return {
    totalPaid,
    totalRefunded,
    netSpent: Math.max(0, totalPaid - totalRefunded),
    successfulPaymentCount,
    successfulRefundCount,
  };
}

/** Net spending per month of `year` (index 0 = January), by the date the money moved. */
export function computeMonthlyNetSpending(payments: PaymentRecord[], year: number): number[] {
  const months = Array.from({ length: 12 }, () => 0);
  for (const p of payments) {
    if (!isSuccessfulPayment(p)) continue;
    const date = new Date((p.paidAt || p.createdAt) as string);
    if (Number.isNaN(date.getTime()) || date.getFullYear() !== year) continue;
    const amount = Number(p.amount) || 0;
    months[date.getMonth()] += isRefundPayment(p) ? -amount : amount;
  }
  // A month with more refunds than payments (deposit returned later) shows as 0, not negative.
  return months.map((value) => Math.max(0, value));
}

export function computeYearlyNetSpent(payments: PaymentRecord[], year: number): number {
  let paid = 0;
  let refunded = 0;
  for (const p of payments) {
    if (!isSuccessfulPayment(p)) continue;
    const date = new Date((p.paidAt || p.createdAt) as string);
    if (Number.isNaN(date.getTime()) || date.getFullYear() !== year) continue;
    const amount = Number(p.amount) || 0;
    if (isRefundPayment(p)) {
      refunded += amount;
    } else {
      paid += amount;
    }
  }
  return Math.max(0, paid - refunded);
}
