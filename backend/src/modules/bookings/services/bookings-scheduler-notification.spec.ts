/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-return */
/* eslint-disable @typescript-eslint/restrict-template-expressions */
/* eslint-disable @typescript-eslint/unbound-method */
import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { BookingsSchedulerService } from './bookings-scheduler.service';
import { BookingSchedule } from '../schemas/booking-schedule.schema';
import { Booking, BookingStatus } from '../schemas/booking.schema';
import { BookingItem, BookingItemType } from '../schemas/booking-item.schema';
import { Provider } from '../../providers/schemas/provider.schema';
import {
  Notification,
  NotificationType,
} from '../../notifications/schemas/notification.schema';
import { NotificationsService } from '../../notifications/notifications.service';
import { PhotographyHoldService } from './photography-hold.service';
import { BookingStatusService } from './booking-status.service';
import { BookingsRepository } from '../repositories/bookings.repository';

describe('BookingsSchedulerService - Notification & Reminders', () => {
  let service: BookingsSchedulerService;
  let notificationsService: jest.Mocked<NotificationsService>;

  const mockCustomerId = new Types.ObjectId().toString();
  const mockPhotographerUserId = new Types.ObjectId().toString();
  const mockProviderDocId = new Types.ObjectId();
  const mockBookingId = new Types.ObjectId();

  const mockNotificationModel = {
    findOne: jest.fn(),
    create: jest.fn(),
    find: jest.fn(),
  };

  const mockBookingModel = {
    find: jest.fn(),
    findById: jest.fn(),
    findOneAndUpdate: jest.fn(),
    updateOne: jest.fn(),
    db: { model: jest.fn() },
  };

  const mockBookingItemModel = {
    find: jest.fn(),
    findOne: jest.fn(),
    exists: jest.fn(),
  };

  const mockBookingScheduleModel = {
    find: jest.fn(),
    findOne: jest.fn(),
  };

  const mockProviderModel = {
    find: jest.fn(),
    findById: jest.fn(),
  };

  const mockPhotographyHoldService = {
    expireExpiredHolds: jest.fn().mockResolvedValue(0),
  };

  const mockBookingStatusService = {
    completeBooking: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const mockNotificationsService = {
      createNotification: jest.fn().mockResolvedValue({}),
      createNotificationOnce: jest.fn().mockResolvedValue({}),
      findAll: jest.fn(),
      markAsRead: jest.fn(),
      markAllAsRead: jest.fn(),
      emitBookingUpdate: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BookingsSchedulerService,
        {
          provide: getModelToken(BookingSchedule.name),
          useValue: mockBookingScheduleModel,
        },
        {
          provide: getModelToken(Booking.name),
          useValue: mockBookingModel,
        },
        {
          provide: getModelToken(BookingItem.name),
          useValue: mockBookingItemModel,
        },
        {
          provide: getModelToken(Provider.name),
          useValue: mockProviderModel,
        },
        {
          provide: getModelToken(Notification.name),
          useValue: mockNotificationModel,
        },
        {
          provide: NotificationsService,
          useValue: mockNotificationsService,
        },
        {
          provide: PhotographyHoldService,
          useValue: mockPhotographyHoldService,
        },
        {
          provide: BookingStatusService,
          useValue: mockBookingStatusService,
        },
      ],
    }).compile();

    service = module.get<BookingsSchedulerService>(BookingsSchedulerService);
    notificationsService = module.get(NotificationsService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('handleRentalItemReminders', () => {
    it('should send 24h pickup reminder for rental booking starting tomorrow', async () => {
      const now = new Date(2026, 0, 10, 8, 0, 0);
      jest.useFakeTimers().setSystemTime(now);
      const pickupDate = new Date(now.getTime() + 24 * 60 * 60 * 1000);

      mockBookingScheduleModel.find.mockReturnValue({
        exec: jest.fn().mockResolvedValue([]),
        then: (resolve: any) => resolve([]),
      });

      const mockBooking = {
        _id: mockBookingId,
        bookingCode: 'BKG12345',
        customerId: mockCustomerId,
        status: BookingStatus.Confirmed,
        pricingSummary: { depositTotal: 500000 },
      };

      const mockRentalItem = {
        _id: new Types.ObjectId(),
        bookingId: mockBookingId,
        itemType: BookingItemType.Product,
        rentalType: 'DAILY',
        rentalFrom: pickupDate,
        rentalTo: new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000),
      };

      mockBookingModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([mockBooking]),
        }),
      });

      mockBookingItemModel.find.mockReturnValue({
        lean: jest.fn().mockResolvedValue([mockRentalItem]),
      });

      mockNotificationModel.findOne.mockResolvedValue(null);

      await service.handleScheduleReminders();

      expect(notificationsService.createNotification).toHaveBeenCalledWith(
        mockCustomerId,
        'Nhắc nhở: Lịch nhận áo dài ngày mai',
        expect.stringContaining('BKG12345'),
        NotificationType.Booking,
        expect.objectContaining({ bookingId: mockBookingId }),
      );
    });

    it('should send 24h return reminder for rental booking due tomorrow', async () => {
      const now = new Date(2026, 0, 10, 20, 0, 0);
      jest.useFakeTimers().setSystemTime(now);
      const returnDate = new Date(now.getTime() + 24 * 60 * 60 * 1000);

      mockBookingScheduleModel.find.mockReturnValue({
        exec: jest.fn().mockResolvedValue([]),
        then: (resolve: any) => resolve([]),
      });

      const mockBooking = {
        _id: mockBookingId,
        bookingCode: 'BKG-RET-01',
        customerId: mockCustomerId,
        status: BookingStatus.PickedUp,
        pricingSummary: { depositTotal: 1000000 },
      };

      const mockRentalItem = {
        _id: new Types.ObjectId(),
        bookingId: mockBookingId,
        itemType: BookingItemType.Product,
        rentalType: 'DAILY',
        rentalFrom: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000),
        rentalTo: returnDate,
      };

      mockBookingModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([mockBooking]),
        }),
      });

      mockBookingItemModel.find.mockReturnValue({
        lean: jest.fn().mockResolvedValue([mockRentalItem]),
      });

      mockNotificationModel.findOne.mockResolvedValue(null);

      await service.handleScheduleReminders();

      expect(notificationsService.createNotification).toHaveBeenCalledWith(
        mockCustomerId,
        'Nhắc nhở: Hạn trả áo dài ngày mai',
        expect.stringContaining('1.000.000đ'),
        NotificationType.Booking,
        expect.objectContaining({ bookingId: mockBookingId }),
      );
    });

    it('should send overdue return alert when return deadline has passed', async () => {
      const now = new Date(2026, 0, 10, 20, 0, 0);
      jest.useFakeTimers().setSystemTime(now);
      const returnDate = new Date(now.getTime() - 2 * 60 * 60 * 1000); // 2 hours ago

      mockBookingScheduleModel.find.mockReturnValue({
        exec: jest.fn().mockResolvedValue([]),
        then: (resolve: any) => resolve([]),
      });

      const mockBooking = {
        _id: mockBookingId,
        bookingCode: 'BKG-OVERDUE',
        customerId: mockCustomerId,
        status: BookingStatus.PickedUp,
        pricingSummary: { depositTotal: 500000 },
      };

      const mockRentalItem = {
        _id: new Types.ObjectId(),
        bookingId: mockBookingId,
        itemType: BookingItemType.Product,
        rentalType: 'DAILY',
        rentalFrom: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000),
        rentalTo: returnDate,
      };

      mockBookingModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([mockBooking]),
        }),
      });

      mockBookingItemModel.find.mockReturnValue({
        lean: jest.fn().mockResolvedValue([mockRentalItem]),
      });

      mockNotificationModel.findOne.mockResolvedValue(null);

      await service.handleScheduleReminders();

      expect(notificationsService.createNotification).toHaveBeenCalledWith(
        mockCustomerId,
        'Cảnh báo: Đơn hàng quá hạn trả áo dài',
        expect.stringContaining('BKG-OVERDUE'),
        NotificationType.Booking,
        expect.objectContaining({ bookingId: mockBookingId }),
      );
    });

    it('notifies both sides when the customer is late for a prepared pickup', async () => {
      const now = new Date(2026, 0, 10, 10, 0, 0);
      const itemId = new Types.ObjectId();
      const booking = {
        _id: mockBookingId,
        bookingCode: 'BKG-NO-SHOW',
        customerId: mockCustomerId,
        providerIds: [mockProviderDocId],
        status: BookingStatus.PickupPending,
      };
      const item = {
        _id: itemId,
        providerId: mockProviderDocId,
        itemType: BookingItemType.Product,
        rentalType: 'DAILY',
        rentalFrom: new Date(now.getTime() - 2 * 60 * 60 * 1000),
        rentalTo: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      };

      mockProviderModel.findById.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({ userId: mockPhotographerUserId }),
        }),
      });
      mockBookingModel.findOneAndUpdate.mockResolvedValue(booking);
      mockBookingModel.db.model.mockReturnValue({
        findOne: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      });

      await (service as any).handleRentalItemReminders(
        item,
        booking,
        mockCustomerId,
        now,
      );

      expect(notificationsService.createNotificationOnce).toHaveBeenCalledWith(
        mockCustomerId,
        `customer_pickup_overdue_${itemId}`,
        'Bạn đã quá giờ nhận áo dài',
        expect.stringContaining('BKG-NO-SHOW'),
        NotificationType.Booking,
        expect.objectContaining({ bookingId: mockBookingId }),
      );
      expect(notificationsService.createNotificationOnce).toHaveBeenCalledWith(
        mockPhotographerUserId,
        `provider_customer_no_show_${itemId}`,
        'Khách hàng chưa đến nhận áo',
        expect.stringContaining('BKG-NO-SHOW'),
        NotificationType.Booking,
        expect.objectContaining({ bookingId: mockBookingId }),
      );
      expect(mockBookingModel.findOneAndUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          _id: mockBookingId,
          status: BookingStatus.PickupPending,
        }),
        expect.objectContaining({
          $set: { status: BookingStatus.Disputed },
        }),
        { new: false },
      );
    });

    it('keeps the booking unchanged during the 60-minute pickup grace period', async () => {
      const now = new Date(2026, 0, 10, 10, 0, 0);
      const booking = {
        _id: mockBookingId,
        bookingCode: 'BKG-GRACE',
        customerId: mockCustomerId,
        status: BookingStatus.PickupPending,
      };
      const item = {
        _id: new Types.ObjectId(),
        itemType: BookingItemType.Product,
        rentalType: 'DAILY',
        rentalFrom: new Date(now.getTime() - 30 * 60 * 1000),
      };

      await (service as any).handleRentalItemReminders(
        item,
        booking,
        mockCustomerId,
        now,
      );

      expect(mockBookingModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(
        notificationsService.createNotificationOnce,
      ).not.toHaveBeenCalled();
    });

    it('does not process stale missed pickups outside the 48-hour automation window', async () => {
      const now = new Date(2026, 0, 10, 10, 0, 0);
      const booking = {
        _id: mockBookingId,
        bookingCode: 'BKG-STALE',
        customerId: mockCustomerId,
        status: BookingStatus.PickupPending,
      };
      const item = {
        _id: new Types.ObjectId(),
        itemType: BookingItemType.Product,
        rentalType: 'DAILY',
        rentalFrom: new Date(now.getTime() - 49 * 60 * 60 * 1000),
      };

      await (service as any).handleRentalItemReminders(
        item,
        booking,
        mockCustomerId,
        now,
      );

      expect(mockBookingModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(
        notificationsService.createNotificationOnce,
      ).not.toHaveBeenCalled();
    });

    it('uses rentalFrom for hourly pickup reminders and still reminds PICKUP_PENDING customers', async () => {
      const now = new Date(2026, 0, 10, 8, 0, 0);
      const itemId = new Types.ObjectId();
      const booking = {
        _id: mockBookingId,
        bookingCode: 'BKG-HOURLY',
        customerId: mockCustomerId,
        status: BookingStatus.PickupPending,
      };
      const item = {
        _id: itemId,
        itemType: BookingItemType.Product,
        rentalType: 'HOURLY',
        rentalFrom: new Date(now.getTime() + 2 * 60 * 60 * 1000),
        rentalTo: new Date(now.getTime() + 6 * 60 * 60 * 1000),
        shootDate: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
        shootTimeSlot: '15:00 - 17:00',
      };
      mockNotificationModel.findOne.mockResolvedValue(null);

      await (service as any).handleRentalItemReminders(
        item,
        booking,
        mockCustomerId,
        now,
      );

      expect(notificationsService.createNotification).toHaveBeenCalledWith(
        mockCustomerId,
        expect.stringContaining('2 tiếng'),
        expect.stringContaining('BKG-HOURLY'),
        NotificationType.Booking,
        expect.objectContaining({ reminderKey: `pickup_2h_${itemId}` }),
      );
    });

    it('does not send return reminders before the rental has been picked up', async () => {
      const now = new Date(2026, 0, 10, 10, 0, 0);
      const booking = {
        _id: mockBookingId,
        bookingCode: 'BKG-NOT-PICKED-UP',
        customerId: mockCustomerId,
        status: BookingStatus.Confirmed,
      };
      const item = {
        _id: new Types.ObjectId(),
        itemType: BookingItemType.Product,
        rentalType: 'DAILY',
        rentalFrom: null,
        rentalTo: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      };

      await (service as any).handleRentalItemReminders(
        item,
        booking,
        mockCustomerId,
        now,
      );

      expect(notificationsService.createNotification).not.toHaveBeenCalled();
      expect(
        notificationsService.createNotificationOnce,
      ).not.toHaveBeenCalled();
    });
  });

  describe('handlePhotographyItemReminders', () => {
    it('should send 24h photoshoot reminder to both customer and photographer', async () => {
      const now = new Date(2026, 0, 10, 9, 0, 0);
      jest.useFakeTimers().setSystemTime(now);
      const shootDate = new Date(now.getTime() + 24 * 60 * 60 * 1000);

      mockBookingScheduleModel.find.mockReturnValue({
        exec: jest.fn().mockResolvedValue([]),
        then: (resolve: any) => resolve([]),
      });

      const mockBooking = {
        _id: mockBookingId,
        bookingCode: 'BKG-PHOTO',
        customerId: mockCustomerId,
        status: BookingStatus.Confirmed,
        pricingSummary: { grandTotal: 2000000 },
      };

      const mockPhotoItem = {
        _id: new Types.ObjectId(),
        bookingId: mockBookingId,
        itemType: BookingItemType.PhotographyPackage,
        providerId: mockProviderDocId,
        shootDate,
        shootTimeSlot: '09:00 - 11:00',
      };

      mockBookingModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([mockBooking]),
        }),
      });

      mockBookingItemModel.find.mockReturnValue({
        lean: jest.fn().mockResolvedValue([mockPhotoItem]),
      });

      mockProviderModel.findById.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({
            _id: mockProviderDocId,
            userId: mockPhotographerUserId,
          }),
        }),
      });

      mockNotificationModel.findOne.mockResolvedValue(null);

      await service.handleScheduleReminders();

      // Customer notification
      expect(notificationsService.createNotification).toHaveBeenCalledWith(
        mockCustomerId,
        'Nhắc nhở: Lịch chụp ảnh ngày mai',
        expect.stringContaining('09:00 - 11:00'),
        NotificationType.Booking,
        expect.objectContaining({ bookingId: mockBookingId }),
      );

      // Photographer notification
      expect(notificationsService.createNotification).toHaveBeenCalledWith(
        mockPhotographerUserId,
        'Nhắc nhở: Lịch chụp ảnh với khách hàng ngày mai',
        expect.stringContaining('09:00 - 11:00'),
        NotificationType.Booking,
        expect.objectContaining({ bookingId: mockBookingId }),
      );
    });

    it('should still notify the photographer when the customer reminder already exists', async () => {
      const now = new Date(2026, 0, 10, 9, 0, 0);
      const itemId = new Types.ObjectId();
      const item = {
        _id: itemId,
        itemType: BookingItemType.PhotographyPackage,
        providerId: mockProviderDocId,
        shootDate: new Date(now.getTime() + 24 * 60 * 60 * 1000),
        shootTimeSlot: '09:00 - 11:00',
      };
      const booking = {
        _id: mockBookingId,
        bookingCode: 'BKG-PHOTO-RECOVERY',
      };

      mockProviderModel.findById.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({
            _id: mockProviderDocId,
            userId: mockPhotographerUserId,
          }),
        }),
      });
      mockNotificationModel.findOne
        .mockResolvedValueOnce({ _id: new Types.ObjectId() })
        .mockResolvedValueOnce(null);

      await (service as any).handlePhotographyItemReminders(
        item,
        booking,
        mockCustomerId,
        now,
      );

      expect(notificationsService.createNotification).toHaveBeenCalledTimes(1);
      expect(notificationsService.createNotification).toHaveBeenCalledWith(
        mockPhotographerUserId,
        'Nhắc nhở: Lịch chụp ảnh với khách hàng ngày mai',
        expect.stringContaining('BKG-PHOTO-RECOVERY'),
        NotificationType.Booking,
        expect.objectContaining({
          reminderKey: `prov_photo_24h_${itemId}`,
        }),
      );
    });
  });

  describe('autoDisputeUnstartedPastBookings', () => {
    it('notifies both customer and provider when an overdue photoshoot becomes disputed', async () => {
      const now = new Date(2026, 0, 10, 15, 0, 0);
      jest.useFakeTimers().setSystemTime(now);
      const photoItemId = new Types.ObjectId();
      const booking = {
        _id: mockBookingId,
        bookingCode: 'BKG-AUTO-DISPUTE',
        customerId: new Types.ObjectId(mockCustomerId),
        providerIds: [mockProviderDocId],
        status: BookingStatus.Confirmed,
        statusTimeline: [],
      };

      mockBookingModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([booking]),
        }),
      });
      mockBookingItemModel.findOne.mockResolvedValue({
        _id: photoItemId,
        itemType: BookingItemType.PhotographyPackage,
      });
      mockBookingScheduleModel.findOne.mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          endsAt: new Date(now.getTime() - 3 * 60 * 60 * 1000),
        }),
      });
      mockBookingModel.findOneAndUpdate.mockResolvedValue({
        ...booking,
        status: BookingStatus.Disputed,
      });
      const disputeModel = {
        findOne: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      };
      mockBookingModel.db.model.mockReturnValue(disputeModel);
      mockProviderModel.findById.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({ userId: mockPhotographerUserId }),
        }),
      });

      await service.autoDisputeUnstartedPastBookings();

      expect(notificationsService.createNotificationOnce).toHaveBeenCalledWith(
        mockCustomerId,
        `auto_dispute_customer_${mockBookingId}`,
        'Tranh chấp tự động - Quá giờ chụp',
        expect.stringContaining('BKG-AUTO-DISPUTE'),
        NotificationType.Booking,
        expect.objectContaining({ bookingId: mockBookingId }),
      );
      expect(notificationsService.createNotificationOnce).toHaveBeenCalledWith(
        mockPhotographerUserId,
        `auto_dispute_provider_${mockBookingId}`,
        'Đơn chụp ảnh đã chuyển sang tranh chấp',
        expect.stringContaining('BKG-AUTO-DISPUTE'),
        NotificationType.Booking,
        expect.objectContaining({ bookingId: mockBookingId }),
      );
    });
  });

  describe('handleReviewReminders', () => {
    it('should remind the customer two hours after completion when an item is not reviewed', async () => {
      const now = new Date(2026, 0, 10, 12, 0, 0);
      jest.useFakeTimers().setSystemTime(now);
      const completedAt = new Date(now.getTime() - 2 * 60 * 60 * 1000);

      mockBookingModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([
            {
              _id: mockBookingId,
              bookingCode: 'BKG-REVIEW',
              customerId: mockCustomerId,
              status: BookingStatus.Completed,
              statusTimeline: [
                { status: BookingStatus.Completed, changedAt: completedAt },
              ],
            },
          ]),
        }),
      });
      mockBookingItemModel.exists.mockResolvedValue({
        _id: new Types.ObjectId(),
      });
      mockNotificationModel.findOne.mockResolvedValue(null);

      await service.handleReviewReminders();

      expect(notificationsService.createNotification).toHaveBeenCalledWith(
        mockCustomerId,
        'Chia sẻ trải nghiệm của bạn',
        expect.stringContaining('BKG-REVIEW'),
        NotificationType.Booking,
        expect.objectContaining({
          bookingId: mockBookingId,
          reminderKey: `review_reminder_${mockBookingId}`,
          action: 'REVIEW_BOOKING',
        }),
      );
    });

    it('should skip the reminder when all booking items are already reviewed', async () => {
      mockBookingModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([
            {
              _id: mockBookingId,
              bookingCode: 'BKG-REVIEWED',
              customerId: mockCustomerId,
              status: BookingStatus.Completed,
              statusTimeline: [],
            },
          ]),
        }),
      });
      mockBookingItemModel.exists.mockResolvedValue(null);

      await service.handleReviewReminders();

      expect(notificationsService.createNotification).not.toHaveBeenCalled();
    });
  });
});

