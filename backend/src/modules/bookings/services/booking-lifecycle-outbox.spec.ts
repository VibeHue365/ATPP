import { Types } from 'mongoose';
import {
  PaymentOutboxEventType,
  PaymentOutboxStatus,
} from '../../payments/schemas/payment-outbox.schema';
import { PaymentOutboxService } from '../../payments/services/payment-outbox.service';
import { BookingStatus } from '../schemas/booking.schema';
import { BookingItemType } from '../schemas/booking-item.schema';
import { BookingStatusService } from './booking-status.service';
import { BookingsService } from './bookings.service';

describe('Unified Booking Lifecycle, Contract Termination & PaymentOutbox', () => {
  it('BookingsService.completeBooking and cancelBooking delegate to transactional BookingStatusService when injected', async () => {
    const bookingStatusService = {
      completeBooking: jest.fn().mockResolvedValue({ status: BookingStatus.Completed }),
      cancelBooking: jest.fn().mockResolvedValue({ success: true }),
    };

    const bookingsService = new BookingsService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      bookingStatusService as any,
    );

    const bId = new Types.ObjectId().toString();
    const uId = new Types.ObjectId().toString();
    await bookingsService.completeBooking(bId, uId, ['CUSTOMER']);
    expect(bookingStatusService.completeBooking).toHaveBeenCalledWith(bId, uId, ['CUSTOMER']);

    await bookingsService.cancelBooking(bId, uId, ['CUSTOMER'], 'Đổi kế hoạch');
    expect(bookingStatusService.cancelBooking).toHaveBeenCalledWith(
      bId,
      uId,
      ['CUSTOMER'],
      'Đổi kế hoạch',
      undefined,
      undefined,
    );
  });

  it('BookingStatusService.cancelBooking persists CANCELLED, terminates V2 contract, and records outbox before dispatch', async () => {
    const bookingId = new Types.ObjectId();
    const customerId = new Types.ObjectId();
    const providerId = new Types.ObjectId();

    const bookingDoc = {
      _id: bookingId,
      bookingCode: 'BK_CANCEL_OUTBOX',
      customerId,
      providerIds: [providerId],
      status: BookingStatus.Confirmed,
      createdAt: new Date(Date.now() - 48 * 3600 * 1000),
      pricingSummary: { grandTotal: 500000, depositTotal: 200000 },
    };

    const callOrder: string[] = [];
    const outboxStore = new Map<string, any>();

    const outboxModel: any = {
      updateOne: jest.fn().mockImplementation(async (filter: any, update: any) => {
        if (filter?.idempotencyKey && update?.$setOnInsert) {
          callOrder.push(`outbox.enqueue:${filter.idempotencyKey}`);
          if (!outboxStore.has(filter.idempotencyKey)) {
            outboxStore.set(filter.idempotencyKey, {
              _id: new Types.ObjectId(),
              ...update.$setOnInsert,
            });
          }
          return { upsertedCount: 1 };
        }
        for (const entry of outboxStore.values()) {
          if (filter?._id && entry._id.toString() !== filter._id.toString()) continue;
          if (filter?.idempotencyKey && entry.idempotencyKey !== filter.idempotencyKey) continue;
          if (update?.$set) Object.assign(entry, update.$set);
          if (update?.$inc?.attempts) entry.attempts += update.$inc.attempts;
        }
        return { modifiedCount: 1 };
      }),
      findOneAndUpdate: jest.fn().mockImplementation(async (filter: any, update: any) => {
        const entry = outboxStore.get(filter.idempotencyKey);
        if (!entry) return null;
        if (update?.$set) Object.assign(entry, update.$set);
        if (update?.$inc?.attempts) entry.attempts += update.$inc.attempts;
        return entry;
      }),
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          limit: jest.fn().mockReturnValue({
            exec: jest.fn().mockImplementation(async () => Array.from(outboxStore.values())),
          }),
        }),
      }),
    };

    const bankingService = {
      executeAutoTransfer: jest.fn().mockImplementation(async () => {
        callOrder.push('banking.executeAutoTransfer');
        return { success: false, error: 'BANK_TIMEOUT' };
      }),
    };
    const refundWorkflowService = {
      createFromCancellation: jest.fn().mockImplementation(async () => {
        callOrder.push('refundWorkflow.createFromCancellation');
        return { code: 'RF_1' };
      }),
    };

    const paymentOutboxService = new PaymentOutboxService(
      outboxModel,
      bankingService as any,
      refundWorkflowService as any,
    );

    const contractVersionModel = {
      updateMany: jest.fn().mockImplementation(async (_f: any, _u: any) => {
        callOrder.push('contractVersion.terminate');
        return { modifiedCount: 1 };
      }),
    };

    const sessionMock = {
      startTransaction: jest.fn(),
      commitTransaction: jest.fn().mockImplementation(async () => {
        callOrder.push('tx.commit');
      }),
      abortTransaction: jest.fn(),
      endSession: jest.fn(),
    };

    const bookingsRepository: any = {
      startSession: jest.fn().mockResolvedValue(sessionMock),
      findBookingById: jest.fn().mockResolvedValue(bookingDoc),
      findBookingItems: jest.fn().mockResolvedValue([
        {
          _id: new Types.ObjectId(),
          providerId,
          itemType: BookingItemType.Product,
          unitPrice: 500000,
          quantity: 1,
          depositAmount: 200000,
          rentalFrom: new Date(Date.now() + 2 * 3600 * 1000), // < 24h => penalty
        },
      ]),
      findSchedules: jest.fn().mockResolvedValue([
        { scheduledDate: new Date(Date.now() + 2 * 3600 * 1000) },
      ]),
      updateManySchedules: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      model: {
        findOneAndUpdate: jest.fn().mockImplementation(async (_f: any, _u: any) => {
          callOrder.push('booking.casCancel');
          return { ...bookingDoc, status: BookingStatus.Cancelled, revision: 2 };
        }),
      },
    };

    const providerModel: any = {
      find: jest.fn().mockReturnValue({
        session: jest.fn().mockResolvedValue([]),
      }),
      findById: jest.fn().mockReturnValue({
        session: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({
            _id: providerId,
            paymentAccounts: [
              {
                isDefault: true,
                bankName: 'VCB',
                accountNumberMasked: '0123***789',
                accountHolder: 'SHOP HUE',
              },
            ],
          }),
        }),
      }),
      db: {
        modelNames: jest.fn().mockReturnValue(['ContractVersion', 'BookingEscrow']),
        model: jest.fn().mockImplementation((name: string) => {
          if (name === 'ContractVersion') return contractVersionModel;
          if (name === 'BookingEscrow') {
            return {
              findOne: jest.fn().mockReturnValue({
                session: jest.fn().mockResolvedValue(null),
              }),
            };
          }
          return null;
        }),
      },
    };

    const bookingStatusService = new BookingStatusService(
      bookingsRepository,
      { updateMany: jest.fn().mockReturnValue({ session: jest.fn().mockResolvedValue({}) }) } as any,
      providerModel,
      { createNotification: jest.fn().mockResolvedValue(undefined) } as any,
      {
        getRefundableAmount: jest.fn().mockResolvedValue(500000),
        cancelPendingPaymentsForBooking: jest.fn().mockResolvedValue(undefined),
        createRefundIntents: jest.fn().mockResolvedValue([]),
        cancelSettlementsForBooking: jest.fn().mockResolvedValue(undefined),
      } as any,
      { releaseVoucher: jest.fn().mockResolvedValue(undefined) } as any,
      { getCustomerPaidServiceAmount: jest.fn().mockReturnValue(500000) } as any,
      { updateMany: jest.fn().mockReturnValue({ session: jest.fn().mockResolvedValue({}) }) } as any,
      undefined,
      {
        getCancellationPolicy: jest.fn().mockResolvedValue({
          freeCancelBeforeHours: 24,
          urgentBookingBeforeHours: 2,
          gracePeriodNormalMinutes: 30,
          gracePeriodUrgentMinutes: 15,
        }),
      } as any,
      paymentOutboxService,
    );

    const res: any = await bookingStatusService.cancelBooking(
      bookingId.toString(),
      customerId.toString(),
      ['CUSTOMER'],
      'Hủy sát giờ',
    );

    expect(res.success).toBe(true);
    expect(res.booking.status).toBe(BookingStatus.Cancelled);
    expect(contractVersionModel.updateMany).toHaveBeenCalledWith(
      { bookingId, state: { $in: ['ACCEPTED', 'EFFECTIVE'] } },
      expect.objectContaining({
        $set: expect.objectContaining({
          state: 'TERMINATED',
          terminationReason: 'BOOKING_CANCELLED',
        }),
      }),
      expect.anything(),
    );

    // Ensure transaction committed BEFORE external bank transfer dispatch
    const commitIdx = callOrder.indexOf('tx.commit');
    const casCancelIdx = callOrder.indexOf('booking.casCancel');
    const enqueueIdx = callOrder.findIndex((c) => c.startsWith('outbox.enqueue:'));
    expect(casCancelIdx).toBeLessThan(commitIdx);
    expect(enqueueIdx).toBeGreaterThan(-1);
    expect(enqueueIdx).toBeLessThan(commitIdx);

    // Wait a microtask for async dispatchNow
    await new Promise((r) => setTimeout(r, 20));
    const penaltyOutbox = outboxStore.get(`cancel_penalty:${bookingId}:${providerId}`);
    expect(penaltyOutbox).toBeDefined();
    expect(penaltyOutbox.eventType).toBe(PaymentOutboxEventType.CancelPenaltyTransfer);
    // Transient bank failure marks outbox FAILED for retry, NOT rolling back cancellation
    expect(penaltyOutbox.status).toBe(PaymentOutboxStatus.Failed);
  });
});
