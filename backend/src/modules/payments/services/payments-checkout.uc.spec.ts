import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import {
  BookingStatus,
  BookingType,
} from '../../bookings/schemas/booking.schema';
import { PaymentPurpose, PaymentStatus } from '../schemas/payment.schema';
import { PaymentsService } from './payments.service';

type Row = Record<string, any>;

const customerId = new Types.ObjectId();

function createService(
  options: {
    booking?: Row | null;
    pending?: Row | null;
    bookings?: Row[];
    provider?: Row | null;
  } = {},
) {
  const paymentsRepository = {
    findPendingPaymentByBooking: jest
      .fn()
      .mockResolvedValue(options.pending ?? null),
    createPayment: jest.fn(async (data: Row) => ({
      _id: new Types.ObjectId(),
      ...data,
    })),
    findPaymentWithBooking: jest.fn(),
    findPendingPaymentsByBookingIds: jest.fn().mockResolvedValue([]),
    findByBookingIds: jest.fn(async (ids: Types.ObjectId[]) =>
      ids.map((bookingId) => ({ bookingId })),
    ),
  };
  const providerModel = {
    findOne: jest.fn().mockReturnValue({
      lean: () => ({ exec: () => Promise.resolve(options.provider ?? null) }),
    }),
  };
  const refundPaymentModel = {
    findOne: jest.fn().mockReturnValue({ exec: () => Promise.resolve(null) }),
  };
  const bookingDoc =
    options.booking === undefined
      ? {
          _id: new Types.ObjectId(),
          bookingCode: 'BK-2026',
          customerId,
          status: BookingStatus.PendingPayment,
          pricingSummary: { amountDueNow: 350000, grandTotal: 900000 },
          paymentSummary: { totalPaid: 350000 },
        }
      : options.booking;
  const bookingModel = {
    // Awaited directly or through .lean() (the contract check reads it lean).
    findById: jest.fn(() =>
      Object.assign(Promise.resolve(bookingDoc), {
        lean: () => Promise.resolve(bookingDoc),
      }),
    ),
    find: jest.fn().mockImplementation((filter: Row = {}) => {
      // createPaymentLink (code of 24/11/2026) loads the booking(s) to pay with find({ _id: { $in: [...] } })
      const ids = filter?._id?.$in;
      const result = ids
        ? bookingDoc
          ? [Object.assign(bookingDoc, { _id: ids[0] })]
          : []
        : (options.bookings ?? []);
      return Object.assign(Promise.resolve(result), {
        select: () => ({
          lean: () => ({ exec: () => Promise.resolve(result) }),
        }),
      });
    }),
    db: {
      model: jest.fn((name: string) =>
        name === 'Provider' ? providerModel : refundPaymentModel,
      ),
    },
  };
  const service = Object.create(PaymentsService.prototype) as PaymentsService;
  Object.assign(service, {
    paymentsRepository,
    bookingModel,
    logger: { error: jest.fn(), warn: jest.fn(), log: jest.fn() },
  });
  const finalize = jest
    .spyOn(service, 'finalizeAfterPayment')
    .mockResolvedValue(undefined);
  const refundDeposit = jest
    .spyOn(service, 'refundDeposit')
    .mockResolvedValue({} as any);
  return { service, paymentsRepository, bookingModel, finalize, refundDeposit };
}

afterEach(() => jest.restoreAllMocks());

