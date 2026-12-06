import { BookingItemType } from '../schemas/booking-item.schema';
import { BookingStatus, BookingType } from '../schemas/booking.schema';
import { RentalFulfillmentStatus } from '../schemas/rental-fulfillment.types';

export const RENTAL_CUSTOMER_SELF_REFUND_GRACE_MINUTES = 15;
export const RENTAL_PROVIDER_WARNING_MINUTES = 30;
export const RENTAL_HOURLY_AUTO_REFUND_AFTER_SLOT_MINUTES = 30;
export const RENTAL_DAILY_MIN_PREP_HOURS_BEFORE_AUTO_REFUND = 4;
export const RENTAL_UNPREPARED_AUTOMATION_WINDOW_MS = 48 * 60 * 60 * 1000;

export interface UnpreparedRentalSlaState {
  hasRentalItems: boolean;
  hasAwaitingItems: boolean;
  allItemsUnprepared: boolean;
  hasMixedHandoverState: boolean;
  awaitingItemIds: string[];
  awaitingProviderIds: string[];
  earliestPickupTime: Date | null;
  eligibleForCustomerRefundAt: Date | null;
  providerWarningAt: Date | null;
  hardAutoRefundAt: Date | null;
  isEligibleForCustomerRefund: boolean;
  isProviderWarningDue: boolean;
  isHardOverdueForAutoRefund: boolean;
}

