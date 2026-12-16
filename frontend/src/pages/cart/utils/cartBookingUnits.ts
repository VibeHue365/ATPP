import type { EnrichedCartItem } from '../types';
import type {
  ApplicableVoucherItem,
  IneligibleVoucherItem,
} from '../components/VoucherPickerModal';

export interface ApplicableUnitPayloadItem {
  id: string;
  productId?: string;
  photographyPackageId?: string;
  providerId: string;
  itemType: 'PRODUCT' | 'PHOTOGRAPHY_PACKAGE';
  unitPrice: number;
  quantity: number;
  depositAmount: number;
  comboDiscountAmount: number;
}

export interface CartBookingPlanUnit {
  unitKey: string;
  unitNumber: number;
  type: 'COMBO' | 'STANDALONE_PHOTO' | 'STANDALONE_RENTAL';
  bookingType: 'COMBO' | 'PHOTOGRAPHY' | 'AODAI_RENTAL';
  title: string;
  shortLabel: string;
  subtitle: string;
  detailsHtml: string;
  subTotal: number;
  applicableItems: ApplicableUnitPayloadItem[];
  comboId?: string;
  photoItem?: EnrichedCartItem;
  comboProducts?: EnrichedCartItem[];
  rentalBatch?: {
    key: string;
    providerId: string;
    providerName: string;
    fromStr: string;
    toStr: string;
    fFrom: string;
    fTo: string;
    dayCount: number;
    items: EnrichedCartItem[];
  };
}

export interface UnitVoucherEvaluation {
  unit: CartBookingPlanUnit;
  applicable: ApplicableVoucherItem[];
  ineligible: IneligibleVoucherItem[];
}

export interface CartProductLookupRecord {
  _id?: string | { toString(): string };
  slug?: string;
  providerId?:
    | string
    | {
        _id?: string | { toString(): string };
        businessName?: string;
        name?: string;
      }
    | null;
}

type CartItemWithMeta = EnrichedCartItem & {
  providerId?: unknown;
  providerName?: string;
  comboDiscountAmount?: number;
};

const normalizeProviderIdValue = (value: unknown): string => {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'object' && '_id' in value) {
    const nested = (value as { _id?: unknown })._id;
    return nested ? String(nested).trim() : '';
  }
  return String(value).trim();
};

export const resolveCartItemShopInfo = (
  item: EnrichedCartItem,
  realProductList: CartProductLookupRecord[] = [],
): { providerId: string; providerName: string } => {
  const itemMeta = item as CartItemWithMeta;
  let pId = normalizeProviderIdValue(itemMeta.providerId);
  let pName: string =
    itemMeta.providerName ||
    (item.itemType === 'PHOTOGRAPHY_PACKAGE' ? item.photographerName || '' : '');

  if ((!pId || !pName) && item.itemType === 'PRODUCT') {
    const prod = realProductList.find(
      (p) =>
        p._id === item.productId ||
        p._id === item.id ||
        p.slug === item.productId ||
        p.slug === item.id ||
        (item.productId && p._id?.toString() === item.productId.toString()),
    );
    if (prod) {
      if (!pId) {
        pId = normalizeProviderIdValue(prod.providerId);
      }
      if (!pName && prod.providerId && typeof prod.providerId === 'object') {
        pName = prod.providerId.businessName || prod.providerId.name || '';
      }
    }
  }

  return {
    providerId: pId || 'unknown_provider',
    providerName: pName || (item.itemType === 'PHOTOGRAPHY_PACKAGE' ? 'Studio chụp ảnh' : 'Cửa hàng'),
  };
};

const toApplicableItemPayload = (
  item: EnrichedCartItem,
  idx: number,
  realProductList: CartProductLookupRecord[],
): ApplicableUnitPayloadItem => {
  const itemMeta = item as CartItemWithMeta;
  const { providerId } = resolveCartItemShopInfo(item, realProductList);
  const explicitComboDiscount =
    typeof itemMeta.comboDiscountAmount === 'number'
      ? itemMeta.comboDiscountAmount
      : undefined;
  const comboDiscountPct = item.comboPromotionId
    ? Math.max(0, Math.min(100, item.comboDiscountPercent ?? 0))
    : 0;
  const comboDiscountAmount =
    explicitComboDiscount ??
    (item.comboPromotionId
      ? Math.round(
          (item.basePrice || 0) * (item.quantity || 1) * (comboDiscountPct / 100),
        )
      : 0);

  return {
    id: item.id || `item_${idx}`,
    productId: item.productId || undefined,
    photographyPackageId: item.photographyPackageId || undefined,
    providerId: providerId === 'unknown_provider' ? '' : providerId,
    itemType: item.itemType,
    unitPrice: item.basePrice || 0,
    quantity: item.quantity || 1,
    depositAmount: item.depositAmount || 0,
    comboDiscountAmount,
  };
};

