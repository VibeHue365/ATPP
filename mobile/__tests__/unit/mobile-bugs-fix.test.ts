const mockPost = jest.fn();
jest.mock('@/apis/httpClient', () => ({
  __esModule: true,
  default: { post: (...args: unknown[]) => mockPost(...args) },
}));

import { checkoutApi } from '@/apis/checkoutApi';
import { promotionApi } from '@/apis/promotionApi';
import type { CartItem } from '@/types/cart';
import {
  calculateMobileComboDiscount,
  planMobileCheckoutUnits,
} from '@/utils/cartBookingUnits';
import {
  fetchInventoryPages,
  matchesInventoryCode,
} from '@/utils/inventoryLookup';
import { computeMobilePaymentTotals } from '@/utils/paymentTotals';

describe('BUG-NUM-06 payment refund totals', () => {
  it('does not double-count refundedAmount alongside DEPOSIT_REFUND records', () => {
    const totals = computeMobilePaymentTotals([
      { status: 'SUCCESS', purpose: 'FULL_PAYMENT', amount: 740000, refundedAmount: 140000 },
      { status: 'SUCCESS', purpose: 'DEPOSIT_REFUND', amount: 140000 },
      { status: 'PENDING', purpose: 'DEPOSIT_REFUND', amount: 500000 },
    ]);

    expect(totals).toEqual({
      totalPaid: 740000,
      totalRefunded: 140000,
      netSpent: 600000,
    });
  });
});

describe('BUG-HID-05 / BUG-007 combo pricing, comboPromotionId & no fake auto-bundle', () => {
  const comboId = '64b0f000000000000000abcd';
  const comboRental: CartItem = {
    id: 'r-combo',
    itemType: 'PRODUCT',
    comboId,
    productId: '64b0f0000000000000001001',
    name: 'Áo dài vàng',
    basePrice: 200000,
    depositAmount: 140000,
    size: 'M',
    color: 'GOLD',
    rentalType: 'DAILY',
    rentalFrom: '2026-12-20',
    rentalTo: '2026-12-20',
    quantity: 1,
    metadata: {
      providerId: 'shop-1',
      comboPromotionId: comboId,
      comboDiscountPercent: 15,
    },
  };
  const comboPhoto: CartItem = {
    id: 'p-combo',
    itemType: 'PHOTOGRAPHY_PACKAGE',
    comboId,
    photographyPackageId: '64b0f0000000000000002001',
    name: 'Gói chụp Nàng Thơ',
    basePrice: 300000,
    depositAmount: 300000,
    shootDate: '2026-12-20',
    shootTimeSlot: '08:00-10:00',
    shootLocation: 'Đại Nội Huế',
    shootLocationLatitude: 16.4698,
    shootLocationLongitude: 107.5786,
    quantity: 1,
    metadata: {
      providerId: 'shop-1',
      comboPromotionId: comboId,
      comboDiscountPercent: 15,
    },
  };

  beforeEach(() => mockPost.mockReset().mockResolvedValue({ bookingId: 'bk-combo' }));

  it('computes real 15% combo discount and ignores standalone items', () => {
    const comboUnits = planMobileCheckoutUnits([comboRental, comboPhoto]);
    expect(calculateMobileComboDiscount(comboUnits)).toEqual({
      total: 75000,
      percents: [15],
    });

    const standaloneUnits = planMobileCheckoutUnits([
      { ...comboRental, id: 'r-solo', comboId: null, metadata: { providerId: 'shop-1' } },
      { ...comboPhoto, id: 'p-solo', comboId: null, metadata: { providerId: 'shop-2' } },
    ]);
    expect(standaloneUnits.map((u) => u.type)).toEqual([
      'STANDALONE_PHOTO',
      'STANDALONE_RENTAL',
    ]);
    expect(calculateMobileComboDiscount(standaloneUnits)).toEqual({
      total: 0,
      percents: [],
    });
  });

  it('falls back to legacy publishedDiscountPercent saved before this fix (never hardcoded 10%)', () => {
    const legacyUnits = planMobileCheckoutUnits([
      {
        ...comboRental,
        metadata: { providerId: 'shop-1', comboPromotionId: comboId, publishedDiscountPercent: 20 },
      },
      {
        ...comboPhoto,
        metadata: { providerId: 'shop-1', comboPromotionId: comboId, publishedDiscountPercent: 20 },
      },
    ]);
    expect(calculateMobileComboDiscount(legacyUnits)).toEqual({
      total: 100000,
      percents: [20],
    });
  });

  it('forwards valid comboPromotionId to combo hold endpoint and omits it for standalone photo', async () => {
    await checkoutApi.createPhotographyHold(comboPhoto, [comboRental]);
    expect(mockPost.mock.calls[0][0]).toBe('/api/bookings/combo/photography-hold');
    expect(mockPost.mock.calls[0][1].comboPromotionId).toBe(comboId);

    await checkoutApi.createPhotographyHold({ ...comboPhoto, comboId: null, metadata: {} }, []);
    expect(mockPost.mock.calls[1][0]).toBe('/api/bookings/photography/hold');
    expect(mockPost.mock.calls[1][1].comboPromotionId).toBeUndefined();
  });
});