function isValidDate(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function toValidDate(value: unknown): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? new Date(value.getTime()) : new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseSlotTimePart(part: string | undefined): [number, number] | null {
  if (!part) return null;
  const [hRaw, mRaw] = part.trim().split(':');
  const h = Number(hRaw);
  const m = Number(mRaw || 0);
  if (!Number.isFinite(h) || h < 0 || h > 23) return null;
  return [h, Number.isFinite(m) && m >= 0 && m <= 59 ? m : 0];
}

function isMidnightTimestamp(d: Date): boolean {
  const isLocalMidnight =
    d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0;
  const isUtcMidnight =
    d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0;
  return isLocalMidnight || isUtcMidnight;
}

export function resolveRentalItemPickupTime(item: any): Date | null {
  if (!item) return null;
  const snapshotPickup = toValidDate(item.scheduleSnapshot?.pickupAt);
  if (snapshotPickup) return snapshotPickup;

  const rentalType = String(item.rentalType || '').toUpperCase();

  if (rentalType === 'HOURLY') {
    // Hourly rentals own their exact interval in rentalFrom/rentalTo.
    // shootDate/shootTimeSlot is only a fallback for legacy records.
    const exactRentalFrom = toValidDate(item.rentalFrom);
    if (exactRentalFrom) return exactRentalFrom;

    const base = toValidDate(
      item.shootDate || item.rentalFulfillment?.pickupDueAt,
    );
    if (!base) return null;
    const slotParts =
      typeof item.shootTimeSlot === 'string' && item.shootTimeSlot.includes('-')
        ? item.shootTimeSlot.split('-')
        : null;
    const parsedStart = parseSlotTimePart(slotParts?.[0]);
    if (parsedStart) {
      base.setHours(parsedStart[0], parsedStart[1], 0, 0);
      return base;
    }
    if (isMidnightTimestamp(base)) {
      base.setHours(8, 0, 0, 0);
    }
    return base;
  }

  const base = toValidDate(
    item.rentalFrom || item.rentalFulfillment?.pickupDueAt || item.shootDate,
  );
  if (!base) return null;
  if (isMidnightTimestamp(base)) {
    base.setHours(8, 0, 0, 0);
  }
  return base;
}

export function resolveRentalItemReturnTime(item: any): Date | null {
  if (!item) return null;
  const snapshotReturn = toValidDate(item.scheduleSnapshot?.returnAt);
  if (snapshotReturn) return snapshotReturn;

  const rentalType = String(item.rentalType || '').toUpperCase();

  if (rentalType === 'HOURLY') {
    const exactRentalTo = toValidDate(item.rentalTo);
    if (exactRentalTo) return exactRentalTo;

    const base = toValidDate(
      item.shootDate || item.rentalFulfillment?.returnDueAt,
    );
    if (!base) return null;
    const slotParts =
      typeof item.shootTimeSlot === 'string' && item.shootTimeSlot.includes('-')
        ? item.shootTimeSlot.split('-')
        : null;
    const parsedEnd = parseSlotTimePart(slotParts?.[1]);
    if (parsedEnd) {
      base.setHours(parsedEnd[0], parsedEnd[1], 0, 0);
      return base;
    }
    if (isMidnightTimestamp(base)) {
      base.setHours(12, 0, 0, 0);
    }
    return base;
  }

  const base = toValidDate(item.rentalTo || item.rentalFulfillment?.returnDueAt);
  if (!base) return null;
  if (isMidnightTimestamp(base)) {
    base.setHours(20, 0, 0, 0);
  }
  return base;
}

export function hasItemPickupEvidence(item: any, booking?: any): boolean {
  const rf = item?.rentalFulfillment;
  if (rf) {
    if (
      Array.isArray(rf.pickupEvidence?.files) &&
      rf.pickupEvidence.files.length > 0
    ) {
      return true;
    }
    if (
      Array.isArray(rf.history) &&
      rf.history.some(
        (entry: any) => entry?.action === 'PICKUP_EVIDENCE_SUBMITTED',
      )
    ) {
      return true;
    }
    // Modern fulfillment tracks evidence per item; do not bleed booking-level
    // legacy handoverPhotos from another item onto this item.
    return false;
  }

  // Legacy booking without rentalFulfillment subdocument
  return (
    Array.isArray(booking?.handoverPhotos) && booking.handoverPhotos.length > 0
  );
}

export function isProductRentalItem(item: any, booking?: any): boolean {
  if (!item) return false;
  if (item.itemType === BookingItemType.Product) return true;
  if (
    !item.itemType &&
    booking?.bookingType &&
    booking.bookingType !== BookingType.Photography
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true when an Ao Dai rental item still has NOT been prepared/handed over by the shop
 * (either status is PENDING, or status is READY_FOR_PICKUP without uploaded handover evidence).
 */
export function isRentalItemAwaitingHandover(item: any, booking?: any): boolean {
  if (!isProductRentalItem(item, booking)) return false;
  if (hasItemPickupEvidence(item, booking)) return false;

  const rf = item?.rentalFulfillment;
  if (rf?.status) {
    return (
      rf.status === RentalFulfillmentStatus.Pending ||
      rf.status === RentalFulfillmentStatus.ReadyForPickup
    );
  }

  return [BookingStatus.Confirmed, BookingStatus.DepositPaid].includes(
    booking?.status,
  );
}

export function evaluateUnpreparedRentalSla(
  booking: any,
  items: any[],
  now: Date = new Date(),
  graceMinutes: number = RENTAL_CUSTOMER_SELF_REFUND_GRACE_MINUTES,
): UnpreparedRentalSlaState {
  const rentalItems = (items || []).filter((it) =>
    isProductRentalItem(it, booking),
  );
  if (rentalItems.length === 0) {
    return {
      hasRentalItems: false,
      hasAwaitingItems: false,
      allItemsUnprepared: false,
      hasMixedHandoverState: false,
      awaitingItemIds: [],
      awaitingProviderIds: [],
      earliestPickupTime: null,
      eligibleForCustomerRefundAt: null,
      providerWarningAt: null,
      hardAutoRefundAt: null,
      isEligibleForCustomerRefund: false,
      isProviderWarningDue: false,
      isHardOverdueForAutoRefund: false,
    };
  }

  const awaitingItems = rentalItems.filter((it) =>
    isRentalItemAwaitingHandover(it, booking),
  );
  const allItemsUnprepared = awaitingItems.length === rentalItems.length;
  const hasMixedHandoverState =
    awaitingItems.length > 0 && awaitingItems.length < rentalItems.length;

  if (awaitingItems.length === 0) {
    return {
      hasRentalItems: true,
      hasAwaitingItems: false,
      allItemsUnprepared: false,
      hasMixedHandoverState: false,
      awaitingItemIds: [],
      awaitingProviderIds: [],
      earliestPickupTime: null,
      eligibleForCustomerRefundAt: null,
      providerWarningAt: null,
      hardAutoRefundAt: null,
      isEligibleForCustomerRefund: false,
      isProviderWarningDue: false,
      isHardOverdueForAutoRefund: false,
    };
  }

  let earliestPickupTime: Date | null = null;
  let hardAutoRefundAt: Date | null = null;
  const providerIdSet = new Set<string>();
  const itemIds: string[] = [];
  const createdAt = toValidDate(booking?.createdAt);

  for (const it of awaitingItems) {
    if (it?._id) itemIds.push(String(it._id));
    if (it?.providerId) providerIdSet.add(String(it.providerId));

    const pickup = resolveRentalItemPickupTime(it);
    if (!pickup) continue;
    if (!earliestPickupTime || pickup.getTime() < earliestPickupTime.getTime()) {
      earliestPickupTime = pickup;
    }

    const slaBaseMs =
      createdAt && createdAt.getTime() > pickup.getTime()
        ? createdAt.getTime()
        : pickup.getTime();
    const rentalType = String(it?.rentalType || '').toUpperCase();

    let itemHardCutoff: Date;
    if (rentalType === 'HOURLY') {
      const slotEnd = resolveRentalItemReturnTime(it);
      const effectiveSlotEndMs =
        slotEnd && slotEnd.getTime() > pickup.getTime()
          ? slotEnd.getTime()
          : pickup.getTime() + 2 * 60 * 60 * 1000;
      itemHardCutoff = new Date(
        Math.max(effectiveSlotEndMs, slaBaseMs) +
          RENTAL_HOURLY_AUTO_REFUND_AFTER_SLOT_MINUTES * 60 * 1000,
      );
    } else {
      const endOfPickupDay = new Date(pickup.getTime());
      endOfPickupDay.setHours(23, 59, 59, 999);
      const minPrepCutoffMs =
        slaBaseMs +
        RENTAL_DAILY_MIN_PREP_HOURS_BEFORE_AUTO_REFUND * 60 * 60 * 1000;
      itemHardCutoff = new Date(
        Math.max(endOfPickupDay.getTime(), minPrepCutoffMs),
      );
    }

    if (!hardAutoRefundAt || itemHardCutoff.getTime() < hardAutoRefundAt.getTime()) {
      hardAutoRefundAt = itemHardCutoff;
    }
  }

  if (providerIdSet.size === 0 && Array.isArray(booking?.providerIds)) {
    for (const pId of booking.providerIds) {
      if (pId) providerIdSet.add(String(pId));
    }
  }

  if (!isValidDate(earliestPickupTime)) {
    return {
      hasRentalItems: true,
      hasAwaitingItems: true,
      allItemsUnprepared,
      hasMixedHandoverState,
      awaitingItemIds: itemIds,
      awaitingProviderIds: Array.from(providerIdSet),
      earliestPickupTime: null,
      eligibleForCustomerRefundAt: null,
      providerWarningAt: null,
      hardAutoRefundAt: null,
      isEligibleForCustomerRefund: false,
      isProviderWarningDue: false,
      isHardOverdueForAutoRefund: false,
    };
  }

  // Prevent last-minute same-day buyers from claiming a shop is late 1 second after checkout.
  const slaBaselineMs =
    createdAt && createdAt.getTime() > earliestPickupTime.getTime()
      ? createdAt.getTime()
      : earliestPickupTime.getTime();
  const eligibleForCustomerRefundAt = new Date(
    slaBaselineMs + graceMinutes * 60 * 1000,
  );
  const providerWarningAt = new Date(
    slaBaselineMs + RENTAL_PROVIDER_WARNING_MINUTES * 60 * 1000,
  );

  const nowMs = now.getTime();
  const isWithinAutomationWindow =
    nowMs - earliestPickupTime.getTime() <=
    RENTAL_UNPREPARED_AUTOMATION_WINDOW_MS;
  return {
    hasRentalItems: true,
    hasAwaitingItems: true,
    allItemsUnprepared,
    hasMixedHandoverState,
    awaitingItemIds: itemIds,
    awaitingProviderIds: Array.from(providerIdSet),
    earliestPickupTime,
    eligibleForCustomerRefundAt,
    providerWarningAt,
    hardAutoRefundAt,
    isEligibleForCustomerRefund:
      allItemsUnprepared &&
      isWithinAutomationWindow &&
      nowMs >= eligibleForCustomerRefundAt.getTime(),
    isProviderWarningDue:
      allItemsUnprepared &&
      isWithinAutomationWindow &&
      nowMs >= providerWarningAt.getTime(),
    isHardOverdueForAutoRefund:
      allItemsUnprepared &&
      isWithinAutomationWindow &&
      isValidDate(hardAutoRefundAt) &&
      nowMs >= hardAutoRefundAt.getTime(),
  };
}