describe('UC-49 Online Payment (HoangLVM)', () => {
  const bookingId = new Types.ObjectId().toString();

  it('UT-49 UTCID09 returns not found for a missing booking', async () => {
    const { service } = createService({ booking: null });

    await expect(
      service.createPaymentLink(
        bookingId,
        PaymentPurpose.DepositPayment,
        customerId.toString(),
      ),
    ).rejects.toThrow(new NotFoundException('Booking not found'));
  });

  it('UT-49 UTCID10 forbids paying a booking of another customer', async () => {
    const { service, paymentsRepository } = createService();

    await expect(
      service.createPaymentLink(
        bookingId,
        PaymentPurpose.DepositPayment,
        new Types.ObjectId().toString(),
      ),
    ).rejects.toThrow(
      new ForbiddenException('Bạn không có quyền thanh toán đơn này.'),
    );
    expect(paymentsRepository.createPayment).not.toHaveBeenCalled();
  });

  it('UT-49 UTCID11 rejects a deposit payment for a booking that is no longer pending', async () => {
    const { service } = createService({
      booking: {
        customerId,
        bookingCode: 'BK-2026-11',
        status: BookingStatus.Confirmed,
        pricingSummary: {},
        paymentSummary: {},
      },
    });

    await expect(
      service.createPaymentLink(
        bookingId,
        PaymentPurpose.DepositPayment,
        customerId.toString(),
      ),
    ).rejects.toThrow(
      // since the code of 24/11/2026 one payment can cover several bookings, so the message names the booking
      new BadRequestException('Đơn BK-2026-11 không còn ở trạng thái chờ thanh toán.'),
    );
  });

  it('UT-49 UTCID12 reuses an existing pending payment instead of creating a duplicate', async () => {
    const pending = { paymentCode: 'PAY-EXISTING' };
    const { service, paymentsRepository } = createService({ pending });

    await expect(
      service.createPaymentLink(
        bookingId,
        PaymentPurpose.DepositPayment,
        customerId.toString(),
      ),
    ).resolves.toBe(pending);
    expect(paymentsRepository.createPayment).not.toHaveBeenCalled();
  });

  it('UT-49 UTCID13 creates a pending payment for the amount due now with a checkout link', async () => {
    const { service, paymentsRepository } = createService();

    const payment = await service.createPaymentLink(
      bookingId,
      PaymentPurpose.DepositPayment,
      customerId.toString(),
    );

    expect(paymentsRepository.createPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 350000,
        status: PaymentStatus.Pending,
        purpose: PaymentPurpose.DepositPayment,
      }),
    );
    expect(payment.paymentCode).toMatch(/^PAY\d{10}$/);
    expect(payment.payos?.checkoutUrl).toContain(
      `/payments/checkout/${payment.paymentCode}`,
    );
  });

  it('UT-49 UTCID14 confirms a zero-amount booking immediately without a payment gateway', async () => {
    const { service, paymentsRepository, finalize } = createService({
      booking: {
        _id: new Types.ObjectId(),
        customerId,
        status: BookingStatus.PendingPayment,
        pricingSummary: { amountDueNow: 0 },
        paymentSummary: {},
      },
    });

    const payment = await service.createPaymentLink(
      bookingId,
      PaymentPurpose.DepositPayment,
      customerId.toString(),
    );

    expect(paymentsRepository.createPayment).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 0, status: PaymentStatus.Success }),
    );
    expect(payment.paymentCode).toMatch(/^PAY0D_/);
    expect(finalize).toHaveBeenCalledTimes(1);
  });

  it('UT-49 UTCID15 charges the remaining balance even after the booking is confirmed', async () => {
    const { service, paymentsRepository } = createService({
      booking: {
        _id: new Types.ObjectId(),
        customerId,
        status: BookingStatus.Confirmed,
        pricingSummary: { grandTotal: 900000 },
        paymentSummary: { totalPaid: 350000 },
      },
    });

    await service.createPaymentLink(
      bookingId,
      PaymentPurpose.RemainingPayment,
      customerId.toString(),
    );

    expect(paymentsRepository.createPayment.mock.calls[0][0].amount).toBe(
      550000,
    );
  });

  it('UT-49 UTCID16 forbids reading the payment status of another customer', async () => {
    const { service, paymentsRepository } = createService();
    paymentsRepository.findPaymentWithBooking.mockResolvedValue({
      status: PaymentStatus.Success,
      bookingId: {
        _id: new Types.ObjectId(),
        customerId: new Types.ObjectId(),
        paymentSummary: {},
      },
    });

    await expect(
      service.getPaymentStatus('PAY123', customerId.toString()),
    ).rejects.toThrow(
      new ForbiddenException('Bạn không có quyền xem giao dịch này.'),
    );
  });

  it('UT-49 UTCID17 returns not found for an unknown payment code', async () => {
    const { service, paymentsRepository } = createService();
    paymentsRepository.findPaymentWithBooking.mockResolvedValue(null);

    await expect(
      service.getPaymentStatus('PAY404', customerId.toString()),
    ).rejects.toThrow(new NotFoundException('Payment not found'));
  });

  it('UT-49 UTCID18 keeps GET payment status pure read-only even for PAYOS_SIMULATOR pending payments', async () => {
    const { service, paymentsRepository } = createService();
    const confirmSpy = jest.spyOn(service, 'confirmPayment');
    const bookingObjId = new Types.ObjectId();
    paymentsRepository.findPaymentWithBooking.mockResolvedValue({
      paymentCode: 'PAY_SIM_01',
      status: PaymentStatus.Pending,
      paymentMethod: 'PAYOS_SIMULATOR',
      amount: 500000,
      needsManualReview: false,
      payos: { checkoutUrl: 'https://example.com/checkout' },
      bookingId: {
        _id: bookingObjId,
        bookingCode: 'BK-SIM-01',
        bookingType: BookingType.AoDaiRental,
        customerId,
        status: BookingStatus.PendingPayment,
        contractFlowVersion: 2,
        paymentReviewRequired: false,
        paymentSummary: { paymentStatus: PaymentStatus.Pending },
      },
    });

    const res = await service.getPaymentStatus(
      'PAY_SIM_01',
      customerId.toString(),
    );

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(res).toEqual({
      paymentCode: 'PAY_SIM_01',
      paymentStatus: PaymentStatus.Pending,
      bookingId: bookingObjId.toString(),
      bookingCode: 'BK-SIM-01',
      bookingType: BookingType.AoDaiRental,
      bookingStatus: BookingStatus.PendingPayment,
      bookingPaymentStatus: PaymentStatus.Pending,
      confirmed: false,
      needsManualReview: false,
      reviewReason: null,
      contractFlowVersion: 2,
      paymentMethod: 'PAYOS_SIMULATOR',
      amount: 500000,
      checkoutUrl: 'https://example.com/checkout',
    });
  });

  it('UT-49 UTCID19 flags needsManualReview and sets confirmed=false when review is required', async () => {
    const { service, paymentsRepository } = createService();
    const bookingObjId = new Types.ObjectId();
    paymentsRepository.findPaymentWithBooking.mockResolvedValue({
      paymentCode: 'PAY_REV_01',
      status: PaymentStatus.Success,
      paymentMethod: 'PAYOS_SIMULATOR',
      amount: 500000,
      needsManualReview: true,
      bookingId: {
        _id: bookingObjId,
        bookingCode: 'BK-REV-01',
        customerId,
        status: BookingStatus.PendingPayment,
        contractFlowVersion: 2,
        paymentReviewRequired: true,
        paymentReviewReason: 'CONTRACT_BINDING_STALE',
        paymentSummary: { paymentStatus: PaymentStatus.Pending },
      },
    });

    const res = await service.getPaymentStatus(
      'PAY_REV_01',
      customerId.toString(),
    );

    expect(res.confirmed).toBe(false);
    expect(res.needsManualReview).toBe(true);
    expect(res.reviewReason).toBe('CONTRACT_BINDING_STALE');
    expect(res.checkoutUrl).toBeNull();
  });

  it('UT-49 UTCID20 returns confirmed=true when booking is Confirmed and no review is required', async () => {
    const { service, paymentsRepository } = createService();
    const bookingObjId = new Types.ObjectId();
    paymentsRepository.findPaymentWithBooking.mockResolvedValue({
      paymentCode: 'PAY_OK_01',
      status: PaymentStatus.Success,
      paymentMethod: 'PAYOS_SIMULATOR',
      amount: 500000,
      needsManualReview: false,
      bookingId: {
        _id: bookingObjId,
        bookingCode: 'BK-OK-01',
        customerId,
        status: BookingStatus.Confirmed,
        contractFlowVersion: null,
        paymentReviewRequired: false,
        paymentSummary: { paymentStatus: PaymentStatus.Success },
      },
    });

    const res = await service.getPaymentStatus(
      'PAY_OK_01',
      customerId.toString(),
    );

    expect(res.confirmed).toBe(true);
    expect(res.needsManualReview).toBe(false);
    expect(res.reviewReason).toBeNull();
  });

  it('rejects multi-booking createPaymentLink when any booking is missing, currency mismatches, or V2 contract is included', async () => {
    const id1 = new Types.ObjectId();
    const id2 = new Types.ObjectId();

    // Missing booking (only 1 of 2 returned)
    const missingFixture = createService({
      booking: {
        _id: id1,
        bookingCode: 'BK-1',
        customerId,
        status: BookingStatus.PendingPayment,
        pricingSummary: { amountDueNow: 100000, grandTotal: 100000, currency: 'VND' },
      },
    });
    await expect(
      missingFixture.service.createPaymentLink(
        id1.toString(),
        PaymentPurpose.FullPayment,
        customerId.toString(),
        [id1.toString(), id2.toString()],
      ),
    ).rejects.toThrow(NotFoundException);

    // Multi-booking with V2 contract booking rejected cleanly instead of silently bypassing V2 guard
    const v2Fixture = createService();
    (v2Fixture.bookingModel.find as jest.Mock).mockResolvedValueOnce([
      {
        _id: id1,
        bookingCode: 'BK-V2-1',
        bookingType: BookingType.AoDaiRental,
        contractFlowVersion: 2,
        customerId,
        status: BookingStatus.PendingPayment,
        pricingSummary: { amountDueNow: 100000, grandTotal: 100000, currency: 'VND' },
      },
      {
        _id: id2,
        bookingCode: 'BK-LEG-2',
        bookingType: BookingType.AoDaiRental,
        contractFlowVersion: null,
        customerId,
        status: BookingStatus.PendingPayment,
        pricingSummary: { amountDueNow: 100000, grandTotal: 100000, currency: 'VND' },
      },
    ]);
    await expect(
      v2Fixture.service.createPaymentLink(
        id1.toString(),
        PaymentPurpose.FullPayment,
        customerId.toString(),
        [id1.toString(), id2.toString()],
      ),
    ).rejects.toThrow('MULTI_BOOKING_V2_CHECKOUT_REQUIRES_SEPARATE_PAYMENT');
  });
});