describe('BUG-LOG-13 multi-shop voucher targeting', () => {
  const shopA: CartItem = {
    id: 'r-a',
    itemType: 'PRODUCT',
    productId: 'prod-a',
    name: 'Áo Shop A',
    basePrice: 300000,
    depositAmount: 100000,
    rentalFrom: '2026-12-20',
    rentalTo: '2026-12-20',
    quantity: 1,
    metadata: { providerId: 'shop-a', shopName: 'Shop A' },
  };
  const shopB: CartItem = {
    id: 'r-b',
    itemType: 'PRODUCT',
    productId: 'prod-b',
    name: 'Áo Shop B',
    basePrice: 500000,
    depositAmount: 150000,
    rentalFrom: '2026-12-20',
    rentalTo: '2026-12-20',
    quantity: 1,
    metadata: { providerId: 'shop-b', shopName: 'Shop B' },
  };

  beforeEach(() => mockPost.mockReset());

  it('binds a Shop B voucher to Shop B unitKey instead of idx === 0 (Shop A)', async () => {
    const units = planMobileCheckoutUnits([shopA, shopB]);
    expect(units).toHaveLength(2);

    mockPost
      .mockResolvedValueOnce({
        applicable: [],
        ineligible: [{ promotion: { code: 'SHOPB50', name: 'Ưu đãi Shop B' }, reason: 'Không áp dụng cho shop này' }],
      })
      .mockResolvedValueOnce({
        applicable: [{ promotion: { code: 'SHOPB50', name: 'Ưu đãi Shop B' }, discountAmount: 50000 }],
        ineligible: [],
      });

    const applied = await promotionApi.applyToUnits('shopb50', units);
    expect(applied.code).toBe('SHOPB50');
    expect(applied.discountAmount).toBe(50000);
    expect(applied.targetUnitKey).toBe(units[1].unitKey);
    expect(applied.targetUnitLabel).toContain('Shop B');
  });

  it('clarifies per-order minOrderValue when combined cart subtotal meets threshold', async () => {
    const units = planMobileCheckoutUnits([shopA, shopB]);
    mockPost.mockResolvedValue({
      applicable: [],
      ineligible: [
        {
          promotion: { code: 'BIG600', name: 'Giảm 60k', minOrderValue: 600000 },
          reason: 'Đơn hàng tối thiểu 600.000đ',
        },
      ],
    });

    await expect(promotionApi.applyToUnits('BIG600', units)).rejects.toThrow(
      'Áp dụng theo từng đơn tách riêng: cần tối thiểu 600.000đ trong cùng 1 đơn hàng.',
    );
  });
});

describe('BUG-LOG-16b inventory pagination helper', () => {
  it('loads multiple pages beyond 100 items and keeps real total', async () => {
    const fetchPage = jest.fn(async ({ page, limit }: { page: number; limit: number }) => {
      if (page === 1) {
        return {
          total: 105,
          items: Array.from({ length: limit }, (_, i) => ({ _id: `id-${i + 1}`, sku: `SKU-${i + 1}` })),
        };
      }
      return {
        total: 105,
        items: Array.from({ length: 5 }, (_, i) => ({ _id: `id-${101 + i}`, sku: `SKU-${101 + i}` })),
      };
    });

    const result = await fetchInventoryPages(fetchPage, 100, 5);
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(result.total).toBe(105);
    expect(result.items).toHaveLength(105);
    expect(result.items.some((chip) => matchesInventoryCode(chip, 'SKU-105'))).toBe(true);
  });
});
