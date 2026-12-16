import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import {
  BookingScheduleStatus,
  BookingScheduleType,
} from '../schemas/booking-schedule.schema';
import { ComboPromotionStatus } from '../../products/schemas/combo-promotion.schema';
import { VoucherPricingService } from '../../products/services/voucher-pricing.service';
import { PhotographyHoldService } from './photography-hold.service';

function queryResult<T>(value: T) {
  return {
    session: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
}

describe('PhotographyHoldService.confirmForBooking', () => {
  function createService(holdExpiresAt: Date) {
    const providerId = new Types.ObjectId();
    const bookingId = new Types.ObjectId();
    const schedule = {
      _id: new Types.ObjectId(),
      bookingId,
      providerId,
      providerLocalDate: '2026-07-20',
      scheduleType: BookingScheduleType.Photoshoot,
      status: BookingScheduleStatus.Held,
      holdExpiresAt,
    };
    const mongoSession = {
      withTransaction: jest.fn(async (callback: () => Promise<unknown>) =>
        callback(),
      ),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const bookingModel = {
      db: { startSession: jest.fn().mockResolvedValue(mongoSession) },
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    const scheduleModel = {
      find: jest.fn().mockReturnValue(queryResult([schedule])),
      updateMany: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    const lockModel = {
      findOneAndUpdate: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue({}),
      }),
    };
    const inventoryReservationModel = {
      find: jest.fn().mockReturnValue(queryResult([])),
      updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
    };
    const service = new PhotographyHoldService(
      bookingModel as any,
      {} as any,
      scheduleModel as any,
      lockModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      inventoryReservationModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    return {
      service,
      bookingId,
      scheduleModel,
      bookingModel,
      lockModel,
      inventoryReservationModel,
    };
  }

  it('confirms every active photography hold after payment', async () => {
    const fixture = createService(new Date(Date.now() + 60_000));

    const result = await fixture.service.confirmForBooking(fixture.bookingId);

    expect(result).toEqual({
      hasPhotographyHold: true,
      confirmed: true,
      paymentReviewRequired: false,
    });
    expect(fixture.lockModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(fixture.scheduleModel.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ status: BookingScheduleStatus.Held }),
      expect.objectContaining({
        $set: { status: BookingScheduleStatus.Confirmed },
      }),
      expect.anything(),
    );
  });

  it('requires payment review when payment arrives after the hold expires', async () => {
    const fixture = createService(new Date(Date.now() - 60_000));

    const result = await fixture.service.confirmForBooking(fixture.bookingId);

    expect(result).toEqual({
      hasPhotographyHold: true,
      confirmed: false,
      paymentReviewRequired: true,
    });
    expect(fixture.scheduleModel.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ status: BookingScheduleStatus.Held }),
      { $set: { status: BookingScheduleStatus.Expired } },
      expect.anything(),
    );
    expect(fixture.bookingModel.updateOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $set: expect.objectContaining({ paymentReviewRequired: true }),
      }),
      expect.anything(),
    );
  });
  it('requires payment review when the matching Ao Dai reservation has expired', async () => {
    const fixture = createService(new Date(Date.now() + 60_000));
    fixture.inventoryReservationModel.find.mockReturnValue(
      queryResult([
        {
          _id: new Types.ObjectId(),
          status: 'TEMP_RESERVED',
          expiresAt: new Date(Date.now() - 60_000),
        },
      ]),
    );

    const result = await fixture.service.confirmForBooking(fixture.bookingId);

    expect(result).toEqual({
      hasPhotographyHold: true,
      confirmed: false,
      paymentReviewRequired: true,
    });
    expect(fixture.inventoryReservationModel.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'TEMP_RESERVED' }),
      expect.objectContaining({ $set: { status: 'EXPIRED' } }),
      expect.anything(),
    );
  });
  it('requires payment review if the guarded held-to-confirmed transition loses a race', async () => {
    const fixture = createService(new Date(Date.now() + 60_000));
    fixture.scheduleModel.updateMany.mockResolvedValue({ modifiedCount: 0 });

    const result = await fixture.service.confirmForBooking(fixture.bookingId);

    expect(result).toEqual({
      hasPhotographyHold: true,
      confirmed: false,
      paymentReviewRequired: true,
    });
    expect(fixture.bookingModel.updateOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $set: expect.objectContaining({ paymentReviewRequired: true }),
      }),
      expect.anything(),
    );
  });
  const reserveComboAoDai = async (
    activeCampaign: unknown = null,
    rental = { from: '2026-07-20', to: '2026-07-21' },
  ) => {
    const productId = new Types.ObjectId();
    const inventoryId = new Types.ObjectId();
    const product = {
      _id: productId,
      providerId: new Types.ObjectId(),
      status: 'ACTIVE',
      sizes: ['M'],
      colors: ['RED'],
      basePrice: 500000,
      depositAmount: 300000,
    };
    const providerModel = {
      findById: jest.fn().mockReturnValue(
        queryResult({
          address: {
            addressLine: '1 Nguyen Hue, District 1',
            geo: { type: 'Point', coordinates: [106.7, 10.77] },
          },
          rentalSettings: { useBusinessAddressForPickup: true },
        }),
      ),
    };
    const productModel = {
      findOne: jest.fn().mockReturnValue(queryResult(product)),
    };
    const inventoryModel = {
      find: jest.fn().mockReturnValue(
        queryResult([
          {
            _id: inventoryId,
            productId,
            size: 'M',
            color: 'RED',
            status: 'AVAILABLE',
            conditionStatus: 'GOOD',
          },
        ]),
      ),
      updateOne: jest.fn().mockReturnValue({
        session: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      }),
    };
    const inventoryReservationModel = {
      find: jest.fn().mockReturnValue(queryResult([])),
      exists: jest.fn().mockReturnValue({
        session: jest.fn().mockResolvedValue(null),
      }),
      updateMany: jest.fn(),
    };
    const service = new PhotographyHoldService(
      { db: { startSession: jest.fn() } } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      providerModel as any,
      productModel as any,
      inventoryModel as any,
      inventoryReservationModel as any,
      {} as any,
      {} as any,
      {} as any,
      { getActiveCampaign: jest.fn().mockResolvedValue(activeCampaign) } as any,
    );

    const result = await (service as any).reserveComboAoDaiItem(
      {
        productId: productId.toString(),
        selectedSize: 'm',
        selectedColor: 'red',
        rentalFrom: rental.from,
        rentalTo: rental.to,
      },
      [
        {
          clientId: 'session-1',
          startsAt: new Date('2026-07-20T03:00:00.000Z'),
          endsAt: new Date('2026-07-20T04:00:00.000Z'),
          providerLocalDate: rental.from,
          durationMinutes: 60,
        },
      ],
      new Date(Date.now() + 60_000),
      {} as any,
    );
    return { result, inventoryId, inventoryModel };
  };

  it('selects a physical Ao Dai inventory item only when every photo day is within the rental range', async () => {
    const { result, inventoryId, inventoryModel } = await reserveComboAoDai();

    expect(result.inventoryItemIds).toEqual([inventoryId]);
    expect(result.unitPrice).toBe(1_000_000);
    expect(inventoryModel.updateOne).toHaveBeenCalledWith(
      { _id: inventoryId },
      expect.anything(),
    );
  });

  it('applies the shop campaign to the combo Ao Dai price per rental day (VIB-43)', async () => {
    // Phụ thu 20% chỉ ngày 21/07: 500k (20/07) + 600k (21/07).
    const { result } = await reserveComboAoDai({
      type: 'SURCHARGE',
      discountPercent: 20,
      startDate: new Date('2026-07-21T00:00:00.000Z'),
      endDate: new Date('2026-07-25T00:00:00.000Z'),
    });

    expect(result.unitPrice).toBe(1_100_000);
  });

  it('accepts an Ao Dai still being cleaned for a later rental day, like regular rentals', async () => {
    const { inventoryModel } = await reserveComboAoDai(null, {
      from: '2099-07-20',
      to: '2099-07-21',
    });

    expect(inventoryModel.find).toHaveBeenCalledWith(
      expect.objectContaining({ status: { $ne: 'MAINTENANCE' } }),
    );
  });

  it('only accepts AVAILABLE Ao Dai when the rental starts today or earlier', async () => {
    const { inventoryModel } = await reserveComboAoDai();

    expect(inventoryModel.find).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'AVAILABLE' }),
    );
  });
});