/**
 * Single source of truth for splitting selected Cart items into the exact
 * independent booking units that `handleCheckout` will create.
 * Used identically by both Voucher Preview (`fetchVouchers`) and Checkout (`handleCheckout`).
 */
export const planCartBookingUnits = (
  selectedItems: EnrichedCartItem[],
  realProductList: CartProductLookupRecord[] = [],
): CartBookingPlanUnit[] => {
  const comboItems = selectedItems.filter((item) => Boolean(item.comboPromotionId));
  const standaloneItems = selectedItems.filter((item) => !item.comboPromotionId);

  const standalonePhotoItems = standaloneItems.filter(
    (item) => item.itemType === 'PHOTOGRAPHY_PACKAGE',
  );
  const standaloneProductItems = standaloneItems.filter(
    (item) => item.itemType === 'PRODUCT',
  );

  // 1. Group Combo items by comboPromotionId
  const comboGroupsMap = new Map<string, EnrichedCartItem[]>();
  comboItems.forEach((item) => {
    const cId = item.comboPromotionId!;
    const grp = comboGroupsMap.get(cId) || [];
    grp.push(item);
    comboGroupsMap.set(cId, grp);
  });

  // 2. Group standalone rentals by (providerId + pickup/return location + rentalFrom + rentalTo + rentalType)
  // so each distinct operational schedule creates its own booking while contracts still group by shop.
  const rentalBatchesMap = new Map<string, EnrichedCartItem[]>();
  standaloneProductItems.forEach((it) => {
    const { providerId, providerName } = resolveCartItemShopInfo(it, realProductList);
    const itemMeta = it as CartItemWithMeta & {
      pickupReturnLocationKey?: string;
      providerPickupReturnLocationKey?: string;
    };
    const pickupReturnLocationKey =
      itemMeta.pickupReturnLocationKey ||
      itemMeta.providerPickupReturnLocationKey ||
      `BUSINESS_ADDRESS:${providerId}`;
    const rentalFrom = it.rentalFrom || it.startDate || '';
    const rentalTo = it.rentalTo || it.endDate || rentalFrom;
    const rentalType = it.rentalType || 'DAILY';
    const key = `${providerId}___${pickupReturnLocationKey}___${rentalFrom}___${rentalTo}___${rentalType}`;
    const list = rentalBatchesMap.get(key) || [];
    list.push({ ...it, providerId, providerName } as EnrichedCartItem);
    rentalBatchesMap.set(key, list);
  });

  const bookingUnits: CartBookingPlanUnit[] = [];

  // 1. Combo units
  Array.from(comboGroupsMap.entries()).forEach(([cId, group]) => {
    const photo = group.find((i) => i.itemType === 'PHOTOGRAPHY_PACKAGE');
    const cProds = group.filter((i) => i.itemType === 'PRODUCT');
    const comboName = photo?.packageName || cProds[0]?.productName || 'Gói Combo trọn gói';
    const subTotal = group.reduce(
      (sum, i) => sum + (i.basePrice || 0) * (i.quantity || 1),
      0,
    );
    const prodNames = cProds.map((p) => p.name || p.productName || 'Áo dài').join(', ');
    const unitNumber = bookingUnits.length + 1;

    bookingUnits.push({
      unitKey: `COMBO:${cId}`,
      unitNumber,
      type: 'COMBO',
      bookingType: 'COMBO',
      title: `🎁 Gói Combo: ${comboName}`,
      shortLabel: `Đơn ${unitNumber} · Combo ${comboName}`,
      subtitle: 'Dịch vụ trọn gói (Áo dài & Chụp ảnh)',
      detailsHtml: `<strong>Trang phục:</strong> ${prodNames || 'Áo dài'}<br/><strong>Nhiếp ảnh:</strong> ${photo?.photographerName || 'Nhiếp ảnh gia'}`,
      subTotal,
      applicableItems: group.map((it, idx) =>
        toApplicableItemPayload(it, idx, realProductList),
      ),
      comboId: cId,
      photoItem: photo,
      comboProducts: cProds,
    });
  });

  // 2. Standalone photography units
  standalonePhotoItems.forEach((photo) => {
    const unitNumber = bookingUnits.length + 1;
    const pkgTitle = photo.packageName || photo.name || 'Gói chụp ảnh';
    bookingUnits.push({
      unitKey: `PHOTO:${photo.id}`,
      unitNumber,
      type: 'STANDALONE_PHOTO',
      bookingType: 'PHOTOGRAPHY',
      title: `📸 Gói chụp ảnh: ${pkgTitle}`,
      shortLabel: `Đơn ${unitNumber} · ${photo.photographerName || pkgTitle}`,
      subtitle: `Nhiếp ảnh gia: ${photo.photographerName || 'Chuyên nghiệp'}`,
      detailsHtml: `<strong>Lịch chụp:</strong> ${photo.shootDate ? new Date(photo.shootDate).toLocaleDateString('vi-VN') : 'Linh hoạt'} (${photo.shootTimeSlot || 'Chưa chọn giờ'})<br/><strong>Địa điểm:</strong> ${photo.shootLocation || 'Huế'}`,
      subTotal: (photo.basePrice || 0) * (photo.quantity || 1),
      applicableItems: [toApplicableItemPayload(photo, 0, realProductList)],
      photoItem: photo,
    });
  });

  // 3. Standalone rental batches (by shop + pickup/return point + schedule + rental type)
  Array.from(rentalBatchesMap.entries()).forEach(([key, items]) => {
    const firstMeta = items[0] as CartItemWithMeta | undefined;
    const resolvedFirst = resolveCartItemShopInfo(items[0], realProductList);
    const providerId =
      (typeof firstMeta?.providerId === 'string' && firstMeta.providerId) ||
      resolvedFirst.providerId;
    const providerName = firstMeta?.providerName || resolvedFirst.providerName || 'Cửa hàng';
    const rawFrom = items[0]?.rentalFrom || items[0]?.startDate || '';
    const rawTo = items[0]?.rentalTo || items[0]?.endDate || rawFrom;
    const fromDateObj = rawFrom ? new Date(rawFrom) : null;
    const toDateObj = rawTo ? new Date(rawTo) : null;
    const fromStr =
      fromDateObj && !isNaN(fromDateObj.getTime())
        ? fromDateObj.toISOString().split('T')[0]
        : '';
    const toStr =
      toDateObj && !isNaN(toDateObj.getTime())
        ? toDateObj.toISOString().split('T')[0]
        : '';
    const fFrom = fromDateObj && !isNaN(fromDateObj.getTime())
      ? fromDateObj.toLocaleDateString('vi-VN')
      : 'Chưa đặt';
    const fTo = toDateObj && !isNaN(toDateObj.getTime())
      ? toDateObj.toLocaleDateString('vi-VN')
      : '—';
    let dayCount = 1;
    if (fromStr && toStr) {
      const diffMs = new Date(toStr).getTime() - new Date(fromStr).getTime();
      dayCount = Math.max(1, Math.round(diffMs / (1000 * 60 * 60 * 24)) + 1);
    }
    const itemSchedules = items
      .map((i) => {
        const from = i.rentalFrom || i.startDate || '';
        const to = i.rentalTo || i.endDate || from;
        const itemFrom = from ? new Date(from).toLocaleDateString('vi-VN') : 'Chưa đặt';
        const itemTo = to ? new Date(to).toLocaleDateString('vi-VN') : '—';
        return `${i.name || i.productName || 'Áo dài'}${i.size ? ` (Size ${i.size})` : ''}: ${itemFrom} – ${itemTo}`;
      })
      .join('<br/>');
    const namesWithSizes = items
      .map((i) => `${i.name || i.productName || 'Áo dài'}${i.size ? ` (Size ${i.size})` : ''}`)
      .join(', ');
    const subTotal = items.reduce(
      (sum, i) => sum + (i.basePrice || 0) * (i.quantity || 1),
      0,
    );
    const unitNumber = bookingUnits.length + 1;

    bookingUnits.push({
      unitKey: `RENTAL:${key}`,
      unitNumber,
      type: 'STANDALONE_RENTAL',
      bookingType: 'AODAI_RENTAL',
      title: `🏪 Thuê trang phục: ${providerName}`,
      shortLabel: `Đơn ${unitNumber} · ${providerName}${fromStr ? ` (${fFrom})` : ''}`,
      subtitle: `Đơn vận hành riêng cho ${items.length} trang phục cùng lịch thuê (hợp đồng sẽ gom theo cửa hàng)`,
      detailsHtml: `<strong>Trang phục:</strong> ${namesWithSizes}<br/><strong>Lịch nhận - trả từng áo:</strong><br/>${itemSchedules}`,
      subTotal,
      applicableItems: items.map((it, idx) =>
        toApplicableItemPayload(it, idx, realProductList),
      ),
      rentalBatch: {
        key,
        providerId,
        providerName,
        fromStr,
        toStr,
        fFrom,
        fTo,
        dayCount,
        items,
      },
    });
  });

  return bookingUnits;
};

