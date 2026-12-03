import Swal from 'sweetalert2';
import { httpClient } from '../services/httpClient';

export const RENTAL_SELF_REFUND_GRACE_MINUTES = 15;
export const RENTAL_UNPREPARED_AUTOMATION_WINDOW_MS = 48 * 60 * 60 * 1000;

export interface FrontendUnpreparedRentalSla {
  hasRentalItems: boolean;
  isAwaitingHandover: boolean;
  allItemsUnprepared: boolean;
  hasMixedHandoverState: boolean;
  earliestPickupTime: Date | null;
  eligibleForUnpreparedRefundAt: Date | null;
  isEligibleForUnpreparedRefund: boolean;
}

function toValidDate(value: unknown): Date | null {
  if (!value) return null;
  const d =
    value instanceof Date ? new Date(value.getTime()) : new Date(String(value));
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

function resolveItemPickupTime(item: any): Date | null {
  if (!item) return null;
  const rentalType = String(item.rentalType || '').toUpperCase();
  if (rentalType === 'HOURLY') {
    // Keep rentalFrom authoritative for hourly rentals. The photography fields
    // are only a fallback for legacy records that do not have rentalFrom.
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
    if (isMidnightTimestamp(base)) base.setHours(8, 0, 0, 0);
    return base;
  }

  const base = toValidDate(
    item.rentalFrom || item.rentalFulfillment?.pickupDueAt || item.shootDate,
  );
  if (!base) return null;
  if (isMidnightTimestamp(base)) base.setHours(8, 0, 0, 0);
  return base;
}

function isProductRentalItem(item: any, booking?: any): boolean {
  if (!item) return false;
  if (item.itemType === 'PRODUCT') return true;
  if (
    !item.itemType &&
    booking?.bookingType &&
    booking.bookingType !== 'PHOTOGRAPHY'
  ) {
    return true;
  }
  return false;
}

function hasItemEvidence(
  item: any,
  booking: any,
  extraPickupFilesByItemId: Record<string, any[]> = {},
): boolean {
  const itemKey = item?._id ? String(item._id) : '';
  const fetchedForItem = itemKey ? extraPickupFilesByItemId[itemKey] : undefined;
  if (Array.isArray(fetchedForItem) && fetchedForItem.length > 0) {
    return true;
  }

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
    // Modern rentalFulfillment tracks pickup evidence per item.
    return false;
  }

  // Legacy booking fallback without per-item rentalFulfillment
  return (
    Array.isArray(booking?.handoverPhotos) && booking.handoverPhotos.length > 0
  );
}

export function evaluateFrontendUnpreparedRentalSla(
  booking: any,
  extraPickupFilesByItemId: Record<string, any[]> = {},
  nowMs: number = Date.now(),
): FrontendUnpreparedRentalSla {
  const status = String(booking?.status || '').toUpperCase();
  const isPrePickupBookingStatus = [
    'CONFIRMED',
    'DEPOSIT_PAID',
    'PICKUP_PENDING',
    'READY_FOR_PICKUP',
  ].includes(status);

  const items: any[] = Array.isArray(booking?.items) ? booking.items : [];
  const rentalItems = items.filter((it) => isProductRentalItem(it, booking));

  if (
    !isPrePickupBookingStatus ||
    rentalItems.length === 0 ||
    booking?.hasPendingWeatherAction
  ) {
    return {
      hasRentalItems: rentalItems.length > 0,
      isAwaitingHandover: false,
      allItemsUnprepared: false,
      hasMixedHandoverState: false,
      earliestPickupTime: null,
      eligibleForUnpreparedRefundAt: null,
      isEligibleForUnpreparedRefund: false,
    };
  }

  const awaitingItems = rentalItems.filter((it) => {
    if (hasItemEvidence(it, booking, extraPickupFilesByItemId)) return false;
    const rfStatus = String(it?.rentalFulfillment?.status || '').toUpperCase();
    if (rfStatus) {
      return rfStatus === 'PENDING' || rfStatus === 'READY_FOR_PICKUP';
    }
    return status === 'CONFIRMED' || status === 'DEPOSIT_PAID';
  });

  const allItemsUnprepared = awaitingItems.length === rentalItems.length;
  const hasMixedHandoverState =
    awaitingItems.length > 0 && awaitingItems.length < rentalItems.length;

  if (awaitingItems.length === 0) {
    return {
      hasRentalItems: true,
      isAwaitingHandover: false,
      allItemsUnprepared: false,
      hasMixedHandoverState: false,
      earliestPickupTime: null,
      eligibleForUnpreparedRefundAt: null,
      isEligibleForUnpreparedRefund: false,
    };
  }

  let earliestPickupTime: Date | null = null;
  for (const it of awaitingItems) {
    const pickup = resolveItemPickupTime(it);
    if (!pickup) continue;
    if (!earliestPickupTime || pickup.getTime() < earliestPickupTime.getTime()) {
      earliestPickupTime = pickup;
    }
  }

  if (!earliestPickupTime) {
    return {
      hasRentalItems: true,
      isAwaitingHandover: true,
      allItemsUnprepared,
      hasMixedHandoverState,
      earliestPickupTime: null,
      eligibleForUnpreparedRefundAt: null,
      isEligibleForUnpreparedRefund: false,
    };
  }

  const createdAt = toValidDate(booking?.createdAt);
  const slaBaselineMs =
    createdAt && createdAt.getTime() > earliestPickupTime.getTime()
      ? createdAt.getTime()
      : earliestPickupTime.getTime();
  const eligibleForUnpreparedRefundAt = new Date(
    slaBaselineMs + RENTAL_SELF_REFUND_GRACE_MINUTES * 60 * 1000,
  );
  const isWithinAutomationWindow =
    nowMs - earliestPickupTime.getTime() <=
    RENTAL_UNPREPARED_AUTOMATION_WINDOW_MS;

  return {
    hasRentalItems: true,
    isAwaitingHandover: true,
    allItemsUnprepared,
    hasMixedHandoverState,
    earliestPickupTime,
    eligibleForUnpreparedRefundAt,
    isEligibleForUnpreparedRefund:
      allItemsUnprepared &&
      isWithinAutomationWindow &&
      nowMs >= eligibleForUnpreparedRefundAt.getTime(),
  };
}

