import { getBookingStatusLabel } from '../../../../utils/bookingStatus';

export interface CustomerTierResult {
  label: string;
  orderCount: number;
  isLoyal: boolean;
  color: string;
  bg: string;
}

const EXCLUDED_STATUSES = new Set([
  'CANCELLED',
  'DRAFT',
  'EXPIRED',
  'FAILED',
  'REFUNDED',
]);

function extractCustomerKey(order: any): string | null {
  if (!order) return null;
  const rawCustId =
    typeof order.customerId === 'object' && order.customerId !== null
      ? order.customerId._id || order.customerId.id
      : order.customerId;
  if (rawCustId && String(rawCustId).trim()) {
    return `id:${String(rawCustId).trim()}`;
  }
  const email = String(
    order.customerEmail ||
      order.contactInfo?.email ||
      order.customerId?.auth?.email ||
      '',
  )
    .trim()
    .toLowerCase();
  if (email) return `email:${email}`;
  const phone = String(
    order.customerPhone ||
      order.contactPhone ||
      order.contactInfo?.phone ||
      '',
  )
    .replace(/[\s.-]/g, '')
    .trim();
  if (phone) return `phone:${phone}`;
  return null;
}

/**
 * Computes an honest, verifiable customer classification from the provider's
 * real non-cancelled booking history instead of hardcoding "Khách hàng thân thiết".
 */
export function computeCustomerTier(
  targetOrder: any,
  allProviderOrders: any[] = [],
): CustomerTierResult {
  const targetKey = extractCustomerKey(targetOrder);
  const matchingOrders = targetKey
    ? allProviderOrders.filter((o) => {
        if (extractCustomerKey(o) !== targetKey) return false;
        const st = String(o?.rawStatus || o?.status || '').toUpperCase();
        return !EXCLUDED_STATUSES.has(st);
      })
    : [];

  const targetStatus = String(
    targetOrder?.rawStatus || targetOrder?.status || '',
  ).toUpperCase();
  const targetCounts = !EXCLUDED_STATUSES.has(targetStatus);
  const seenTarget = matchingOrders.some(
    (o) => o?._id && targetOrder?._id && String(o._id) === String(targetOrder._id),
  );
  const count = matchingOrders.length + (targetCounts && !seenTarget ? 1 : 0);

  if (count >= 5) {
    return {
      label: `★ Khách hàng thân thiết (${count} đơn)`,
      orderCount: count,
      isLoyal: true,
      color: '#7E22CE',
      bg: '#F3E8FF',
    };
  }
  if (count >= 2) {
    return {
      label: `Khách quay lại (${count} đơn)`,
      orderCount: count,
      isLoyal: false,
      color: '#1D4ED8',
      bg: '#DBEAFE',
    };
  }
  if (count === 1) {
    return {
      label: 'Khách hàng mới (1 đơn)',
      orderCount: 1,
      isLoyal: false,
      color: '#475569',
      bg: '#F1F5F9',
    };
  }
  return {
    label: 'Khách đặt đơn',
    orderCount: 0,
    isLoyal: false,
    color: '#64748B',
    bg: '#F1F5F9',
  };
}

/**
 * Merges a raw `/api/bookings/:id` response onto an already-mapped provider
 * `Order` so formatted contact/display fields (`customerPhone`, `customerEmail`,
 * `customerName`, etc.) are never wiped out during realtime refreshes.
 */
export function mergeFreshProviderOrder<T extends Record<string, any>>(
  prev: T,
  fresh: Record<string, any>,
): T {
  const cust =
    fresh.customerId && typeof fresh.customerId === 'object'
      ? fresh.customerId
      : null;
  const freshName =
    fresh.customerName ||
    cust?.profile?.fullName ||
    cust?.fullName ||
    fresh.contactInfo?.fullName ||
    '';
  const freshEmail =
    fresh.customerEmail ||
    cust?.auth?.email ||
    cust?.email ||
    fresh.contactInfo?.email ||
    '';
  const freshPhone =
    fresh.customerPhone ||
    cust?.auth?.phone ||
    cust?.phone ||
    cust?.profile?.phoneNumber ||
    fresh.contactPhone ||
    fresh.contactInfo?.phone ||
    '';
  const freshAvatar =
    fresh.customerAvatar || cust?.profile?.avatar || cust?.avatar || '';
  const nextRawStatus = fresh.rawStatus || fresh.status || prev.rawStatus;

  return {
    ...prev,
    ...fresh,
    id: prev.id || (fresh.bookingCode ? `#${fresh.bookingCode}` : `#${String(fresh._id || prev._id || '').slice(-6).toUpperCase()}`),
    rawStatus: nextRawStatus,
    status:
      fresh.rawStatus || fresh.status
        ? getBookingStatusLabel(nextRawStatus, {
            hasPendingIncident:
              (fresh.incident ?? prev.incident)?.status === 'PENDING_CUSTOMER',
            uppercase: true,
          })
        : prev.status,
    shootLocation: fresh.shootLocation || prev.shootLocation,
    customerName: freshName || prev.customerName,
    customerEmail: freshEmail || prev.customerEmail,
    customerPhone: freshPhone || prev.customerPhone,
    customerAvatar: freshAvatar || prev.customerAvatar,
    customerInitials: prev.customerInitials,
    productName: fresh.productName || prev.productName,
    orderDate: prev.orderDate,
    total: prev.total,
    totalAmount:
      fresh.pricingSummary?.grandTotal ?? fresh.totalAmount ?? prev.totalAmount,
    depositTotal:
      fresh.pricingSummary?.depositTotal ?? fresh.depositTotal ?? prev.depositTotal,
  };
}
