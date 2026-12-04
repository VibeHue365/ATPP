import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';
import { NotificationsService } from '../../notifications/notifications.service';
import {
  Notification,
  NotificationType,
} from '../../notifications/schemas/notification.schema';
import { InventoryReservation } from '../../products/schemas/inventory-reservation.schema';
import { Provider } from '../../providers/schemas/provider.schema';
import { BookingItem, BookingItemType } from '../schemas/booking-item.schema';
import { BookingSchedule } from '../schemas/booking-schedule.schema';
import { Booking, BookingStatus, BookingType } from '../schemas/booking.schema';
import { RentalFulfillmentStatus } from '../schemas/rental-fulfillment.types';
import { evaluateUnpreparedRentalSla } from '../utils/rental-handover-sla.util';
import { BookingStatusService } from './booking-status.service';
import { BookingsSchedulerService } from './bookings-scheduler.service';
import { PhotographyHoldService } from './photography-hold.service';

describe('Ao Dai Rental Unprepared SLA & Self-Refund (Hardened)', () => {
  const customerId = new Types.ObjectId();
  const providerId = new Types.ObjectId();
  const providerUserId = new Types.ObjectId().toString();
  const bookingId = new Types.ObjectId();

  describe('evaluateUnpreparedRentalSla utility', () => {
    it('marks DAILY rental eligible 15 minutes after 08:00 pickup when ALL items are PENDING', () => {
      const rentalFrom = new Date(2026, 11, 14, 0, 0, 0);
      const booking = {
        _id: bookingId,
        bookingType: BookingType.AoDaiRental,
        status: BookingStatus.Confirmed,
        providerIds: [providerId],
        createdAt: new Date(2026, 11, 10, 10, 0, 0),
      };
      const items = [
        {
          _id: new Types.ObjectId(),
          itemType: BookingItemType.Product,
          rentalType: 'DAILY',
          rentalFrom,
          providerId,
          rentalFulfillment: {
            status: RentalFulfillmentStatus.Pending,
          },
        },
      ];

      const beforeGrace = evaluateUnpreparedRentalSla(
        booking,
        items,
        new Date(2026, 11, 14, 8, 10, 0),
      );
      expect(beforeGrace.isEligibleForCustomerRefund).toBe(false);

      const afterGrace = evaluateUnpreparedRentalSla(
        booking,
        items,
        new Date(2026, 11, 14, 8, 16, 0),
      );
      expect(afterGrace.allItemsUnprepared).toBe(true);
      expect(afterGrace.hasMixedHandoverState).toBe(false);
      expect(afterGrace.isEligibleForCustomerRefund).toBe(true);
      expect(afterGrace.isProviderWarningDue).toBe(false);
      expect(afterGrace.isHardOverdueForAutoRefund).toBe(false);

      const nextDay = evaluateUnpreparedRentalSla(
        booking,
        items,
        new Date(2026, 11, 15, 0, 5, 0),
      );
      expect(nextDay.isHardOverdueForAutoRefund).toBe(true);
    });

    it('blocks full-booking refund when a multi-item booking has MIXED handover state (1 picked up / evidenced, 1 pending)', () => {
      const overdueFrom = new Date(2026, 11, 14, 0, 0, 0);
      const booking = {
        _id: bookingId,
        bookingType: BookingType.AoDaiRental,
        status: BookingStatus.PickupPending,
        providerIds: [providerId],
        createdAt: new Date(2026, 11, 10, 10, 0, 0),
      };
      const items = [
        {
          _id: new Types.ObjectId(),
          itemType: BookingItemType.Product,
          rentalType: 'DAILY',
          rentalFrom: overdueFrom,
          providerId,
          rentalFulfillment: {
            status: RentalFulfillmentStatus.PickedUp,
            pickupEvidence: { files: [{ fileId: 'f-item-a' }] },
          },
        },
        {
          _id: new Types.ObjectId(),
          itemType: BookingItemType.Product,
          rentalType: 'DAILY',
          rentalFrom: overdueFrom,
          providerId,
          rentalFulfillment: {
            status: RentalFulfillmentStatus.Pending,
          },
        },
      ];

      const sla = evaluateUnpreparedRentalSla(
        booking,
        items,
        new Date(2026, 11, 15, 10, 0, 0),
      );
      expect(sla.hasAwaitingItems).toBe(true);
      expect(sla.allItemsUnprepared).toBe(false);
      expect(sla.hasMixedHandoverState).toBe(true);
      expect(sla.isEligibleForCustomerRefund).toBe(false);
      expect(sla.isProviderWarningDue).toBe(false);
      expect(sla.isHardOverdueForAutoRefund).toBe(false);
    });

    it('does NOT bleed booking.handoverPhotos across modern rentalFulfillment items', () => {
      const overdueFrom = new Date(2026, 11, 14, 0, 0, 0);
      const booking = {
        _id: bookingId,
        bookingType: BookingType.AoDaiRental,
        status: BookingStatus.PickupPending,
        providerIds: [providerId],
        handoverPhotos: ['https://legacy-photo/item-a.jpg'],
        createdAt: new Date(2026, 11, 10, 10, 0, 0),
      };
      const items = [
        {
          _id: new Types.ObjectId(),
          itemType: BookingItemType.Product,
          rentalType: 'DAILY',
          rentalFrom: overdueFrom,
          providerId,
          rentalFulfillment: {
            status: RentalFulfillmentStatus.ReadyForPickup,
            pickupEvidence: { files: [{ fileId: 'f1' }] },
          },
        },
        {
          _id: new Types.ObjectId(),
          itemType: BookingItemType.Product,
          rentalType: 'DAILY',
          rentalFrom: overdueFrom,
          providerId,
          rentalFulfillment: {
            status: RentalFulfillmentStatus.Pending,
          },
        },
      ];

      const sla = evaluateUnpreparedRentalSla(
        booking,
        items,
        new Date(2026, 11, 14, 10, 0, 0),
      );
      // Item 1 has evidence, Item 2 does NOT (even with booking.handoverPhotos present) => mixed!
      expect(sla.hasMixedHandoverState).toBe(true);
      expect(sla.awaitingItemIds).toHaveLength(1);
    });

    it('protects against instant refund abuse on same-day last-minute bookings', () => {
      const booking = {
        _id: bookingId,
        bookingType: BookingType.AoDaiRental,
        status: BookingStatus.Confirmed,
        providerIds: [providerId],
        createdAt: new Date(2026, 11, 14, 15, 0, 0),
      };
      const items = [
        {
          _id: new Types.ObjectId(),
          itemType: BookingItemType.Product,
          rentalType: 'DAILY',
          rentalFrom: new Date(2026, 11, 14, 0, 0, 0),
          providerId,
          rentalFulfillment: {
            status: RentalFulfillmentStatus.Pending,
          },
        },
      ];

      expect(
        evaluateUnpreparedRentalSla(
          booking,
          items,
          new Date(2026, 11, 14, 15, 2, 0),
        ).isEligibleForCustomerRefund,
      ).toBe(false);

      expect(
        evaluateUnpreparedRentalSla(
          booking,
          items,
          new Date(2026, 11, 14, 15, 20, 0),
        ).isEligibleForCustomerRefund,
      ).toBe(true);
    });

    it('keeps rentalFrom authoritative for HOURLY rentals and ignores legacy shoot fields when present', () => {
      const pickup = new Date(2026, 11, 14, 14, 0, 0);
      const booking = {
        _id: bookingId,
        bookingType: BookingType.AoDaiRental,
        status: BookingStatus.Confirmed,
        providerIds: [providerId],
        createdAt: new Date(2026, 11, 10, 10, 0, 0),
      };
      const sla = evaluateUnpreparedRentalSla(
        booking,
        [
          {
            _id: new Types.ObjectId(),
            itemType: BookingItemType.Product,
            rentalType: 'HOURLY',
            rentalFrom: pickup,
            rentalTo: new Date(2026, 11, 14, 16, 0, 0),
            shootDate: new Date(2026, 11, 13, 0, 0, 0),
            shootTimeSlot: '08:00-10:00',
            providerId,
            rentalFulfillment: { status: RentalFulfillmentStatus.Pending },
          },
        ],
        new Date(2026, 11, 14, 14, 20, 0),
      );

      expect(sla.earliestPickupTime).toEqual(pickup);
      expect(sla.isEligibleForCustomerRefund).toBe(true);
    });

    it('does not apply the new SLA actions to legacy rentals over 48 hours old', () => {
      const booking = {
        _id: bookingId,
        bookingType: BookingType.AoDaiRental,
        status: BookingStatus.Confirmed,
        providerIds: [providerId],
        createdAt: new Date(2026, 10, 1, 10, 0, 0),
      };
      const sla = evaluateUnpreparedRentalSla(
        booking,
        [
          {
            _id: new Types.ObjectId(),
            itemType: BookingItemType.Product,
            rentalType: 'DAILY',
            rentalFrom: new Date(2026, 10, 2, 0, 0, 0),
            providerId,
            rentalFulfillment: { status: RentalFulfillmentStatus.Pending },
          },
        ],
        new Date(2026, 10, 5, 9, 0, 0),
      );

      expect(sla.isEligibleForCustomerRefund).toBe(false);
      expect(sla.isProviderWarningDue).toBe(false);
      expect(sla.isHardOverdueForAutoRefund).toBe(false);
    });
  });

  describe('BookingStatusService hardened guards and race safety', () => {
    function createStatusHarness(
      bookingOverrides: Record<string, any> = {},
      items: any[] = [],
      options: { conflict?: boolean } = {},
    ) {
      const session = {
        startTransaction: jest.fn(),
        commitTransaction: jest.fn().mockResolvedValue(undefined),
        abortTransaction: jest.fn().mockResolvedValue(undefined),
        endSession: jest.fn().mockResolvedValue(undefined),
      };
      const bookingDoc = {
        _id: bookingId,
        bookingCode: 'BK-SLA-01',
        customerId,
        providerIds: [providerId],
        bookingType: BookingType.AoDaiRental,
        status: BookingStatus.Confirmed,
        createdAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
        statusTimeline: [],
        ...bookingOverrides,
      };
      const bookingsRepository = {
        startSession: jest.fn().mockResolvedValue(session),
        findBookingById: jest.fn().mockResolvedValue(bookingDoc),
        findBookingItems: jest.fn().mockReturnValue({
          session: () => Promise.resolve(items),
          then: (resolve: any) => Promise.resolve(items).then(resolve),
        }),
        updateManyBookingItems: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
        updateManySchedules: jest.fn().mockResolvedValue(undefined),
        model: {
          findOneAndUpdate: jest.fn(async (filter: any, update: any) =>
            options.conflict
              ? null
              : {
                  _id: filter._id,
                  bookingCode: bookingDoc.bookingCode,
                  ...update.$set,
                },
          ),
          updateOne: jest.fn().mockReturnValue({
            session: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
          }),
        },
      };
      const providerModel = {
        find: jest.fn().mockReturnValue({
          session: () =>
            Promise.resolve([{ _id: providerId, userId: providerUserId }]),
          select: () => ({
            lean: () =>
              Promise.resolve([{ _id: providerId, userId: providerUserId }]),
          }),
        }),
        findOneAndUpdate: jest.fn().mockResolvedValue(undefined),
        db: {
          model: jest.fn().mockReturnValue({
            findOne: () => ({ session: () => Promise.resolve(null) }),
          }),
        },
      };
      const inventoryReservationModel = {
        updateMany: jest
          .fn()
          .mockReturnValue({ session: () => Promise.resolve(undefined) }),
      };
      const notificationsService = {
        createNotification: jest.fn().mockResolvedValue(undefined),
      };
      const paymentsService = {
        settleBooking: jest.fn().mockResolvedValue(undefined),
        getRefundableAmount: jest.fn().mockResolvedValue(1200000),
        cancelPendingPaymentsForBooking: jest.fn().mockResolvedValue(undefined),
        createRefundIntents: jest
          .fn()
          .mockResolvedValue([{ paymentCode: 'RF-100', amount: 1200000 }]),
        cancelSettlementsForBooking: jest.fn().mockResolvedValue(undefined),
        executeRefundIntent: jest.fn().mockResolvedValue(undefined),
      };
      const promotionsService = {
        releaseVoucher: jest.fn().mockResolvedValue(null),
      };
      const settlementCalc = {
        getCustomerPaidServiceAmount: jest.fn(() => 0),
      };
      const leaseModel = {
        updateMany: jest
          .fn()
          .mockReturnValue({ session: () => Promise.resolve(undefined) }),
      };

      const service = new BookingStatusService(
        bookingsRepository as any,
        inventoryReservationModel as any,
        providerModel as any,
        notificationsService as any,
        paymentsService as any,
        promotionsService as any,
        settlementCalc as any,
        leaseModel as any,
      );

      return {
        service,
        bookingsRepository,
        providerModel,
        paymentsService,
        notificationsService,
        bookingDoc,
      };
    }

    it('creates REFUND_PENDING request (never falsely claims gateway completion), sets Shop violation AFTER winning booking lock', async () => {
      const overdueFrom = new Date(Date.now() - 25 * 60 * 60 * 1000);
      const items = [
        {
          _id: new Types.ObjectId(),
          itemType: BookingItemType.Product,
          rentalType: 'DAILY',
          rentalFrom: overdueFrom,
          providerId,
          rentalFulfillment: {
            status: RentalFulfillmentStatus.Pending,
          },
        },
      ];
      const {
        service,
        paymentsService,
        providerModel,
        bookingsRepository,
        notificationsService,
      } = createStatusHarness({}, items);

      const res = await service.customerRefundUnpreparedRental(
        bookingId.toString(),
        customerId.toString(),
        'Tới cửa hàng nhưng shop chưa chuẩn bị đồ',
      );

      expect(res.success).toBe(true);
      expect(res.isFreeCancel).toBe(true);
      expect(res.refundAmount).toBe(1200000);
      expect(res.refundStatus).toBe('REFUND_PENDING');
      expect(paymentsService.createRefundIntents).toHaveBeenCalledWith(
        bookingId,
        1200000,
        'BOOKING_CANCEL',
        expect.anything(),
      );
      expect(providerModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: providerId },
        { $inc: { violationCount: 1 } },
        expect.anything(),
      );
      expect(bookingsRepository.updateManyBookingItems).toHaveBeenCalled();
      expect(notificationsService.createNotification).toHaveBeenCalledWith(
        customerId.toString(),
        'Đơn hủy — Đã tạo yêu cầu hoàn tiền 100%',
        expect.stringContaining('khởi tạo yêu cầu hoàn tiền'),
        NotificationType.Booking,
        expect.objectContaining({ refundStatus: 'REFUND_PENDING' }),
      );
    });

    it('does NOT increment provider violationCount when concurrent race loses conditional booking update', async () => {
      const overdueFrom = new Date(Date.now() - 25 * 60 * 60 * 1000);
      const items = [
        {
          _id: new Types.ObjectId(),
          itemType: BookingItemType.Product,
          rentalType: 'DAILY',
          rentalFrom: overdueFrom,
          providerId,
          rentalFulfillment: {
            status: RentalFulfillmentStatus.Pending,
          },
        },
      ];
      const { service, providerModel } = createStatusHarness({}, items, {
        conflict: true,
      });

      await expect(
        service.customerRefundUnpreparedRental(
          bookingId.toString(),
          customerId.toString(),
        ),
      ).rejects.toThrow(ConflictException);

      expect(providerModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('rejects self-refund when booking has mixed item handover state (1 handed over, 1 pending)', async () => {
      const overdueFrom = new Date(Date.now() - 25 * 60 * 60 * 1000);
      const items = [
        {
          _id: new Types.ObjectId(),
          itemType: BookingItemType.Product,
          rentalType: 'DAILY',
          rentalFrom: overdueFrom,
          providerId,
          rentalFulfillment: {
            status: RentalFulfillmentStatus.PickedUp,
            pickupEvidence: { files: [{ fileId: 'f-picked' }] },
          },
        },
        {
          _id: new Types.ObjectId(),
          itemType: BookingItemType.Product,
          rentalType: 'DAILY',
          rentalFrom: overdueFrom,
          providerId,
          rentalFulfillment: {
            status: RentalFulfillmentStatus.Pending,
          },
        },
      ];
      const { service } = createStatusHarness(
        { status: BookingStatus.PickupPending },
        items,
      );

      await expect(
        service.customerRefundUnpreparedRental(
          bookingId.toString(),
          customerId.toString(),
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('autoRefundUnpreparedOverdueRental re-validates hard overdue SLA and rejects premature or non-owner calls', async () => {
      const notYetHardOverdueFrom = new Date(Date.now() - 60 * 60 * 1000); // same day ~1h ago (< end of day)
      const items = [
        {
          _id: new Types.ObjectId(),
          itemType: BookingItemType.Product,
          rentalType: 'DAILY',
          rentalFrom: notYetHardOverdueFrom,
          providerId,
          rentalFulfillment: {
            status: RentalFulfillmentStatus.Pending,
          },
        },
      ];
      const { service } = createStatusHarness({}, items);

      await expect(
        service.autoRefundUnpreparedOverdueRental(bookingId.toString()),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects customer self-refund if called by non-owner or before SLA grace expires', async () => {
      const futureFrom = new Date(Date.now() + 3 * 60 * 60 * 1000);
      const items = [
        {
          _id: new Types.ObjectId(),
          itemType: BookingItemType.Product,
          rentalType: 'DAILY',
          rentalFrom: futureFrom,
          providerId,
          rentalFulfillment: {
            status: RentalFulfillmentStatus.Pending,
          },
        },
      ];
      const { service } = createStatusHarness({}, items);

      await expect(
        service.customerRefundUnpreparedRental(
          bookingId.toString(),
          new Types.ObjectId().toString(),
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.customerRefundUnpreparedRental(
          bookingId.toString(),
          customerId.toString(),
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('waives late cancellation penalty on normal /cancel only when ALL rental items are overdue & unprepared', async () => {
      const overdueFrom = new Date(Date.now() - 26 * 60 * 60 * 1000);
      const items = [
        {
          _id: new Types.ObjectId(),
          itemType: BookingItemType.Product,
          rentalType: 'DAILY',
          rentalFrom: overdueFrom,
          providerId,
          rentalFulfillment: {
            status: RentalFulfillmentStatus.Pending,
          },
        },
      ];
      const { service, paymentsService, providerModel } = createStatusHarness(
        {},
        items,
      );

      const res = (await service.cancelBooking(
        bookingId.toString(),
        customerId.toString(),
        ['CUSTOMER'],
        'Hủy vì quá giờ vẫn chưa có đồ',
      )) as any;

      expect(res.isFreeCancel).toBe(true);
      expect(res.refundAmount).toBe(1200000);
      expect(res.refundStatus).toBe('REFUND_PENDING');
      expect(paymentsService.createRefundIntents).toHaveBeenCalledWith(
        bookingId,
        1200000,
        'BOOKING_CANCEL',
        expect.anything(),
      );
      expect(providerModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: providerId },
        { $inc: { violationCount: 1 } },
        expect.anything(),
      );
    });
  });

  describe('BookingsSchedulerService unprepared rental reminders and auto-refund', () => {
    let scheduler: BookingsSchedulerService;
    const mockNotificationModel = { findOne: jest.fn() };
    const mockBookingModel = { find: jest.fn() };
    const mockBookingItemModel = { find: jest.fn() };
    const mockBookingScheduleModel = { find: jest.fn() };
    const mockProviderModel = { findById: jest.fn() };
    const mockNotificationsService = {
      createNotification: jest.fn().mockResolvedValue({}),
      createNotificationOnce: jest.fn().mockResolvedValue({}),
    };
    const mockBookingStatusService = {
      autoRefundUnpreparedOverdueRental: jest.fn().mockResolvedValue({}),
    };

    beforeEach(async () => {
      jest.clearAllMocks();
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          BookingsSchedulerService,
          { provide: getModelToken(BookingSchedule.name), useValue: mockBookingScheduleModel },
          { provide: getModelToken(Booking.name), useValue: mockBookingModel },
          { provide: getModelToken(BookingItem.name), useValue: mockBookingItemModel },
          { provide: getModelToken(Provider.name), useValue: mockProviderModel },
          { provide: getModelToken(Notification.name), useValue: mockNotificationModel },
          { provide: NotificationsService, useValue: mockNotificationsService },
          {
            provide: PhotographyHoldService,
            useValue: { expireExpiredHolds: jest.fn().mockResolvedValue(0) },
          },
          { provide: BookingStatusService, useValue: mockBookingStatusService },
        ],
      }).compile();

      scheduler = module.get(BookingsSchedulerService);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('notifies shop 24h before pickup when PENDING and does not send return reminder on CONFIRMED', async () => {
      const now = new Date(2026, 11, 13, 8, 0, 0);
      jest.useFakeTimers().setSystemTime(now);
      const pickupDay = new Date(2026, 11, 14, 0, 0, 0);
      const returnDay = new Date(2026, 11, 14, 20, 0, 0);

      mockBookingScheduleModel.find.mockReturnValue({
        exec: jest.fn().mockResolvedValue([]),
      });
      mockBookingModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([
            {
              _id: bookingId,
              bookingCode: 'BK-REMIND',
              customerId,
              providerIds: [providerId],
              status: BookingStatus.Confirmed,
              pricingSummary: { depositTotal: 200000 },
            },
          ]),
        }),
      });
      mockBookingItemModel.find.mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          {
            _id: new Types.ObjectId(),
            bookingId,
            providerId,
            itemType: BookingItemType.Product,
            rentalType: 'DAILY',
            rentalFrom: pickupDay,
            rentalTo: returnDay,
            rentalFulfillment: { status: RentalFulfillmentStatus.Pending },
          },
        ]),
      });
      mockProviderModel.findById.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({ userId: providerUserId }),
        }),
      });
      mockNotificationModel.findOne.mockResolvedValue(null);

      await scheduler.handleScheduleReminders();

      expect(mockNotificationsService.createNotificationOnce).toHaveBeenCalledWith(
        providerUserId,
        expect.stringContaining('provider_pickup_prepare_24h_'),
        expect.any(String),
        expect.stringContaining('BK-REMIND'),
        NotificationType.Booking,
        expect.anything(),
      );
      expect(mockNotificationsService.createNotification).not.toHaveBeenCalledWith(
        expect.anything(),
        'Nhắc nhở: Hạn trả áo dài ngày mai',
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
    });

    it('skips full-booking auto-refund when booking has mixed item handover state', async () => {
      jest.useFakeTimers().setSystemTime(new Date(2026, 11, 15, 10, 0, 0));

      mockBookingModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([
            {
              _id: bookingId,
              bookingCode: 'BK-MIXED',
              customerId,
              providerIds: [providerId],
              status: BookingStatus.PickupPending,
              createdAt: new Date(2026, 11, 10, 10, 0, 0),
            },
          ]),
        }),
      });
      mockBookingItemModel.find.mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          {
            _id: new Types.ObjectId(),
            bookingId,
            providerId,
            itemType: BookingItemType.Product,
            rentalType: 'DAILY',
            rentalFrom: new Date(2026, 11, 14, 0, 0, 0),
            rentalFulfillment: {
              status: RentalFulfillmentStatus.PickedUp,
              pickupEvidence: { files: [{ fileId: 'f1' }] },
            },
          },
          {
            _id: new Types.ObjectId(),
            bookingId,
            providerId,
            itemType: BookingItemType.Product,
            rentalType: 'DAILY',
            rentalFrom: new Date(2026, 11, 14, 0, 0, 0),
            rentalFulfillment: { status: RentalFulfillmentStatus.Pending },
          },
        ]),
      });

      await scheduler.processUnpreparedOverdueRentals();

      expect(
        mockBookingStatusService.autoRefundUnpreparedOverdueRental,
      ).not.toHaveBeenCalled();
    });

    it('sends +30m warning when all items unprepared past pickup and auto-refunds after hard SLA cutoff', async () => {
      const nowWarning = new Date(2026, 11, 14, 9, 0, 0);
      jest.useFakeTimers().setSystemTime(nowWarning);

      const rentalItem = {
        _id: new Types.ObjectId(),
        bookingId,
        providerId,
        itemType: BookingItemType.Product,
        rentalType: 'DAILY',
        rentalFrom: new Date(2026, 11, 14, 0, 0, 0),
        rentalTo: new Date(2026, 11, 16, 0, 0, 0),
        rentalFulfillment: { status: RentalFulfillmentStatus.Pending },
      };

      mockBookingModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([
            {
              _id: bookingId,
              bookingCode: 'BK-UNPREP',
              customerId,
              providerIds: [providerId],
              status: BookingStatus.Confirmed,
              createdAt: new Date(2026, 11, 10, 10, 0, 0),
            },
          ]),
        }),
      });
      mockBookingItemModel.find.mockReturnValue({
        lean: jest.fn().mockResolvedValue([rentalItem]),
      });
      mockProviderModel.findById.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({ userId: providerUserId }),
        }),
      });
      mockNotificationModel.findOne.mockResolvedValue(null);

      await scheduler.processUnpreparedOverdueRentals();

      expect(mockNotificationsService.createNotification).toHaveBeenCalledWith(
        customerId.toString(),
        'Cảnh báo: Shop chưa chuẩn bị áo dài đúng hẹn',
        expect.stringContaining('Yêu cầu hoàn tiền 100%'),
        NotificationType.Booking,
        expect.anything(),
      );
      expect(mockNotificationsService.createNotification).toHaveBeenCalledWith(
        providerUserId,
        'Khẩn: Đơn hàng quá giờ nhận nhưng chưa chuẩn bị áo dài',
        expect.stringContaining('BK-UNPREP'),
        NotificationType.Booking,
        expect.anything(),
      );
      expect(
        mockBookingStatusService.autoRefundUnpreparedOverdueRental,
      ).not.toHaveBeenCalled();

      jest.setSystemTime(new Date(2026, 11, 15, 0, 10, 0));
      await scheduler.processUnpreparedOverdueRentals();

      expect(
        mockBookingStatusService.autoRefundUnpreparedOverdueRental,
      ).toHaveBeenCalledWith(bookingId.toString());
    });
  });
});
