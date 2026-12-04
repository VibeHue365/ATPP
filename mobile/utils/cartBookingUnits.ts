import type { CartItem } from '@/types/cart';
import type { PaymentPurpose } from '@/types/checkout';

export type PlannedBookingUnit =
  | {
      unitKey: string;
      type: 'COMBO';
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
 * Partitions selected cart items into backend-valid booking units:
 * - Standalone rentals are grouped by (providerId, rentalType, rentalFrom, rentalTo, hourlySlot)
 *   matching backend `BOOKING_GROUP_MISMATCH` constraints.
 * - Combo items pair a photography package with its matching rental items.
 */
export function planMobileCheckoutUnits(selected: CartItem[]): PlannedBookingUnit[] {
  const photos = selected.filter((item) => item.itemType === 'PHOTOGRAPHY_PACKAGE');
  const rentals = selected.filter((item) => item.itemType === 'PRODUCT');
  const units: PlannedBookingUnit[] = [];

  const assignedRentalIds = new Set<string>();

  if (photos.length > 0) {
    const photo = photos[0];
    const explicitlyLinked = photo.comboId
      ? rentals.filter((r) => r.comboId && r.comboId === photo.comboId)
      : [];

    const comboRentals =
      explicitlyLinked.length > 0
        ? explicitlyLinked
        : rentals.filter((r) => !r.comboId);

    comboRentals.forEach((r) => assignedRentalIds.add(r.id));

    if (comboRentals.length > 0) {
      units.push({
        unitKey: `combo:${photo.id}`,
        type: 'COMBO',
        photoItem: photo,
        rentalItems: comboRentals,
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