describe('PhotographyHoldService.createComboHoldInTransaction combo discounts', () => {
  function setupComboService(comboPromotionDoc: Record<string, unknown> | null) {
    const bookingId = new Types.ObjectId();
    const customerId = new Types.ObjectId();
    const packageId = new Types.ObjectId();
    const photoProviderId = new Types.ObjectId();
    const shopProviderId = new Types.ObjectId();
    const productId = new Types.ObjectId();
    const inventoryId = new Types.ObjectId();
    const createdBookings: any[] = [];
    const createdBookingItems: any[] = [];

    const BookingModelMock: any = jest.fn().mockImplementation((doc: any) => {
      const instance = {
        ...doc,
        _id: bookingId,
        save: jest.fn().mockResolvedValue(undefined),
      };
      createdBookings.push(instance);
      return instance;
    });
    BookingModelMock.findOne = jest.fn().mockReturnValue(queryResult(null));
    BookingModelMock.countDocuments = jest.fn().mockReturnValue({
      session: jest.fn().mockResolvedValue(0),
    });

    const BookingItemModelMock: any = jest
      .fn()
      .mockImplementation((doc: any) => {
        const instance = {
          ...doc,
          _id: new Types.ObjectId(),
          save: jest.fn().mockResolvedValue(undefined),
        };
        createdBookingItems.push(instance);
        return instance;
      });

    const packageModel = {
      findOne: jest.fn().mockReturnValue(
        queryResult({
          _id: packageId,
          providerId: photoProviderId,
          name: 'Dáng Ngọc Cố Đô',
          price: 300000,
          durationHours: 5,
          status: 'ACTIVE',
          moderationStatus: 'APPROVED',
        }),
      ),
    };
    const bookingScheduleModel = { insertMany: jest.fn().mockResolvedValue([]) };
    const inventoryReservationModel = {
      create: jest.fn().mockResolvedValue([]),
    };
    const comboPromotionModel = {
      findById: jest.fn().mockReturnValue(queryResult(comboPromotionDoc)),
      updateOne: jest.fn().mockReturnValue({
        session: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      }),
    };

    const service = new PhotographyHoldService(
      BookingModelMock,
      BookingItemModelMock,
      bookingScheduleModel as any,
      {} as any,
      packageModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      inventoryReservationModel as any,
      {} as any,
      {} as any,
      new VoucherPricingService(),
      {} as any,
      undefined,
      undefined,
      comboPromotionModel as any,
    );

    jest
      .spyOn(service as any, 'assertProviderServiceRadius')
      .mockResolvedValue(undefined);
    jest.spyOn(service as any, 'acquireLocks').mockResolvedValue(undefined);
    jest
      .spyOn(service as any, 'assertCapacityAndAssignStaff')
      .mockResolvedValue(new Map());
    jest.spyOn(service as any, 'calculateQuote').mockReturnValue({
      totalAmount: 300000,
      overtimeAmount: 0,
      overtimeMinutesByClientId: {},
      breakdown: [],
    });
    jest.spyOn(service as any, 'reserveComboAoDaiItem').mockResolvedValue({
      product: {
        _id: productId,
        providerId: shopProviderId,
        name: 'Mây Trắng Ngàn Năm',
        basePrice: 200000,
        depositAmount: 140000,
      },
      unitPrice: 200000,
      depositAmount: 140000,
      quantity: 1,
      rentalFrom: new Date('2026-12-17T00:00:00.000Z'),
      rentalTo: new Date('2026-12-17T23:59:59.000Z'),
      selectedSize: 'L',
      selectedColor: 'RED',
      pickupReturnLocationSnapshot: {},
      inventoryItemIds: [inventoryId],
    });
    jest
      .spyOn(service as any, 'determineShopContractStatus')
      .mockResolvedValue('LEGACY');
    jest
      .spyOn(service as any, 'findOrCreatePriceVersion')
      .mockResolvedValue({ _id: new Types.ObjectId() });
    jest
      .spyOn(service as any, 'findOrCreateProductPriceVersion')
      .mockResolvedValue({ _id: new Types.ObjectId() });
    jest.spyOn(service as any, 'toLocationSnapshot').mockReturnValue(null);
    jest
      .spyOn(service as any, 'toComboHoldResponse')
      .mockImplementation(async (booking: any) => booking);

    return {
      service,
      customerId,
      packageId,
      productId,
      createdBookings,
      createdBookingItems,
      comboPromotionModel,
    };
  }

  const runComboTransaction = (
    fixture: ReturnType<typeof setupComboService>,
    comboPromotionId?: string,
  ) =>
    (fixture.service as any).createComboHoldInTransaction(
      fixture.customerId,
      {
        packageId: fixture.packageId.toString(),
        comboPromotionId,
        sessions: [],
        aodaiItems: [
          {
            productId: fixture.productId.toString(),
            selectedSize: 'L',
            selectedColor: 'RED',
            rentalFrom: '2026-12-17',
            rentalTo: '2026-12-17',
            quantity: 1,
          },
        ],
      },
      `idem-${comboPromotionId ?? 'fallback'}`,
      [
        {
          clientId: 'session-1',
          startsAt: new Date('2026-12-17T01:00:00.000Z'),
          endsAt: new Date('2026-12-17T06:00:00.000Z'),
          providerLocalDate: '2026-12-17',
          durationMinutes: 300,
          locationAddress: 'Huế',
        },
      ],
      {} as any,
    );

  it('applies ComboPromotion.discountPercent (15%) instead of hardcoded 10%', async () => {
    const comboId = new Types.ObjectId();
    const fixture = setupComboService({
      _id: comboId,
      status: ComboPromotionStatus.Active,
      discountPercent: 15,
      validFrom: new Date(Date.now() - 86_400_000),
      validTo: new Date(Date.now() + 86_400_000),
      maxUsage: 10,
      usedCount: 0,
    });

    await runComboTransaction(fixture, comboId.toString());

    expect(fixture.createdBookings).toHaveLength(1);
    const savedBooking = fixture.createdBookings[0];
    expect(savedBooking.pricingSummary.subTotal).toBe(500000);
    expect(savedBooking.pricingSummary.depositTotal).toBe(140000);
    expect(savedBooking.pricingSummary.comboDiscountTotal).toBe(75000);
    expect(savedBooking.pricingSummary.amountDueNow).toBe(565000);
    expect(savedBooking.pricingSummary.grandTotal).toBe(565000);

    expect(fixture.createdBookingItems).toHaveLength(2);
    expect(fixture.createdBookingItems[0].comboDiscountPercent).toBe(15);
    expect(fixture.createdBookingItems[0].comboDiscountAmount).toBe(45000);
    expect(fixture.createdBookingItems[1].comboDiscountPercent).toBe(15);
    expect(fixture.createdBookingItems[1].comboDiscountAmount).toBe(30000);
    expect(fixture.comboPromotionModel.updateOne).toHaveBeenCalledWith(
      { _id: comboId },
      { $inc: { usedCount: 1 } },
    );
  });

  it('rejects inactive or expired ComboPromotion', async () => {
    const comboId = new Types.ObjectId();
    const fixture = setupComboService({
      _id: comboId,
      status: ComboPromotionStatus.Inactive,
      discountPercent: 15,
      validFrom: new Date(Date.now() - 86_400_000),
      validTo: new Date(Date.now() + 86_400_000),
      maxUsage: 10,
      usedCount: 0,
    });

    await expect(runComboTransaction(fixture, comboId.toString())).rejects.toThrow(
      BadRequestException,
    );
  });

  it('falls back to 10% discount when comboPromotionId is omitted', async () => {
    const fixture = setupComboService(null);

    await runComboTransaction(fixture, undefined);

    const savedBooking = fixture.createdBookings[0];
    expect(savedBooking.pricingSummary.comboDiscountTotal).toBe(50000);
    expect(savedBooking.pricingSummary.amountDueNow).toBe(590000);
    expect(fixture.createdBookingItems[0].comboDiscountPercent).toBe(10);
    expect(fixture.createdBookingItems[1].comboDiscountPercent).toBe(10);
  });
});
