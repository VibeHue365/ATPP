import httpClient from '@/apis/httpClient';
import type { CartItem } from '@/types/cart';
import {
  getUnitBookingType,
  getUnitDisplayLabel,
  getUnitItems,
  getUnitServiceSubtotal,
  type PlannedBookingUnit,
} from '@/utils/cartBookingUnits';

export type PromotionBookingType = 'AODAI_RENTAL' | 'PHOTOGRAPHY' | 'COMBO';

export interface PromotionValidation {
  id?: string;
  code: string;
  name: string;
  discountType: 'PERCENTAGE' | 'FIXED_AMOUNT';
  discountValue: number;
  maxDiscountAmount?: number | null;
  minOrderValue?: number;
}

/** A voucher the backend accepted for a specific booking unit, with its calculated discount. */
export interface AppliedPromotion {
  code: string;
  name: string;
  discountAmount: number;
  targetUnitKey?: string;
  targetUnitLabel?: string;
}

interface ApplicablePromotionsResponse {
  applicable?: Array<{ promotion: PromotionValidation; discountAmount: number }>;
  ineligible?: Array<{ promotion: PromotionValidation; reason: string }>;
}

export interface PublicPromotion {
  _id: string;
  code: string;
  name: string;
  description?: string;
  discountType: 'PERCENTAGE' | 'FIXED_AMOUNT';
  discountValue: number;
  maxDiscountAmount?: number | null;
  minOrderValue?: number;
  startDate?: string;
  endDate?: string;
  providerId?: string | null;
}

/** Same booking type rule as the web cart. */
export function promotionBookingType(items: CartItem[]): PromotionBookingType {
  const hasPhoto = items.some((item) => item.itemType === 'PHOTOGRAPHY_PACKAGE');
  const hasRental = items.some((item) => item.itemType === 'PRODUCT');
  return hasPhoto && hasRental ? 'COMBO' : hasPhoto ? 'PHOTOGRAPHY' : 'AODAI_RENTAL';
}

function toApplicablePayloadItems(
  items: CartItem[],
  comboDiscountPercent = 0,
) {
  const pct = Math.max(0, Math.min(100, comboDiscountPercent));
  return items
    .filter(
      (item) =>
        item.itemType === 'PRODUCT' || item.itemType === 'PHOTOGRAPHY_PACKAGE',
    )
    .map((item) => ({
      id: item.id,
      productId: item.productId ?? undefined,
      photographyPackageId: item.photographyPackageId ?? undefined,
      providerId: String(item.metadata?.providerId ?? ''),
      itemType: item.itemType,
      unitPrice: item.basePrice ?? 0,
      quantity: item.quantity || 1,
      depositAmount: item.depositAmount ?? 0,
      ...(pct > 0
        ? {
            comboDiscountAmount: Math.round(
              (item.basePrice ?? 0) * (item.quantity || 1) * (pct / 100),
            ),
          }
        : {}),
    }));
}

function getReasonPriority(reason: string): number {
  if (reason.includes('tối thiểu')) return 3;
  if (
    reason.includes('hình thức đặt lịch') ||
    reason.includes('khách hàng mới') ||
    reason.includes('hạng thành viên') ||
    reason.includes('hết lượt')
  ) {
    return 2;
  }
  return 1;
}