const getPromoKey = (promo: { _id?: string; code: string }): string =>
  promo._id || promo.code.toUpperCase();

const getReasonPriority = (reason: string): number => {
  // Prefer actionable reasons (minOrderValue, tier, audience, bookingType) over generic cross-shop mismatch
  if (reason.includes('tối thiểu')) return 3;
  if (reason.includes('hình thức đặt lịch') || reason.includes('khách hàng mới') || reason.includes('hạng thành viên')) {
    return 2;
  }
  if (reason.includes('hết lượt')) return 2;
  return 1;
};

/**
 * Merges per-unit `POST /promotions/applicable` responses into one unified voucher list:
 * - Each applicable voucher targets the single booking unit that yields the highest discount.
 * - Shop vouchers can only ever match their own shop's unit (never misrouted to unit 0).
 * - Multi-unit minOrderValue failures clearly clarify per-order evaluation when combined total >= minOrderValue.
 */
export const aggregateUnitVoucherResults = (
  evaluations: UnitVoucherEvaluation[],
): {
  applicable: ApplicableVoucherItem[];
  ineligible: IneligibleVoucherItem[];
} => {
  const isMultiUnitCart = evaluations.length > 1;
  const combinedSubTotal = evaluations.reduce((sum, ev) => sum + (ev.unit.subTotal || 0), 0);

  const bestApplicableMap = new Map<string, ApplicableVoucherItem>();

  for (const { unit, applicable } of evaluations) {
    for (const item of applicable) {
      const key = getPromoKey(item.promotion);
      const candidate: ApplicableVoucherItem = {
        ...item,
        isBestDeal: false,
        targetUnitKey: unit.unitKey,
        targetUnitNumber: unit.unitNumber,
        targetUnitLabel: unit.shortLabel,
        targetUnitTitle: unit.title,
        isMultiUnitCart,
      };
      const existing = bestApplicableMap.get(key);
      if (!existing || candidate.discountAmount > existing.discountAmount) {
        bestApplicableMap.set(key, candidate);
      }
    }
  }

  const mergedApplicable = Array.from(bestApplicableMap.values()).sort(
    (a, b) => b.discountAmount - a.discountAmount,
  );
  if (mergedApplicable.length > 0) {
    mergedApplicable[0] = { ...mergedApplicable[0], isBestDeal: true };
  }

  const bestIneligibleMap = new Map<
    string,
    { item: IneligibleVoucherItem; priority: number }
  >();

  for (const { ineligible } of evaluations) {
    for (const entry of ineligible) {
      const key = getPromoKey(entry.promotion);
      if (bestApplicableMap.has(key)) continue;

      let reason = entry.reason || 'Không đủ điều kiện áp dụng cho đơn hàng này';
      if (
        isMultiUnitCart &&
        reason.includes('tối thiểu') &&
        entry.promotion.minOrderValue > 0 &&
        combinedSubTotal >= entry.promotion.minOrderValue
      ) {
        reason = `Áp dụng theo từng đơn tách riêng: cần tối thiểu ${entry.promotion.minOrderValue.toLocaleString('vi-VN')}đ trong cùng 1 đơn hàng.`;
      }

      const priority = getReasonPriority(reason);
      const existing = bestIneligibleMap.get(key);
      if (!existing || priority > existing.priority) {
        bestIneligibleMap.set(key, {
          item: { ...entry, reason },
          priority,
        });
      }
    }
  }

  return {
    applicable: mergedApplicable,
    ineligible: Array.from(bestIneligibleMap.values()).map((v) => v.item),
  };
};
