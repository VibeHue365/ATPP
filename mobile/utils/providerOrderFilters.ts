import {
  type OrderFilterKey,
  getBookingOverdueMinutes,
  isBookingOverdue,
  isPhotographyItem,
  matchesProviderOrderFilter,
  resolveBookingDisplayState,
} from '@/utils/rentalState';

export type ProviderServiceTypeFilter =
  | 'ALL'
  | 'AODAI_RENTAL'
  | 'PHOTOGRAPHY'
  | 'COMBO';

export type ProviderTimeRangeFilter =
  | 'ALL'
  | 'TODAY'
  | 'NEXT_7_DAYS'
  | 'THIS_MONTH'
  | 'LAST_30_DAYS';

export type ProviderAttentionFilter =
  | 'ALL'
  | 'OVERDUE'
  | 'RESCHEDULE'
  | 'INCIDENT'
  | 'UNASSIGNED_STAFF'
  | 'DOMINO';

export type ProviderOrderSortKey =
  | 'PRIORITY'
  | 'NEWEST'
  | 'OLDEST'
  | 'UPCOMING_SCHEDULE'
  | 'MOST_OVERDUE'
  | 'VALUE_DESC';

export interface ProviderAdvancedOrderFilters {
  serviceType: ProviderServiceTypeFilter;
  timeRange: ProviderTimeRangeFilter;
  attentionFilter: ProviderAttentionFilter;
  sortBy: ProviderOrderSortKey;
}

export const DEFAULT_PROVIDER_ORDER_FILTERS: ProviderAdvancedOrderFilters = {
  serviceType: 'ALL',
  timeRange: 'ALL',
  attentionFilter: 'ALL',
  sortBy: 'PRIORITY',
};

export const PROVIDER_SORT_OPTIONS: Array<{
  key: ProviderOrderSortKey;
  label: string;
  shortLabel: string;
}> = [
  { key: 'PRIORITY', label: 'Ưu tiên cần xử lý trước', shortLabel: 'Ưu tiên xử lý' },
  { key: 'NEWEST', label: 'Mới đặt gần đây nhất', shortLabel: 'Mới đặt nhất' },
  { key: 'UPCOMING_SCHEDULE', label: 'Sát lịch hẹn / trả nhất', shortLabel: 'Sát lịch hẹn' },
  { key: 'MOST_OVERDUE', label: 'Quá hạn lâu nhất trước', shortLabel: 'Trễ lâu nhất' },
  { key: 'VALUE_DESC', label: 'Giá trị đơn cao → thấp', shortLabel: 'Giá trị cao' },
  { key: 'OLDEST', label: 'Đơn đặt cũ nhất trước', shortLabel: 'Cũ nhất' },
];

export const PROVIDER_SERVICE_TYPE_OPTIONS: Array<{
  key: ProviderServiceTypeFilter;
  label: string;
}> = [
  { key: 'ALL', label: 'Tất cả dịch vụ' },
  { key: 'AODAI_RENTAL', label: 'Áo dài' },
  { key: 'PHOTOGRAPHY', label: 'Chụp ảnh' },
  { key: 'COMBO', label: 'Combo' },
];

export const PROVIDER_TIME_RANGE_OPTIONS: Array<{
  key: ProviderTimeRangeFilter;
  label: string;
  shortLabel: string;
}> = [
  { key: 'ALL', label: 'Mọi thời gian', shortLabel: 'Mọi lúc' },
  { key: 'TODAY', label: 'Hôm nay', shortLabel: 'Hôm nay' },
  { key: 'NEXT_7_DAYS', label: '7 ngày tới', shortLabel: '7 ngày tới' },
  { key: 'THIS_MONTH', label: 'Trong tháng này', shortLabel: 'Tháng này' },
  { key: 'LAST_30_DAYS', label: 'Đặt trong 30 ngày', shortLabel: '30 ngày qua' },
];

