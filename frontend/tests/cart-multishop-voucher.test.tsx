import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  aggregateUnitVoucherResults,
  planCartBookingUnits,
} from '../src/pages/cart/utils/cartBookingUnits';
import {
  VoucherPickerModal,
  type ApplicableVoucherItem,
  type IneligibleVoucherItem,
} from '../src/pages/cart/components/VoucherPickerModal';
import type { EnrichedCartItem } from '../src/pages/cart/types';

const makeRentalItem = (overrides: Partial<EnrichedCartItem>): EnrichedCartItem => ({
  id: 'cart-1',
  itemType: 'PRODUCT',
  productId: '507f1f77bcf86cd799439011',
  providerId: 'shop-a',
  providerName: 'Áo Dài Huế Xưa',
  name: 'Áo Dài Gấm Đỏ',
  productName: 'Áo Dài Gấm Đỏ',
  basePrice: 300000,
  depositAmount: 200000,
  quantity: 1,
  rentalFrom: '2026-12-10',
  rentalTo: '2026-12-11',
  size: 'M',
  color: 'Đỏ',
  ...overrides,
} as EnrichedCartItem);

const makePhotoItem = (overrides: Partial<EnrichedCartItem>): EnrichedCartItem => ({
  id: 'photo-1',
  itemType: 'PHOTOGRAPHY_PACKAGE',
  photographyPackageId: '507f1f77bcf86cd799439099',
  providerId: 'studio-1',
  photographerName: 'Studio Đại Nội',
  packageName: 'Gói Chụp Hoàng Thành',
  basePrice: 800000,
  depositAmount: 240000,
  quantity: 1,
  shootDate: '2026-12-10',
  shootTimeSlot: '08:00-10:00',
  shootLocation: 'Đại Nội Huế',
  ...overrides,
} as EnrichedCartItem);

