import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ProviderOrderFilterModal } from '@/components/provider/orders/ProviderOrderFilterModal';
import { DEFAULT_PROVIDER_ORDER_FILTERS } from '@/utils/providerOrderFilters';

describe('ProviderOrderFilterModal', () => {
  const orders = [
    {
      _id: 'o-1',
      bookingCode: 'VH-001',
      bookingType: 'AODAI_RENTAL',
      status: 'CONFIRMED',
      createdAt: '2026-12-02T05:00:00.000Z',
      pricingSummary: { grandTotal: 400000 },
      items: [{ _id: 'i1', itemType: 'PRODUCT', rentalFulfillment: { status: 'PENDING' } }],
    },
    {
      _id: 'o-2',
      bookingCode: 'VH-002',
      bookingType: 'COMBO',
      status: 'OVERDUE',
      createdAt: '2026-12-01T05:00:00.000Z',
      pricingSummary: { grandTotal: 1800000 },
      overdueTracking: { isOverdue: true, minutesOverdue: 120 },
      items: [
        { _id: 'i2', itemType: 'PRODUCT', rentalFulfillment: { status: 'PICKED_UP' } },
        { _id: 'i3', itemType: 'PHOTOGRAPHY_PACKAGE' },
      ],
    },
    {
      _id: 'o-3',
      bookingCode: 'VH-003',
      bookingType: 'PHOTOGRAPHY',
      status: 'DEPOSIT_PAID',
      createdAt: '2026-12-02T08:00:00.000Z',
      pricingSummary: { grandTotal: 950000 },
      items: [{ _id: 'i4', itemType: 'PHOTOGRAPHY_PACKAGE' }],
    },
  ];

  it('previews matching count dynamically and applies selected filters', async () => {
    const onApply = jest.fn();
    const onClose = jest.fn();

    const screen = await render(
      <ProviderOrderFilterModal
        visible
        orders={orders}
        activeTab="all"
        searchQuery=""
        filters={DEFAULT_PROVIDER_ORDER_FILTERS}
        onApply={onApply}
        onClose={onClose}
      />,
    );

    expect(screen.getByText('Áp dụng (3 đơn)')).toBeTruthy();

    await fireEvent.press(screen.getByText('Combo'));
    await fireEvent.press(screen.getByText('Đơn quá hạn trả'));
    await fireEvent.press(screen.getByText('Giá trị đơn cao → thấp'));

    expect(screen.getByText('Áp dụng (1 đơn)')).toBeTruthy();

    await fireEvent.press(screen.getByText('Áp dụng (1 đơn)'));
    expect(onApply).toHaveBeenCalledWith({
      serviceType: 'COMBO',
      timeRange: 'ALL',
      attentionFilter: 'OVERDUE',
      sortBy: 'VALUE_DESC',
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('resets draft filters back to defaults cleanly', async () => {
    const onApply = jest.fn();
    const onClose = jest.fn();

    const screen = await render(
      <ProviderOrderFilterModal
        visible
        orders={orders}
        activeTab="all"
        searchQuery=""
        filters={{
          serviceType: 'COMBO',
          timeRange: 'ALL',
          attentionFilter: 'OVERDUE',
          sortBy: 'NEWEST',
        }}
        onApply={onApply}
        onClose={onClose}
      />,
    );

    expect(screen.getByText('Áp dụng (1 đơn)')).toBeTruthy();

    await fireEvent.press(screen.getByText('Đặt lại'));
    expect(screen.getByText('Áp dụng (3 đơn)')).toBeTruthy();

    await fireEvent.press(screen.getByText('Áp dụng (3 đơn)'));
    expect(onApply).toHaveBeenCalledWith(DEFAULT_PROVIDER_ORDER_FILTERS);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