import { BookingRescheduleService } from './booking-reschedule.service';

describe('BookingRescheduleService - Notifications', () => {
  let rescheduleService: BookingRescheduleService;
  let notificationsService: jest.Mocked<NotificationsService>;

  const mockCustomerId = new Types.ObjectId().toString();
  const mockProviderUserId = new Types.ObjectId().toString();
  const mockProviderDocId = new Types.ObjectId();
  const mockBookingId = new Types.ObjectId().toString();
  const mockItemId = new Types.ObjectId().toString();

  const mockBookingsRepository = {
    startSession: jest.fn().mockResolvedValue({
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      abortTransaction: jest.fn(),
      endSession: jest.fn(),
    }),
    findBookingById: jest.fn(),
    findOneBookingItem: jest.fn(),
    findBookings: jest.fn().mockResolvedValue([]),
    findBookingItems: jest.fn().mockResolvedValue([]),
    updateBookingItem: jest.fn(),
    deleteManySchedules: jest.fn(),
    createSchedule: jest.fn(),
    updateManySchedules: jest.fn(),
    updateBooking: jest.fn().mockResolvedValue({}),
  };

  const mockInventoryReservationModel = {
    findOne: jest
      .fn()
      .mockReturnValue({ session: jest.fn().mockResolvedValue(null) }),
    updateOne: jest
      .fn()
      .mockReturnValue({ session: jest.fn().mockResolvedValue({}) }),
  };

  const mockProviderModel = {
    find: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const mockNotificationsService = {
      createNotification: jest.fn().mockResolvedValue({}),
      findAll: jest.fn(),
      markAsRead: jest.fn(),
      markAllAsRead: jest.fn(),
      emitBookingUpdate: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BookingRescheduleService,
        {
          provide: BookingsRepository,
          useValue: mockBookingsRepository,
        },
        {
          provide: getModelToken('InventoryReservation'),
          useValue: mockInventoryReservationModel,
        },
        {
          provide: getModelToken(Provider.name),
          useValue: mockProviderModel,
        },
        {
          provide: NotificationsService,
          useValue: mockNotificationsService,
        },
      ],
    }).compile();

    rescheduleService = module.get<BookingRescheduleService>(
      BookingRescheduleService,
    );
    notificationsService = module.get(NotificationsService);
  });

  it('should notify both customer and provider when reschedule succeeds', async () => {
    const mockBooking = {
      _id: new Types.ObjectId(mockBookingId),
      bookingCode: 'BKG-RESCHEDULE',
      customerId: mockCustomerId,
      status: BookingStatus.Confirmed,
      providerIds: [mockProviderDocId],
    };

    const mockBookingItem = {
      _id: new Types.ObjectId(mockItemId),
      bookingId: mockBooking._id,
      itemType: BookingItemType.Product,
      rentalType: 'DAILY',
      rentalFrom: new Date(Date.now() + 48 * 60 * 60 * 1000),
      rentalTo: new Date(Date.now() + 72 * 60 * 60 * 1000),
      productId: new Types.ObjectId(),
    };

    mockBookingsRepository.findBookingById.mockResolvedValue(mockBooking);
    mockBookingsRepository.findOneBookingItem.mockResolvedValue(
      mockBookingItem,
    );

    mockProviderModel.find.mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest
          .fn()
          .mockResolvedValue([
            { _id: mockProviderDocId, userId: mockProviderUserId },
          ]),
      }),
    });

    const newFrom = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000)
      .toISOString()
      .split('T')[0];
    const newTo = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
      .toISOString()
      .split('T')[0];

    await rescheduleService.rescheduleBooking(mockBookingId, mockCustomerId, {
      itemId: mockItemId,
      newRentalFrom: newFrom,
      newRentalTo: newTo,
    });

    // Customer notification
    expect(notificationsService.createNotification).toHaveBeenCalledWith(
      mockCustomerId,
      'Đổi lịch thành công',
      expect.stringContaining(`từ ngày ${newFrom} đến ngày ${newTo}`),
      NotificationType.Booking,
      expect.objectContaining({ bookingId: mockBooking._id }),
    );

    // Provider notification
    expect(notificationsService.createNotification).toHaveBeenCalledWith(
      mockProviderUserId,
      'Khách hàng đã đổi lịch đơn hàng',
      expect.stringContaining(mockBooking.bookingCode),
      NotificationType.Booking,
      expect.objectContaining({ bookingId: mockBooking._id }),
    );
  });
});