export const promotionApi = {
  /** Checks a typed code against `/promotions/applicable`, the endpoint the web cart uses. */
  apply: async (code: string, items: CartItem[]): Promise<AppliedPromotion> => {
    const normalized = code.trim().toUpperCase();
    const eligibleItems = items.filter(
      (item) =>
        item.itemType === 'PRODUCT' || item.itemType === 'PHOTOGRAPHY_PACKAGE',
    );
    const result = await httpClient.post<never, ApplicablePromotionsResponse>(
      '/promotions/applicable',
      {
        bookingType: promotionBookingType(eligibleItems),
        items: toApplicablePayloadItems(eligibleItems),
        travelFee: 0,
        serviceFee: 0,
      },
    );
    const match = result.applicable?.find(
      (entry) => entry.promotion.code.toUpperCase() === normalized,
    );
    if (match) {
      return {
        code: match.promotion.code,
        name: match.promotion.name,
        discountAmount: match.discountAmount,
      };
    }
    const rejected = result.ineligible?.find(
      (entry) => entry.promotion.code.toUpperCase() === normalized,
    );
    throw new Error(
      rejected?.reason || 'Mã ưu đãi không tồn tại hoặc đã hết hạn',
    );
  },

  /**
   * Evaluates a voucher per real booking unit (matching Web Cart `BUG-LOG-13` fix) so
   * shop-specific vouchers bind strictly to their own shop/unit instead of `idx === 0`.
   */
  applyToUnits: async (
    code: string,
    units: PlannedBookingUnit[],
  ): Promise<AppliedPromotion> => {
    const normalized = code.trim().toUpperCase();
    if (!units.length) {
      throw new Error('Giỏ hàng không còn dịch vụ hợp lệ.');
    }

    const evaluations = await Promise.all(
      units.map(async (unit, index) => {
        const result = await httpClient.post<never, ApplicablePromotionsResponse>(
          '/promotions/applicable',
          {
            bookingType: getUnitBookingType(unit),
            items: toApplicablePayloadItems(
              getUnitItems(unit),
              unit.type === 'COMBO' ? unit.comboDiscountPercent : 0,
            ),
            travelFee: 0,
            serviceFee: 0,
          },
        );
        return { unit, index, result };
      }),
    );

    let bestMatch: AppliedPromotion | null = null;
    for (const { unit, index, result } of evaluations) {
      const match = result.applicable?.find(
        (entry) => entry.promotion.code.toUpperCase() === normalized,
      );
      if (!match) continue;
      if (!bestMatch || match.discountAmount > bestMatch.discountAmount) {
        bestMatch = {
          code: match.promotion.code,
          name: match.promotion.name,
          discountAmount: match.discountAmount,
          targetUnitKey: unit.unitKey,
          targetUnitLabel: getUnitDisplayLabel(unit, index),
        };
      }
    }

    if (bestMatch) return bestMatch;

    const isMultiUnit = units.length > 1;
    const combinedSubTotal = units.reduce(
      (sum, unit) => sum + getUnitServiceSubtotal(unit),
      0,
    );
    let bestReason = '';
    let bestPriority = 0;
    for (const { result } of evaluations) {
      const rejected = result.ineligible?.find(
        (entry) => entry.promotion.code.toUpperCase() === normalized,
      );
      if (!rejected) continue;
      let reason = rejected.reason || 'Không đủ điều kiện áp dụng cho đơn hàng này';
      const minOrderValue = Number(rejected.promotion.minOrderValue ?? 0);
      if (
        isMultiUnit &&
        reason.includes('tối thiểu') &&
        minOrderValue > 0 &&
        combinedSubTotal >= minOrderValue
      ) {
        reason = `Áp dụng theo từng đơn tách riêng: cần tối thiểu ${new Intl.NumberFormat('vi-VN').format(minOrderValue)}đ trong cùng 1 đơn hàng.`;
      }
      const priority = getReasonPriority(reason);
      if (priority > bestPriority) {
        bestPriority = priority;
        bestReason = reason;
      }
    }

    throw new Error(bestReason || 'Mã ưu đãi không tồn tại hoặc đã hết hạn');
  },

  validate: (code: string, orderValue: number, providerIds: string[]) =>
    httpClient.post<never, PromotionValidation>('/promotions/validate', {
      code,
      orderValue,
      providerIds,
    }),
  listPublic: () =>
    httpClient.get<never, PublicPromotion[]>('/promotions/public'),
  listByProvider: (providerId: string) =>
    httpClient.get<never, PublicPromotion[]>(
      `/promotions/provider-promotions/${providerId}`,
    ),
};