describe('Multi-shop & Multi-unit Cart Voucher Planning (Mức 1)', () => {
  it('routes Shop A voucher strictly to Shop A unit even when Shop B is unit 1', () => {
    const shopBItem = makeRentalItem({
      id: 'item-b',
      providerId: 'shop-b',
      providerName: 'Tiệm Áo Dài Sông Hương',
      basePrice: 400000,
    });
    const shopAItem = makeRentalItem({
      id: 'item-a',
      providerId: 'shop-a',
      providerName: 'Áo Dài Huế Xưa',
      basePrice: 300000,
    });

    const units = planCartBookingUnits([shopBItem, shopAItem], []);
    expect(units).toHaveLength(2);
    expect(units[0].rentalBatch?.providerId).toBe('shop-b');
    expect(units[1].rentalBatch?.providerId).toBe('shop-a');

    const shopAVoucherPromo = {
      _id: 'promo-shop-a',
      code: 'SHOPA20',
      name: 'Giảm 20% riêng Áo Dài Huế Xưa',
      discountType: 'PERCENTAGE' as const,
      discountValue: 20,
      minOrderValue: 100000,
      endDate: '2027-12-31T00:00:00.000Z',
      scope: 'SHOP',
      providerId: 'shop-a',
      providerName: 'Áo Dài Huế Xưa',
    };

    const merged = aggregateUnitVoucherResults([
      {
        unit: units[0], // Shop B unit -> Shop A voucher ineligible
        applicable: [],
        ineligible: [
          {
            promotion: shopAVoucherPromo,
            reason: 'Mã giảm giá này chỉ áp dụng cho sản phẩm của cửa hàng Áo Dài Huế Xưa.',
          },
        ],
      },
      {
        unit: units[1], // Shop A unit -> Shop A voucher applicable (-60k)
        applicable: [
          {
            promotion: shopAVoucherPromo,
            discountAmount: 60000,
            platformSubsidyAmount: 0,
            finalGrandTotal: 440000,
            isBestDeal: true,
          },
        ],
        ineligible: [],
      },
    ]);

    expect(merged.applicable).toHaveLength(1);
    expect(merged.ineligible).toHaveLength(0);
    expect(merged.applicable[0].promotion.code).toBe('SHOPA20');
    expect(merged.applicable[0].targetUnitKey).toBe(units[1].unitKey);
    expect(merged.applicable[0].targetUnitNumber).toBe(2);
    expect(merged.applicable[0].discountAmount).toBe(60000);
    expect(merged.applicable[0].isMultiUnitCart).toBe(true);
  });

  it('picks the highest-discount unit for a platform voucher across multiple shops', () => {
    const unitB = makeRentalItem({
      id: 'item-b',
      providerId: 'shop-b',
      providerName: 'Shop B',
      basePrice: 400000,
    });
    const unitA = makeRentalItem({
      id: 'item-a',
      providerId: 'shop-a',
      providerName: 'Shop A',
      basePrice: 500000,
    });

    const units = planCartBookingUnits([unitB, unitA], []);
    const platformPromo = {
      _id: 'promo-plat',
      code: 'VIBEHUE20',
      name: 'Giảm 20% toàn sàn',
      discountType: 'PERCENTAGE' as const,
      discountValue: 20,
      maxDiscountAmount: 150000,
      minOrderValue: 300000,
      endDate: '2027-12-31T00:00:00.000Z',
      scope: 'PLATFORM',
      providerId: null,
      providerName: null,
    };

    const merged = aggregateUnitVoucherResults([
      {
        unit: units[0], // 400k -> -80k
        applicable: [
          {
            promotion: platformPromo,
            discountAmount: 80000,
            platformSubsidyAmount: 0,
            finalGrandTotal: 520000,
            isBestDeal: true,
          },
        ],
        ineligible: [],
      },
      {
        unit: units[1], // 500k -> -100k (better!)
        applicable: [
          {
            promotion: platformPromo,
            discountAmount: 100000,
            platformSubsidyAmount: 0,
            finalGrandTotal: 600000,
            isBestDeal: true,
          },
        ],
        ineligible: [],
      },
    ]);

    expect(merged.applicable).toHaveLength(1);
    expect(merged.applicable[0].targetUnitKey).toBe(units[1].unitKey);
    expect(merged.applicable[0].discountAmount).toBe(100000);
    expect(merged.applicable[0].isBestDeal).toBe(true);
  });

  it('explains per-order minOrderValue when 2 separate shops sum above minOrderValue but neither meets it alone', () => {
    const unit1 = makeRentalItem({
      id: 'item-1',
      providerId: 'shop-a',
      providerName: 'Shop A',
      basePrice: 200000,
    });
    const unit2 = makeRentalItem({
      id: 'item-2',
      providerId: 'shop-b',
      providerName: 'Shop B',
      basePrice: 200000,
    });

    const units = planCartBookingUnits([unit1, unit2], []);
    const platformPromo = {
      _id: 'promo-min300',
      code: 'VIBEHUE20',
      name: 'Giảm 20% đơn từ 300k',
      discountType: 'PERCENTAGE' as const,
      discountValue: 20,
      minOrderValue: 300000,
      endDate: '2027-12-31T00:00:00.000Z',
      scope: 'PLATFORM',
      providerId: null,
      providerName: null,
    };

    const merged = aggregateUnitVoucherResults(
      units.map((unit) => ({
        unit,
        applicable: [],
        ineligible: [
          {
            promotion: platformPromo,
            reason: 'Đơn hàng cần đạt tối thiểu 300.000đ dịch vụ áp dụng mã này.',
          },
        ],
      })),
    );

    expect(merged.applicable).toHaveLength(0);
    expect(merged.ineligible).toHaveLength(1);
    expect(merged.ineligible[0].reason).toContain('từng đơn tách riêng');
    expect(merged.ineligible[0].reason).toContain('300.000đ');
  });

  it('keeps standalone Ao Dai and standalone Photography as separate non-COMBO booking types', () => {
    const rental = makeRentalItem({ id: 'r-1', comboPromotionId: undefined });
    const photo = makePhotoItem({ id: 'p-1', comboPromotionId: undefined });

    const units = planCartBookingUnits([rental, photo], []);
    expect(units).toHaveLength(2);
    expect(units.map((u) => u.bookingType).sort()).toEqual(['AODAI_RENTAL', 'PHOTOGRAPHY']);
  });

  it('VoucherPickerModal shows issuing shop badge, target unit label, and rejects cross-shop manual entry', async () => {
    const applicableList: ApplicableVoucherItem[] = [
      {
        promotion: {
          _id: 'p1',
          code: 'SHOPA20',
          name: 'Giảm 20% Áo Dài Huế Xưa',
          discountType: 'PERCENTAGE',
          discountValue: 20,
          minOrderValue: 100000,
          endDate: '2027-12-31T00:00:00.000Z',
          scope: 'SHOP',
          providerId: 'shop-a',
          providerName: 'Áo Dài Huế Xưa',
        },
        discountAmount: 60000,
        platformSubsidyAmount: 0,
        finalGrandTotal: 440000,
        isBestDeal: true,
        targetUnitKey: 'RENTAL:shop-a___2026-12-10___2026-12-11',
        targetUnitLabel: 'Đơn 2 · Áo Dài Huế Xưa (10/12/2026)',
        isMultiUnitCart: true,
      },
    ];
    const ineligibleList: IneligibleVoucherItem[] = [
      {
        promotion: {
          _id: 'p2',
          code: 'OTHER15',
          name: 'Giảm 15% Tiệm Khác',
          discountType: 'PERCENTAGE',
          discountValue: 15,
          minOrderValue: 0,
          endDate: '2027-12-31T00:00:00.000Z',
          scope: 'SHOP',
          providerId: 'shop-c',
          providerName: 'Áo Dài Cố Đô',
        },
        reason: 'Mã giảm giá này chỉ áp dụng cho sản phẩm của cửa hàng Áo Dài Cố Đô.',
      },
    ];

    render(
      <VoucherPickerModal
        isOpen={true}
        onClose={vi.fn()}
        applicableList={applicableList}
        ineligibleList={ineligibleList}
        selectedVoucherCode={null}
        onSelectVoucher={vi.fn()}
      />,
    );

    expect(screen.getByText('Áo Dài Huế Xưa')).toBeTruthy();
    expect(screen.getByText(/Áp dụng cho: Đơn 2 · Áo Dài Huế Xưa/i)).toBeTruthy();

    // Manually entering Shop C's voucher shows exact cross-shop error
    const input = screen.getByPlaceholderText(/Nhập mã voucher/i);
    fireEvent.change(input, { target: { value: 'OTHER15' } });
    fireEvent.submit(input.closest('form')!);

    expect(
      await screen.findByText(/chỉ áp dụng cho sản phẩm của cửa hàng Áo Dài Cố Đô/i),
    ).toBeTruthy();
  });
});
