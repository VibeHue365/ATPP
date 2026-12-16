import type { CartItem } from '@/types/cart';
import type { PaymentPurpose } from '@/types/checkout';

export type PlannedBookingUnit =
  | {
      unitKey: string;
      type: 'COMBO';
      comboPromotionId: string;
      comboDiscountPercent: number;
      photoItem: CartItem;
      rentalItems: CartItem[];
      purpose: PaymentPurpose;
    }
  | {
      unitKey: string;
      type: 'STANDALONE_PHOTO';
      photoItem: CartItem;
      rentalItems: [];
      purpose: PaymentPurpose;
    }
  | {
      unitKey: string;
      type: 'STANDALONE_RENTAL';
      rentalItems: CartItem[];
      purpose: PaymentPurpose;
    };

export function getItemComboPromotionId(item: CartItem): string | undefined {
  const fromMeta =
    typeof item.metadata?.comboPromotionId === 'string'
      ? item.metadata.comboPromotionId.trim()
      : '';
  const fromField = typeof item.comboId === 'string' ? item.comboId.trim() : '';
  return fromMeta || fromField || undefined;
}

export function getItemComboDiscountPercent(item: CartItem): number {
  const raw =
    item.metadata?.comboDiscountPercent ??
    item.metadata?.publishedDiscountPercent ??
    0;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.min(100, parsed));
}

export function getUnitItems(unit: PlannedBookingUnit): CartItem[] {
  if (unit.type === 'COMBO') return [unit.photoItem, ...unit.rentalItems];
  if (unit.type === 'STANDALONE_PHOTO') return [unit.photoItem];
  return unit.rentalItems;
}

export function getUnitBookingType(
  unit: PlannedBookingUnit,
): 'COMBO' | 'PHOTOGRAPHY' | 'AODAI_RENTAL' {
  if (unit.type === 'COMBO') return 'COMBO';
  if (unit.type === 'STANDALONE_PHOTO') return 'PHOTOGRAPHY';
  return 'AODAI_RENTAL';
}

export function getUnitComboDiscount(unit: PlannedBookingUnit): number {
  if (unit.type !== 'COMBO') return 0;
  const pct = Math.max(0, Math.min(100, unit.comboDiscountPercent));
  if (pct <= 0) return 0;
  return getUnitItems(unit).reduce(
    (sum, item) =>
      sum + Math.round((item.basePrice ?? 0) * (item.quantity || 1) * (pct / 100)),
    0,
  );
}

export function getUnitServiceSubtotal(unit: PlannedBookingUnit): number {
  const gross = getUnitItems(unit).reduce(
    (sum, item) => sum + (item.basePrice ?? 0) * (item.quantity || 1),
    0,
  );
  return Math.max(0, gross - getUnitComboDiscount(unit));
}

export function getUnitProviderIds(unit: PlannedBookingUnit): string[] {
  const ids = new Set<string>();
  for (const item of getUnitItems(unit)) {
    const pid =
      typeof item.metadata?.providerId === 'string'
        ? item.metadata.providerId.trim()
        : '';
    if (pid) ids.add(pid);
  }
  return [...ids];
}

export function getUnitDisplayLabel(
  unit: PlannedBookingUnit,
  index: number,
): string {
  const items = getUnitItems(unit);
  const firstMetaName =
    typeof items[0]?.metadata?.shopName === 'string'
      ? items[0].metadata.shopName
      : typeof items[0]?.metadata?.storeName === 'string'
        ? items[0].metadata.storeName
        : '';
  if (unit.type === 'COMBO') {
    const comboName =
      typeof unit.photoItem.metadata?.comboName === 'string'
        ? unit.photoItem.metadata.comboName
        : '';
    return `Đơn ${index + 1} · ${comboName || 'Combo'}`;
  }
  if (unit.type === 'STANDALONE_PHOTO') {
    return `Đơn ${index + 1} · ${firstMetaName || 'Gói chụp ảnh'}`;
  }
  return `Đơn ${index + 1} · ${firstMetaName || 'Thuê cổ phục'}`;
}

