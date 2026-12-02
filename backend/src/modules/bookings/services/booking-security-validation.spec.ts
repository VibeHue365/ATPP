import { BadRequestException, ConflictException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Types } from 'mongoose';
import { BookingsController } from '../controllers/bookings.controller';
import { CreateBookingDto } from '../dto/create-booking.dto';
import { BookingStatus, BookingType } from '../schemas/booking.schema';
import {
  BookingCreationService,
  createBookingCreationServiceForTest,
} from './booking-creation.service';
import { BookingsService } from './bookings.service';
import { TimeSlotEngineService } from './time-slot-engine.service';

describe('Booking Security & Validation (P0/P1 Hardening)', () => {
  const customerId = new Types.ObjectId();
  const validProductId = new Types.ObjectId().toString();
  const futureDate = new Date(Date.now() + 5 * 24 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);
  const futureDateEnd = new Date(Date.now() + 6 * 24 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);

  describe('CreateBookingDto nested validation & BookingsController.create', () => {
    it('rejects negative quantity (-1) inside items via nested validation', async () => {
      const dto = plainToInstance(CreateBookingDto, {
        bookingType: BookingType.AoDaiRental,
        items: [
          {
            productId: validProductId,
            quantity: -1,
            rentalFrom: futureDate,
            rentalTo: futureDateEnd,
          },
        ],
      });
      const errors = await validate(dto, {
        whitelist: true,
        forbidNonWhitelisted: true,
      });
      expect(errors.length).toBeGreaterThan(0);

      const controller = new BookingsController(
        { createBooking: jest.fn() } as any,
        {} as any,
      );
      await expect(
        controller.create(
          { sub: customerId.toString(), roles: ['CUSTOMER'] } as any,
          {
            bookingType: BookingType.AoDaiRental,
            items: [
              {
                productId: validProductId,
                quantity: -1,
                rentalFrom: futureDate,
                rentalTo: futureDateEnd,
              },
            ],
          },
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects negative travelFee and invalid productId in BookingsController.create', async () => {
      const controller = new BookingsController(
        { createBooking: jest.fn() } as any,
        {} as any,
      );
      await expect(
        controller.create(
          { sub: customerId.toString(), roles: ['CUSTOMER'] } as any,
          {
            bookingType: BookingType.AoDaiRental,
            travelFee: -50000,
            items: [
              {
                productId: validProductId,
                quantity: 1,
                rentalFrom: futureDate,
                rentalTo: futureDateEnd,
              },
            ],
          },
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        controller.create(
          { sub: customerId.toString(), roles: ['CUSTOMER'] } as any,
          {
            bookingType: BookingType.AoDaiRental,
            items: [
              {
                productId: 'not-an-object-id',
                quantity: 1,
                rentalFrom: futureDate,
                rentalTo: futureDateEnd,
              },
            ],
          },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('BookingCreationService defensive validation & fee lockdown', () => {
    function buildService() {
      const session = {
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        abortTransaction: jest.fn(),
        endSession: jest.fn(),
      };
      const service: BookingCreationService = createBookingCreationServiceForTest({
        bookingsRepository: {
          startSession: jest.fn().mockResolvedValue(session),
        } as any,
        bookingModel: {
          countDocuments: jest.fn().mockResolvedValue(0),
          db: {
            collection: () => ({
              find: () => ({ toArray: async () => [] }),
            }),
          },
        } as any,
        productModel: { findById: jest.fn() } as any,
        providerModel: { findById: jest.fn() } as any,
        photographyPackageModel: { findById: jest.fn() } as any,
        bookingItemModel: { findOne: jest.fn() } as any,
        inventoryItemModel: { find: jest.fn() } as any,
        inventoryReservationModel: { find: jest.fn() } as any,
        promotionsService: { findByCode: jest.fn() } as any,
        voucherPricingService: { calculatePricing: jest.fn() } as any,
        timeEngineService: new TimeSlotEngineService(),
      });
      return { service, session };
    }

    it('throws BadRequestException on negative quantity or invalid ID before opening a transaction', async () => {
      const { service, session } = buildService();
      await expect(
        service.createBooking(customerId.toString(), {
          bookingType: BookingType.AoDaiRental,
          items: [
            {
              productId: validProductId,
              quantity: -1,
              rentalFrom: futureDate,
              rentalTo: futureDateEnd,
            },
          ],
        }),
      ).rejects.toThrow(BadRequestException);
      expect(session.startTransaction).not.toHaveBeenCalled();

      await expect(
        service.createBooking(customerId.toString(), {
          bookingType: BookingType.AoDaiRental,
          items: [
            {
              productId: 'bad-id',
              quantity: 1,
              rentalFrom: futureDate,
              rentalTo: futureDateEnd,
            },
          ],
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('BookingsService.cancelBooking ordering & CAS guard', () => {
    function buildCancelService(overrides: {
      bookingModel: any;
      bookingItemModel: any;
      bookingScheduleModel?: any;
      inventoryReservationModel?: any;
      paymentsService: any;
      refundWorkflowService?: any;
    }) {
      return new BookingsService(
        overrides.bookingModel,
        overrides.bookingItemModel,
        {} as any,
        {} as any,
        {} as any,
        overrides.bookingScheduleModel ?? ({ updateMany: jest.fn() } as any),
        {} as any,
        overrides.inventoryReservationModel ?? ({ updateMany: jest.fn() } as any),
        {} as any,
        overrides.paymentsService,
        overrides.refundWorkflowService ??
          ({ createFromCancellation: jest.fn() } as any),
        {} as any,
        {} as any,
        { createNotification: jest.fn().mockResolvedValue(undefined) } as any,
        { find: jest.fn().mockResolvedValue([]) } as any,
        {} as any,
        {
          getCancellationPolicy: jest.fn().mockResolvedValue({
            freeCancelBeforeHours: 72,
            productLateCancelPenaltyRate: 0.2,
          }),
        } as any,
        {} as any,
      );
    }

    it('persists Cancelled status and releases inventory BEFORE executing penalty transfer', async () => {
      const bookingId = new Types.ObjectId();
      const providerId = new Types.ObjectId();
      const callOrder: string[] = [];

      const bookingDoc: any = {
        _id: bookingId,
        bookingCode: 'BK-CANCEL-1',
        customerId,
        providerIds: [providerId],
        status: BookingStatus.Confirmed,
        pricingSummary: { grandTotal: 500000, depositTotal: 200000 },
        paymentSummary: { totalPaid: 500000 },
        statusTimeline: [],
      };
      const bookingModel: any = {
        findById: jest.fn().mockResolvedValue(bookingDoc),
        findOneAndUpdate: jest.fn(async () => {
          callOrder.push('bookingModel.findOneAndUpdate');
          return { ...bookingDoc, status: BookingStatus.Cancelled };
        }),
        db: {
          model: jest.fn((name: string) => {
            if (name === 'WeatherCancellationRequest') {
              return { findOne: () => ({ lean: async () => null }) };
            }
            if (name === 'Provider') {
              return {
                findById: jest.fn().mockResolvedValue({
                  _id: providerId,
                  paymentAccounts: [],
                }),
              };
            }
            return {};
          }),
          collection: jest.fn(() => ({
            find: () => ({ project: () => ({ toArray: async () => [] }) }),
            updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
          })),
        },
      };
      const bookingItemModel: any = {
        find: jest.fn().mockImplementation(() => {
          const rows = [
            {
              providerId,
              unitPrice: 500000,
              quantity: 1,
              rentalFrom: new Date(Date.now() + 2 * 3600 * 1000),
            },
          ];
          return Object.assign(Promise.resolve(rows), {
            select: () => ({ lean: async () => rows }),
          });
        }),
      };
      const bookingScheduleModel: any = {
        updateMany: jest.fn(async () => {
          callOrder.push('bookingScheduleModel.updateMany');
          return { modifiedCount: 1 };
        }),
      };
      const inventoryReservationModel: any = {
        updateMany: jest.fn(async () => {
          callOrder.push('inventoryReservationModel.updateMany');
          return { modifiedCount: 1 };
        }),
      };
      const paymentsService: any = {
        executeAutoTransfer: jest.fn(async () => {
          callOrder.push('paymentsService.executeAutoTransfer');
          return {};
        }),
        cancelSettlementsForBooking: jest.fn().mockResolvedValue(undefined),
      };
      const refundWorkflowService: any = {
        createFromCancellation: jest.fn(async () => {
          callOrder.push('refundWorkflowService.createFromCancellation');
          return {};
        }),
      };

      const service = buildCancelService({
        bookingModel,
        bookingItemModel,
        bookingScheduleModel,
        inventoryReservationModel,
        paymentsService,
        refundWorkflowService,
      });

      await service.cancelBooking(
        bookingId.toString(),
        customerId.toString(),
        ['CUSTOMER'],
        'Đổi kế hoạch',
      );

      expect(callOrder.indexOf('bookingModel.findOneAndUpdate')).toBe(0);
      expect(callOrder.indexOf('inventoryReservationModel.updateMany')).toBeLessThan(
        callOrder.indexOf('paymentsService.executeAutoTransfer'),
      );
      expect(callOrder.indexOf('bookingScheduleModel.updateMany')).toBeLessThan(
        callOrder.indexOf('paymentsService.executeAutoTransfer'),
      );
    });

    it('throws ConflictException and skips executeAutoTransfer if CAS loses race', async () => {
      const bookingId = new Types.ObjectId();
      const providerId = new Types.ObjectId();
      const bookingDoc: any = {
        _id: bookingId,
        bookingCode: 'BK-RACE-1',
        customerId,
        providerIds: [providerId],
        status: BookingStatus.Confirmed,
        pricingSummary: { grandTotal: 500000, depositTotal: 200000 },
        paymentSummary: { totalPaid: 500000 },
        statusTimeline: [],
      };
      const bookingModel: any = {
        findById: jest
          .fn()
          .mockResolvedValueOnce(bookingDoc)
          .mockResolvedValueOnce({ ...bookingDoc, status: BookingStatus.PickedUp }),
        findOneAndUpdate: jest.fn().mockResolvedValue(null),
        db: {
          model: jest.fn(() => ({
            findOne: () => ({ lean: async () => null }),
          })),
        },
      };
      const paymentsService: any = {
        executeAutoTransfer: jest.fn(),
        cancelSettlementsForBooking: jest.fn(),
      };

      const service = buildCancelService({
        bookingModel,
        bookingItemModel: {
          find: jest.fn().mockResolvedValue([
            {
              providerId,
              unitPrice: 500000,
              quantity: 1,
              rentalFrom: new Date(Date.now() + 2 * 3600 * 1000),
            },
          ]),
        },
        paymentsService,
      });

      await expect(
        service.cancelBooking(
          bookingId.toString(),
          customerId.toString(),
          ['CUSTOMER'],
          'Đổi kế hoạch',
        ),
      ).rejects.toThrow(ConflictException);
      expect(paymentsService.executeAutoTransfer).not.toHaveBeenCalled();
    });
  });
});