export async function triggerUnpreparedRentalSelfRefundModal(options: {
  bookingId: string;
  bookingCode: string;
  paidAmount: number;
  storeName?: string;
  onSuccess?: () => void | Promise<void>;
}): Promise<boolean> {
  const { bookingId, bookingCode, paidAmount, storeName, onSuccess } = options;

  const confirmResult = await Swal.fire({
    title: 'Shop chưa chuẩn bị / giao áo dài?',
    input: 'textarea',
    inputLabel: 'Ghi chú lý do (tùy chọn):',
    inputPlaceholder:
      'Ví dụ: Đã quá giờ hẹn nhận đồ nhưng cửa hàng chưa chuẩn bị xong hoặc chưa gửi bàn giao...',
    html: `
      <div style="text-align: left; font-size: 13.5px; color: #4A3F35; line-height: 1.6; margin-bottom: 10px;">
        <p style="margin: 0 0 10px 0;">
          Đơn hàng <strong>#${bookingCode}</strong> đã quá giờ nhận nhưng <strong>${storeName || 'Cửa hàng'}</strong> vẫn chưa xác nhận chuẩn bị / gửi bàn giao trang phục.
        </p>
        <div style="background-color: #ECFDF5; border: 1px solid #A7F3D0; border-radius: 10px; padding: 12px 14px; color: #065F46;">
          <div style="font-weight: 800; font-size: 13px; margin-bottom: 4px;">
            ✓ Khởi tạo yêu cầu hoàn tiền 100% — Không cần chờ Admin duyệt đơn
          </div>
          <div style="font-size: 12.5px;">
            Hệ thống sẽ hủy đơn ngay và <strong>khởi tạo yêu cầu hoàn lại 100%</strong> số tiền đã thanh toán
            ${paidAmount > 0 ? `<strong>(${paidAmount.toLocaleString('vi-VN')}đ)</strong>` : '(bao gồm tiền thuê & tiền cọc)'} qua cổng thanh toán (không tính phí phạt) và thông báo khi giao dịch hoàn tất.
          </div>
        </div>
      </div>
    `,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonText: 'Hủy đơn & Khởi tạo hoàn tiền 100%',
    cancelButtonText: 'Chờ thêm',
    confirmButtonColor: '#DC2626',
    cancelButtonColor: '#6B7280',
  });

  if (!confirmResult.isConfirmed) return false;

  Swal.fire({
    title: 'Đang hủy đơn & khởi tạo yêu cầu hoàn tiền...',
    allowOutsideClick: false,
    didOpen: () => Swal.showLoading(),
  });

  try {
    const res = await httpClient.post<any>(
      `/api/bookings/${bookingId}/customer-refund-unprepared`,
      { reason: typeof confirmResult.value === 'string' ? confirmResult.value : '' },
    );
    const refunded = Number(res?.refundAmount ?? paidAmount ?? 0);
    const refundStatus = String(res?.refundStatus || 'REFUND_PENDING');

    const title =
      refundStatus === 'COMPLETED'
        ? 'Hoàn tiền 100% hoàn tất!'
        : refundStatus === 'MANUAL_REVIEW'
          ? 'Đã hủy đơn — Hoàn tiền đang chờ đối soát'
          : 'Đã hủy đơn & khởi tạo yêu cầu hoàn tiền 100%!';

    const text =
      refunded <= 0
        ? 'Đơn hàng đã được hủy và mở lại lịch thuê mà không tính phí phạt.'
        : refundStatus === 'COMPLETED'
          ? `Cổng thanh toán đã xác nhận hoàn trả ${refunded.toLocaleString('vi-VN')}đ về tài khoản của bạn.`
          : refundStatus === 'MANUAL_REVIEW'
            ? `Đơn hàng đã được hủy miễn phí. Yêu cầu hoàn ${refunded.toLocaleString('vi-VN')}đ đang chờ đối soát cổng thanh toán.`
            : `Hệ thống đã khởi tạo yêu cầu hoàn trả ${refunded.toLocaleString('vi-VN')}đ qua cổng thanh toán. Bạn sẽ nhận thông báo khi giao dịch hoàn tất.`;

    await Swal.fire({
      icon: refundStatus === 'MANUAL_REVIEW' ? 'info' : 'success',
      title,
      text,
      confirmButtonColor: '#8E1B2E',
    });
    await onSuccess?.();
    return true;
  } catch (err: any) {
    await Swal.fire({
      icon: 'error',
      title: 'Không thể khởi tạo hoàn tiền',
      text:
        err?.response?.data?.message ||
        err?.message ||
        'Có lỗi xảy ra khi gửi yêu cầu hoàn tiền. Vui lòng thử lại.',
      confirmButtonColor: '#8E1B2E',
    });
    return false;
  }
}