export const PROVIDER_ATTENTION_OPTIONS: Array<{
  key: ProviderAttentionFilter;
  label: string;
}> = [
  { key: 'ALL', label: 'Tất cả tình huống' },
  { key: 'OVERDUE', label: 'Đơn quá hạn trả' },
  { key: 'RESCHEDULE', label: 'Khách xin dời lịch' },
  { key: 'INCIDENT', label: 'Đang có sự cố / Tranh chấp' },
  { key: 'UNASSIGNED_STAFF', label: 'Chưa phân công thợ chụp' },
  { key: 'DOMINO', label: 'Ảnh hưởng Domino Recovery' },
];

export function getProviderSortLabel(sortBy: ProviderOrderSortKey): string {
  return (
    PROVIDER_SORT_OPTIONS.find((opt) => opt.key === sortBy)?.shortLabel ??
    'Ưu tiên xử lý'
  );
}

export function getTimeRangeLabel(timeRange: ProviderTimeRangeFilter): string {
  return (
    PROVIDER_TIME_RANGE_OPTIONS.find((opt) => opt.key === timeRange)?.label ??
    'Mọi thời gian'
  );
}

export function getAttentionFilterLabel(attention: ProviderAttentionFilter): string {
  return (
    PROVIDER_ATTENTION_OPTIONS.find((opt) => opt.key === attention)?.label ??
    'Tất cả tình huống'
  );
}

