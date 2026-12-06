import { describe, expect, it } from 'vitest';
import {
  buildScheduleSyncSignature,
  CHECKIN_SOFT_RADIUS_METERS,
  formatCheckInDistance,
  getActivePhotoshootSchedules,
  getPrimaryPhotoshootSchedule,
  resolveOrderShootLocation,
  resolveScheduleExecutionMode,
} from '../src/features/provider-dashboard/orders/utils/photoshootHelpers';

describe('photoshootHelpers', () => {
  it('filters and sorts active PHOTOSHOOT schedules chronologically', () => {
    const schedules = [
      { _id: 'r1', scheduleType: 'RENTAL_PERIOD', startsAt: '2026-12-20T01:00:00Z', status: 'CONFIRMED' },
      { _id: 'c1', scheduleType: 'PHOTOSHOOT', startsAt: '2026-12-20T02:00:00Z', status: 'CANCELLED' },
      { _id: 'e1', scheduleType: 'PHOTOSHOOT', startsAt: '2026-12-20T03:00:00Z', status: 'EXPIRED' },
      { _id: 'rs1', scheduleType: 'PHOTOSHOOT', startsAt: '2026-12-20T04:00:00Z', status: 'RESCHEDULED' },
      { _id: 'p2', scheduleType: 'PHOTOSHOOT', startsAt: '2026-12-21T07:00:00Z', status: 'CONFIRMED' },
      { _id: 'p1', scheduleType: 'PHOTOSHOOT', startsAt: '2026-12-20T07:00:00Z', status: 'CONFIRMED' },
    ];

    const active = getActivePhotoshootSchedules(schedules);
    expect(active.map((s) => s._id)).toEqual(['p1', 'p2']);
    expect(getPrimaryPhotoshootSchedule(schedules)?._id).toBe('p1');
  });

  it('resolves schedule executionMode explicitly and handles legacy schedules', () => {
    expect(resolveScheduleExecutionMode({ executionMode: 'OWNER_SELF' })).toBe('OWNER_SELF');
    expect(resolveScheduleExecutionMode({ executionMode: 'ASSIGNED_STAFF' })).toBe('ASSIGNED_STAFF');
    expect(
      resolveScheduleExecutionMode({
        assignedStaffId: 'st-1',
        assignedStaffSnapshot: { linkedUserId: 'u-1' },
      }),
    ).toBe('ASSIGNED_STAFF');
    expect(
      resolveScheduleExecutionMode({
        assignedStaffId: 'st-1',
        assignedStaffSnapshot: { linkedUserId: null },
      }),
    ).toBe('OWNER_SELF');
    expect(resolveScheduleExecutionMode(null)).toBe('OWNER_SELF');
  });

  it('resolves shoot location cleanly from schedule before item or booking fallback', () => {
    expect(
      resolveOrderShootLocation({
        schedules: [
          {
            scheduleType: 'PHOTOSHOOT',
            status: 'CONFIRMED',
            locationAddress: 'Cổ phục Hoàng Thành, Đại Nội',
          },
        ],
        items: [
          {
            itemType: 'PHOTOGRAPHY_PACKAGE',
            shootLocation: 'Lăng Tự Đức',
          },
        ],
        shootLocation: 'Chùa Thiên Mụ',
      }),
    ).toBe('Cổ phục Hoàng Thành, Đại Nội');

    expect(
      resolveOrderShootLocation({
        schedules: [],
        items: [
          {
            itemType: 'PRODUCT',
            pickupReturnLocationSnapshot: { addressLine: 'Tại cửa hàng đối tác' },
          },
          {
            itemType: 'PHOTOGRAPHY_PACKAGE',
            shootLocationSnapshot: { address: 'Đồi Vọng Cảnh, Huế' },
          },
        ],
      }),
    ).toBe('Đồi Vọng Cảnh, Huế');

    expect(
      resolveOrderShootLocation({
        schedules: [],
        items: [],
        shootLocation: 'Cầu Trường Tiền, Huế',
      }),
    ).toBe('Cầu Trường Tiền, Huế');
  });

  it('formats GPS check-in distances with threshold flag', () => {
    expect(formatCheckInDistance(null)).toBeNull();
    expect(formatCheckInDistance(-5)).toBeNull();
    expect(formatCheckInDistance(120)).toEqual({
      text: 'Đúng điểm hẹn (120m)',
      isFar: false,
    });
    expect(formatCheckInDistance(CHECKIN_SOFT_RADIUS_METERS)).toEqual({
      text: 'Đúng điểm hẹn (500m)',
      isFar: false,
    });
    expect(formatCheckInDistance(1350)).toEqual({
      text: 'Lệch điểm hẹn 1.4km',
      isFar: true,
    });
  });

  it('produces a new sync signature whenever any workflow-relevant field changes', () => {
    const base = {
      _id: 'sch-1',
      status: 'CONFIRMED',
      startsAt: '2026-12-20T08:00:00Z',
      executionMode: 'ASSIGNED_STAFF',
      assignedStaffId: 'st-1',
      assignedStaffSnapshot: {
        name: 'Minh Tuấn',
        phone: '0905111001',
        linkedUserId: 'u-staff-1',
      },
      checkedInAt: null,
      checkInPhotoUrl: null,
      checkInDistanceMeters: null,
      checkInRejectedAt: null,
      checkInRejectedReason: null,
      shootStartedAt: null,
      shootFinishedAt: null,
      staffFieldNote: null,
      locationAddress: 'Đại Nội Huế',
      locationSnapshot: { address: 'Đại Nội Huế' },
    };

    const baseSig = buildScheduleSyncSignature([base]);
    const variations = [
      { ...base, status: 'COMPLETED' },
      { ...base, executionMode: 'OWNER_SELF' },
      { ...base, assignedStaffId: 'st-2' },
      { ...base, assignedStaffSnapshot: { ...base.assignedStaffSnapshot, name: 'Ngọc Anh' } },
      { ...base, checkedInAt: '2026-12-20T07:55:00Z' },
      { ...base, checkInPhotoUrl: 'https://cdn.test/a.jpg' },
      { ...base, checkInDistanceMeters: 85 },
      { ...base, checkInRejectedReason: 'Ảnh mờ' },
      { ...base, shootStartedAt: '2026-12-20T08:01:00Z' },
      { ...base, shootFinishedAt: '2026-12-20T10:00:00Z' },
      { ...base, locationAddress: 'Cung An Định' },
    ];

    for (const mutated of variations) {
      expect(buildScheduleSyncSignature([mutated])).not.toBe(baseSig);
    }
  });
});