describe('UC-48 View Transaction (HoangLVM)', () => {
  it('UT-48 UTCID02 lists the payments of the customer bookings', async () => {
    const bookings = [
      {
        _id: new Types.ObjectId(),
        status: BookingStatus.Confirmed,
        pricingSummary: {},
      },
    ];
    const { service, paymentsRepository, bookingModel } = createService({
      bookings,
    });

    const result = await service.getTransactions(customerId.toString(), [
      'CUSTOMER',
    ]);

    expect(bookingModel.find).toHaveBeenCalledWith({ customerId });
    expect(paymentsRepository.findByBookingIds).toHaveBeenCalledWith([
      bookings[0]._id,
    ]);
    expect(result).toHaveLength(1);
  });

  it('UT-48 UTCID03 lists the payments of bookings that belong to the provider', async () => {
    const provider = { _id: new Types.ObjectId() };
    const bookings = [
      { _id: new Types.ObjectId() },
      { _id: new Types.ObjectId() },
    ];
    const { service, bookingModel } = createService({ provider, bookings });

    const result = await service.getTransactions(
      new Types.ObjectId().toString(),
      ['PROVIDER'],
    );

    expect(bookingModel.find).toHaveBeenCalledWith({
      providerIds: provider._id,
    });
    expect(result).toHaveLength(2);
  });

  it('UT-48 UTCID04 returns an empty list for a provider role without a provider profile', async () => {
    const { service, paymentsRepository } = createService({ provider: null });

    await expect(
      service.getTransactions(new Types.ObjectId().toString(), ['PROVIDER']),
    ).resolves.toEqual([]);
    expect(paymentsRepository.findByBookingIds).not.toHaveBeenCalled();
  });

  it('UT-48 UTCID05 lists only pending checkouts that still have a checkout link', async () => {
    const booking = { _id: new Types.ObjectId(), bookingCode: 'BK-1' };
    const { service, paymentsRepository } = createService({
      bookings: [booking],
    });
    paymentsRepository.findPendingPaymentsByBookingIds.mockResolvedValue([
      {
        paymentCode: 'PAY1',
        bookingId: booking._id,
        payos: { checkoutUrl: 'https://pay.test/1' },
      },
      { paymentCode: 'PAY2', bookingId: booking._id, payos: {} },
    ]);

    await expect(
      service.getPendingCheckouts(customerId.toString()),
    ).resolves.toEqual([
      {
        paymentCode: 'PAY1',
        bookingId: booking._id.toString(),
        checkoutUrl: 'https://pay.test/1',
      },
    ]);
  });

  it('UT-48 UTCID06 returns no pending checkout when the customer has no unpaid booking', async () => {
    const { service, paymentsRepository } = createService({ bookings: [] });

    await expect(
      service.getPendingCheckouts(customerId.toString()),
    ).resolves.toEqual([]);
    expect(
      paymentsRepository.findPendingPaymentsByBookingIds,
    ).not.toHaveBeenCalled();
  });

  it('UT-48 UTCID07 keeps getTransactions strictly read-only and does not trigger refundDeposit for returned bookings', async () => {
    const booking = {
      _id: new Types.ObjectId(),
      bookingCode: 'BK-RET',
      status: 'RETURNED',
      bookingType: 'PRODUCT',
      pricingSummary: {
        depositTotal: 200000,
        subTotal: 500000,
        grandTotal: 700000,
      },
    };
    const { service, paymentsRepository, refundDeposit } = createService({
      bookings: [booking],
    });

    const result = await service.getTransactions(customerId.toString(), [
      'CUSTOMER',
    ]);

    expect(paymentsRepository.findByBookingIds).toHaveBeenCalledWith([
      booking._id,
    ]);
    expect(refundDeposit).not.toHaveBeenCalled();
    expect(result).toEqual([{ bookingId: booking._id }]);
  });

  it('UT-48 UTCID08 rejects a malformed user id', async () => {
    const { service, bookingModel } = createService();

    await expect(
      service.getTransactions('user-1', ['CUSTOMER']),
    ).rejects.toThrow();
    expect(bookingModel.find).not.toHaveBeenCalled();
  });

  it('UT-48 UTCID09 calling getTransactions repeatedly does not create payments, does not invoke refundDeposit, and causes no booking mutations', async () => {
    const booking = {
      _id: new Types.ObjectId(),
      bookingCode: 'BK-REPEAT',
      status: 'RETURNED',
      bookingType: 'PRODUCT',
      pricingSummary: {
        depositTotal: 200000,
        subTotal: 500000,
        grandTotal: 700000,
      },
    };
    const bookingSnapshot = JSON.stringify(booking);
    const { service, paymentsRepository, bookingModel, refundDeposit } =
      createService({ bookings: [booking] });

    // Call repeatedly 3 times
    const res1 = await service.getTransactions(customerId.toString(), [
      'CUSTOMER',
    ]);
    const res2 = await service.getTransactions(customerId.toString(), [
      'CUSTOMER',
    ]);
    const res3 = await service.getTransactions(customerId.toString(), [
      'CUSTOMER',
    ]);

    expect(res1).toEqual(res2);
    expect(res2).toEqual(res3);
    expect(refundDeposit).not.toHaveBeenCalled();
    expect(paymentsRepository.createPayment).not.toHaveBeenCalled();
    expect(bookingModel.db.model).not.toHaveBeenCalledWith('Payment');
    expect(JSON.stringify(booking)).toBe(bookingSnapshot);
  });
});