export function toVnDateKey(input?: Date | string | number | null): string {
  if (input == null || input === '') return '';
  const d = input instanceof Date ? input : new Date(input);
  const ms = d.getTime();
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function getProviderOrderPriority(order: any): number {
  const stage = resolveBookingDisplayState(order, 'provider').stage;
  switch (stage) {
    case 'OVERDUE':
      return 0;
    case 'DISPUTED':
    case 'INCIDENT_PENDING_CUSTOMER':
    case 'CUSTOMER_RETURN_REQUESTED':
    case 'RETURNED_NEEDS_INSPECTION':
      return 1;
    case 'CLEANING_AFTER_REFUND':
    case 'DEPOSIT_PAID':
    case 'PREPARING':
    case 'READY_NEEDS_HANDOVER_PHOTOS':
      return 2;
    case 'HANDOVER_AWAITING_CUSTOMER':
    case 'IN_RENTAL':
    case 'IN_PROGRESS':
    case 'AWAITING_REVIEW':
    case 'COMBO_PHOTOS_APPROVED':
      return 3;
    case 'PENDING_PAYMENT':
    case 'DRAFT':
      return 4;
    case 'COMPLETED':
      return 5;
    default:
      return 6;
  }
}

function getValidMs(value: unknown): number | null {
  if (!value) return null;
  const ms = new Date(value as string | number | Date).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function getOrderReferenceScheduleMs(order: any): number | null {
  const candidates: number[] = [];
  const items: any[] = Array.isArray(order?.items) ? order.items : [];
  for (const it of items) {
    for (const raw of [it?.shootDate, it?.rentalFrom, it?.rentalTo]) {
      const ms = getValidMs(raw);
      if (ms !== null) candidates.push(ms);
    }
  }
  const photoSched = order?.photoshootSchedule;
  for (const raw of [photoSched?.startsAt, photoSched?.scheduledDate]) {
    const ms = getValidMs(raw);
    if (ms !== null) candidates.push(ms);
  }
  const schedules: any[] = Array.isArray(order?.schedules) ? order.schedules : [];
  for (const sc of schedules) {
    if (sc?.status === 'CANCELLED' || sc?.status === 'EXPIRED') continue;
    for (const raw of [sc?.startsAt, sc?.scheduledDate, sc?.endsAt]) {
      const ms = getValidMs(raw);
      if (ms !== null) candidates.push(ms);
    }
  }
  return candidates.length > 0 ? Math.min(...candidates) : null;
}

function getOrderScheduleDateKeys(order: any): string[] {
  const keys = new Set<string>();
  const addKey = (raw: unknown) => {
    const key = toVnDateKey(raw as Date | string | number | null | undefined);
    if (key) keys.add(key);
  };

  const items: any[] = Array.isArray(order?.items) ? order.items : [];
  for (const it of items) {
    addKey(it?.rentalFrom);
    addKey(it?.rentalTo);
    addKey(it?.shootDate);
  }
  const photoSched = order?.photoshootSchedule;
  if (typeof photoSched?.providerLocalDate === 'string' && photoSched.providerLocalDate) {
    keys.add(photoSched.providerLocalDate.slice(0, 10));
  }
  addKey(photoSched?.startsAt);
  addKey(photoSched?.scheduledDate);

  const schedules: any[] = Array.isArray(order?.schedules) ? order.schedules : [];
  for (const sc of schedules) {
    if (sc?.status === 'CANCELLED' || sc?.status === 'EXPIRED') continue;
    if (typeof sc?.providerLocalDate === 'string' && sc.providerLocalDate) {
      keys.add(sc.providerLocalDate.slice(0, 10));
    }
    addKey(sc?.startsAt);
    addKey(sc?.scheduledDate);
    addKey(sc?.endsAt);
  }
  return Array.from(keys);
}

export function getOrderGrandTotal(order: any): number {
  return Number(
    order?.pricingSummary?.grandTotal ??
      order?.pricingSummary?.subTotal ??
      order?.totalAmount ??
      0,
  );
}

export function hasPendingReschedule(order: any): boolean {
  const items: any[] = Array.isArray(order?.items) ? order.items : [];
  return items.some((it) => it?.rescheduleRequest?.status === 'PENDING');
}

export function hasUnassignedPhotoshootStaff(order: any): boolean {
  const status = String(order?.status || '').toUpperCase();
  if (
    [
      'COMPLETED',
      'CANCELLED',
      'LOST_ITEM',
      'REFUNDED',
      'PARTIALLY_REFUNDED',
    ].includes(status)
  ) {
    return false;
  }

  const items: any[] = Array.isArray(order?.items) ? order.items : [];
  const display = resolveBookingDisplayState(order, 'provider');
  const hasPhoto =
    display.isPhotoshootOnly ||
    display.isCombo ||
    items.some((it) => isPhotographyItem(it));
  if (!hasPhoto) return false;

  if (
    order?.photoshootSchedule?.assignedStaffId ||
    order?.photoshootSchedule?.assignedStaffSnapshot?.staffId
  ) {
    return false;
  }

  const schedules: any[] = Array.isArray(order?.schedules) ? order.schedules : [];
  const photoSchedules = schedules.filter(
    (s) =>
      s?.scheduleType === 'PHOTOSHOOT' &&
      s?.status !== 'CANCELLED' &&
      s?.status !== 'EXPIRED',
  );
  if (
    photoSchedules.some(
      (s) => Boolean(s?.assignedStaffId || s?.assignedStaffSnapshot?.staffId),
    )
  ) {
    return false;
  }
  return true;
}

export function countActiveAdvancedFilters(
  filters: ProviderAdvancedOrderFilters,
): number {
  let count = 0;
  if (filters.serviceType !== 'ALL') count += 1;
  if (filters.timeRange !== 'ALL') count += 1;
  if (filters.attentionFilter !== 'ALL') count += 1;
  if (filters.sortBy !== 'PRIORITY') count += 1;
  return count;
}

export function matchesAdvancedProviderFilters(
  order: any,
  filters: ProviderAdvancedOrderFilters,
  nowMs = Date.now(),
): boolean {
  if (!order) return false;

  if (filters.serviceType !== 'ALL') {
    const display = resolveBookingDisplayState(order, 'provider');
    const bType = String(order.bookingType || '').toUpperCase();
    if (filters.serviceType === 'COMBO') {
      if (!display.isCombo && bType !== 'COMBO') return false;
    } else if (filters.serviceType === 'PHOTOGRAPHY') {
      if (!display.isPhotoshootOnly && bType !== 'PHOTOGRAPHY') return false;
    } else if (filters.serviceType === 'AODAI_RENTAL') {
      const isPureRental =
        bType === 'AODAI_RENTAL' || (!display.isCombo && !display.isPhotoshootOnly);
      if (!isPureRental) return false;
    }
  }

  if (filters.timeRange !== 'ALL') {
    const todayKey = toVnDateKey(nowMs);
    const createdKey = toVnDateKey(order.createdAt);
    const schedKeys = getOrderScheduleDateKeys(order);

    if (filters.timeRange === 'TODAY') {
      const matchToday = schedKeys.includes(todayKey) || createdKey === todayKey;
      if (!matchToday) return false;
    } else if (filters.timeRange === 'NEXT_7_DAYS') {
      const endKey = toVnDateKey(nowMs + 6 * 86_400_000);
      const match7Days = schedKeys.some((k) => k >= todayKey && k <= endKey);
      if (!match7Days) return false;
    } else if (filters.timeRange === 'THIS_MONTH') {
      const monthPrefix = todayKey.slice(0, 7);
      const matchMonth =
        schedKeys.some((k) => k.startsWith(monthPrefix)) ||
        createdKey.startsWith(monthPrefix);
      if (!matchMonth) return false;
    } else if (filters.timeRange === 'LAST_30_DAYS') {
      const createdMs = getValidMs(order.createdAt);
      const cutoff = nowMs - 30 * 86_400_000;
      if (createdMs === null || createdMs < cutoff || createdMs > nowMs + 86_400_000) {
        return false;
      }
    }
  }

  if (filters.attentionFilter !== 'ALL') {
    const display = resolveBookingDisplayState(order, 'provider');
    if (filters.attentionFilter === 'OVERDUE') {
      if (!isBookingOverdue(order, nowMs)) return false;
    } else if (filters.attentionFilter === 'RESCHEDULE') {
      if (!hasPendingReschedule(order)) return false;
    } else if (filters.attentionFilter === 'INCIDENT') {
      const hasInc =
        display.hasIncident ||
        display.stage === 'INCIDENT_PENDING_CUSTOMER' ||
        display.stage === 'DISPUTED' ||
        Boolean(order.hasIncident);
      if (!hasInc) return false;
    } else if (filters.attentionFilter === 'UNASSIGNED_STAFF') {
      if (!hasUnassignedPhotoshootStaff(order)) return false;
    } else if (filters.attentionFilter === 'DOMINO') {
      if (!order?.dominoRecovery?.hasConflict) return false;
    }
  }

  return true;
}

export function sortProviderOrders<T>(
  orders: T[],
  sortBy: ProviderOrderSortKey,
  activeTab: OrderFilterKey = 'all',
  nowMs = Date.now(),
): T[] {
  const list = [...orders];
  if (activeTab === 'overdue' && sortBy === 'PRIORITY') {
    return list.sort(
      (a, b) =>
        getBookingOverdueMinutes(b as any, nowMs) -
        getBookingOverdueMinutes(a as any, nowMs),
    );
  }

  return list.sort((a: any, b: any) => {
    const createdA = getValidMs(a?.createdAt) ?? 0;
    const createdB = getValidMs(b?.createdAt) ?? 0;

    if (sortBy === 'NEWEST') {
      return createdB - createdA;
    }
    if (sortBy === 'OLDEST') {
      return createdA - createdB;
    }
    if (sortBy === 'VALUE_DESC') {
      const diff = getOrderGrandTotal(b) - getOrderGrandTotal(a);
      return diff !== 0 ? diff : createdB - createdA;
    }
    if (sortBy === 'UPCOMING_SCHEDULE') {
      const schedA = getOrderReferenceScheduleMs(a) ?? Number.MAX_SAFE_INTEGER;
      const schedB = getOrderReferenceScheduleMs(b) ?? Number.MAX_SAFE_INTEGER;
      if (schedA !== schedB) return schedA - schedB;
      return createdB - createdA;
    }
    if (sortBy === 'MOST_OVERDUE') {
      const minsA = isBookingOverdue(a, nowMs) ? getBookingOverdueMinutes(a, nowMs) : 0;
      const minsB = isBookingOverdue(b, nowMs) ? getBookingOverdueMinutes(b, nowMs) : 0;
      if (minsA !== minsB) return minsB - minsA;
      return getProviderOrderPriority(a) - getProviderOrderPriority(b);
    }

    // Default: PRIORITY
    const prioDiff = getProviderOrderPriority(a) - getProviderOrderPriority(b);
    if (prioDiff !== 0) return prioDiff;
    if (getProviderOrderPriority(a) === 0) {
      const overdueDiff =
        getBookingOverdueMinutes(b, nowMs) - getBookingOverdueMinutes(a, nowMs);
      if (overdueDiff !== 0) return overdueDiff;
    }
    return createdB - createdA;
  });
}

export function matchesOrderSearchQuery(order: any, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase().replace(/^#/, '');
  if (!query) return true;

  const code = `${order?.bookingCode || ''} ${order?._id || ''} ${
    order?._id ? String(order._id).slice(-6) : ''
  }`.toLowerCase();
  const custName = String(
    order?.customerId?.profile?.fullName || order?.contactInfo?.fullName || '',
  ).toLowerCase();
  const phone = String(
    order?.customerId?.auth?.phone ||
      order?.customerId?.profile?.phoneNumber ||
      order?.contactInfo?.phone ||
      order?.customerPhone ||
      '',
  ).toLowerCase();
  const itemsText = Array.isArray(order?.items)
    ? order.items
        .map(
          (it: any) =>
            `${it?.name || ''} ${it?.productName || ''} ${it?.productId?.name || ''} ${
              it?.photographyPackageId?.name || ''
            } ${it?.photographyPackageId?.title || ''}`,
        )
        .join(' ')
        .toLowerCase()
    : '';

  return (
    code.includes(query) ||
    custName.includes(query) ||
    phone.includes(query) ||
    itemsText.includes(query)
  );
}

export function filterAndSortProviderOrders<T>(
  orders: T[],
  params: {
    activeTab: OrderFilterKey;
    searchQuery: string;
    advanced: ProviderAdvancedOrderFilters;
  },
  nowMs = Date.now(),
): T[] {
  const filtered = orders.filter((order) => {
    if (!matchesProviderOrderFilter(order as any, params.activeTab)) return false;
    if (!matchesAdvancedProviderFilters(order, params.advanced, nowMs)) return false;
    if (!matchesOrderSearchQuery(order, params.searchQuery)) return false;
    return true;
  });

  return sortProviderOrders(
    filtered,
    params.advanced.sortBy,
    params.activeTab,
    nowMs,
  );
}

export function parseTimeLabelMinutes(timeLabel?: string | null): number {
  if (!timeLabel) return 24 * 60;
  const match = String(timeLabel).match(/(\d{1,2})\s*:\s*(\d{2})/);
  if (!match) return 24 * 60;
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(mins)) return 24 * 60;
  return Math.max(0, Math.min(23, hours)) * 60 + Math.max(0, Math.min(59, mins));
}

const TIMELINE_TYPE_ORDER: Record<string, number> = {
  PICKUP: 0,
  PHOTOSHOOT: 1,
  RETURN: 2,
};

export function sortProviderTimelineItems<
  T extends { dateStr: string; timeLabel?: string; type?: string },
>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const dateCompare = String(a.dateStr || '').localeCompare(String(b.dateStr || ''));
    if (dateCompare !== 0) return dateCompare;
    const minDiff =
      parseTimeLabelMinutes(a.timeLabel) - parseTimeLabelMinutes(b.timeLabel);
    if (minDiff !== 0) return minDiff;
    const typeA = TIMELINE_TYPE_ORDER[String(a.type || '')] ?? 9;
    const typeB = TIMELINE_TYPE_ORDER[String(b.type || '')] ?? 9;
    return typeA - typeB;
  });
}
