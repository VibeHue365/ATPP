import { normalizeBookingStatusCode } from '../../../utils/bookingStatus';
import type { Order } from '../types';

export type IncidentActionType = 'CLEANING' | 'MAINTENANCE' | 'NO_SHOW' | 'OTHER';

const TERMINAL_OR_DISPUTED_STATUSES = new Set([
  'CANCELLED',
  'REFUNDED',
  'PARTIALLY_REFUNDED',
  'COMPLETED',
  'DISPUTED',
]);

const SETTLED_DEPOSIT_STATUSES = new Set([
  'FULLY_RELEASED',
  'PARTIALLY_DEDUCTED',
  'FULLY_DEDUCTED',
]);

const PHOTO_REPORTABLE_STATUSES = new Set([
  'CONFIRMED',
  'IN_PROGRESS',
  'AWAITING_REVIEW',
]);

export interface IncidentEligibilityOptions {
  rawStatus?: string;
  locallyReturnedIds?: ReadonlySet<string>;
  locallySettledIds?: ReadonlySet<string>;
}

export interface ItemIncidentEligibility {
  eligible: boolean;
  kind: 'PHOTO' | 'RENTAL';
  reason?: string;
}

export function isPhotographyItem(item: any): boolean {
  if (!item) return false;
  return (
    item.itemType === 'PHOTOGRAPHY_PACKAGE' ||
    (Boolean(item.photographyPackageId) && item.itemType !== 'PRODUCT' && !item.productId)
  );
}

export function isRentalProductItem(item: any): boolean {
  if (!item) return false;
  return (
    item.itemType === 'PRODUCT' ||
    Boolean(item.productId) ||
    (!item.itemType && !item.photographyPackageId)
  );
}

function resolveOrderStatus(order: Order | any, overrideStatus?: string): string {
  const candidate = overrideStatus ?? order?.rawStatus ?? order?.status ?? '';
  const normalized = normalizeBookingStatusCode(candidate);
  return String(normalized || candidate || '').toUpperCase();
}

function isOrderClosedOrDisputed(order: Order | any, status: string): boolean {
  return (
    TERMINAL_OR_DISPUTED_STATUSES.has(status) ||
    order?.incident?.status === 'DISPUTED' ||
    order?.dispute?.status === 'OPEN'
  );
}

function hasPendingIncidentForItem(order: Order | any, item: any): boolean {
  const issueStatus = String(item?.rentalFulfillment?.issueStatus || '').toUpperCase();
  if (issueStatus === 'REPORTED' || issueStatus === 'UNDER_REVIEW') {
    return true;
  }
  const bookingIncident = order?.incident;
  if (bookingIncident?.status === 'PENDING_CUSTOMER') {
    if (!bookingIncident.bookingItemId) return true;
    if (item?._id && String(bookingIncident.bookingItemId) === String(item._id)) {
      return true;
    }
  }
  return false;
}

export function getItemIncidentEligibility(
  order: Order | any,
  item: any,
  options?: IncidentEligibilityOptions,
): ItemIncidentEligibility {
  const status = resolveOrderStatus(order, options?.rawStatus);
  const kind: 'PHOTO' | 'RENTAL' = isPhotographyItem(item) ? 'PHOTO' : 'RENTAL';

  if (isOrderClosedOrDisputed(order, status)) {
    return { eligible: false, kind, reason: 'Đơn hàng không còn cho phép báo sự cố' };
  }

  if (hasPendingIncidentForItem(order, item)) {
    return { eligible: false, kind, reason: 'Đã báo sự cố' };
  }

  if (kind === 'PHOTO') {
    if (order?.photosApproved) {
      return { eligible: false, kind, reason: 'Khách đã duyệt ảnh' };
    }
    if (!PHOTO_REPORTABLE_STATUSES.has(status)) {
      return { eligible: false, kind, reason: 'Chưa thể báo sự cố chụp ảnh ở trạng thái này' };
    }
    return { eligible: true, kind };
  }

  const rf = item?.rentalFulfillment;
  const rfStatus = String(rf?.status || '').toUpperCase();
  const isSettled =
    SETTLED_DEPOSIT_STATUSES.has(String(rf?.depositSettlementStatus || '').toUpperCase()) ||
    Boolean(item?._id && options?.locallySettledIds?.has(item._id));

  if (isSettled) {
    return { eligible: false, kind, reason: 'Đã tất toán cọc' };
  }

  const isCleaning =
    String(rf?.inventoryStatus || '').toUpperCase() === 'CLEANING' ||
    String(item?.inventoryItem?.status || '').toUpperCase() === 'CLEANING';

  if (isCleaning) {
    return { eligible: false, kind, reason: 'Đang giặt ủi' };
  }

  const isReturned =
    rfStatus === 'RETURNED' ||
    Boolean(item?._id && options?.locallyReturnedIds?.has(item._id)) ||
    (!rfStatus && status === 'RETURNED');

  if (!isReturned) {
    return { eligible: false, kind, reason: 'Chưa nhận lại áo' };
  }

  return { eligible: true, kind };
}

export function getReportableRentalItems(
  order: Order | any,
  options?: IncidentEligibilityOptions,
): any[] {
  const items = Array.isArray(order?.items) ? order.items : [];
  return items.filter(
    (item: any) =>
      isRentalProductItem(item) && getItemIncidentEligibility(order, item, options).eligible,
  );
}

export function getReportablePhotoItems(
  order: Order | any,
  options?: IncidentEligibilityOptions,
): any[] {
  const items = Array.isArray(order?.items) ? order.items : [];
  return items.filter(
    (item: any) =>
      isPhotographyItem(item) && getItemIncidentEligibility(order, item, options).eligible,
  );
}

export function canReportRentalIncident(
  order: Order | any,
  options?: IncidentEligibilityOptions,
): boolean {
  const status = resolveOrderStatus(order, options?.rawStatus);
  if (isOrderClosedOrDisputed(order, status)) return false;

  const items = Array.isArray(order?.items) ? order.items : [];
  const rentalItems = items.filter(isRentalProductItem);
  if (rentalItems.length > 0) {
    return rentalItems.some(
      (item: any) => getItemIncidentEligibility(order, item, options).eligible,
    );
  }

  if (order?.bookingType === 'PHOTOGRAPHY') return false;
  if (order?.incident?.status === 'PENDING_CUSTOMER') return false;
  return status === 'RETURNED';
}

export function canReportPhotoIncident(
  order: Order | any,
  options?: IncidentEligibilityOptions,
): boolean {
  const status = resolveOrderStatus(order, options?.rawStatus);
  if (isOrderClosedOrDisputed(order, status)) return false;
  if (order?.photosApproved) return false;
  if (!PHOTO_REPORTABLE_STATUSES.has(status)) return false;

  const items = Array.isArray(order?.items) ? order.items : [];
  const photoItems = items.filter(isPhotographyItem);
  if (photoItems.length > 0) {
    return photoItems.some(
      (item: any) => getItemIncidentEligibility(order, item, options).eligible,
    );
  }

  if (order?.incident?.status === 'PENDING_CUSTOMER') return false;
  return order?.bookingType === 'PHOTOGRAPHY' || order?.bookingType === 'COMBO';
}

export function getDefaultActionTypeForItem(
  item: any,
  order?: Order | any,
): IncidentActionType {
  if (item) {
    return isPhotographyItem(item) ? 'NO_SHOW' : 'CLEANING';
  }
  return order?.bookingType === 'PHOTOGRAPHY' ? 'NO_SHOW' : 'CLEANING';
}
