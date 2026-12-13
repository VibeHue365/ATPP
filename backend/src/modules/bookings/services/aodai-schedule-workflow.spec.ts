import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import {
  AodaiScheduleResolverService,
  resolveAodaiScheduleFromRecords,
} from '../../products/services/aodai-schedule-resolver.service';
import {
  ScheduleCapability,
  ScheduleType,
} from '../../products/schemas/provider-schedule.schema';
import { ProductAvailabilityService } from '../../products/services/product-availability.service';
import { BookingsService } from './bookings.service';
import { createBookingCreationServiceForTest } from './booking-creation.service';
import { BookingRescheduleService } from './booking-reschedule.service';
import { ProductBusyCacheService } from './product-busy-cache.service';
import { TimeSlotEngineService } from './time-slot-engine.service';
import { ProvidersService } from '../../providers/services/providers.service';
import { VoucherPricingService } from '../../products/services/voucher-pricing.service';
import { BookingType } from '../schemas/booking.schema';
import { BookingItemType } from '../schemas/booking-item.schema';
import {
  resolveRentalItemPickupTime,
  resolveRentalItemReturnTime,
} from '../utils/rental-handover-sla.util';
import { bumpProviderAvailabilityVersion } from './provider-availability-version';

describe('Ao Dai Schedule Workflow - Mandatory Acceptance Tests', () => {
  beforeAll(() => {
    jest.useFakeTimers({
      now: new Date('2026-12-01T01:00:00.000Z'),
      doNotFake: [
        'nextTick',
        'setImmediate',
        'clearImmediate',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'queueMicrotask',
        'hrtime',
        'performance',
      ],
    });
  });
  afterAll(() => jest.useRealTimers());

  const providerId = new Types.ObjectId();
  const productId = new Types.ObjectId();
  const inventoryItemId = new Types.ObjectId();
  const customerId = new Types.ObjectId();

  let currentSchedules: any[];
  let createdBookingItems: any[];
  let createdReservations: any[];
  let scheduleResolver: AodaiScheduleResolverService;
  let timeEngine: TimeSlotEngineService;
  let cacheService: ProductBusyCacheService;
  let bookingsService: BookingsService;
  let bookingCreationService: ReturnType<typeof createBookingCreationServiceForTest>;
  let productAvailabilityService: ProductAvailabilityService;
  let bookingRescheduleService: BookingRescheduleService;
  let providersService: ProvidersService;
  let mockScheduleFindExec: jest.Mock;
  let mockBookingsRepo: any;

  const makeQueryChain = (getData: () => any) => {
    const execFn = jest.fn().mockImplementation(async () => getData());
    const leanChain: any = {
      exec: execFn,
      then: (resolve: any, reject: any) => execFn().then(resolve, reject),
    };
    const chain: any = {
      session: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnValue(leanChain),
      exec: execFn,
      then: (resolve: any, reject: any) => execFn().then(resolve, reject),
    };
    return chain;
  };

  beforeEach(() => {
    currentSchedules = [];
    createdBookingItems = [];
    createdReservations = [];

    // Bump version between tests so module-level version starts fresh logically
    bumpProviderAvailabilityVersion(providerId.toString());

    mockScheduleFindExec = jest.fn().mockImplementation(async () => currentSchedules);
    const mockProviderScheduleModel: any = {
      find: jest.fn().mockImplementation((filter: any) => {
        const execFiltered = jest.fn().mockImplementation(async () => {
          // Simulate Mongo filter for capability when capability/$or is provided
          const rows = await mockScheduleFindExec();
          if (filter?.$or) {
            return rows.filter(
              (r: any) =>
                r.capability === undefined ||
                r.capability === null ||
                r.capability === ScheduleCapability.AodaiRental,
            );
          }
          return rows;
        });
        return {
          session: jest.fn().mockReturnThis(),
          select: jest.fn().mockReturnThis(),
          lean: jest.fn().mockReturnValue({ exec: execFiltered }),
          exec: execFiltered,
          then: (resolve: any, reject: any) => execFiltered().then(resolve, reject),
        };
      }),
    };

    const mockProviderModel: any = {
      findById: jest.fn().mockImplementation(() => {
        const doc = {
          _id: providerId,
          status: 'ACTIVE',
          useSlotLeases: true,
          rentalSettings: { turnaroundSlots: 1 },
        };
        const query: any = {
          select: jest.fn().mockImplementation(() => query),
          session: jest.fn().mockImplementation(() => query),
          lean: jest.fn().mockResolvedValue(doc),
          then: (resolve: any, reject: any) => Promise.resolve(doc).then(resolve, reject),
        };
        return query;
      }),
    };

    const mockProductModel: any = {
      findById: jest.fn().mockImplementation(() =>
        makeQueryChain(() => ({
          _id: productId,
          providerId,
          name: 'Áo dài Huế',
          basePrice: 300000,
          hourlyPrice: 120000,
          deposit: 100000,
          sizes: ['M'],
          colors: ['RED'],
          status: 'ACTIVE',
        })),
      ),
    };

    const inventoryRows = [
      {
        _id: inventoryItemId,
        productId,
        providerId,
        size: 'M',
        color: 'RED',
        status: 'AVAILABLE',
        conditionStatus: 'GOOD',
      },
    ];

    const mockInventoryItemModel: any = {
      find: jest.fn().mockImplementation(() => makeQueryChain(() => inventoryRows)),
    };

    const mockInventoryReservationModel: any = jest.fn().mockImplementation((doc) => {
      const saved = { _id: new Types.ObjectId(), ...doc };
      createdReservations.push(saved);
      return {
        ...saved,
        save: jest.fn().mockResolvedValue(saved),
      };
    });
    mockInventoryReservationModel.find = jest
      .fn()
      .mockImplementation(() => makeQueryChain(() => []));
    mockInventoryReservationModel.deleteOne = jest.fn().mockResolvedValue({});

    const mockPriceVersionModel: any = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockResolvedValue({
          _id: new Types.ObjectId(),
          price: 300000,
          hourlyPrice: 120000,
          depositAmount: 100000,
        }),
      }),
    };

    const mockBookingModel: any = {
      countDocuments: jest.fn().mockResolvedValue(0),
      find: jest.fn().mockImplementation(() => makeQueryChain(() => [])),
      db: {
        collection: jest.fn().mockImplementation((name: string) => {
          if (name === 'providers') {
            return {
              findOne: jest.fn().mockResolvedValue({
                _id: providerId,
                rentalSettings: { turnaroundSlots: 1 },
              }),
            };
          }
          return {
            find: jest.fn().mockReturnValue({
              project: jest.fn().mockReturnValue({
                toArray: jest.fn().mockResolvedValue([]),
              }),
              toArray: jest.fn().mockResolvedValue([]),
            }),
          };
        }),
      },
    };

    const mockBookingItemModel: any = {
      find: jest.fn().mockImplementation(() => makeQueryChain(() => [])),
      findOne: jest.fn().mockResolvedValue(null),
    };

    const mockBookingScheduleModel: any = {
      find: jest.fn().mockImplementation(() => makeQueryChain(() => [])),
    };

    const mockLeaseModel: any = {
      find: jest.fn().mockImplementation(() => makeQueryChain(() => [])),
    };

    const session = {
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      abortTransaction: jest.fn(),
      endSession: jest.fn(),
    };

    mockBookingsRepo = {
      startSession: jest.fn().mockResolvedValue(session),
      createBooking: jest.fn().mockImplementation((doc) => ({
        _id: new Types.ObjectId(),
        ...doc,
      })),
      createBookingItem: jest.fn().mockImplementation((doc) => {
        const saved = { _id: new Types.ObjectId(), ...doc };
        createdBookingItems.push(saved);
        return {
          ...saved,
          save: jest.fn().mockResolvedValue(saved),
        };
      }),
      createSchedule: jest.fn().mockResolvedValue({}),
      findBookings: jest.fn().mockResolvedValue([]),
      findBookingItems: jest.fn().mockResolvedValue([]),
      findBookingById: jest.fn(),
      findOneBookingItem: jest.fn(),
      updateBookingItem: jest.fn().mockResolvedValue(true),
    };

    const mockSlotLeaseService: any = {
      acquireUpfrontBlockLease: jest.fn().mockResolvedValue([]),
    };

    scheduleResolver = new AodaiScheduleResolverService(mockProviderScheduleModel);
    timeEngine = new TimeSlotEngineService();
    cacheService = new ProductBusyCacheService();

    const mockProductsRepo: any = {
      findPublicById: jest.fn().mockResolvedValue({
        _id: productId,
        providerId,
      }),
    };
    const mockInventoryRepo: any = {
      findByProduct: jest.fn().mockResolvedValue(inventoryRows),
      findAvailableForRental: jest.fn().mockResolvedValue(inventoryRows),
    };

    productAvailabilityService = new ProductAvailabilityService(
      mockProductsRepo,
      mockInventoryRepo,
      mockInventoryReservationModel,
      mockProviderScheduleModel,
      mockProviderModel,
      mockLeaseModel,
      timeEngine,
      scheduleResolver,
    );

    bookingCreationService = createBookingCreationServiceForTest({
      bookingsRepository: mockBookingsRepo,
      bookingModel: mockBookingModel,
      productModel: mockProductModel,
      priceVersionModel: mockPriceVersionModel,
      inventoryItemModel: mockInventoryItemModel,
      inventoryReservationModel: mockInventoryReservationModel,
      notificationsService: { createNotification: jest.fn() } as any,
      providerModel: mockProviderModel,
      voucherPricingService: new VoucherPricingService(),
      leaseModel: mockLeaseModel,
      slotLeaseService: mockSlotLeaseService,
      timeEngineService: timeEngine,
      providerScheduleModel: mockProviderScheduleModel,
      productBusyCacheService: cacheService,
      scheduleResolver,
    });

    bookingsService = new BookingsService(
      mockBookingModel,
      mockBookingItemModel,
      mockProductModel,
      {} as any,
      mockPriceVersionModel,
      mockBookingScheduleModel,
      mockInventoryItemModel,
      mockInventoryReservationModel,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { createNotification: jest.fn() } as any,
      mockProviderModel,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      bookingCreationService,
      cacheService,
      mockSlotLeaseService,
      timeEngine,
      mockProviderScheduleModel,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      scheduleResolver,
    );

    bookingRescheduleService = new BookingRescheduleService(
      mockBookingsRepo,
      mockInventoryReservationModel,
      mockProviderModel,
      { createNotification: jest.fn() } as any,
      undefined,
      scheduleResolver,
      timeEngine,
    );

    const mockProvidersRepo: any = {
      findByUserId: jest.fn().mockResolvedValue({ _id: providerId }),
      upsertRecurringSchedule: jest.fn().mockImplementation(async (_pid: any, dayOfWeek: number, workingHours: any[], capability: any) => {
        const idx = currentSchedules.findIndex(
          (s) => s.scheduleType === ScheduleType.Recurring && s.dayOfWeek === dayOfWeek && (s.capability ?? null) === (capability ?? null),
        );
        const doc = {
          providerId,
          capability: capability ?? null,
          scheduleType: ScheduleType.Recurring,
          dayOfWeek,
          workingHours,
        };
        if (idx >= 0) currentSchedules[idx] = doc;
        else currentSchedules.push(doc);
        return doc;
      }),
      findRecurringSchedules: jest.fn().mockImplementation(async () =>
        currentSchedules.filter((s) => s.scheduleType === ScheduleType.Recurring),
      ),
      deleteRecurringSchedules: jest.fn().mockImplementation(async (_pid: any, dayOfWeeks: number[], capability: any) => {
        const before = currentSchedules.length;
        currentSchedules = currentSchedules.filter(
          (s) =>
            !(
              s.scheduleType === ScheduleType.Recurring &&
              dayOfWeeks.includes(s.dayOfWeek) &&
              ((capability ?? null) === null
                ? s.capability === null || s.capability === undefined
                : s.capability === capability)
            ),
        );
        return before - currentSchedules.length;
      }),
      updateRecurringSchedules: jest.fn().mockResolvedValue([{ ok: true }]),
      updateSpecificDateSchedule: jest.fn().mockResolvedValue({ ok: true }),
    };

    providersService = new ProvidersService(
      mockProvidersRepo,
      mockProductModel,
      mockBookingModel,
      mockBookingItemModel,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
  });

  // Acceptance Test 1
  it('1) Schedule 07:00-17:00: availability returns only slots within 07:00-17:00; backend rejects 17:00-19:00 and 19:00-21:00', async () => {
    // Mon-Sat (dayOfWeek 1..6): 07:00-17:00
    currentSchedules = [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
      providerId,
      capability: ScheduleCapability.AodaiRental,
      scheduleType: ScheduleType.Recurring,
      dayOfWeek,
      workingHours: [{ start: '07:00', end: '17:00' }],
    }));

    // 2026-12-14 is Monday
    const busy = await bookingsService.getBusySchedulesForProduct(
      productId.toString(),
      '2026-12-14',
      '2026-12-14',
    );
    const monday = busy.daySchedules!['2026-12-14'];
    expect(monday.isOpen).toBe(true);
    expect(monday.validSlots.map((s) => `${s.start}-${s.end}`)).toEqual([
      '07:00-09:00',
      '09:00-11:00',
      '11:00-13:00',
      '13:00-15:00',
      '15:00-17:00',
    ]);
    expect(monday.validSlots.map((s) => `${s.start}-${s.end}`)).not.toContain(
      '17:00-19:00',
    );

    // Direct API availability check rejects 17:00-19:00
    const availBad = await productAvailabilityService.check(
      productId.toString(),
      'M',
      'RED',
      '2026-12-14',
      '2026-12-14',
      1,
      'HOURLY',
      '17:00',
      '19:00',
    );
    expect(availBad.available).toBe(false);

    // Direct API booking creation rejects 17:00-19:00 & 19:00-21:00
    await expect(
      bookingCreationService.createBooking(customerId.toString(), {
        bookingType: BookingType.AoDaiRental,
        items: [
          {
            productId: productId.toString(),
            rentalType: 'HOURLY',
            shootDate: '2026-12-14',
            shootTimeSlot: '17:00-19:00',
            selectedSize: 'M',
            selectedColor: 'RED',
            quantity: 1,
          },
        ],
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      bookingCreationService.createBooking(customerId.toString(), {
        bookingType: BookingType.AoDaiRental,
        items: [
          {
            productId: productId.toString(),
            rentalType: 'HOURLY',
            shootDate: '2026-12-14',
            shootTimeSlot: '19:00-21:00',
            selectedSize: 'M',
            selectedColor: 'RED',
            quantity: 1,
          },
        ],
      }),
    ).rejects.toThrow(BadRequestException);

    // Booking 15:00-17:00 succeeds
    const validBooking = await bookingCreationService.createBooking(
      customerId.toString(),
      {
        bookingType: BookingType.AoDaiRental,
        items: [
          {
            productId: productId.toString(),
            rentalType: 'HOURLY',
            shootDate: '2026-12-14',
            shootTimeSlot: '15:00-17:00',
            selectedSize: 'M',
            selectedColor: 'RED',
            quantity: 1,
          },
        ],
      },
    );
    expect(validBooking).toBeDefined();

    // Reschedule API also rejects 17:00-19:00
    const rescheduleBookingId = new Types.ObjectId();
    const rescheduleItemId = new Types.ObjectId();
    mockBookingsRepo.findBookingById.mockResolvedValue({
      _id: rescheduleBookingId,
      customerId,
      status: 'CONFIRMED',
    });
    mockBookingsRepo.findOneBookingItem.mockResolvedValue({
      _id: rescheduleItemId,
      bookingId: rescheduleBookingId,
      itemType: BookingItemType.Product,
      productId,
      providerId,
      rentalType: 'HOURLY',
      rentalFrom: new Date(Date.now() + 10 * 86400_000),
      rentalTo: new Date(Date.now() + 10 * 86400_000 + 2 * 3600_000),
    });
    await expect(
      bookingRescheduleService.rescheduleBooking(
        rescheduleBookingId.toString(),
        customerId.toString(),
        {
          itemId: rescheduleItemId.toString(),
          newShootDate: '2026-12-14',
          newShootTimeSlot: '17:00-19:00',
        },
      ),
    ).rejects.toThrow(BadRequestException);
  });

  // Acceptance Test 2
  it('2) Schedule 07:00-18:00 (Sunday): exposes the final one-hour remainder and still rejects outside working hours', async () => {
    currentSchedules = [
      {
        providerId,
        capability: ScheduleCapability.AodaiRental,
        scheduleType: ScheduleType.Recurring,
        dayOfWeek: 0, // Sunday
        workingHours: [{ start: '07:00', end: '18:00' }],
      },
    ];

    // 2026-12-13 is Sunday
    const busy = await bookingsService.getBusySchedulesForProduct(
      productId.toString(),
      '2026-12-13',
      '2026-12-13',
    );
    const sunday = busy.daySchedules!['2026-12-13'];
    expect(sunday.isOpen).toBe(true);
    expect(sunday.returnTime).toBe('18:00');
    expect(sunday.validSlots.map((s) => `${s.start}-${s.end}`)).toEqual([
      '07:00-09:00',
      '09:00-11:00',
      '11:00-13:00',
      '13:00-15:00',
      '15:00-17:00',
      '17:00-18:00',
    ]);

    // 15:00-17:00 succeeds
    await expect(
      bookingCreationService.createBooking(customerId.toString(), {
        bookingType: BookingType.AoDaiRental,
        items: [
          {
            productId: productId.toString(),
            rentalType: 'HOURLY',
            shootDate: '2026-12-13',
            shootTimeSlot: '15:00-17:00',
            selectedSize: 'M',
            selectedColor: 'RED',
            quantity: 1,
          },
        ],
      }),
    ).resolves.toBeDefined();

    // 17:00-19:00 rejected because 19:00 > 18:00 closing time
    await expect(
      bookingCreationService.createBooking(customerId.toString(), {
        bookingType: BookingType.AoDaiRental,
        items: [
          {
            productId: productId.toString(),
            rentalType: 'HOURLY',
            shootDate: '2026-12-13',
            shootTimeSlot: '17:00-19:00',
            selectedSize: 'M',
            selectedColor: 'RED',
            quantity: 1,
          },
        ],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  // Acceptance Test 3
  it('3) Off-days: unscheduled weekday and SPECIFIC_DATE offDays cannot be checked as open or booked', async () => {
    currentSchedules = [
      // Open Monday..Wednesday 07:00-17:00, closed Sunday
      ...[1, 2, 3].map((dayOfWeek) => ({
        providerId,
        capability: ScheduleCapability.AodaiRental,
        scheduleType: ScheduleType.Recurring,
        dayOfWeek,
        workingHours: [{ start: '07:00', end: '17:00' }],
      })),
      {
        providerId,
        capability: ScheduleCapability.AodaiRental,
        scheduleType: ScheduleType.SpecificDate,
        offDays: ['2026-12-16'], // Wednesday override off-day
      },
    ];

    const busy = await bookingsService.getBusySchedulesForProduct(
      productId.toString(),
      '2026-12-13',
      '2026-12-16',
    );
    expect(busy.daySchedules!['2026-12-13'].isOpen).toBe(false); // Sunday closed
    expect(busy.daySchedules!['2026-12-16'].isOpen).toBe(false); // Specific off-day
    expect(busy.daySchedules!['2026-12-16'].validSlots).toEqual([]);

    // HOURLY booking on off-day rejected
    await expect(
      bookingCreationService.createBooking(customerId.toString(), {
        bookingType: BookingType.AoDaiRental,
        items: [
          {
            productId: productId.toString(),
            rentalType: 'HOURLY',
            shootDate: '2026-12-16',
            shootTimeSlot: '09:00-11:00',
            selectedSize: 'M',
            selectedColor: 'RED',
            quantity: 1,
          },
        ],
      }),
    ).rejects.toThrow(BadRequestException);

    // DAILY range spanning across off-day 2026-12-16 rejected
    await expect(
      bookingCreationService.createBooking(customerId.toString(), {
        bookingType: BookingType.AoDaiRental,
        items: [
          {
            productId: productId.toString(),
            rentalType: 'DAILY',
            rentalFrom: '2026-12-15',
            rentalTo: '2026-12-16',
            selectedSize: 'M',
            selectedColor: 'RED',
            quantity: 1,
          },
        ],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  // Acceptance Test 4
  it('4) Split shifts (07:00-11:00 and 13:00-17:00): rejects lunch-break slot 11:00-13:00 and cross-break 09:00-15:00', async () => {
    currentSchedules = [
      {
        providerId,
        capability: ScheduleCapability.AodaiRental,
        scheduleType: ScheduleType.Recurring,
        dayOfWeek: 2, // Tuesday 2026-12-15
        workingHours: [
          { start: '07:00', end: '11:00' },
          { start: '13:00', end: '17:00' },
        ],
      },
    ];

    const busy = await bookingsService.getBusySchedulesForProduct(
      productId.toString(),
      '2026-12-15',
      '2026-12-15',
    );
    expect(busy.daySchedules!['2026-12-15'].validSlots.map((s) => `${s.start}-${s.end}`)).toEqual([
      '07:00-09:00',
      '09:00-11:00',
      '13:00-15:00',
      '15:00-17:00',
    ]);

    // Lunch break slot rejected
    await expect(
      bookingCreationService.createBooking(customerId.toString(), {
        bookingType: BookingType.AoDaiRental,
        items: [
          {
            productId: productId.toString(),
            rentalType: 'HOURLY',
            shootDate: '2026-12-15',
            shootTimeSlot: '11:00-13:00',
            selectedSize: 'M',
            selectedColor: 'RED',
            quantity: 1,
          },
        ],
      }),
    ).rejects.toThrow(BadRequestException);

    // Spanning across lunch break rejected (both check & create)
    const crossAvail = await productAvailabilityService.check(
      productId.toString(),
      'M',
      'RED',
      '2026-12-15',
      '2026-12-15',
      1,
      'HOURLY',
      '09:00',
      '15:00',
    );
    expect(crossAvail.available).toBe(false);

    await expect(
      bookingCreationService.createBooking(customerId.toString(), {
        bookingType: BookingType.AoDaiRental,
        items: [
          {
            productId: productId.toString(),
            rentalType: 'HOURLY',
            shootDate: '2026-12-15',
            shootTimeSlot: '09:00-15:00',
            selectedSize: 'M',
            selectedColor: 'RED',
            quantity: 1,
          },
        ],
      }),
    ).rejects.toThrow(BadRequestException);

    // Morning shift 07:00-11:00 succeeds
    await expect(
      bookingCreationService.createBooking(customerId.toString(), {
        bookingType: BookingType.AoDaiRental,
        items: [
          {
            productId: productId.toString(),
            rentalType: 'HOURLY',
            shootDate: '2026-12-15',
            shootTimeSlot: '07:00-11:00',
            selectedSize: 'M',
            selectedColor: 'RED',
            quantity: 1,
          },
        ],
      }),
    ).resolves.toBeDefined();
  });

  // Acceptance Test 5
  it('5) Capability isolation: PHOTOGRAPHY schedules do NOT leak into AODAI_RENTAL resolution or bookings', async () => {
    currentSchedules = [
      // Photography open 07:00-21:00 every day
      ...[0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        providerId,
        capability: ScheduleCapability.Photography,
        scheduleType: ScheduleType.Recurring,
        dayOfWeek,
        workingHours: [{ start: '07:00', end: '21:00' }],
      })),
      // Ao Dai ONLY Mon (dayOfWeek 1) 08:00-12:00, and Friday 2026-12-18 off
      {
        providerId,
        capability: ScheduleCapability.AodaiRental,
        scheduleType: ScheduleType.Recurring,
        dayOfWeek: 1,
        workingHours: [{ start: '08:00', end: '12:00' }],
      },
      {
        providerId,
        capability: ScheduleCapability.AodaiRental,
        scheduleType: ScheduleType.SpecificDate,
        offDays: ['2026-12-18'],
      },
    ];

    const resolvedDirect = resolveAodaiScheduleFromRecords(currentSchedules);
    const fridayInfo = resolvedDirect.getDaySchedule('2026-12-18'); // Friday
    expect(fridayInfo.isOpen).toBe(false);

    const mondayBusy = await bookingsService.getBusySchedulesForProduct(
      productId.toString(),
      '2026-12-14',
      '2026-12-14',
    );
    // 08:00-12:00 is split from this shop's own opening time; Photography's 19:00-21:00 must NOT leak.
    expect(mondayBusy.daySchedules!['2026-12-14'].workingHours).toEqual([
      { start: '08:00', end: '12:00' },
    ]);
    expect(
      mondayBusy.daySchedules!['2026-12-14'].validSlots.map((s) => `${s.start}-${s.end}`),
    ).toEqual(['08:00-10:00', '10:00-12:00']);

    await expect(
      bookingCreationService.createBooking(customerId.toString(), {
        bookingType: BookingType.AoDaiRental,
        items: [
          {
            productId: productId.toString(),
            rentalType: 'HOURLY',
            shootDate: '2026-12-14',
            shootTimeSlot: '19:00-21:00',
            selectedSize: 'M',
            selectedColor: 'RED',
            quantity: 1,
          },
        ],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  // Acceptance Test 6
  it('6) DAILY rental stores shop open/close timestamps & immutable scheduleSnapshot isolated from future edits', async () => {
    currentSchedules = [
      // Saturday (6): 08:00-17:30, Sunday (0): 09:00-16:00
      {
        providerId,
        capability: ScheduleCapability.AodaiRental,
        scheduleType: ScheduleType.Recurring,
        dayOfWeek: 6,
        workingHours: [{ start: '08:00', end: '17:30' }],
      },
      {
        providerId,
        capability: ScheduleCapability.AodaiRental,
        scheduleType: ScheduleType.Recurring,
        dayOfWeek: 0,
        workingHours: [{ start: '09:00', end: '16:00' }],
      },
    ];

    // 2026-12-12 (Sat) -> 2026-12-13 (Sun)
    await bookingCreationService.createBooking(customerId.toString(), {
      bookingType: BookingType.AoDaiRental,
      items: [
        {
          productId: productId.toString(),
          rentalType: 'DAILY',
          rentalFrom: '2026-12-12',
          rentalTo: '2026-12-13',
          selectedSize: 'M',
          selectedColor: 'RED',
          quantity: 1,
        },
      ],
    });

    expect(createdBookingItems).toHaveLength(1);
    const savedItem = createdBookingItems[0];

    expect(savedItem.rentalFrom.toISOString()).toBe(
      new Date('2026-12-12T08:00:00+07:00').toISOString(),
    );
    expect(savedItem.rentalTo.toISOString()).toBe(
      new Date('2026-12-13T16:00:00+07:00').toISOString(),
    );
    expect(savedItem.scheduleSnapshot).toMatchObject({
      capability: 'AODAI_RENTAL',
      rentalType: 'DAILY',
      pickupTime: '08:00',
      returnTime: '16:00',
    });

    // Turnaround reservation still buffers +1 day on InventoryReservation
    expect(createdReservations).toHaveLength(1);
    expect(createdReservations[0].reservedTo.toISOString()).toBe(
      new Date('2026-12-14T23:59:59.999+07:00').toISOString(),
    );

    // Even if provider later edits Sunday hours to 10:00-20:00, confirmed item's SLA resolver keeps original 08:00 & 16:00
    currentSchedules = [
      {
        providerId,
        capability: ScheduleCapability.AodaiRental,
        scheduleType: ScheduleType.Recurring,
        dayOfWeek: 0,
        workingHours: [{ start: '10:00', end: '20:00' }],
      },
    ];
    expect(resolveRentalItemPickupTime(savedItem)!.toISOString()).toBe(
      new Date('2026-12-12T08:00:00+07:00').toISOString(),
    );
    expect(resolveRentalItemReturnTime(savedItem)!.toISOString()).toBe(
      new Date('2026-12-13T16:00:00+07:00').toISOString(),
    );
  });

  // Acceptance Test 7
  it('7) Provider schedule change immediately invalidates cached availability so customer no longer sees old slots', async () => {
    currentSchedules = [
      {
        providerId,
        capability: ScheduleCapability.AodaiRental,
        scheduleType: ScheduleType.Recurring,
        dayOfWeek: 1, // Monday 2026-12-14
        workingHours: [{ start: '07:00', end: '17:00' }],
      },
    ];

    const first = await bookingsService.getBusySchedulesForProduct(
      productId.toString(),
      '2026-12-14',
      '2026-12-14',
    );
    expect(
      first.daySchedules!['2026-12-14'].validSlots.map((s) => `${s.start}-${s.end}`),
    ).toEqual([
      '07:00-09:00',
      '09:00-11:00',
      '11:00-13:00',
      '13:00-15:00',
      '15:00-17:00',
    ]);

    // Mutate DB records AND simulate provider updating recurring schedules via ProvidersService
    currentSchedules = [
      {
        providerId,
        capability: ScheduleCapability.AodaiRental,
        scheduleType: ScheduleType.Recurring,
        dayOfWeek: 1,
        workingHours: [{ start: '09:00', end: '15:00' }],
      },
    ];

    await providersService.updateRecurringSchedules(
      new Types.ObjectId().toString(),
      [1],
      [{ start: '09:00', end: '15:00' }],
      ScheduleCapability.AodaiRental,
    );

    const refreshed = await bookingsService.getBusySchedulesForProduct(
      productId.toString(),
      '2026-12-14',
      '2026-12-14',
    );
    expect(
      refreshed.daySchedules!['2026-12-14'].validSlots.map((s) => `${s.start}-${s.end}`),
    ).toEqual(['09:00-11:00', '11:00-13:00', '13:00-15:00']);
    expect(
      refreshed.daySchedules!['2026-12-14'].validSlots.map((s) => `${s.start}-${s.end}`),
    ).not.toContain('15:00-17:00');
  });

  // Acceptance Test 8
  it('8) Saving Mon-Fri with replaceUnselected=true closes previously saved Sat/Sun and refreshes customer availability', async () => {
    currentSchedules = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
      providerId,
      capability: null,
      scheduleType: ScheduleType.Recurring,
      dayOfWeek,
      workingHours: [{ start: '07:00', end: '17:00' }],
    }));

    // Replace weekly schedule with Mon-Fri (1..5) only
    await providersService.updateRecurringSchedules(
      new Types.ObjectId().toString(),
      [1, 2, 3, 4, 5],
      [
        { start: '08:00', end: '12:00' },
        { start: '13:30', end: '17:30' },
      ],
      null,
      true,
    );

    // Sat (2026-12-12) and Sun (2026-12-13) must be closed, Monday (2026-12-14) updated
    const busy = await bookingsService.getBusySchedulesForProduct(
      productId.toString(),
      '2026-12-12',
      '2026-12-14',
    );
    expect(busy.daySchedules!['2026-12-12'].isOpen).toBe(false);
    expect(busy.daySchedules!['2026-12-13'].isOpen).toBe(false);
    expect(busy.daySchedules!['2026-12-14'].isOpen).toBe(true);
    expect(busy.daySchedules!['2026-12-14'].workingHours).toEqual([
      { start: '08:00', end: '12:00' },
      { start: '13:30', end: '17:30' },
    ]);

    // Explicitly closing Friday via closeRecurringScheduleDay marks Friday (2026-12-18) closed too
    await providersService.closeRecurringScheduleDay(
      new Types.ObjectId().toString(),
      5,
      null,
    );
    const afterClose = await bookingsService.getBusySchedulesForProduct(
      productId.toString(),
      '2026-12-18',
      '2026-12-18',
    );
    expect(afterClose.daySchedules!['2026-12-18'].isOpen).toBe(false);
  });
});
