// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { calculateCartTotals } from '../src/pages/cart/utils/cartCalculations';
import { planCartBookingUnits } from '../src/pages/cart/utils/cartBookingUnits';
import { CartOrderSummary } from '../src/pages/cart/components/CartOrderSummary';
import type { CartItemGroup, EnrichedCartItem } from '../src/pages/cart/types';

afterEach(() => {
  cleanup();
});

const buildComboItems = (comboDiscountPercent = 15, quantity = 1): EnrichedCartItem[] => [
  {
    id: 'combo-aodai-1',
    itemType: 'PRODUCT',
    productId: 'prod-1',
    productName: 'Mây Trắng Ngàn Năm',
    providerId: 'shop-1',
    providerName: 'Shop Huế',
    rentalType: 'DAILY',
    rentalFrom: '2026-12-17',
    rentalTo: '2026-12-17',
    quantity,
    size: 'L',
    color: 'RED',
    basePrice: 200000,
    depositAmount: 140000,
    comboPromotionId: 'combo-15',
    comboDiscountPercent,
    image: '/aodai.png',
  },
  {
    id: 'combo-photo-1',
    itemType: 'PHOTOGRAPHY_PACKAGE',
    photographyPackageId: 'pkg-1',
    packageName: 'Dáng Ngọc Cố Đô',
    photographerName: 'HueChillChill',
    providerId: 'photo-1',
    providerName: 'HueChillChill',
    shootDate: '2026-12-17',
    shootTimeSlot: '08:00 - 13:00',
    quantity: 1,
    basePrice: 300000,
    depositAmount: 0,
    comboPromotionId: 'combo-15',
    comboDiscountPercent,
    image: '/photo.png',
  },
];

describe('cart combo pricing and summary', () => {
  it('computes 15% combo totals coherently without double-subtracting combo discount', () => {
    const items = buildComboItems(15, 1);
    const totals = calculateCartTotals(items, items.map((i) => i.id));

    expect(totals.totalProductRental).toBe(200000);
    expect(totals.totalPhotographerFee).toBe(300000);
    expect(totals.totalProductDeposit).toBe(140000);
    expect(totals.grandTotal).toBe(500000);
    expect(totals.comboDiscountTotal).toBe(75000);
    expect(totals.depositToPayNow).toBe(565000);
  });

  it('does not fall back to 50% when comboDiscountPercent is 0', () => {
    const items = buildComboItems(0, 1);
    const totals = calculateCartTotals(items, items.map((i) => i.id));

    expect(totals.comboDiscountTotal).toBe(0);
    expect(totals.grandTotal).toBe(500000);
    expect(totals.depositToPayNow).toBe(640000);
  });

  it('scales combo discount with item quantity and forwards comboDiscountAmount in voucher units', () => {
    const items = buildComboItems(15, 2);
    const totals = calculateCartTotals(items, items.map((i) => i.id));

    expect(totals.totalProductRental).toBe(400000);
    expect(totals.totalPhotographerFee).toBe(300000);
    expect(totals.comboDiscountTotal).toBe(105000);

    const units = planCartBookingUnits(items, []);
    expect(units).toHaveLength(1);
    expect(units[0].applicableItems[0].comboDiscountAmount).toBe(60000);
    expect(units[0].applicableItems[1].comboDiscountAmount).toBe(45000);
  });

  it('renders itemized breakdown in CartOrderSummary and omits empty green box when checkedGroups is empty', () => {
    const items = buildComboItems(15, 1);
    const totals = calculateCartTotals(items, items.map((i) => i.id));
    const checkedGroups: CartItemGroup[] = [
      {
        id: 'combo-combo-15',
        title: 'GÓI COMBO TRỌN GÓI',
        type: 'SUCCESS',
        items,
      },
    ];

    render(
      <CartOrderSummary
        selectedItemsCount={items.length}
        totals={totals}
        checkedGroups={checkedGroups}
        hasRentalProduct={true}
        hasCityMismatch={false}
        isLoading={false}
        onCheckout={vi.fn()}
      />,
    );

    expect(screen.getByText('Tiền thuê Áo dài')).toBeTruthy();
    expect(screen.getByText('Phí Thợ chụp ảnh')).toBeTruthy();
    expect(screen.getByText('500.000đ')).toBeTruthy();
    expect(screen.getByText('-75.000đ')).toBeTruthy();
    expect(screen.getByText('565.000đ')).toBeTruthy();
    expect(screen.getByText(/Cửa hàng giảm 15% áo dài \(-30\.000đ\)/)).toBeTruthy();
    expect(screen.getByText(/Thợ ảnh giảm 15% gói chụp \(-45\.000đ\)/)).toBeTruthy();

    cleanup();

    const { container } = render(
      <CartOrderSummary
        selectedItemsCount={items.length}
        totals={totals}
        checkedGroups={[]}
        hasRentalProduct={true}
        hasCityMismatch={false}
        isLoading={false}
        onCheckout={vi.fn()}
      />,
    );

    const hasEmptyGreenBox = Array.from(container.querySelectorAll('div')).some(
      (div) => div.style.backgroundColor === 'rgb(232, 248, 245)',
    );
    expect(hasEmptyGreenBox).toBe(false);
  });
});
