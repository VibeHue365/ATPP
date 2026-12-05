import { ROUTES } from '../config/routes';

export interface NotificationLike {
  type?: string;
  title?: string;
  content?: string;
  metadata?: Record<string, any> | null;
}

export interface NotificationRoutingOptions {
  defaultRole?: 'customer' | 'provider' | 'admin';
  allowAdminTab?: boolean;
  fallbackBookingList?: boolean;
}

const PROVIDER_NOTIFICATION_ACTIONS = new Set([
  'CUSTOMER_IDENTITY_UPDATED',
  'PROXY_PICKUP_DECLARE_PROXY',
  'PROXY_PICKUP_APPROVE',
  'PROXY_PICKUP_REJECT',
  'PROXY_PICKUP_RESET_SELF',
  'REVIEW_RENTAL_PRICE',
  'PROVIDER_CONTRACT_REVIEW',
]);

const CUSTOMER_NOTIFICATION_ACTIONS = new Set([
  'IDENTITY_COUNTER_VERIFIED',
  'IDENTITY_REUPLOAD_REQUESTED',
  'PROXY_PICKUP_REQUESTED',
]);

export function getNotificationTargetRole(
  notification: NotificationLike | null | undefined,
): 'provider' | 'customer' | 'admin' | 'staff' | null {
  const meta = notification?.metadata;
  if (!meta || typeof meta !== 'object') return null;

  const explicit =
    typeof meta.targetRole === 'string' ? meta.targetRole.trim().toLowerCase() : '';
  if (
    explicit === 'provider' ||
    explicit === 'customer' ||
    explicit === 'admin' ||
    explicit === 'staff'
  ) {
    return explicit;
  }

  const action =
    typeof meta.action === 'string' ? meta.action.trim().toUpperCase() : '';
  if (PROVIDER_NOTIFICATION_ACTIONS.has(action)) return 'provider';
  if (CUSTOMER_NOTIFICATION_ACTIONS.has(action)) return 'customer';

  const reminderKey =
    typeof meta.reminderKey === 'string' ? meta.reminderKey.trim().toLowerCase() : '';
  if (reminderKey.startsWith('provider_')) return 'provider';
  if (reminderKey.startsWith('customer_')) return 'customer';

  const rawUrl = typeof meta.url === 'string' ? meta.url.trim() : '';
  if (rawUrl.startsWith(ROUTES.PROVIDER_DASHBOARD)) return 'provider';
  if (rawUrl.startsWith(ROUTES.ADMIN_DASHBOARD)) return 'admin';

  return null;
}

export function isProviderNotification(
  notification: NotificationLike | null | undefined,
): boolean {
  return getNotificationTargetRole(notification) === 'provider';
}

export function buildProviderOrderUrl(bookingId: string): string {
  return `${ROUTES.PROVIDER_DASHBOARD}?view=orders&bookingId=${encodeURIComponent(String(bookingId))}`;
}

export function buildCustomerBookingUrl(bookingId: string): string {
  return `${ROUTES.PROFILE}?tab=schedule&bookingId=${encodeURIComponent(String(bookingId))}`;
}

function normalizeInternalUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/')) return '';
  return trimmed.includes('tab=rentals')
    ? `${ROUTES.PROFILE}?tab=schedule&category=rental`
    : trimmed;
}

export function resolveNotificationDestination(
  notification: NotificationLike | null | undefined,
  options?: NotificationRoutingOptions,
): string | null {
  if (!notification) return null;
  const meta = notification.metadata || {};
  const bookingId = meta.bookingId ? String(meta.bookingId).trim() : '';
  const rawUrl = typeof meta.url === 'string' ? meta.url.trim() : '';
  const safeUrl = rawUrl ? normalizeInternalUrl(rawUrl) : '';
  const action = typeof meta.action === 'string' ? meta.action.trim().toUpperCase() : '';
  const detectedRole = getNotificationTargetRole(notification);

  if (meta.tab && (options?.allowAdminTab || detectedRole === 'admin')) {
    return `${ROUTES.ADMIN_DASHBOARD}?tab=${encodeURIComponent(String(meta.tab))}`;
  }

  if (action === 'REVIEW_RENTAL_PRICE') {
    if (meta.productId) {
      return `${ROUTES.PROVIDER_DASHBOARD}?view=collections&productId=${encodeURIComponent(String(meta.productId))}`;
    }
    return `${ROUTES.PROVIDER_DASHBOARD}?view=collections`;
  }

  const effectiveRole = detectedRole || options?.defaultRole || 'customer';

  if (effectiveRole === 'provider') {
    if (bookingId) return buildProviderOrderUrl(bookingId);
    if (safeUrl) return safeUrl;
    if (
      notification.type === 'BOOKING' ||
      notification.type === 'HANDOVER' ||
      notification.type === 'DISPUTE'
    ) {
      return `${ROUTES.PROVIDER_DASHBOARD}?view=orders`;
    }
    return null;
  }

  if (effectiveRole === 'admin') {
    if (safeUrl) return safeUrl;
    return ROUTES.ADMIN_DASHBOARD;
  }

  if (bookingId && (!rawUrl || rawUrl.includes('tab=rentals'))) {
    return buildCustomerBookingUrl(bookingId);
  }
  if (safeUrl) {
    return safeUrl;
  }
  if (
    options?.fallbackBookingList &&
    (notification.type === 'BOOKING' || notification.type === 'HANDOVER')
  ) {
    return `${ROUTES.PROFILE}?tab=schedule&category=rental`;
  }
  return null;
}

export function extractEntityId(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const raw = record._id ?? record.id;
    return raw ? String(raw).trim() : '';
  }
  return String(value).trim();
}

export function isUserBookingCustomer(booking: any, currentUserId: string): boolean {
  if (!booking || !currentUserId) return false;
  const customerId = extractEntityId(booking.customerId);
  return Boolean(customerId) && customerId === String(currentUserId).trim();
}

export function isUserBookingProvider(
  booking: any,
  currentUserId: string,
  userRoles?: string[],
): boolean {
  if (!booking || !currentUserId) return false;
  const uid = String(currentUserId).trim();

  const providerList = Array.isArray(booking.providerIds) ? booking.providerIds : [];
  for (const prov of providerList) {
    if (prov && typeof prov === 'object' && extractEntityId(prov.userId) === uid) {
      return true;
    }
  }

  const items = Array.isArray(booking.items) ? booking.items : [];
  for (const item of items) {
    const prov = item?.providerId ?? item?.productId?.providerId;
    if (prov && typeof prov === 'object' && extractEntityId(prov.userId) === uid) {
      return true;
    }
  }

  // Fallback when providerIds weren't populated (e.g. post-settlement refetch):
  // GET /api/bookings/:id only returns 200 to ADMIN, customer, or a booking provider.
  const roles = (userRoles || []).map((r) => String(r).toUpperCase());
  const isAdmin = roles.includes('ADMIN');
  const hasProviderRole = roles.includes('PROVIDER');
  return hasProviderRole && !isAdmin && !isUserBookingCustomer(booking, uid);
}
