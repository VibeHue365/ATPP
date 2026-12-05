import { describe, expect, it } from 'vitest';
import {
  computeCustomerTier,
  mergeFreshProviderOrder,
} from '../src/features/provider-dashboard/orders/utils/customerTier';

describe('computeCustomerTier & mergeFreshProviderOrder', () => {
  it('classifies customers honestly from non-cancelled booking history', () => {
    const firstOrder = { _id: '1', customerId: 'cust-1', rawStatus: 'CONFIRMED' };
    expect(computeCustomerTier(firstOrder, [firstOrder]).label).toBe('Khách hàng mới (1 đơn)');

    const cancelledExtra = { _id: '2', customerId: 'cust-1', rawStatus: 'CANCELLED' };
    expect(computeCustomerTier(firstOrder, [firstOrder, cancelledExtra]).label).toBe(
      'Khách hàng mới (1 đơn)',
    );

    const returningOrders = [
      firstOrder,
      { _id: '3', customerId: 'cust-1', rawStatus: 'COMPLETED' },
      { _id: '4', customerId: 'cust-1', rawStatus: 'PICKED_UP' },
    ];
    expect(computeCustomerTier(firstOrder, returningOrders).label).toBe('Khách quay lại (3 đơn)');

    const loyalOrders = [
      ...returningOrders,
      { _id: '5', customerId: 'cust-1', rawStatus: 'COMPLETED' },
      { _id: '6', customerId: 'cust-1', rawStatus: 'COMPLETED' },
    ];
    const loyal = computeCustomerTier(firstOrder, loyalOrders);
    expect(loyal.isLoyal).toBe(true);
    expect(loyal.label).toBe('★ Khách hàng thân thiết (5 đơn)');
  });

  it('preserves mapped customerPhone and customerEmail when merging raw /api/bookings/:id response', () => {
    const mapped = {
      _id: 'b1',
      id: '#TH-001',
      customerName: 'Ding Le',
      customerPhone: '0905123456',
      customerEmail: 'dingle@example.vn',
      customerInitials: 'DL',
      rawStatus: 'PICKUP_PENDING',
      status: 'CHỜ NHẬN ĐỒ',
      total: '500.000đ',
      orderDate: '05/12/2026',
    };
    const rawFresh = {
      _id: 'b1',
      status: 'PICKUP_PENDING',
      customerId: '660000000000000000000001',
      identityCounterVerification: { verified: true },
    };

    const merged = mergeFreshProviderOrder(mapped, rawFresh);
    expect(merged.customerPhone).toBe('0905123456');
    expect(merged.customerEmail).toBe('dingle@example.vn');
    expect(merged.customerName).toBe('Ding Le');
    expect(merged.identityCounterVerification).toEqual({ verified: true });
  });
});