export function calculateMobileComboDiscount(units: PlannedBookingUnit[]): {
  total: number;
  percents: number[];
} {
  let total = 0;
  const percentSet = new Set<number>();
  for (const unit of units) {
    if (unit.type !== 'COMBO') continue;
    const discount = getUnitComboDiscount(unit);
    if (discount > 0) {
      total += discount;
      percentSet.add(unit.comboDiscountPercent);
    }
  }
  return { total, percents: [...percentSet] };
}

function rentalGroupKey(item: CartItem): string {
  const providerId = String(
    item.metadata?.providerId ?? item.metadata?.providerName ?? 'unknown',
  );
  const rentalType = item.rentalType ?? 'DAILY';
  const from = (item.rentalFrom ?? '').slice(0, 10);
  const to = (item.rentalTo ?? '').slice(0, 10);
  const slot =
    rentalType === 'HOURLY'
      ? `${item.startTime ?? ''}-${item.endTime ?? ''}`
      : '';
  return `${providerId}|${rentalType}|${from}|${to}|${slot}`;
}

/**
 * Partitions selected cart items into backend-valid booking units (matching Web cart):
 * - A COMBO unit is ONLY created when a photography package and rental items share an
 *   explicit `comboPromotionId` / `comboId`. Standalone rental + standalone photo are NEVER
 *   auto-bundled into a commercial Combo.
 * - Standalone rentals are grouped by (providerId, rentalType, rentalFrom, rentalTo, hourlySlot)
 *   matching backend `BOOKING_GROUP_MISMATCH` constraints.
 */
export function planMobileCheckoutUnits(selected: CartItem[]): PlannedBookingUnit[] {
  const photos = selected.filter((item) => item.itemType === 'PHOTOGRAPHY_PACKAGE');
  const rentals = selected.filter((item) => item.itemType === 'PRODUCT');
  const units: PlannedBookingUnit[] = [];
  const assignedRentalIds = new Set<string>();

  for (const photo of photos) {
    const comboPromotionId = getItemComboPromotionId(photo);
    const linkedRentals = comboPromotionId
      ? rentals.filter(
          (r) =>
            !assignedRentalIds.has(r.id) &&
            getItemComboPromotionId(r) === comboPromotionId,
        )
      : [];

    if (comboPromotionId && linkedRentals.length > 0) {
      linkedRentals.forEach((r) => assignedRentalIds.add(r.id));
      const comboDiscountPercent =
        getItemComboDiscountPercent(photo) ||
        getItemComboDiscountPercent(linkedRentals[0]);
      units.push({
        unitKey: `combo:${comboPromotionId}:${photo.id}`,
        type: 'COMBO',
        comboPromotionId,
        comboDiscountPercent,
        photoItem: photo,
        rentalItems: linkedRentals,
        purpose: 'DEPOSIT_PAYMENT',
      });
    } else {
      units.push({
        unitKey: `photo:${photo.id}`,
        type: 'STANDALONE_PHOTO',
        photoItem: photo,
        rentalItems: [],
        purpose: 'DEPOSIT_PAYMENT',
      });
    }
  }

  const standaloneRentals = rentals.filter((r) => !assignedRentalIds.has(r.id));
  const grouped = new Map<string, CartItem[]>();
  for (const item of standaloneRentals) {
    const key = rentalGroupKey(item);
    const list = grouped.get(key) ?? [];
    list.push(item);
    grouped.set(key, list);
  }

  for (const [key, groupItems] of grouped.entries()) {
    units.push({
      unitKey: `rental:${key}`,
      type: 'STANDALONE_RENTAL',
      rentalItems: groupItems,
      purpose: 'FULL_PAYMENT',
    });
  }

  return units;
}
