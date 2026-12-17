import { httpClient } from '../../../services/httpClient';
import { ConfirmModal } from '../../../utils/confirmModal';

export type ResumePendingCheckoutOutcome =
  | 'redirected'
  | 'continue'
  | 'cancelled';

interface PendingCheckoutEntry {
  paymentCode: string;
  checkoutUrl?: string | null;
}

interface PendingCheckoutStatus {
  paymentStatus: string;
  bookingStatus: string;
  checkoutUrl?: string | null;
}

interface ResumePendingCheckoutDeps {
  selectedItemIds: string[];
  storage?: Storage;
  get?: typeof httpClient.get;
  confirm?: typeof ConfirmModal.confirm;
  onInfo?: (message: string) => void;
  redirect?: (url: string) => void;
}

/**
 * Checks whether the user already has a pending checkout before creating a new order.
 * - Matching localStorage record (same cart items): resumes immediately to avoid duplicates.
 * - Single unrelated server-side pending checkout: asks the user explicitly instead of
 *   silently redirecting them to pay for an unrelated order (BUG-LOG-11).
 */
export async function resolvePendingCheckout({
  selectedItemIds,
  storage = window.localStorage,
  get = httpClient.get.bind(httpClient),
  confirm = ConfirmModal.confirm,
  onInfo,
  redirect = (url: string) => {
    window.location.href = url;
  },
}: ResumePendingCheckoutDeps): Promise<ResumePendingCheckoutOutcome> {
  const selectedIds = selectedItemIds.slice().sort().join('|');
  const pendingKeys: string[] = [];

  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key?.startsWith('vh_pending_checkout_')) {
      pendingKeys.push(key);
    }
  }

  for (const key of pendingKeys) {
    try {
      const pending = JSON.parse(storage.getItem(key) || '{}') as {
        cartItemIds?: string[];
      };
      if ((pending.cartItemIds || []).slice().sort().join('|') !== selectedIds) {
        continue;
      }
      const paymentCode = key.replace('vh_pending_checkout_', '');
      const status = await get<PendingCheckoutStatus>(
        `/payments/${encodeURIComponent(paymentCode)}/status`,
      );
      if (
        status.paymentStatus === 'PENDING' &&
        status.bookingStatus === 'PENDING_PAYMENT' &&
        status.checkoutUrl
      ) {
        onInfo?.('Bạn đang có một đơn giữ chỗ chờ thanh toán. Đang mở lại cổng thanh toán…');
        redirect(status.checkoutUrl);
        return 'redirected';
      }
      if (
        ['FAILED', 'CANCELLED'].includes(status.paymentStatus) ||
        status.bookingStatus === 'CANCELLED'
      ) {
        storage.removeItem(key);
      }
    } catch {
      // A stale local record must not block checkout of a new order.
    }
  }

  try {
    const pending = await get<PendingCheckoutEntry[]>('/payments/pending-checkouts');
    if (Array.isArray(pending) && pending.length === 1 && pending[0].checkoutUrl) {
      const choice = await confirm(
        'Bạn đang có 1 đơn chờ thanh toán',
        `Mã giao dịch ${pending[0].paymentCode} đang chờ hoàn tất thanh toán. Bạn muốn tiếp tục đặt các dịch vụ đang chọn trong giỏ hay mở lại cổng thanh toán của đơn cũ?`,
        {
          showCancelButton: false,
          showDenyButton: true,
          showCloseButton: true,
          focusCancel: false,
          focusConfirm: true,
          reverseButtons: true,
          confirmButtonText: 'Tiếp tục đặt đơn mới',
          denyButtonText: 'Mở lại đơn cũ',
        },
      );

      if (choice.isDenied) {
        onInfo?.('Đang mở lại cổng thanh toán của đơn cũ…');
        redirect(pending[0].checkoutUrl);
        return 'redirected';
      }
      if (choice.isDismissed) {
        return 'cancelled';
      }
      return 'continue';
    }
    if (Array.isArray(pending) && pending.length > 1) {
      onInfo?.(
        'Bạn đang có nhiều đơn chờ thanh toán. Vui lòng vào “Đơn thuê của tôi” để tiếp tục hoặc hủy đơn cũ trước khi tạo đơn mới.',
      );
      return 'cancelled';
    }
  } catch {
    // Do not prevent a new checkout if pending-payment lookup is unavailable.
  }

  return 'continue';
}
