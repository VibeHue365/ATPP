import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Types } from 'mongoose';
import {
  BookingStatus,
  BookingType,
  PaymentStatus as BookingPaymentStatus,
} from '../../bookings/schemas/booking.schema';
import { hashContract } from '../../contracts/canonical-contract';
import { CreatePaymentLinkDto } from '../dto/create-payment-link.dto';
import {
  CheckoutAllocationStatus,
  CheckoutSessionStatus,
} from '../schemas/checkout-session.schema';
import { PaymentPurpose, PaymentStatus } from '../schemas/payment.schema';
import { contractIntentKey } from './contract-payment-binding';
import { PaymentsService } from './payments.service';

describe('CheckoutSession & Multi-Booking Payment Allocations', () => {
  const customerId = new Types.ObjectId();

  function makeV2Binding(bookingId: Types.ObjectId, amount: number, purpose: PaymentPurpose) {
    return {
      bindingVersion: 1 as const,
      flowVersion: 2 as const,
      bookingId,
      amount,
      currency: 'VND' as const,
      purpose,
      bookingFingerprint: hashContract({ b: bookingId.toString(), amount, purpose }),
      boundAt: new Date(),
      versions: [
        {
          contractId: new Types.ObjectId(),
          contractVersionId: new Types.ObjectId(),
          providerId: new Types.ObjectId(),
          contentHash: hashContract({ content: bookingId.toString() }),
          bookingFingerprint: hashContract({ b: bookingId.toString(), amount, purpose }),
        },
      ],
    };
  }

  function createHarness(bookingsList: any[], opts?: { failFinalizerForBookingId?: string }) {
    const paymentsStore = new Map<string, any>();
    const sessionsStore = new Map<string, any>();

    const paymentsModel: any = {
      findOne: jest.fn().mockImplementation(async (filter: any) => {
        for (const p of paymentsStore.values()) {
          if (filter?.paymentCode && p.paymentCode !== filter.paymentCode) continue;
          if (filter?.bookingId && p.bookingId?.toString() !== filter.bookingId.toString()) continue;
          if (
            filter?.contractIntentKey &&
            p.contractIntentKey !== filter.contractIntentKey
          )
            continue;
          if (filter?.status && p.status !== filter.status) continue;
          if (filter?._id?.$ne && p._id?.toString() === filter._id.$ne.toString()) continue;
          return p;
        }
        return null;
      }),
      findById: jest.fn().mockImplementation((id: any) => {
        let found: any = null;
        for (const p of paymentsStore.values()) {
          if (p._id.toString() === id.toString()) {
            found = p;
            break;
          }
        }
        return Object.assign(Promise.resolve(found), {
          session: jest.fn().mockResolvedValue(found),
        });
      }),
      find: jest.fn().mockImplementation((filter: any) => {
        const matched = Array.from(paymentsStore.values()).filter((p) => {
          if (filter?.bookingId && p.bookingId?.toString() !== filter.bookingId.toString())
            return false;
          if (filter?.status && p.status !== filter.status) return false;
          return true;
        });
        return {
          select: jest.fn().mockReturnValue({
            lean: jest.fn().mockReturnValue({
              exec: jest.fn().mockResolvedValue(matched),
            }),
          }),
        };
      }),
      findOneAndUpdate: jest.fn().mockImplementation(async (filter: any, update: any) => {
        for (const p of paymentsStore.values()) {
          if (filter?._id && p._id.toString() !== filter._id.toString()) continue;
          if (filter?.status && p.status !== filter.status) continue;
          if (update?.$set) Object.assign(p, update.$set);
          return p;
        }
        return null;
      }),
      updateOne: jest.fn().mockImplementation(async (filter: any, update: any) => {
        for (const p of paymentsStore.values()) {
          if (filter?._id && p._id.toString() !== filter._id.toString()) continue;
          if (filter?.status && p.status !== filter.status) continue;
          if (update?.$set) Object.assign(p, update.$set);
          return { modifiedCount: 1 };
        }
        return { modifiedCount: 0 };
      }),
      updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
    };

    const paymentsRepository: any = {
      model: paymentsModel,
      createPayment: jest.fn().mockImplementation(async (data: any) => {
        const doc: any = {
          _id: new Types.ObjectId(),
          ...data,
          save: jest.fn(),
        };
        paymentsStore.set(doc.paymentCode, doc);
        return doc;
      }),
      findPaymentByCode: jest.fn().mockImplementation(async (code: string) => {
        return paymentsStore.get(code) || null;
      }),
      findPaymentWithBooking: jest.fn().mockImplementation(async (code: string) => {
        const p = paymentsStore.get(code);
        if (!p) return null;
        const b = bookingsList.find((x) => x._id.toString() === p.bookingId.toString());
        return { ...p, bookingId: b };
      }),
      confirmPayment: jest.fn().mockImplementation(async (code: string) => {
        const p = paymentsStore.get(code);
        if (!p || p.status !== PaymentStatus.Pending) return p?.status === PaymentStatus.Success ? p : null;
        p.status = PaymentStatus.Success;
        p.paidAt = new Date();
        return p;
      }),
      updatePendingStatus: jest.fn().mockImplementation(async (code: string, status: PaymentStatus) => {
        const p = paymentsStore.get(code);
        if (!p || p.status !== PaymentStatus.Pending) return null;
        p.status = status;
        return p;
      }),
    };

    const sessionMock = {
      withTransaction: jest.fn(async (cb: () => Promise<void>) => cb()),
      endSession: jest.fn(),
    };

    const bookingModel: any = {
      find: jest.fn().mockImplementation((filter: any) => {
        const ids = (filter?._id?.$in || []).map((id: any) => id.toString());
        const matched = bookingsList.filter((b) => ids.includes(b._id.toString()));
        return Object.assign(Promise.resolve(matched), {
          lean: jest.fn().mockResolvedValue(matched),
        });
      }),
      findById: jest.fn().mockImplementation((id: any) => {
        const found = bookingsList.find((b) => b._id.toString() === id.toString()) || null;
        if (!found) {
          return Object.assign(Promise.resolve(null), {
            lean: async () => null,
            session: () => ({ lean: async () => null }),
          });
        }
        return Object.assign(Promise.resolve(found), {
          lean: async () => found,
          session: () => ({ lean: async () => found }),
        });
      }),
      findOneAndUpdate: jest.fn().mockImplementation(async (filter: any, update: any) => {
        const b = bookingsList.find((x) => x._id.toString() === filter._id.toString());
        if (!b) return null;
        if (update?.$set?.['paymentSummary.totalPaid'] !== undefined) {
          b.paymentSummary = {
            ...b.paymentSummary,
            totalPaid: update.$set['paymentSummary.totalPaid'],
          };
        }
        return b;
      }),
      updateOne: jest.fn().mockImplementation(async (filter: any, update: any) => {
        const b = bookingsList.find((x) => x._id.toString() === filter._id.toString());
        if (!b) return { modifiedCount: 0 };
        if (update?.$set) {
          for (const [k, v] of Object.entries(update.$set)) {
            if (k === 'paymentSummary.paymentStatus') {
              b.paymentSummary = { ...b.paymentSummary, paymentStatus: v };
            } else {
              (b as any)[k] = v;
            }
          }
        }
        return { modifiedCount: 1 };
      }),
      db: {
        startSession: jest.fn().mockResolvedValue(sessionMock),
        model: jest.fn().mockImplementation((name: string) => {
          if (name === 'Payment') return paymentsModel;
          if (name === 'BookingItem') {
            return { find: jest.fn().mockResolvedValue([]) };
          }
          if (name === 'InventoryReservation') {
            return {
              countDocuments: jest.fn().mockResolvedValue(0),
              updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
            };
          }
          if (name === 'InventorySlotLease') {
            return { find: jest.fn().mockResolvedValue([]) };
          }
          if (name === 'BookingSchedule') {
            return { updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }) };
          }
          if (name === 'Provider') {
            return {
              find: jest.fn().mockReturnValue({
                select: jest.fn().mockReturnValue({
                  lean: jest.fn().mockResolvedValue([]),
                }),
              }),
            };
          }
          return { updateMany: jest.fn(), find: jest.fn().mockResolvedValue([]) };
        }),
        collection: jest.fn().mockReturnValue({
          updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
        }),
      },
    };

    const checkoutSessionModel: any = {
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          limit: jest.fn().mockReturnValue({
            exec: jest.fn().mockResolvedValue([]),
          }),
        }),
      }),
      findById: jest.fn().mockImplementation((id: any) => {
        const found = sessionsStore.get(id.toString()) || null;
        if (!found) {
          return Object.assign(Promise.resolve(null), { lean: async () => null });
        }
        return Object.assign(Promise.resolve(found), { lean: async () => found });
      }),
      create: jest.fn().mockImplementation(async (data: any) => {
        const doc: any = {
          _id: new Types.ObjectId(),
          ...data,
          save: jest.fn().mockResolvedValue(true),
        };
        sessionsStore.set(doc._id.toString(), doc);
        return doc;
      }),
    };

    const bindingCache = new Map<string, any>();
    const contractCheckoutGuard: any = {
      evaluate: jest.fn().mockImplementation(async (bookingIdStr: string, amount: number, purpose: PaymentPurpose) => {
        const b = bookingsList.find((x) => x._id.toString() === bookingIdStr);
        if (b?.rejectGuard) {
          throw new ConflictException('CONTRACT_NOT_ACCEPTED');
        }
        const cacheKey = `${bookingIdStr}:${amount}:${purpose}`;
        let binding = bindingCache.get(cacheKey);
        if (!binding) {
          binding = makeV2Binding(new Types.ObjectId(bookingIdStr), amount, purpose);
          bindingCache.set(cacheKey, binding);
        }
        return { binding };
      }),
      assertCurrent: jest.fn().mockResolvedValue(true),
    };

    const v2Finalizer: any = {
      processPayment: jest.fn().mockImplementation(async (paymentId: any) => {
        const payment = await paymentsModel.findById(paymentId);
        if (!payment) return;
        if (
          opts?.failFinalizerForBookingId &&
          payment.bookingId.toString() === opts.failFinalizerForBookingId
        ) {
          await bookingModel.updateOne(
            { _id: payment.bookingId },
            {
              $set: {
                paymentReviewRequired: true,
                paymentReviewReason: 'SIMULATED_HOLD_EXPIRED',
              },
            },
          );
          payment.needsManualReview = true;
          return;
        }
        await bookingModel.updateOne(
          { _id: payment.bookingId },
          {
            $set: {
              status: BookingStatus.Confirmed,
              'paymentSummary.paymentStatus': BookingPaymentStatus.Paid,
            },
          },
        );
      }),
    };

    const service = new PaymentsService(
      paymentsRepository,
      bookingModel,
      { createOrUpdateEscrow: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { createNotification: jest.fn().mockResolvedValue(undefined) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {
        confirmForBooking: jest.fn().mockResolvedValue({
          confirmedCount: 1,
          paymentReviewRequired: false,
        }),
      } as any,
      {} as any,
      { releaseVoucher: jest.fn().mockResolvedValue(undefined) } as any,
      true,
      contractCheckoutGuard,
      { claimFinalization: jest.fn().mockResolvedValue(true) } as any,
      {
        recordAcknowledged: jest.fn().mockResolvedValue(undefined),
        requireReview: jest.fn().mockResolvedValue(undefined),
      } as any,
      v2Finalizer,
      undefined,
      checkoutSessionModel,
    );

    jest.spyOn(service, 'finalizeAfterPayment').mockImplementation(async (payment: any) => {
      const b = bookingsList.find((x) => x._id.toString() === payment.bookingId.toString());
      if (b) {
        b.status =
          payment.purpose === PaymentPurpose.DepositPayment
            ? BookingStatus.DepositPaid
            : BookingStatus.Confirmed;
      }
    });

    return {
      service,
      paymentsStore,
      sessionsStore,
      contractCheckoutGuard,
      v2Finalizer,
    };
  }

  it('rejects duplicate allocations and invalid DTO shapes with 400 validation errors', async () => {
    const dto = plainToInstance(CreatePaymentLinkDto, {
      allocations: [
        { bookingId: 'not-a-mongo-id', purpose: PaymentPurpose.FullPayment },
      ],
    });
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(errors.length).toBeGreaterThan(0);

    const { service } = createHarness([]);
    const dupId = new Types.ObjectId().toString();
    await expect(
      service.createPaymentLink(dupId, PaymentPurpose.FullPayment, customerId.toString(), [dupId], [
        { bookingId: dupId, purpose: PaymentPurpose.FullPayment },
        { bookingId: dupId, purpose: PaymentPurpose.DepositPayment },
      ]),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects mixed-customer, mixed-currency, or missing booking IDs before creating payment', async () => {
    const b1 = {
      _id: new Types.ObjectId(),
      bookingCode: 'BK_A',
      customerId,
      bookingType: BookingType.AoDaiRental,
      status: BookingStatus.PendingPayment,
      contractFlowVersion: 2,
      pricingSummary: { grandTotal: 500000, depositTotal: 100000, currency: 'VND' },
    };
    const bOtherUser = {
      _id: new Types.ObjectId(),
      bookingCode: 'BK_B',
      customerId: new Types.ObjectId(),
      bookingType: BookingType.AoDaiRental,
      status: BookingStatus.PendingPayment,
      contractFlowVersion: null,
      pricingSummary: { grandTotal: 200000, depositTotal: 0, currency: 'VND' },
    };
    const bUsd = {
      _id: new Types.ObjectId(),
      bookingCode: 'BK_C',
      customerId,
      bookingType: BookingType.AoDaiRental,
      status: BookingStatus.PendingPayment,
      contractFlowVersion: null,
      pricingSummary: { grandTotal: 100, depositTotal: 0, currency: 'USD' },
    };

    const { service } = createHarness([b1, bOtherUser, bUsd]);
    await expect(
      service.createPaymentLink(b1._id.toString(), PaymentPurpose.FullPayment, customerId.toString(), [
        b1._id.toString(),
        new Types.ObjectId().toString(),
      ]),
    ).rejects.toThrow(NotFoundException);

    await expect(
      service.createPaymentLink(b1._id.toString(), PaymentPurpose.FullPayment, customerId.toString(), [
        b1._id.toString(),
        bOtherUser._id.toString(),
      ]),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.createPaymentLink(b1._id.toString(), PaymentPurpose.FullPayment, customerId.toString(), [
        b1._id.toString(),
        bUsd._id.toString(),
      ]),
    ).rejects.toThrow(BadRequestException);
  });

  it('handles mixed Legacy + V2 multi-shop checkout in one PayOS CheckoutSession with distinct per-booking purposes & idempotent webhook', async () => {
    const v2RentalBooking = {
      _id: new Types.ObjectId(),
      bookingCode: 'BK_V2_RENT',
      customerId,
      bookingType: BookingType.AoDaiRental,
      status: BookingStatus.PendingPayment,
      holdExpiresAt: new Date(Date.now() + 600_000),
      contractFlowVersion: 2,
      pricingSummary: {
        grandTotal: 450000,
        depositTotal: 150000,
        amountDueNow: 450000,
        currency: 'VND',
      },
      paymentSummary: { totalPaid: 0 },
    };
    const legacyPhotoBooking = {
      _id: new Types.ObjectId(),
      bookingCode: 'BK_LEGACY_PHOTO',
      customerId,
      bookingType: BookingType.Photography,
      status: BookingStatus.PendingPayment,
      contractFlowVersion: null,
      pricingSummary: {
        grandTotal: 1000000,
        depositTotal: 300000,
        amountDueNow: 300000,
        currency: 'VND',
      },
      paymentSummary: { totalPaid: 0 },
    };

    const { service, sessionsStore, paymentsStore, v2Finalizer } = createHarness([
      v2RentalBooking,
      legacyPhotoBooking,
    ]);

    const anchorPayment = await service.createPaymentLink(
      v2RentalBooking._id.toString(),
      PaymentPurpose.FullPayment,
      customerId.toString(),
      [v2RentalBooking._id.toString(), legacyPhotoBooking._id.toString()],
      [
        {
          bookingId: v2RentalBooking._id.toString(),
          purpose: PaymentPurpose.FullPayment,
        },
        {
          bookingId: legacyPhotoBooking._id.toString(),
          purpose: PaymentPurpose.DepositPayment,
        },
      ],
    );

    expect(anchorPayment.amount).toBe(750000);
    expect(anchorPayment.checkoutSessionId).toBeDefined();
    expect(anchorPayment.isCheckoutAnchor).toBe(true);
    await expect(
      service.isCheckoutSessionV2(anchorPayment.checkoutSessionId),
    ).resolves.toEqual({ isV2: true, currency: 'VND' });

    const sessionDoc = sessionsStore.get(anchorPayment.checkoutSessionId!.toString());
    expect(sessionDoc.totalAmount).toBe(750000);
    expect(sessionDoc.allocations).toHaveLength(2);
    expect(sessionDoc.allocations[0].amount).toBe(450000);
    expect(sessionDoc.allocations[0].purpose).toBe(PaymentPurpose.FullPayment);
    expect(sessionDoc.allocations[0].contractIntentKey).toBe(
      contractIntentKey(sessionDoc.allocations[0].contractBinding),
    );
    expect(sessionDoc.allocations[1].amount).toBe(300000);
    expect(sessionDoc.allocations[1].purpose).toBe(PaymentPurpose.DepositPayment);

    // Webhook confirmation
    await service.confirmPayment(anchorPayment.paymentCode, {
      source: 'WEBHOOK',
      orderCode: anchorPayment.payos!.orderCode,
    });

    expect(sessionDoc.status).toBe(CheckoutSessionStatus.Finalized);
    expect(sessionDoc.allocations[0].status).toBe(CheckoutAllocationStatus.Finalized);
    expect(sessionDoc.allocations[1].status).toBe(CheckoutAllocationStatus.Finalized);
    const childPayments = Array.from(paymentsStore.values()).filter(
      (payment: any) => payment.paymentCode.startsWith('SUB_'),
    );
    expect(childPayments).toHaveLength(2);
    expect(childPayments.every(
      (payment: any) => payment.payosAnchorPaymentId?.toString() === anchorPayment._id.toString(),
    )).toBe(true);
    expect(childPayments.every((payment: any) => payment.payos == null)).toBe(true);
    expect(v2RentalBooking.status).toBe(BookingStatus.Confirmed);
    expect(legacyPhotoBooking.status).toBe(BookingStatus.DepositPaid);
    expect(v2Finalizer.processPayment).toHaveBeenCalledTimes(1);

    // Duplicate webhook MUST be idempotent and NOT double-finalize
    await service.confirmPayment(anchorPayment.paymentCode, {
      source: 'WEBHOOK',
      orderCode: anchorPayment.payos!.orderCode,
    });
    expect(v2Finalizer.processPayment).toHaveBeenCalledTimes(1);

    const statusRes = await service.getPaymentStatus(
      anchorPayment.paymentCode,
      customerId.toString(),
    );
    expect(statusRes.confirmed).toBe(true);
    expect(statusRes.allocations).toHaveLength(2);
  });

  it('isolates single allocation failure to REVIEW_REQUIRED without failing sibling booking or misallocating funds', async () => {
    const v2A = {
      _id: new Types.ObjectId(),
      bookingCode: 'BK_V2_A',
      customerId,
      bookingType: BookingType.AoDaiRental,
      status: BookingStatus.PendingPayment,
      holdExpiresAt: new Date(Date.now() + 600_000),
      contractFlowVersion: 2,
      pricingSummary: { grandTotal: 400000, depositTotal: 100000, currency: 'VND' },
      paymentSummary: { totalPaid: 0 },
    };
    const v2B = {
      _id: new Types.ObjectId(),
      bookingCode: 'BK_V2_B',
      customerId,
      bookingType: BookingType.AoDaiRental,
      status: BookingStatus.PendingPayment,
      holdExpiresAt: new Date(Date.now() + 600_000),
      contractFlowVersion: 2,
      pricingSummary: { grandTotal: 550000, depositTotal: 150000, currency: 'VND' },
      paymentSummary: { totalPaid: 0 },
    };

    const { service, sessionsStore } = createHarness([v2A, v2B], {
      failFinalizerForBookingId: v2B._id.toString(),
    });

    const anchorPayment = await service.createPaymentLink(
      v2A._id.toString(),
      PaymentPurpose.FullPayment,
      customerId.toString(),
      [v2A._id.toString(), v2B._id.toString()],
    );

    const confirmed = await service.confirmPayment(anchorPayment.paymentCode, {
      source: 'WEBHOOK',
      orderCode: anchorPayment.payos!.orderCode,
    });

    const sessionDoc = sessionsStore.get(anchorPayment.checkoutSessionId!.toString());
    expect(sessionDoc.status).toBe(CheckoutSessionStatus.PartialReview);
    expect(sessionDoc.allocations[0].status).toBe(CheckoutAllocationStatus.Finalized);
    expect(sessionDoc.allocations[1].status).toBe(CheckoutAllocationStatus.ReviewRequired);
    expect(v2A.status).toBe(BookingStatus.Confirmed);
    expect(v2B.status).toBe(BookingStatus.PendingPayment);
    expect((v2B as any).paymentReviewRequired).toBe(true);
    expect(confirmed.needsManualReview).toBe(true);

    const statusRes = await service.getPaymentStatus(
      anchorPayment.paymentCode,
      customerId.toString(),
    );
    expect(statusRes.confirmed).toBe(false);
    expect(statusRes.needsManualReview).toBe(true);
    expect(statusRes.allocations?.[0].confirmed).toBe(true);
    expect(statusRes.allocations?.[1].needsManualReview).toBe(true);
  });

  it('aborts multi-booking V2 CheckoutSession creation if any V2 booking contract is not accepted', async () => {
    const v2Ready = {
      _id: new Types.ObjectId(),
      bookingCode: 'BK_READY',
      customerId,
      bookingType: BookingType.AoDaiRental,
      status: BookingStatus.PendingPayment,
      contractFlowVersion: 2,
      pricingSummary: { grandTotal: 300000, depositTotal: 100000, currency: 'VND' },
    };
    const v2Unready = {
      _id: new Types.ObjectId(),
      bookingCode: 'BK_UNREADY',
      customerId,
      bookingType: BookingType.AoDaiRental,
      status: BookingStatus.PendingPayment,
      contractFlowVersion: 2,
      rejectGuard: true,
      pricingSummary: { grandTotal: 300000, depositTotal: 100000, currency: 'VND' },
    };

    const { service, sessionsStore } = createHarness([v2Ready, v2Unready]);
    await expect(
      service.createPaymentLink(v2Ready._id.toString(), PaymentPurpose.FullPayment, customerId.toString(), [
        v2Ready._id.toString(),
        v2Unready._id.toString(),
      ]),
    ).rejects.toThrow(ConflictException);
    expect(sessionsStore.size).toBe(0);
  });
});
