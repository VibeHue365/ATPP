import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import { BookingStatus, BookingType } from '../schemas/booking.schema';
import {
  BookingScheduleStatus,
  BookingScheduleType,
} from '../schemas/booking-schedule.schema';
import {
  assertWithinStartWindowIfEnforced,
  BookingScheduleExecutionMode,
  CHECKIN_SOFT_RADIUS_METERS,
  computeHaversineMeters,
  isValidCheckInPhotoUrl,
  isValidDeliveryUrl,
  resolveScheduleExecutionMode,
} from '../utils/photoshoot-workflow.util';
import { BookingsService } from './bookings.service';

function makeAwaitableChain<T>(value: T) {
  const chain: any = {
    select: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    populate: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    session: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
    then: (onFulfilled: any, onRejected: any) =>
      Promise.resolve(value).then(onFulfilled, onRejected),
  };
  return chain;
}

describe('Photoshoot Workflow Utilities & Dual-Mode State Machine', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.clearAllMocks();
  });

  describe('photoshoot-workflow.util', () => {
    it('resolves executionMode explicitly and falls back cleanly for legacy schedules', () => {
      expect(
        resolveScheduleExecutionMode({
          executionMode: BookingScheduleExecutionMode.OwnerSelf,
          assignedStaffId: new Types.ObjectId(),
          assignedStaffSnapshot: { linkedUserId: 'u1' },
        }),
      ).toBe(BookingScheduleExecutionMode.OwnerSelf);

      expect(
        resolveScheduleExecutionMode({
          executionMode: BookingScheduleExecutionMode.AssignedStaff,
          assignedStaffId: null,
        }),
      ).toBe(BookingScheduleExecutionMode.AssignedStaff);

      expect(
        resolveScheduleExecutionMode({
          executionMode: null,
          assignedStaffId: new Types.ObjectId(),
          assignedStaffSnapshot: { linkedUserId: 'u-staff' },
        }),
      ).toBe(BookingScheduleExecutionMode.AssignedStaff);

      expect(
        resolveScheduleExecutionMode({
          executionMode: null,
          assignedStaffId: new Types.ObjectId(),
          assignedStaffSnapshot: { linkedUserId: null },
        }),
      ).toBe(BookingScheduleExecutionMode.OwnerSelf);

      expect(resolveScheduleExecutionMode(null)).toBe(
        BookingScheduleExecutionMode.OwnerSelf,
      );
    });

    it('validates check-in photo URLs and delivery Drive URLs safely', () => {
      expect(isValidCheckInPhotoUrl('https://cdn.tago.vn/checkins/a.jpg')).toBe(true);
      expect(isValidCheckInPhotoUrl('http://localhost:3000/uploads/a.png')).toBe(true);
      expect(isValidCheckInPhotoUrl('/uploads/staff-checkins/a.jpg')).toBe(true);
      expect(isValidCheckInPhotoUrl('')).toBe(false);
      expect(isValidCheckInPhotoUrl('not a url')).toBe(false);
      expect(isValidCheckInPhotoUrl('javascript:alert(1)')).toBe(false);
      expect(isValidCheckInPhotoUrl('data:image/png;base64,abc')).toBe(false);

      expect(isValidDeliveryUrl('https://drive.google.com/drive/folders/123')).toBe(true);
      expect(isValidDeliveryUrl('http://photos.tago.vn/album/1')).toBe(true);
      expect(isValidDeliveryUrl('/uploads/file.jpg')).toBe(false);
      expect(isValidDeliveryUrl('https://bad url.com')).toBe(false);
    });

    it('computes Haversine distance accurately in meters', () => {
      expect(computeHaversineMeters(16.4698, 107.5786, 16.4698, 107.5786)).toBe(0);
      // ~556m apart in Hue (~0.005 deg lat)
      const meters = computeHaversineMeters(16.465, 107.5786, 16.47, 107.5786);
      expect(meters).toBeGreaterThan(CHECKIN_SOFT_RADIUS_METERS);
      expect(meters).toBeLessThan(650);
    });

    it('gates early start window only when PHOTO_CHECKIN_WINDOW_ENFORCED=true', () => {
      const twoHoursLater = new Date('2026-12-20T10:00:00+07:00');
      const now = new Date('2026-12-20T08:00:00+07:00');

      delete process.env.PHOTO_CHECKIN_WINDOW_ENFORCED;
      expect(() =>
        assertWithinStartWindowIfEnforced(twoHoursLater, now),
      ).not.toThrow();

      process.env.PHOTO_CHECKIN_WINDOW_ENFORCED = 'true';
      process.env.PHOTO_START_EARLY_MINUTES = '30';
      expect(() =>
        assertWithinStartWindowIfEnforced(twoHoursLater, now),
      ).toThrow(BadRequestException);

      const twentyMinBefore = new Date('2026-12-20T09:40:00+07:00');
      expect(() =>
        assertWithinStartWindowIfEnforced(twoHoursLater, twentyMinBefore),
      ).not.toThrow();
    });
  });

  describe('BookingsService photography dual-mode workflow', () => {
    const providerId = new Types.ObjectId();
    const ownerUserId = new Types.ObjectId();
    const customerUserId = new Types.ObjectId();
    const bookingId = new Types.ObjectId();
    const scheduleId = new Types.ObjectId();

    function buildBookingServiceFixture(opts: {
      bookingStatus?: BookingStatus;
      schedules?: any[];
      activeStaffCount?: number;
    }) {
      const bookingDoc: any = {
        _id: bookingId,
        bookingCode: 'BK-PHOTO-01',
        bookingType: BookingType.Photography,
        customerId: customerUserId,
        providerIds: [providerId],
        status: opts.bookingStatus ?? BookingStatus.Confirmed,
        statusTimeline: [],
        save: jest.fn().mockImplementation(async function (this: any) {
          return this;
        }),
      };

      const schedules = (opts.schedules ?? []).map((s) => ({
        ...s,
        save:
          s.save ??
          jest.fn().mockImplementation(async function (this: any) {
            return this;
          }),
        toObject:
          s.toObject ??
          function (this: any) {
            return { ...this };
          },
      }));

      const bookingModel: any = {
        findById: jest.fn().mockReturnValue(makeAwaitableChain(bookingDoc)),
        db: { model: jest.fn() },
      };

      const providerModel: any = {
        find: jest.fn().mockReturnValue(makeAwaitableChain([{ _id: providerId }])),
      };

      const bookingScheduleModel: any = {
        find: jest.fn().mockReturnValue(makeAwaitableChain(schedules)),
        findOne: jest.fn().mockReturnValue(makeAwaitableChain(schedules[0] ?? null)),
        updateMany: jest.fn().mockResolvedValue({ modifiedCount: schedules.length }),
      };

      const bookingItemModel: any = {
        exists: jest.fn().mockResolvedValue(false),
        updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
      };

      const inventoryReservationModel: any = {
        updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
      };

      const notificationsService: any = {
        createNotification: jest.fn().mockResolvedValue(undefined),
        emitBookingUpdate: jest.fn(),
      };

      const staffAvailabilityService: any = {
        assignOwnerSelfToBooking: jest.fn().mockResolvedValue([]),
        assignStaffToBooking: jest.fn().mockResolvedValue([]),
        loadProviderCapacityContext: jest.fn().mockResolvedValue({
          activeStaffCount: opts.activeStaffCount ?? 0,
        }),
      };

      const svc = Object.create(BookingsService.prototype) as any;
      svc.bookingModel = bookingModel;
      svc.providerModel = providerModel;
      svc.bookingScheduleModel = bookingScheduleModel;
      svc.bookingItemModel = bookingItemModel;
      svc.inventoryReservationModel = inventoryReservationModel;
      svc.notificationsService = notificationsService;
      svc.staffAvailabilityService = staffAvailabilityService;
      svc.getCustomerIdStr = (b: any) =>
        (b.customerId?._id || b.customerId || '').toString();
      svc.getBookingStakeholderUserIds = jest
        .fn()
        .mockResolvedValue([customerUserId.toString(), ownerUserId.toString()]);

      return {
        svc: svc as BookingsService,
        bookingDoc,
        schedules,
        bookingScheduleModel,
        notificationsService,
        staffAvailabilityService,
      };
    }

    it('rejects invalid PHOTOGRAPHY shortcuts and legacy SESSION_COMPLETE', async () => {
      const { svc } = buildBookingServiceFixture({
        bookingStatus: BookingStatus.DepositPaid,
      });

      await expect(
        svc.updateBookingStatus(
          bookingId.toString(),
          BookingStatus.InProgress,
          undefined,
          ownerUserId.toString(),
          ['PROVIDER'],
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        svc.updateBookingStatus(
          bookingId.toString(),
          BookingStatus.AwaitingReview,
          undefined,
          ownerUserId.toString(),
          ['PROVIDER'],
        ),
      ).rejects.toThrow(BadRequestException);

      const { svc: confirmedSvc } = buildBookingServiceFixture({
        bookingStatus: BookingStatus.Confirmed,
      });
      await expect(
        confirmedSvc.updateBookingStatus(
          bookingId.toString(),
          BookingStatus.AwaitingReview,
          undefined,
          ownerUserId.toString(),
          ['PROVIDER'],
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        confirmedSvc.updateBookingStatus(
          bookingId.toString(),
          'SESSION_COMPLETE',
          undefined,
          ownerUserId.toString(),
          ['PROVIDER'],
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('routes DEPOSIT_PAID -> CONFIRMED with OWNER_SELF or solo studio fallback', async () => {
      const schedule = {
        _id: scheduleId,
        bookingId,
        providerId,
        scheduleType: BookingScheduleType.Photoshoot,
        status: BookingScheduleStatus.Confirmed,
        assignedStaffId: null,
      };
      const { svc, staffAvailabilityService } = buildBookingServiceFixture({
        bookingStatus: BookingStatus.DepositPaid,
        schedules: [schedule],
      });

      const res = await svc.updateBookingStatus(
        bookingId.toString(),
        BookingStatus.Confirmed,
        'Chấp nhận tự chụp',
        ownerUserId.toString(),
        ['PROVIDER'],
        undefined,
        undefined,
        undefined,
        undefined,
        false,
        undefined,
        { executionMode: 'OWNER_SELF' },
      );

      expect(res.status).toBe(BookingStatus.Confirmed);
      expect(staffAvailabilityService.assignOwnerSelfToBooking).toHaveBeenCalledTimes(1);

      // Solo studio (0 active staff) confirming without assignedStaffId stamps OWNER_SELF
      const { svc: soloSvc, bookingScheduleModel } = buildBookingServiceFixture({
        bookingStatus: BookingStatus.DepositPaid,
        schedules: [schedule],
        activeStaffCount: 0,
      });
      await soloSvc.updateBookingStatus(
        bookingId.toString(),
        BookingStatus.Confirmed,
        'Duyệt đơn solo studio',
        ownerUserId.toString(),
        ['PROVIDER'],
      );
      expect(bookingScheduleModel.updateMany).toHaveBeenCalledWith(
        { _id: { $in: [scheduleId] } },
        { $set: { executionMode: BookingScheduleExecutionMode.OwnerSelf } },
      );
    });

    it('enforces check-in photo & GPS on OWNER_SELF start shoot', async () => {
      const schedule = {
        _id: scheduleId,
        bookingId,
        providerId,
        scheduleType: BookingScheduleType.Photoshoot,
        status: BookingScheduleStatus.Confirmed,
        executionMode: BookingScheduleExecutionMode.OwnerSelf,
        locationSnapshot: {
          address: 'Đại Nội Huế',
          geo: { type: 'Point', coordinates: [107.579, 16.47] },
        },
        checkedInAt: null,
        checkInPhotoUrl: null,
      };
      const { svc, bookingDoc, schedules } = buildBookingServiceFixture({
        bookingStatus: BookingStatus.Confirmed,
        schedules: [schedule],
      });

      // Missing photo -> BadRequestException
      await expect(
        svc.updateBookingStatus(
          bookingId.toString(),
          BookingStatus.InProgress,
          undefined,
          ownerUserId.toString(),
          ['PROVIDER'],
        ),
      ).rejects.toThrow(BadRequestException);

      // Valid check-in photo + GPS -> IN_PROGRESS
      await svc.updateBookingStatus(
        bookingId.toString(),
        BookingStatus.InProgress,
        'Bắt đầu chụp',
        ownerUserId.toString(),
        ['PROVIDER'],
        undefined,
        undefined,
        undefined,
        undefined,
        false,
        undefined,
        {
          checkInPhotoUrl: 'https://cdn.tago.vn/checkins/owner-1.jpg',
          latitude: 16.4699,
          longitude: 107.5789,
        },
      );

      expect(bookingDoc.status).toBe(BookingStatus.InProgress);
      expect(schedules[0].checkInPhotoUrl).toBe(
        'https://cdn.tago.vn/checkins/owner-1.jpg',
      );
      expect(schedules[0].checkedInByRole).toBe('PROVIDER');
      expect(schedules[0].shootStartedAt).toBeInstanceOf(Date);
      expect(typeof schedules[0].checkInDistanceMeters).toBe('number');
    });

    it('enforces staff check-in gate in ASSIGNED_STAFF mode unless emergency override has photo + reason', async () => {
      const schedule = {
        _id: scheduleId,
        bookingId,
        providerId,
        scheduleType: BookingScheduleType.Photoshoot,
        status: BookingScheduleStatus.Confirmed,
        executionMode: BookingScheduleExecutionMode.AssignedStaff,
        assignedStaffId: new Types.ObjectId(),
        assignedStaffSnapshot: {
          name: 'Nguyễn Minh Tuấn',
          linkedUserId: 'staff-user-1',
        },
        checkedInAt: null,
        checkInPhotoUrl: null,
      };

      const { svc } = buildBookingServiceFixture({
        bookingStatus: BookingStatus.Confirmed,
        schedules: [schedule],
      });

      // Blocked when staff has not checked in
      await expect(
        svc.updateBookingStatus(
          bookingId.toString(),
          BookingStatus.InProgress,
          undefined,
          ownerUserId.toString(),
          ['PROVIDER'],
        ),
      ).rejects.toThrow(/chưa chụp ảnh check-in/i);

      // Override missing reason -> blocked
      await expect(
        svc.updateBookingStatus(
          bookingId.toString(),
          BookingStatus.InProgress,
          undefined,
          ownerUserId.toString(),
          ['PROVIDER'],
          undefined,
          undefined,
          undefined,
          undefined,
          false,
          undefined,
          {
            overrideStaffGate: true,
            checkInPhotoUrl: 'https://cdn.tago.vn/checkins/override.jpg',
          },
        ),
      ).rejects.toThrow(BadRequestException);

      // Override with photo + reason succeeds
      const {
        svc: overrideSvc,
        schedules: ovSchedules,
        notificationsService,
      } = buildBookingServiceFixture({
        bookingStatus: BookingStatus.Confirmed,
        schedules: [{ ...schedule }],
      });

      await overrideSvc.updateBookingStatus(
        bookingId.toString(),
        BookingStatus.InProgress,
        undefined,
        ownerUserId.toString(),
        ['PROVIDER'],
        undefined,
        undefined,
        undefined,
        undefined,
        false,
        undefined,
        {
          overrideStaffGate: true,
          overrideReason: 'Điện thoại thợ hết pin',
          checkInPhotoUrl: 'https://cdn.tago.vn/checkins/override.jpg',
        },
      );

      expect(ovSchedules[0].checkInOverride).toBe(true);
      expect(ovSchedules[0].checkInOverrideReason).toBe('Điện thoại thợ hết pin');
      expect(notificationsService.emitBookingUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ status: BookingStatus.InProgress }),
        expect.arrayContaining(['staff-user-1']),
      );
    });

    it('requires shootFinishedAt (or overrideReason) and valid delivery URL/photos before AWAITING_REVIEW', async () => {
      const unfinishedSchedule = {
        _id: scheduleId,
        bookingId,
        providerId,
        scheduleType: BookingScheduleType.Photoshoot,
        status: BookingScheduleStatus.Confirmed,
        executionMode: BookingScheduleExecutionMode.OwnerSelf,
        checkedInAt: new Date(),
        checkInPhotoUrl: 'https://cdn.tago.vn/checkins/owner.jpg',
        shootFinishedAt: null,
      };
      const { svc } = buildBookingServiceFixture({
        bookingStatus: BookingStatus.InProgress,
        schedules: [unfinishedSchedule],
      });

      // Invalid Drive URL
      await expect(
        svc.updateBookingStatus(
          bookingId.toString(),
          BookingStatus.AwaitingReview,
          undefined,
          ownerUserId.toString(),
          ['PROVIDER'],
          undefined,
          undefined,
          'not-a-valid-link',
        ),
      ).rejects.toThrow(BadRequestException);

      // Valid Drive URL but not finished shoot yet
      await expect(
        svc.updateBookingStatus(
          bookingId.toString(),
          BookingStatus.AwaitingReview,
          undefined,
          ownerUserId.toString(),
          ['PROVIDER'],
          undefined,
          undefined,
          'https://drive.google.com/drive/folders/abc123',
        ),
      ).rejects.toThrow(/Kết thúc buổi chụp/i);

      // Finished shoot succeeds
      const finishedSchedule = {
        ...unfinishedSchedule,
        shootFinishedAt: new Date(),
        status: BookingScheduleStatus.Completed,
      };
      const { svc: readySvc, bookingDoc } = buildBookingServiceFixture({
        bookingStatus: BookingStatus.InProgress,
        schedules: [finishedSchedule],
      });
      await readySvc.updateBookingStatus(
        bookingId.toString(),
        BookingStatus.AwaitingReview,
        'Đã giao full album',
        ownerUserId.toString(),
        ['PROVIDER'],
        undefined,
        undefined,
        'https://drive.google.com/drive/folders/abc123',
      );
      expect(bookingDoc.status).toBe(BookingStatus.AwaitingReview);
      expect(bookingDoc.deliveryDriveUrl).toBe(
        'https://drive.google.com/drive/folders/abc123',
      );
    });

    it('supports rejectScheduleCheckIn and provider finish-shoot for OWNER_SELF vs ASSIGNED_STAFF override', async () => {
      const checkedInSchedule: any = {
        _id: scheduleId,
        bookingId,
        providerId,
        scheduleType: BookingScheduleType.Photoshoot,
        status: BookingScheduleStatus.Confirmed,
        executionMode: BookingScheduleExecutionMode.AssignedStaff,
        assignedStaffSnapshot: { name: 'Minh Tuấn', linkedUserId: 'staff-u1' },
        checkedInAt: new Date(),
        checkInPhotoUrl: 'https://cdn.tago.vn/checkins/blurry.jpg',
        checkInDistanceMeters: 1200,
      };

      const { svc, schedules, notificationsService } = buildBookingServiceFixture({
        bookingStatus: BookingStatus.Confirmed,
        schedules: [checkedInSchedule],
      });

      const rejected = await svc.rejectScheduleCheckIn(
        bookingId.toString(),
        scheduleId.toString(),
        'Ảnh mờ và sai vị trí điểm hẹn',
        ownerUserId.toString(),
        ['PROVIDER'],
      );

      expect(rejected.checkedInAt).toBeNull();
      expect(rejected.checkInPhotoUrl).toBeNull();
      expect(schedules[0].checkInRejectedReason).toBe(
        'Ảnh mờ và sai vị trí điểm hẹn',
      );
      expect(notificationsService.emitBookingUpdate).toHaveBeenCalled();

      // Finish shoot directly as OWNER_SELF
      const ownerSchedule: any = {
        _id: scheduleId,
        bookingId,
        providerId,
        scheduleType: BookingScheduleType.Photoshoot,
        status: BookingScheduleStatus.Confirmed,
        executionMode: BookingScheduleExecutionMode.OwnerSelf,
        checkedInAt: new Date(),
        checkInPhotoUrl: 'https://cdn.tago.vn/checkins/ok.jpg',
        shootFinishedAt: null,
      };
      const { svc: ownerFinishSvc, schedules: ownerSchedules } =
        buildBookingServiceFixture({
          bookingStatus: BookingStatus.InProgress,
          schedules: [ownerSchedule],
        });

      await ownerFinishSvc.finishScheduleShootAsProvider(
        bookingId.toString(),
        scheduleId.toString(),
        ownerUserId.toString(),
        ['PROVIDER'],
        { note: 'Đã chụp xong đầy đủ bối cảnh' },
      );

      expect(ownerSchedules[0].status).toBe(BookingScheduleStatus.Completed);
      expect(ownerSchedules[0].shootFinishedByRole).toBe('PROVIDER');

      // ASSIGNED_STAFF without overrideReason is rejected; with overrideReason succeeds
      const staffSchedule: any = {
        ...ownerSchedule,
        executionMode: BookingScheduleExecutionMode.AssignedStaff,
      };
      const { svc: staffFinishSvc, schedules: staffSchedules } =
        buildBookingServiceFixture({
          bookingStatus: BookingStatus.InProgress,
          schedules: [staffSchedule],
        });

      await expect(
        staffFinishSvc.finishScheduleShootAsProvider(
          bookingId.toString(),
          scheduleId.toString(),
          ownerUserId.toString(),
          ['PROVIDER'],
          {},
        ),
      ).rejects.toThrow(BadRequestException);

      await staffFinishSvc.finishScheduleShootAsProvider(
        bookingId.toString(),
        scheduleId.toString(),
        ownerUserId.toString(),
        ['PROVIDER'],
        { overrideReason: 'Thợ mất kết nối mạng sau buổi chụp' },
      );

      expect(staffSchedules[0].finishOverride).toBe(true);
      expect(staffSchedules[0].finishOverrideReason).toBe(
        'Thợ mất kết nối mạng sau buổi chụp',
      );
      expect(staffSchedules[0].status).toBe(BookingScheduleStatus.Completed);
    });
  });
});
