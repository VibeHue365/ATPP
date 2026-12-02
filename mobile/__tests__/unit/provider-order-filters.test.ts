import {
  DEFAULT_PROVIDER_ORDER_FILTERS,
  countActiveAdvancedFilters,
  filterAndSortProviderOrders,
  matchesAdvancedProviderFilters,
  parseTimeLabelMinutes,
  sortProviderOrders,
  sortProviderTimelineItems,
  toVnDateKey,
} from '@/utils/providerOrderFilters';

describe('providerOrderFilters', () => {
  const fixedNow = new Date('2026-12-02T10:00:00.000Z').getTime(); // 2026-12-02 17:00 VN

  const rentalOrderToday = {
    _id: 'ord-rental-1',
    bookingCode: 'VH-R1',
    bookingType: 'AODAI_RENTAL',
    status: 'CONFIRMED',
    createdAt: '2026-12-01T18:00:00.000Z', // 2026-12-02 01:00 VN (TODAY)
    pricingSummary: { grandTotal: 450000 },
    items: [
      {
        _id: 'it-1',
        itemType: 'PRODUCT',
        name: 'Áo dài Nhật Bình Đỏ',
        rentalFrom: '2026-12-02T01:00:00.000Z',
        rentalTo: '2026-12-04T11:00:00.000Z',
        rentalFulfillment: { status: 'PENDING' },
      },
    ],
  };

  const photoOrderUnassigned = {
    _id: 'ord-photo-1',
    bookingCode: 'VH-P1',
    bookingType: 'PHOTOGRAPHY',
    status: 'DEPOSIT_PAID',
    createdAt: '2026-11-15T04:00:00.000Z',
    pricingSummary: { grandTotal: 1200000 },
    items: [
      {
        _id: 'it-2',
        itemType: 'PHOTOGRAPHY_PACKAGE',
        name: 'Gói Chụp Đại Nội',
        shootDate: '2026-12-08T02:00:00.000Z', // +6 days (in NEXT_7_DAYS)
      },
    ],
    schedules: [
      {
        _id: 'sc-1',
        scheduleType: 'PHOTOSHOOT',
        status: 'CONFIRMED',
        startsAt: '2026-12-08T02:00:00.000Z',
        assignedStaffId: null,
      },
    ],
  };

  const comboOrderOverdue = {
    _id: 'ord-combo-1',
    bookingCode: 'VH-C1',
    bookingType: 'COMBO',
    status: 'OVERDUE',
    createdAt: '2026-10-01T08:00:00.000Z', // >30 days ago
    hasIncident: true,
    pricingSummary: { grandTotal: 2500000 },
    overdueTracking: {
      isOverdue: true,
      minutesOverdue: 180,
      calculatedLateFee: 200000,
    },
    dominoRecovery: {
      hasConflict: true,
      status: 'OFFERED',
    },
    items: [
      {
        _id: 'it-3',
        itemType: 'PRODUCT',
        name: 'Ngũ Thân Hoàng Gia',
        rentalFrom: '2026-12-20T01:00:00.000Z',
        rescheduleRequest: { status: 'PENDING' },
        rentalFulfillment: { status: 'PICKED_UP' },
      },
      {
        _id: 'it-4',
        itemType: 'PHOTOGRAPHY_PACKAGE',
        shootDate: '2027-01-05T02:00:00.000Z',
      },
    ],
    photoshootSchedule: {
      assignedStaffId: 'staff-1',
    },
  };

  const orders = [rentalOrderToday, photoOrderUnassigned, comboOrderOverdue];

  it('converts UTC timestamps near midnight accurately to VN date keys', () => {
    expect(toVnDateKey('2026-12-01T18:00:00.000Z')).toBe('2026-12-02');
    expect(toVnDateKey('2026-12-01T16:00:00.000Z')).toBe('2026-12-01');
    expect(toVnDateKey(null)).toBe('');
  });

  it('filters by serviceType correctly', () => {
    expect(
      matchesAdvancedProviderFilters(
        rentalOrderToday,
        { ...DEFAULT_PROVIDER_ORDER_FILTERS, serviceType: 'AODAI_RENTAL' },
        fixedNow,
      ),
    ).toBe(true);
    expect(
      matchesAdvancedProviderFilters(
        comboOrderOverdue,
        { ...DEFAULT_PROVIDER_ORDER_FILTERS, serviceType: 'AODAI_RENTAL' },
        fixedNow,
      ),
    ).toBe(false);
    expect(
      matchesAdvancedProviderFilters(
        comboOrderOverdue,
        { ...DEFAULT_PROVIDER_ORDER_FILTERS, serviceType: 'COMBO' },
        fixedNow,
      ),
    ).toBe(true);
    expect(
      matchesAdvancedProviderFilters(
        photoOrderUnassigned,
        { ...DEFAULT_PROVIDER_ORDER_FILTERS, serviceType: 'PHOTOGRAPHY' },
        fixedNow,
      ),
    ).toBe(true);
  });

  it('filters by timeRange (TODAY, NEXT_7_DAYS, THIS_MONTH, LAST_30_DAYS) in VN timezone', () => {
    expect(
      filterAndSortProviderOrders(
        orders,
        {
          activeTab: 'all',
          searchQuery: '',
          advanced: { ...DEFAULT_PROVIDER_ORDER_FILTERS, timeRange: 'TODAY' },
        },
        fixedNow,
      ).map((o) => o._id),
    ).toEqual(['ord-rental-1']);

    expect(
      filterAndSortProviderOrders(
        orders,
        {
          activeTab: 'all',
          searchQuery: '',
          advanced: { ...DEFAULT_PROVIDER_ORDER_FILTERS, timeRange: 'NEXT_7_DAYS' },
        },
        fixedNow,
      ).map((o) => o._id),
    ).toEqual(['ord-rental-1', 'ord-photo-1']);

    expect(
      filterAndSortProviderOrders(
        orders,
        {
          activeTab: 'all',
          searchQuery: '',
          advanced: { ...DEFAULT_PROVIDER_ORDER_FILTERS, timeRange: 'LAST_30_DAYS' },
        },
        fixedNow,
      ).map((o) => o._id),
    ).toEqual(['ord-rental-1', 'ord-photo-1']);

    expect(
      filterAndSortProviderOrders(
        orders,
        {
          activeTab: 'all',
          searchQuery: '',
          advanced: { ...DEFAULT_PROVIDER_ORDER_FILTERS, timeRange: 'THIS_MONTH' },
        },
        fixedNow,
      ).length,
    ).toBe(3);
  });

  it('filters by attentionFilter flags (OVERDUE, RESCHEDULE, INCIDENT, UNASSIGNED_STAFF, DOMINO)', () => {
    const byFlag = (attentionFilter: typeof DEFAULT_PROVIDER_ORDER_FILTERS.attentionFilter) =>
      filterAndSortProviderOrders(
        orders,
        {
          activeTab: 'all',
          searchQuery: '',
          advanced: { ...DEFAULT_PROVIDER_ORDER_FILTERS, attentionFilter },
        },
        fixedNow,
      ).map((o) => o._id);

    expect(byFlag('OVERDUE')).toEqual(['ord-combo-1']);
    expect(byFlag('RESCHEDULE')).toEqual(['ord-combo-1']);
    expect(byFlag('INCIDENT')).toEqual(['ord-combo-1']);
    expect(byFlag('DOMINO')).toEqual(['ord-combo-1']);
    expect(byFlag('UNASSIGNED_STAFF')).toEqual(['ord-photo-1']);

    const terminalPhoto = { ...photoOrderUnassigned, _id: 'ord-photo-done', status: 'COMPLETED' };
    expect(
      matchesAdvancedProviderFilters(
        terminalPhoto,
        { ...DEFAULT_PROVIDER_ORDER_FILTERS, attentionFilter: 'UNASSIGNED_STAFF' },
        fixedNow,
      ),
    ).toBe(false);
  });

  it('sorts provider orders across all 6 sort strategies accurately', () => {
    expect(
      sortProviderOrders(orders, 'PRIORITY', 'all', fixedNow).map((o) => o._id),
    ).toEqual(['ord-combo-1', 'ord-rental-1', 'ord-photo-1']);

    expect(
      sortProviderOrders(orders, 'NEWEST', 'all', fixedNow).map((o) => o._id),
    ).toEqual(['ord-rental-1', 'ord-photo-1', 'ord-combo-1']);

    expect(
      sortProviderOrders(orders, 'OLDEST', 'all', fixedNow).map((o) => o._id),
    ).toEqual(['ord-combo-1', 'ord-photo-1', 'ord-rental-1']);

    expect(
      sortProviderOrders(orders, 'UPCOMING_SCHEDULE', 'all', fixedNow).map((o) => o._id),
    ).toEqual(['ord-rental-1', 'ord-photo-1', 'ord-combo-1']);

    expect(
      sortProviderOrders(orders, 'VALUE_DESC', 'all', fixedNow).map((o) => o._id),
    ).toEqual(['ord-combo-1', 'ord-photo-1', 'ord-rental-1']);

    const ovShort = {
      ...comboOrderOverdue,
      _id: 'ov-short',
      overdueTracking: { isOverdue: true, minutesOverdue: 45 },
    };
    expect(
      sortProviderOrders([ovShort, comboOrderOverdue], 'MOST_OVERDUE', 'all', fixedNow).map(
        (o) => o._id,
      ),
    ).toEqual(['ord-combo-1', 'ov-short']);

    expect(
      sortProviderOrders([ovShort, comboOrderOverdue], 'PRIORITY', 'overdue', fixedNow).map(
        (o) => o._id,
      ),
    ).toEqual(['ord-combo-1', 'ov-short']);

    expect(
      countActiveAdvancedFilters({
        serviceType: 'COMBO',
        timeRange: 'TODAY',
        attentionFilter: 'OVERDUE',
        sortBy: 'NEWEST',
      }),
    ).toBe(4);
  });

  it('parses schedule time labels and sorts timeline items chronologically', () => {
    expect(parseTimeLabelMinutes('08:30 - 10:30')).toBe(510);
    expect(parseTimeLabelMinutes('Trả đồ 18:00')).toBe(1080);
    expect(parseTimeLabelMinutes('Theo lịch hẹn')).toBe(1440);

    const sorted = sortProviderTimelineItems([
      { id: '1', dateStr: '2026-12-03', timeLabel: '09:00', type: 'PHOTOSHOOT' },
      { id: '2', dateStr: '2026-12-02', timeLabel: '14:00 - 16:00', type: 'RETURN' },
      { id: '3', dateStr: '2026-12-02', timeLabel: 'Theo lịch hẹn', type: 'RETURN' },
      { id: '4', dateStr: '2026-12-02', timeLabel: '08:00', type: 'RETURN' },
      { id: '5', dateStr: '2026-12-02', timeLabel: '08:00', type: 'PICKUP' },
    ]);

    expect(sorted.map((s) => s.id)).toEqual(['5', '4', '2', '3', '1']);
  });
});
