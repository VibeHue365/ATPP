import {
  BadRequestException,
  Injectable,
  Inject,
  Optional,
  forwardRef,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  ContractPaymentBinding,
  PaymentDocument,
  PaymentPurpose,
  PaymentStatus,
} from '../schemas/payment.schema';
import {
  CheckoutAllocation,
  CheckoutAllocationStatus,
  CheckoutSession,
  CheckoutSessionDocument,
  CheckoutSessionStatus,
} from '../schemas/checkout-session.schema';
import {
  Booking,
  BookingStatus,
  BookingType,
  PaymentStatus as BookingPaymentStatus,
} from '../../bookings/schemas/booking.schema';
import { BookingItemType } from '../../bookings/schemas/booking-item.schema';
import { BookingEscrow, EscrowStatus } from '../schemas/booking-escrow.schema';
import {
  SettlementTransfer,
  SettlementTransferStatus,
} from '../schemas/settlement-transfer.schema';
import {
  PayOSRefundService,
  PayOSRefundRejectedError,
} from './payos-refund.service';
import { MockBankingService } from './mock-banking.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { RentalDepositRefundCoordinatorService } from '../../bookings/services/rental-deposit-refund-coordinator.service';
import { NotificationType } from '../../notifications/schemas/notification.schema';
import { PaymentsRepository } from '../repositories/payments.repository';
import { EscrowRepository } from '../repositories/escrow.repository';
import { SettlementRepository } from '../repositories/settlement.repository';
import { TransferRepository } from '../repositories/transfer.repository';
import { SettlementTransferMapper } from '../mappers/settlement-transfer.mapper';
import { SettlementsService } from '../../settlements/services/settlements.service';
import { SettlementStatus } from '../../settlements/constants/settlement-status.enum';
import { PhotographyHoldService } from '../../bookings/services/photography-hold.service';
import { PromotionsService } from '../../products/services/promotions.service';
import { getPrimaryFrontendUrl } from '../../../common/config/frontend-url.util';
import { ContractCheckoutGuard } from '../../contracts/contract-checkout-guard.service';
import { CONTRACTS_V2_ENABLED } from '../../contracts/contracts.constants';
import {
  contractIntentKey,
  paymentMatchesBinding,
} from './contract-payment-binding';
import { PaymentExpiryClaimService } from './payment-expiry-claim.service';
import { PaymentRecoveryService } from './payment-recovery.service';
import { hashContract } from '../../contracts/canonical-contract';
import {
  freePaymentClaimBranches,
  newPaymentClaim,
} from '../../bookings/services/payment-expiry-claim';
import { V2PaymentFinalizationService } from './v2-payment-finalization.service';
import { WebhookEventRepository } from '../repositories/webhook-event.repository';

interface PaymentAccountDoc {
  bankName?: string;
  accountNumber?: string;
  accountNumberMasked?: string;
  accountHolder?: string;
  isDefault?: boolean;
}

interface ProviderDoc {
  _id: Types.ObjectId;
  paymentAccounts?: PaymentAccountDoc[];
}

interface RefundResult {
  status: string;
  amount: number;
  orderCode: number;
  refundId?: string;
}

interface TransferResult {
  success: boolean;
  bankTxnId?: string;
  error?: string;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly paymentsRepository: PaymentsRepository,
    @InjectModel(Booking.name) private readonly bookingModel: Model<Booking>,
    private readonly escrowRepository: EscrowRepository,
    private readonly transferRepository: TransferRepository,
    private readonly settlementRepository: SettlementRepository,
    private readonly refundService: PayOSRefundService,
    private readonly bankingService: MockBankingService,
    private readonly notificationsService: NotificationsService,
    private readonly transferMapper: SettlementTransferMapper,
    @InjectModel(BookingEscrow.name)
    private readonly escrowModel: Model<BookingEscrow>,
    @InjectModel(SettlementTransfer.name)
    private readonly transferModel: Model<SettlementTransfer>,
    private readonly settlementsService: SettlementsService,
    @Inject(forwardRef(() => PhotographyHoldService))
    private readonly photographyHoldService: PhotographyHoldService,
    @Inject(forwardRef(() => RentalDepositRefundCoordinatorService))
    private readonly depositCoordinator: RentalDepositRefundCoordinatorService,
    private readonly promotionsService: PromotionsService,
    @Inject(CONTRACTS_V2_ENABLED) private readonly contractsV2Enabled: boolean,
    private readonly contractCheckoutGuard: ContractCheckoutGuard,
    private readonly paymentExpiryClaim: PaymentExpiryClaimService,
    private readonly paymentRecovery: PaymentRecoveryService,
    @Optional()
    @Inject(forwardRef(() => V2PaymentFinalizationService))
    private readonly v2Finalizer?: V2PaymentFinalizationService,
    @Optional()
    private readonly webhookEventRepository?: WebhookEventRepository,
    @Optional()
    @InjectModel(CheckoutSession.name)
    private readonly checkoutSessionModel?: Model<CheckoutSession>,
  ) {}

  /** Release inventory slot leases immediately when an unpaid checkout ends. */
  private async releaseBookingSlotLeases(
    bookingId: Types.ObjectId,
    session: ClientSession,
    reason: 'CANCELLED' | 'EXPIRED',
  ): Promise<void> {
    await this.bookingModel.db.collection('inventory_slot_leases').updateMany(
      { bookingId, status: { $in: ['TEMP', 'CONFIRMED'] } },
      {
        $set: {
          status: 'RELEASED',
          releasedAt: new Date(),
          releaseReason: reason,
        },
        $unset: { expiresAt: '' },
      },
      { session },
    );
  }

  async createPaymentLink(
    bookingIdStr: string,
    purpose: PaymentPurpose,
    userIdStr?: string,
    allBookingIdsStr?: string[],
    allocationsInput?: Array<{ bookingId: string; purpose: PaymentPurpose }>,
  ): Promise<PaymentDocument> {
    const purposeByBookingId = new Map<string, PaymentPurpose>();
    let rawIds: string[] = [];

    if (allocationsInput && allocationsInput.length > 0) {
      if (allocationsInput.length > 20) {
        throw new BadRequestException(
          'Mỗi lần thanh toán chỉ hỗ trợ tối đa 20 đơn hàng.',
        );
      }
      const seenAllocationIds = new Set<string>();
      for (const alloc of allocationsInput) {
        if (!alloc?.bookingId || !Types.ObjectId.isValid(alloc.bookingId)) {
          throw new BadRequestException(
            `Mã đơn hàng không hợp lệ: ${alloc?.bookingId}`,
          );
        }
        if (seenAllocationIds.has(alloc.bookingId)) {
          throw new BadRequestException(
            `Danh sách phân bổ bị trùng đơn hàng: ${alloc.bookingId}`,
          );
        }
        seenAllocationIds.add(alloc.bookingId);
        purposeByBookingId.set(alloc.bookingId, alloc.purpose);
        rawIds.push(alloc.bookingId);
      }
    } else {
      rawIds = (
        allBookingIdsStr && allBookingIdsStr.length > 0
          ? allBookingIdsStr
          : [bookingIdStr]
      ).filter(Boolean);
    }

    const allIds = Array.from(new Set(rawIds));
    if (allIds.length === 0) {
      throw new BadRequestException('Vui lòng cung cấp ít nhất một bookingId.');
    }
    if (allIds.length > 20) {
      throw new BadRequestException(
        'Mỗi lần thanh toán chỉ hỗ trợ tối đa 20 đơn hàng.',
      );
    }
    for (const id of allIds) {
      if (!Types.ObjectId.isValid(id)) {
        throw new BadRequestException(`Mã đơn hàng không hợp lệ: ${id}`);
      }
    }

    const bookingId = new Types.ObjectId(allIds[0]);
    const relatedBookingIds = allIds
      .slice(1)
      .map((id) => new Types.ObjectId(id));

    const bookings = await this.bookingModel.find({
      _id: { $in: allIds.map((id) => new Types.ObjectId(id)) },
    });
    if (bookings.length === 0) {
      throw new NotFoundException('Booking not found');
    }
    if (bookings.length !== allIds.length) {
      const foundIds = new Set(bookings.map((b) => b._id.toString()));
      const missingIds = allIds.filter((id) => !foundIds.has(id));
      throw new NotFoundException(
        `Không tìm thấy đầy đủ đơn hàng để thanh toán: ${missingIds.join(', ')}`,
      );
    }
    const booking = bookings.find(
      (b) => b._id.toString() === bookingId.toString(),
    );
    if (!booking) {
      throw new NotFoundException('Primary booking not found');
    }

    const customerIds = new Set(
      bookings.map((b) => b.customerId?.toString()).filter(Boolean),
    );
    if (customerIds.size > 1) {
      throw new ForbiddenException(
        'Không thể thanh toán gộp các đơn hàng thuộc nhiều tài khoản khác nhau.',
      );
    }
    if (userIdStr) {
      for (const b of bookings) {
        if (b.customerId.toString() !== userIdStr) {
          throw new ForbiddenException(
            'Bạn không có quyền thanh toán đơn này.',
          );
        }
      }
    }

    const currencies = new Set(
      bookings.map((b) => (b.pricingSummary as any)?.currency || 'VND'),
    );
    if (currencies.size > 1) {
      throw new BadRequestException(
        'Các đơn hàng thanh toán gộp phải có cùng đơn vị tiền tệ.',
      );
    }

    for (const b of bookings) {
      const itemPurpose = purposeByBookingId.get(b._id.toString()) ?? purpose;
      if (
        itemPurpose !== PaymentPurpose.RemainingPayment &&
        b.status !== BookingStatus.PendingPayment
      ) {
        throw new BadRequestException(
          `Đơn ${b.bookingCode || b._id} không còn ở trạng thái chờ thanh toán.`,
        );
      }
      if (
        itemPurpose !== PaymentPurpose.RemainingPayment &&
        b.holdExpiresAt &&
        b.holdExpiresAt <= new Date()
      ) {
        throw new ConflictException(
          `Giữ chỗ của đơn ${b.bookingCode || b._id} đã hết hạn. Vui lòng tạo đơn mới trước khi thanh toán.`,
        );
      }
    }

    if (bookings.length > 1) {
      if (this.checkoutSessionModel) {
        return this.createCheckoutSessionPayment(
          bookings,
          purpose,
          purposeByBookingId,
          allIds,
        );
      }
      if (
        bookings.some(
          (b) =>
            b.contractFlowVersion === 2 &&
            b.bookingType !== BookingType.Photography,
        )
      ) {
        throw new BadRequestException(
          'MULTI_BOOKING_V2_CHECKOUT_REQUIRES_SEPARATE_PAYMENT: Đơn hàng áp dụng hợp đồng điện tử V2 cần được thanh toán riêng theo từng đơn.',
        );
      }
    }

    const resolvedPurpose =
      purposeByBookingId.get(booking._id.toString()) ?? purpose;

    if (
      bookings.length === 1 &&
      booking.contractFlowVersion === 2 &&
      booking.bookingType !== BookingType.Photography
    ) {
      if (!this.contractsV2Enabled)
        throw new ServiceUnavailableException('CONTRACTS_V2_DISABLED');
      const v2Amount = await this.calculatePaymentAmount(
        booking,
        resolvedPurpose,
      );
      return this.createV2PaymentIntent(booking, resolvedPurpose, v2Amount);
    }

    if (bookings.length === 1) {
      // Check for existing PENDING payment for the same single booking — reuse if found
      const existingPendingPayment =
        await this.paymentsRepository.findPendingPaymentByBooking(bookingId);
      if (existingPendingPayment) {
        if (existingPendingPayment.payos) {
          existingPendingPayment.payos.checkoutUrl =
            this.resolvePendingCheckoutUrl(existingPendingPayment);
        }
        return existingPendingPayment;
      }
    }

    // Calculate total amount across all bookings
    let amount = 0;
    for (const b of bookings) {
      const itemPurpose = purposeByBookingId.get(b._id.toString()) ?? purpose;
      amount += await this.calculatePaymentAmount(b, itemPurpose);
    }

    const frontendBase = getPrimaryFrontendUrl(process.env.FRONTEND_URL);

    // Đơn 0 đồng (sau khi áp voucher 100% hoặc được sàn bù phần lẻ)
    if (amount <= 0) {
      const paymentCode = `PAY0D_${Date.now().toString().slice(-8)}${Math.floor(10 + Math.random() * 90)}`;
      const orderCode = Math.floor(100000 + Math.random() * 900000);
      const checkoutUrl = `${frontendBase}/checkout/result?paymentCode=${paymentCode}`;

      const zeroPayment = await this.paymentsRepository.createPayment({
        bookingId,
        relatedBookingIds,
        paymentCode,
        amount: 0,
        purpose: resolvedPurpose,
        paymentMethod: 'PAYOS_SIMULATOR',
        status: PaymentStatus.Success,
        payos: {
          orderCode,
          paymentLinkId: `zero_${paymentCode}`,
          checkoutUrl,
          qrCode: `zero_${paymentCode}`,
          description: `Don hang 0 dong ${bookings.map((b) => b.bookingCode).join(', ')}`,
        },
      });

      await this.finalizeAfterPayment(zeroPayment);
      return zeroPayment;
    }

    const paymentCode = `PAY${Date.now().toString().slice(-8)}${Math.floor(10 + Math.random() * 90)}`;
    const orderCode = Math.floor(100000 + Math.random() * 900000);
    const checkoutUrl = this.getSimulatorCheckoutUrl(paymentCode);

    const description =
      bookings.length > 1
        ? `Thanh toan ${bookings.length} don (${bookings.map((b) => b.bookingCode).join(', ')})`
        : `Thanh toan don hang ${booking.bookingCode}`;

    const payment = await this.paymentsRepository.createPayment({
      bookingId,
      relatedBookingIds,
      paymentCode,
      amount,
      purpose: resolvedPurpose,
      paymentMethod: 'PAYOS_SIMULATOR',
      status: PaymentStatus.Pending,
      payos: {
        orderCode,
        paymentLinkId: `link_${paymentCode}`,
        checkoutUrl,
        qrCode: `mock_qr_${paymentCode}`,
        description,
      },
    });

    return payment;
  }

  private getSimulatorCheckoutUrl(paymentCode: string): string {
    const backendBase = (
      process.env.BACKEND_URL ||
      process.env.API_PUBLIC_URL ||
      `http://localhost:${process.env.PORT ?? 3000}`
    ).replace(/\/+$/, '');
    return `${backendBase}/payments/checkout/${paymentCode}`;
  }

  private resolvePendingCheckoutUrl(payment: {
    paymentCode: string;
    paymentMethod?: string;
    payos?: { checkoutUrl?: string | null } | null;
  }): string | null {
    const rawUrl = payment.payos?.checkoutUrl || null;
    if (
      payment.paymentMethod === 'PAYOS_SIMULATOR' &&
      (!rawUrl || rawUrl.includes('/checkout/result'))
    ) {
      return this.getSimulatorCheckoutUrl(payment.paymentCode);
    }
    return rawUrl;
  }

  private async calculatePaymentAmount(
    booking: Booking & { _id: Types.ObjectId },
    purpose: PaymentPurpose,
  ): Promise<number> {
    if (
      purpose === PaymentPurpose.DepositPayment &&
      booking.pricingSummary?.amountDueNow !== undefined &&
      booking.pricingSummary?.amountDueNow !== null
    )
      return booking.pricingSummary.amountDueNow;
    if (purpose === PaymentPurpose.DepositPayment) {
      if (booking.bookingType === BookingType.Combo) {
        const items = await this.bookingModel.db
          .model('BookingItem')
          .find({ bookingId: booking._id });
        const prodItems = items.filter(
          (item: any) => item.itemType === 'PRODUCT',
        );
        const photoItems = items.filter(
          (item: any) => item.itemType === 'PHOTOGRAPHY_PACKAGE',
        );
        const prodRentalTotal = prodItems.reduce(
          (sum: number, item: any) => sum + item.unitPrice * item.quantity,
          0,
        );
        const prodDepositTotal = prodItems.reduce(
          (sum: number, item: any) => sum + item.depositAmount * item.quantity,
          0,
        );
        const photoDepositTotal = photoItems.reduce(
          (sum: number, item: any) => sum + item.unitPrice * item.quantity,
          0,
        );
        return (
          prodRentalTotal +
          prodDepositTotal +
          photoDepositTotal -
          (booking.pricingSummary.comboDiscountTotal || 0) -
          (booking.pricingSummary.voucherDiscountTotal || 0)
        );
      }
      return booking.bookingType === BookingType.Photography
        ? booking.pricingSummary.grandTotal || booking.pricingSummary.subTotal
        : booking.pricingSummary.depositTotal ||
            booking.pricingSummary.grandTotal;
    }
    if (purpose === PaymentPurpose.RemainingPayment)
      return (
        booking.pricingSummary.grandTotal - booking.paymentSummary.totalPaid
      );
    return booking.pricingSummary.grandTotal || booking.pricingSummary.subTotal;
  }

  private async createV2PaymentIntent(
    booking: Booking & { _id: Types.ObjectId },
    purpose: PaymentPurpose,
    amount: number,
  ): Promise<PaymentDocument> {
    if (purpose === PaymentPurpose.RemainingPayment)
      throw new ConflictException('V2_REMAINING_PAYMENT_NOT_IMPLEMENTED');
    const decision = await this.contractCheckoutGuard.evaluate(
      booking._id.toString(),
      amount,
      purpose,
    );
    const binding = decision.binding;
    if (!binding) throw new ConflictException('CONTRACT_BINDING_REQUIRED');
    await this.assertV2IntentIndex();
    const pending = await this.paymentsRepository.findPendingPaymentByBooking(
      booking._id,
    );
    if (pending && paymentMatchesBinding(pending, binding)) {
      if (pending.payos) {
        pending.payos.checkoutUrl = this.resolvePendingCheckoutUrl(pending);
      }
      return pending;
    }

    const key = contractIntentKey(binding);
    const existingBound = await this.paymentsRepository.model.findOne({
      contractIntentKey: key,
      bookingId: booking._id,
      purpose,
      status: { $in: [PaymentStatus.Pending, PaymentStatus.Success] },
    });
    if (existingBound) {
      if (!paymentMatchesBinding(existingBound, binding))
        throw new ConflictException('PAYMENT_BINDING_STALE');
      return existingBound;
    }
    const paymentId = new Types.ObjectId();
    const paymentCode = `PAYV2_${paymentId.toHexString().toUpperCase()}`;
    const orderCode = Math.floor(100000 + Math.random() * 900000);
    const zero = amount === 0;
    const checkoutUrl = zero
      ? `${getPrimaryFrontendUrl(process.env.FRONTEND_URL)}/checkout/result?paymentCode=${paymentCode}`
      : this.getSimulatorCheckoutUrl(paymentCode);
    const session = await this.bookingModel.db.startSession();
    let created: PaymentDocument | null = null;
    try {
      await session.withTransaction(async () => {
        await this.contractCheckoutGuard.assertCurrent(decision, session);
        const concurrent = await this.paymentsRepository.model
          .findOne({
            bookingId: booking._id,
            status: PaymentStatus.Pending,
            purpose: { $ne: PaymentPurpose.DepositRefund },
          })
          .session(session);
        if (concurrent) {
          if (paymentMatchesBinding(concurrent, binding)) {
            created = concurrent;
            return;
          }
          // The existing pending payment has a stale binding (e.g. from an older contract version).
          // Safely supersede the previous pending payment without erasing its data, binding or evidence.
          await this.paymentsRepository.model.updateOne(
            { _id: concurrent._id, status: PaymentStatus.Pending },
            {
              $set: {
                status: PaymentStatus.Cancelled,
                supersededAt: new Date(),
                supersededByPaymentId: paymentId,
                supersededReason: 'CONTRACT_VERSION_UPGRADED',
              },
            },
            { session },
          );
          // Free the booking claim if held by concurrent so that claimIntent can atomically claim for paymentId
          await this.bookingModel.updateOne(
            {
              _id: booking._id,
              'paymentExpiryClaim.paymentId': concurrent._id,
            },
            { $set: { paymentExpiryClaim: null } },
            { session },
          );
        }
        await this.paymentExpiryClaim.claimIntent(
          booking._id,
          paymentId,
          session,
        );
        const rows = await this.paymentsRepository.model.create(
          [
            {
              _id: paymentId,
              bookingId: booking._id,
              paymentCode,
              amount,
              purpose,
              paymentMethod: 'PAYOS_SIMULATOR',
              status: zero ? PaymentStatus.Success : PaymentStatus.Pending,
              paidAt: zero ? new Date() : null,
              contractBinding: binding,
              contractIntentKey: key,
              payos: {
                orderCode,
                paymentLinkId: `${zero ? 'zero' : 'link'}_${paymentCode}`,
                checkoutUrl,
                qrCode: `${zero ? 'zero' : 'mock_qr'}_${paymentCode}`,
                description: `Thanh toan don hang ${booking.bookingCode}`,
              },
            },
          ],
          { session },
        );
        created = rows[0];
        if (zero) {
          await this.paymentExpiryClaim.claimFinalization(
            booking._id,
            paymentId,
            session,
          );
          await this.paymentRecovery.recordAcknowledged(
            paymentId,
            booking._id,
            key,
            session,
          );
        }
      });
    } catch (error) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const winner = await this.paymentsRepository.model.findOne({
          contractIntentKey: key,
          bookingId: booking._id,
          purpose,
          status: { $in: [PaymentStatus.Pending, PaymentStatus.Success] },
        });
        if (winner && paymentMatchesBinding(winner, binding)) return winner;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw error;
    } finally {
      await session.endSession();
    }
    if (!created) throw new ConflictException('PAYMENT_INTENT_NOT_CREATED');
    if (amount === 0 && this.v2Finalizer) {
      this.v2Finalizer.processPayment(paymentId).catch(() => {});
    }
    return created;
  }

  private async assertV2IntentIndex() {
    const col = this.paymentsRepository.model.collection;
    let indexes: any[] = [];
    try {
      indexes = await col.indexes();
    } catch {
      indexes = [];
    }
    const hasIndex = indexes.some(
      (index) =>
        index.unique &&
        JSON.stringify(index.key) === JSON.stringify({ contractIntentKey: 1 }),
    );
    if (!hasIndex) {
      try {
        await col.createIndex(
          { contractIntentKey: 1 },
          {
            unique: true,
            partialFilterExpression: { contractIntentKey: { $type: 'string' } },
            name: 'payments_contract_intent_key_unique',
          },
        );
      } catch (err: any) {
        try {
          const recheck = await col.indexes();
          const ok = recheck.some(
            (index) =>
              index.unique &&
              JSON.stringify(index.key) ===
                JSON.stringify({ contractIntentKey: 1 }),
          );
          if (!ok) {
            throw new ServiceUnavailableException(
              'PAYMENT_INTENT_INDEX_REQUIRED',
            );
          }
        } catch {
          throw new ServiceUnavailableException(
            'PAYMENT_INTENT_INDEX_REQUIRED',
          );
        }
      }
    }
  }

  async getPaymentStatus(paymentCode: string, userIdStr: string) {
    const payment =
      await this.paymentsRepository.findPaymentWithBooking(paymentCode);
    if (!payment) throw new NotFoundException('Payment not found');
    const booking = payment.bookingId as unknown as Booking & {
      _id: Types.ObjectId;
    };
    if (booking.customerId.toString() !== userIdStr) {
      throw new ForbiddenException('Bạn không có quyền xem giao dịch này.');
    }

    if (payment.checkoutSessionId && this.checkoutSessionModel) {
      return this.getCheckoutSessionStatus(payment, booking);
    }

    const needsManualReview = Boolean(
      payment.needsManualReview || booking.paymentReviewRequired,
    );
    const confirmed =
      (booking.status === BookingStatus.Confirmed ||
        booking.status === BookingStatus.DepositPaid) &&
      !needsManualReview;

    return {
      paymentCode: payment.paymentCode,
      paymentStatus: payment.status,
      bookingId: booking._id.toString(),
      bookingCode: booking.bookingCode ?? '',
      bookingType: booking.bookingType,
      bookingStatus: booking.status,
      bookingPaymentStatus: booking.paymentSummary?.paymentStatus,
      confirmed,
      needsManualReview,
      reviewReason: booking.paymentReviewReason ?? payment.lastError ?? null,
      contractFlowVersion: booking.contractFlowVersion ?? null,
      paymentMethod: payment.paymentMethod,
      amount: payment.amount,
      checkoutUrl:
        payment.status === PaymentStatus.Pending
          ? this.resolvePendingCheckoutUrl(payment)
          : null,
    };
  }

  async getPendingCheckouts(userIdStr: string) {
    const bookings = await this.bookingModel
      .find({
        customerId: new Types.ObjectId(userIdStr),
        status: BookingStatus.PendingPayment,
      })
      .select('_id bookingCode')
      .lean()
      .exec();
    if (!bookings.length) return [];

    const payments =
      await this.paymentsRepository.findPendingPaymentsByBookingIds(
        bookings.map((booking) => booking._id),
      );
    const visible: typeof payments = [];
    for (const payment of payments) {
      if (payment.checkoutSessionId && this.checkoutSessionModel) {
        const sessionDoc = (await this.checkoutSessionModel
          .findById(payment.checkoutSessionId)
          .lean()) as CheckoutSession | null;
        if (!sessionDoc) continue;
        let allValid = true;
        for (const alloc of sessionDoc.allocations) {
          if (alloc.contractFlowVersion === 2 && alloc.contractBinding) {
            if (!this.contractsV2Enabled) {
              allValid = false;
              break;
            }
            try {
              const decision = await this.contractCheckoutGuard.evaluate(
                alloc.bookingId.toString(),
                alloc.amount,
                alloc.purpose,
              );
              if (
                !decision.binding ||
                !paymentMatchesBinding(
                  { contractBinding: alloc.contractBinding } as any,
                  decision.binding,
                )
              ) {
                allValid = false;
                break;
              }
            } catch {
              allValid = false;
              break;
            }
          }
        }
        if (allValid) visible.push(payment);
        continue;
      }

      const query = this.bookingModel.findById(payment.bookingId);
      const booking =
        query && typeof (query as any).lean === 'function'
          ? await (query as any).lean()
          : await query;
      if (
        booking?.contractFlowVersion === 2 &&
        booking.bookingType !== BookingType.Photography
      ) {
        if (!this.contractsV2Enabled || !payment.contractBinding) continue;
        try {
          const decision = await this.contractCheckoutGuard.evaluate(
            booking._id.toString(),
            payment.amount,
            payment.purpose,
          );
          if (
            !decision.binding ||
            !paymentMatchesBinding(payment, decision.binding)
          )
            continue;
        } catch {
          continue;
        }
      }
      visible.push(payment);
    }
    return visible
      .map((payment) => ({
        paymentCode: payment.paymentCode,
        bookingId: payment.bookingId.toString(),
        checkoutUrl: this.resolvePendingCheckoutUrl(payment),
      }))
      .filter((item) => Boolean(item.checkoutUrl));
  }

  async getTransactions(userIdStr: string, roles: string[]): Promise<any[]> {
    const userId = new Types.ObjectId(userIdStr);

    if (roles.includes('PROVIDER')) {
      const providerDoc = await this.bookingModel.db
        .model('Provider')
        .findOne({ userId })
        .lean()
        .exec();
      const provider = providerDoc as ProviderDoc | null;
      if (!provider) return [];

      const bookings = await this.bookingModel.find({
        providerIds: provider._id,
      });
      const bookingIds = bookings.map((b) => b._id);
      return this.paymentsRepository.findByBookingIds(bookingIds);
    } else {
      const bookings = await this.bookingModel.find({ customerId: userId });
      const bookingIds = bookings.map((b) => b._id);
      return this.paymentsRepository.findByBookingIds(bookingIds);
    }
  }

  async getProviderSettlementTransfers(userIdStr: string): Promise<any[]> {
    const userId = new Types.ObjectId(userIdStr);
    const providerDoc = await this.bookingModel.db
      .model('Provider')
      .findOne({ userId })
      .lean()
      .exec();
    if (!providerDoc) return [];

    const transfers = await this.transferRepository.findTransfersByProvider(
      (providerDoc as any)._id,
    );
    return this.transferMapper.toProviderResponseList(transfers);
  }

  async getRefundableAmount(
    bookingId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<number> {
    return this.paymentsRepository.getRefundableAmount(bookingId, session);
  }

  async cancelPendingPaymentsForBooking(
    bookingId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<void> {
    await this.paymentsRepository.cancelPendingPaymentsForBooking(
      bookingId,
      session,
    );
  }

  async createRefundIntents(
    bookingId: Types.ObjectId,
    amountToRefund: number,
    reason: string,
    session?: ClientSession,
  ): Promise<PaymentDocument[]> {
    if (amountToRefund <= 0) return [];

    const refundable = await this.getRefundableAmount(bookingId, session);
    const targetRefund = Math.min(amountToRefund, refundable);
    if (targetRefund <= 0) {
      this.logger.warn(
        `Không thể tạo refund intent cho booking ${bookingId}: số tiền yêu cầu ${amountToRefund}, nhưng số tiền có thể hoàn là ${refundable}`,
      );
      return [];
    }

    const paidPayments = await this.paymentsRepository.model
      .find({
        bookingId,
        status: PaymentStatus.Success,
        purpose: { $ne: PaymentPurpose.DepositRefund },
        isCheckoutAnchor: { $ne: true },
      })
      .sort({ paidAt: -1, createdAt: -1 })
      .session(session || null)
      .exec();

    if (paidPayments.length === 0) {
      this.logger.warn(
        `Không tìm thấy giao dịch thanh toán thành công nào cho booking ${bookingId} để hoàn tiền.`,
      );
      return [];
    }

    const intents: PaymentDocument[] = [];
    let remainingToRefund = targetRefund;

    for (const p of paidPayments) {
      const existingRefunds = await this.paymentsRepository.model
        .find({
          originalPaymentId: p._id,
          purpose: PaymentPurpose.DepositRefund,
          status: {
            $in: [
              PaymentStatus.Pending,
              PaymentStatus.Processing,
              PaymentStatus.Success,
            ],
          },
        })
        .session(session || null)
        .exec();

      const alreadyRefunded = existingRefunds.reduce(
        (sum, r) => sum + (r.amount || 0),
        0,
      );
      const alreadyReservedOrRefunded = Math.max(
        alreadyRefunded,
        (p.refundedAmount || 0) + (p.refundReservedAmount || 0),
      );
      const availableFromThisPayment = Math.max(
        0,
        p.amount - alreadyReservedOrRefunded,
      );
      if (availableFromThisPayment <= 0) continue;

      const chunk = Math.min(availableFromThisPayment, remainingToRefund);
      if (chunk <= 0) break;

      let reservedOnOriginal = false;
      if (typeof this.paymentsRepository.model?.updateOne === 'function') {
        const reserveResult = await this.paymentsRepository.model.updateOne(
          {
            _id: p._id,
            status: PaymentStatus.Success,
            $expr: {
              $gte: [
                {
                  $subtract: [
                    '$amount',
                    {
                      $add: [
                        { $ifNull: ['$refundedAmount', 0] },
                        { $ifNull: ['$refundReservedAmount', 0] },
                      ],
                    },
                  ],
                },
                chunk,
              ],
            },
          },
          { $inc: { refundReservedAmount: chunk } },
          session ? { session } : undefined,
        );
        if (!reserveResult || reserveResult.modifiedCount !== 1) {
          continue;
        }
        reservedOnOriginal = true;
      }

      const refundPaymentCode = `REF-${new Types.ObjectId().toString()}`;
      try {
        const [created] = await this.paymentsRepository.model.create(
          [
            {
              bookingId,
              paymentCode: refundPaymentCode,
              amount: chunk,
              purpose: PaymentPurpose.DepositRefund,
              paymentMethod: 'PAYOS_REFUND',
              status: PaymentStatus.Pending,
              originalPaymentId: p._id,
              refundReason: reason,
              retryCount: 0,
              needsManualReview: false,
            },
          ],
          { session },
        );

        intents.push(created);
        remainingToRefund -= chunk;
      } catch (err: any) {
        if (
          reservedOnOriginal &&
          typeof this.paymentsRepository.model?.updateOne === 'function'
        ) {
          await this.paymentsRepository.model
            .updateOne(
              {
                _id: p._id,
                refundReservedAmount: { $gte: chunk },
              },
              { $inc: { refundReservedAmount: -chunk } },
              session ? { session } : undefined,
            )
            .catch(() => undefined);
        }
        if (err.code === 11000) {
          this.logger.warn(
            `Refund intent cho originalPaymentId ${p._id} với lý do ${reason} đã tồn tại. Bỏ qua duplicate.`,
          );
        } else {
          throw err;
        }
      }

      if (remainingToRefund <= 0) break;
    }

    return intents;
  }

  async executeRefundIntent(
    paymentCode: string,
  ): Promise<PaymentDocument | null> {
    const intent = await this.paymentsRepository.model.findOneAndUpdate(
      {
        paymentCode,
        status: PaymentStatus.Pending,
        needsManualReview: { $ne: true },
      },
      {
        $set: { status: PaymentStatus.Processing },
      },
      { new: true },
    );

    if (!intent) {
      return this.paymentsRepository.findPaymentByCode(paymentCode);
    }

    if (
      intent.bookingId &&
      typeof this.bookingModel?.updateOne === 'function'
    ) {
      await this.bookingModel
        .updateOne(
          {
            _id: intent.bookingId,
            'cancellation.refundStatus': {
              $in: ['REFUND_PENDING', 'PROCESSING', 'MANUAL_REVIEW'],
            },
          },
          { $set: { 'cancellation.refundStatus': 'PROCESSING' } },
        )
        .catch(() => undefined);
    }

    const originalPayment = intent.originalPaymentId
      ? await this.paymentsRepository.model.findById(intent.originalPaymentId)
      : null;

    const anchorPayment = originalPayment?.payosAnchorPaymentId
      ? await this.paymentsRepository.model.findById(
          originalPayment.payosAnchorPaymentId,
        )
      : originalPayment?.checkoutSessionId
        ? await this.paymentsRepository.model.findOne({
            checkoutSessionId: originalPayment.checkoutSessionId,
            isCheckoutAnchor: true,
          })
        : originalPayment;
    const orderCode = anchorPayment?.payos?.orderCode;
    if (!orderCode) {
      this.logger.error(
        `Refund intent ${paymentCode} không có orderCode hợp lệ từ payment gốc. Yêu cầu Admin can thiệp.`,
      );
      return this.paymentsRepository.model.findOneAndUpdate(
        { paymentCode },
        {
          $set: {
            status: PaymentStatus.Pending,
            needsManualReview: true,
            lastError: 'Không tìm thấy payOS orderCode từ giao dịch gốc.',
          },
        },
        { new: true },
      );
    }

    try {
      this.logger.log(
        `Thực thi hoàn tiền PayOS cho ${paymentCode}: orderCode=${orderCode}, amount=${intent.amount}`,
      );
      await this.refundService.refundPayment(orderCode, intent.amount);

      const updated = await this.paymentsRepository.model.findOneAndUpdate(
        { paymentCode },
        {
          $set: {
            status: PaymentStatus.Success,
            paidAt: new Date(),
            lastError: null,
          },
        },
        { new: true },
      );

      // The gateway has one real payment only. Keep the booking allocation
      // ledger on the child, but record its successful PayOS refund on the
      // anchor as well so financial reports cannot count it twice.
      if (updated?.originalPaymentId && anchorPayment?._id) {
        const releaseRes = await this.paymentsRepository.model.updateOne(
          {
            _id: updated.originalPaymentId,
            refundReservedAmount: { $gte: updated.amount },
          },
          {
            $inc: {
              refundReservedAmount: -updated.amount,
              refundedAmount: updated.amount,
            },
          },
        );
        if (!releaseRes || releaseRes.modifiedCount === 0) {
          await this.paymentsRepository.model.updateOne(
            { _id: updated.originalPaymentId },
            { $inc: { refundedAmount: updated.amount } },
          );
        }
        if (
          String(anchorPayment._id) !== String(updated.originalPaymentId)
        ) {
          await this.paymentsRepository.model.updateOne(
            { _id: anchorPayment._id },
            { $inc: { refundedAmount: updated.amount } },
          );
        }
      }

      if (updated?.bookingId) {
        const remainingRefundable = await this.getRefundableAmount(
          updated.bookingId,
        );
        if (remainingRefundable <= 0) {
          const escrow = await this.escrowRepository.findByBookingId(
            updated.bookingId,
          );
          if (escrow && escrow.status === EscrowStatus.Held) {
            escrow.status = EscrowStatus.Refunded;
            await escrow.save();
          }
        }

        if (typeof this.bookingModel?.updateOne === 'function') {
          try {
            let pendingIntentsCount = 0;
            if (typeof this.paymentsRepository.model?.find === 'function') {
              const remainingIntents = await this.paymentsRepository.model
                .find({
                  bookingId: updated.bookingId,
                  purpose: PaymentPurpose.DepositRefund,
                  status: { $in: [PaymentStatus.Pending, PaymentStatus.Processing] },
                })
                .select('_id')
                .lean();
              pendingIntentsCount = Array.isArray(remainingIntents)
                ? remainingIntents.length
                : 0;
            }
            const nextRefundStatus =
              pendingIntentsCount === 0 ? 'COMPLETED' : 'PROCESSING';
            const now = new Date();
            await this.bookingModel.updateOne(
              { _id: updated.bookingId },
              {
                $set: {
                  'paymentSummary.paymentStatus':
                    remainingRefundable <= 0
                      ? BookingPaymentStatus.Refunded
                      : BookingPaymentStatus.PartiallyPaid,
                },
                $inc: { 'paymentSummary.totalRefunded': updated.amount },
              },
            );
            await this.bookingModel.updateOne(
              {
                _id: updated.bookingId,
                'cancellation.refundStatus': {
                  $in: [
                    'REFUND_PENDING',
                    'PROCESSING',
                    'MANUAL_REVIEW',
                    'COMPLETED',
                  ],
                },
              },
              {
                $set: {
                  'cancellation.refundStatus': nextRefundStatus,
                  ...(nextRefundStatus === 'COMPLETED'
                    ? { 'cancellation.refundCompletedAt': now }
                    : {}),
                },
              },
            );

            if (
              nextRefundStatus === 'COMPLETED' &&
              typeof this.bookingModel?.findById === 'function'
            ) {
              const bookingInfo: any = await this.bookingModel
                .findById(updated.bookingId)
                .select('bookingCode customerId status')
                .lean();
              if (
                bookingInfo?.customerId &&
                bookingInfo?.status === BookingStatus.Cancelled
              ) {
                await this.notificationsService
                  .createNotification(
                    bookingInfo.customerId.toString(),
                    'Hoàn tiền hoàn tất',
                    `Cổng thanh toán đã xác nhận hoàn trả ${(updated.amount || 0).toLocaleString('vi-VN')}đ cho đơn hàng ${bookingInfo.bookingCode}.`,
                    NotificationType.Payment,
                    {
                      bookingId: updated.bookingId,
                      refundStatus: 'COMPLETED',
                      amount: updated.amount,
                      targetRole: 'customer',
                    },
                  )
                  .catch(() => undefined);
              }
            }
          } catch (syncErr) {
            this.logger.warn(
              `Không thể đồng bộ trạng thái hoàn tiền lên Booking ${updated.bookingId}: ${syncErr}`,
            );
          }
        }
      }

      return updated;
    } catch (err: any) {
      if (err instanceof PayOSRefundRejectedError) {
        const nextRetryCount = (intent.retryCount || 0) + 1;
        const needsReview = nextRetryCount >= 5;
        this.logger.warn(
          `PayOS từ chối hoàn tiền cho ${paymentCode} (lần ${nextRetryCount}): ${err.message}`,
        );
        if (
          intent.bookingId &&
          typeof this.bookingModel?.updateOne === 'function'
        ) {
          await this.bookingModel
            .updateOne(
              {
                _id: intent.bookingId,
                'cancellation.refundStatus': {
                  $in: ['REFUND_PENDING', 'PROCESSING', 'MANUAL_REVIEW'],
                },
              },
              {
                $set: {
                  'cancellation.refundStatus': needsReview
                    ? 'MANUAL_REVIEW'
                    : 'REFUND_PENDING',
                },
              },
            )
            .catch(() => undefined);
        }
        return this.paymentsRepository.model.findOneAndUpdate(
          { paymentCode },
          {
            $set: {
              status: PaymentStatus.Pending,
              lastError: err.message,
              retryCount: nextRetryCount,
              needsManualReview: needsReview,
            },
          },
          { new: true },
        );
      }

      this.logger.error(
        `Lỗi mạng/timeout khi gọi hoàn tiền PayOS cho ${paymentCode}: ${err.message}`,
        err.stack,
      );
      if (
        intent.bookingId &&
        typeof this.bookingModel?.updateOne === 'function'
      ) {
        await this.bookingModel
          .updateOne(
            {
              _id: intent.bookingId,
              'cancellation.refundStatus': {
                $in: ['REFUND_PENDING', 'PROCESSING', 'MANUAL_REVIEW'],
              },
            },
            { $set: { 'cancellation.refundStatus': 'MANUAL_REVIEW' } },
          )
          .catch(() => undefined);
      }
      return this.paymentsRepository.model.findOneAndUpdate(
        { paymentCode },
        {
          $set: {
            status: PaymentStatus.Processing,
            lastError: `Lỗi kết nối / timeout: ${err.message}`,
            needsManualReview: true,
          },
        },
        { new: true },
      );
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async retryRefunds(): Promise<void> {
    const pendingRefunds = await this.paymentsRepository.model
      .find({
        purpose: PaymentPurpose.DepositRefund,
        status: PaymentStatus.Pending,
        needsManualReview: { $ne: true },
      })
      .limit(20)
      .exec();

    for (const p of pendingRefunds) {
      try {
        await this.executeRefundIntent(p.paymentCode);
      } catch (err) {
        this.logger.warn(`Cron retry refund ${p.paymentCode} thất bại: ${err}`);
      }
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async reconcileStuckWebhooks(): Promise<number> {
    if (!this.webhookEventRepository) return 0;
    const stuckEvents = await this.webhookEventRepository.findStuckEvents();
    let reconciled = 0;
    for (const event of stuckEvents) {
      try {
        const claim = await this.webhookEventRepository.claimVerifiedEvent(
          event.webhookId,
          event.payload,
          event.signature ?? null,
        );
        if (claim.state !== 'claimed') continue;
        const { orderCode, status, amount } = event.payload || {};
        if (status === 'PAID' && typeof orderCode === 'number') {
          const payment =
            await this.paymentsRepository.findByOrderCode(orderCode);
          if (payment && payment.status === PaymentStatus.Pending) {
            if (typeof amount === 'number' && amount !== payment.amount) {
              await this.webhookEventRepository.markError(
                event.webhookId,
                'AMOUNT_MISMATCH',
              );
              continue;
            }
            const isV2 = payment.contractBinding?.flowVersion === 2;
            if (isV2 || payment.checkoutSessionId) {
              await this.confirmPayment(payment.paymentCode, {
                source: 'WEBHOOK',
                orderCode,
              });
            } else {
              await this.confirmPayment(payment.paymentCode);
            }
            await this.webhookEventRepository.markProcessed(event.webhookId);
            reconciled++;
            continue;
          }
        }
        await this.webhookEventRepository.markProcessed(event.webhookId);
      } catch (err: any) {
        await this.webhookEventRepository.markError(
          event.webhookId,
          err?.message || 'RECONCILE_FAILED',
        );
      }
    }
    return reconciled;
  }

  async confirmPayment(
    paymentCode: string,
    evidence?: { source: 'WEBHOOK' | 'SIMULATOR'; orderCode?: number },
  ): Promise<PaymentDocument> {
    const candidate =
      await this.paymentsRepository.findPaymentByCode(paymentCode);
    if (!candidate) throw new NotFoundException('Payment not found');
    if (candidate.checkoutSessionId && this.checkoutSessionModel) {
      return this.confirmCheckoutSession(candidate, evidence);
    }
    const booking = await this.bookingModel.findById(candidate.bookingId);
    if (!booking) {
      throw new NotFoundException(
        'Không tìm thấy đơn đặt lịch tương ứng với giao dịch.',
      );
    }
    if (
      booking.contractFlowVersion === 2 &&
      booking.bookingType !== BookingType.Photography
    ) {
      if (!this.contractsV2Enabled)
        throw new ServiceUnavailableException('CONTRACTS_V2_DISABLED');
      if (
        evidence?.source === 'WEBHOOK' &&
        evidence.orderCode !== undefined &&
        evidence.orderCode !== candidate.payos?.orderCode
      )
        throw new ConflictException('PAYMENT_ORDER_MISMATCH');
      if (
        candidate.status !== PaymentStatus.Pending &&
        candidate.status !== PaymentStatus.Success
      ) {
        if (evidence?.source !== 'WEBHOOK')
          throw new ForbiddenException('V2_PAYMENT_EVIDENCE_REQUIRED');
        return this.acknowledgeV2ForReview(
          candidate,
          booking,
          'PAYMENT_AFTER_FAILURE_EVENT',
        );
      }
      if (candidate.status === PaymentStatus.Pending && !evidence)
        throw new ForbiddenException('V2_PAYMENT_EVIDENCE_REQUIRED');
      return this.confirmV2Payment(candidate, booking);
    }
    if (
      candidate.status !== PaymentStatus.Pending &&
      candidate.status !== PaymentStatus.Success
    ) {
      throw new BadRequestException(
        `Cannot confirm payment with status: ${candidate.status}`,
      );
    }
    if (booking.status === BookingStatus.Cancelled) {
      const payment = await this.paymentsRepository.confirmPayment(paymentCode);
      await this.bookingModel.updateOne(
        { _id: candidate.bookingId },
        {
          $set: {
            paymentReviewRequired: true,
            paymentReviewReason:
              'Thanh toán ghi nhận sau khi đơn đã hủy. Hệ thống tự động xếp hàng hoàn tiền.',
          },
        },
      );
      try {
        const intents = await this.createRefundIntents(
          candidate.bookingId,
          candidate.amount,
          'LATE_PAYMENT_CLOSED_BOOKING',
        );
        for (const intent of intents) {
          this.executeRefundIntent(intent.paymentCode).catch((err) =>
            this.logger.warn(
              `Thực thi hoàn tiền trễ ${intent.paymentCode} lỗi: ${err}`,
            ),
          );
        }
      } catch (err) {
        this.logger.error(
          `Lỗi khi tạo refund intent cho late payment ${paymentCode}:`,
          err,
        );
      }
      return payment || candidate;
    }
    const payment =
      candidate.status === PaymentStatus.Success
        ? candidate
        : await this.paymentsRepository.confirmPayment(paymentCode);
    if (!payment) {
      const concurrent =
        await this.paymentsRepository.findPaymentByCode(paymentCode);
      if (concurrent?.status === PaymentStatus.Success) {
        return this.confirmPayment(paymentCode);
      }
      throw new BadRequestException(
        'Trạng thái thanh toán đã thay đổi, vui lòng xác minh lại.',
      );
    }

    await this.finalizeAfterPayment(payment);
    return payment;
  }

  private async confirmV2Payment(
    candidate: PaymentDocument,
    booking: Booking & { _id: Types.ObjectId },
  ): Promise<PaymentDocument> {
    const binding = candidate.contractBinding;
    const key = candidate.contractIntentKey;
    if (candidate.status === PaymentStatus.Success) {
      await this.paymentRecovery.recordAcknowledged(
        candidate._id,
        booking._id,
        key ?? hashContract({ unboundPaymentId: candidate._id.toString() }),
      );
      if (
        booking.status === BookingStatus.Cancelled ||
        (booking.status === BookingStatus.PendingPayment &&
          (!booking.holdExpiresAt || booking.holdExpiresAt <= new Date()))
      )
        await this.paymentRecovery.requireReview(
          candidate._id,
          'PAYMENT_AFTER_HOLD_EXPIRY',
        );
      return candidate;
    }
    let ready = false;
    let decision: Awaited<
      ReturnType<ContractCheckoutGuard['evaluate']>
    > | null = null;
    if (binding && key) {
      try {
        decision = await this.contractCheckoutGuard.evaluate(
          booking._id.toString(),
          candidate.amount,
          candidate.purpose,
        );
        ready =
          !!decision.binding &&
          paymentMatchesBinding(candidate, decision.binding);
      } catch {
        ready = false;
      }
    }
    if (!ready || !decision) {
      return this.acknowledgeV2ForReview(
        candidate,
        booking,
        'CONTRACT_BINDING_STALE',
      );
    }

    const session = await this.bookingModel.db.startSession();
    let acknowledged: PaymentDocument | null = null;
    try {
      await session.withTransaction(async () => {
        await this.contractCheckoutGuard.assertCurrent(decision, session);
        await this.paymentExpiryClaim.claimFinalization(
          booking._id,
          candidate._id,
          session,
        );
        acknowledged = await this.paymentsRepository.model.findOneAndUpdate(
          { _id: candidate._id, status: PaymentStatus.Pending },
          { $set: { status: PaymentStatus.Success, paidAt: new Date() } },
          { new: true, session },
        );
        if (!acknowledged)
          throw new ConflictException('PAYMENT_STATUS_CHANGED');
        await this.paymentRecovery.recordAcknowledged(
          candidate._id,
          booking._id,
          key!,
          session,
        );
      });
    } catch (error) {
      const currentPayment = await this.paymentsRepository.findPaymentByCode(
        candidate.paymentCode,
      );
      if (currentPayment?.status === PaymentStatus.Success)
        return currentPayment;
      const currentBooking = await this.bookingModel.findById(booking._id);
      if (
        currentBooking?.status !== BookingStatus.PendingPayment ||
        !currentBooking.holdExpiresAt ||
        currentBooking.holdExpiresAt <= new Date()
      )
        return this.acknowledgeV2ForReview(
          candidate,
          booking,
          'PAYMENT_AFTER_HOLD_EXPIRY',
        );
      throw error;
    } finally {
      await session.endSession();
    }
    if (this.v2Finalizer && acknowledged) {
      try {
        await this.v2Finalizer.processPayment(candidate._id);
      } catch (e) {
        console.warn('V2 finalizer failed during confirmV2Payment:', e);
      }
    }
    return acknowledged!;
  }

  private async acknowledgeV2ForReview(
    candidate: PaymentDocument,
    booking: Booking & { _id: Types.ObjectId },
    reason: string,
  ): Promise<PaymentDocument> {
    const key =
      candidate.contractIntentKey ??
      hashContract({ unboundPaymentId: candidate._id.toString() });
    const session = await this.bookingModel.db.startSession();
    let payment: PaymentDocument | null = null;
    try {
      await session.withTransaction(async () => {
        payment = await this.paymentsRepository.model.findOneAndUpdate(
          {
            _id: candidate._id,
            status: {
              $in: [
                PaymentStatus.Pending,
                PaymentStatus.Failed,
                PaymentStatus.Cancelled,
              ],
            },
          },
          {
            $set: {
              status: PaymentStatus.Success,
              paidAt: new Date(),
              needsManualReview: true,
            },
          },
          { new: true, session },
        );
        if (!payment) {
          payment = await this.paymentsRepository.model
            .findById(candidate._id)
            .session(session);
          if (payment?.status !== PaymentStatus.Success)
            throw new ConflictException('PAYMENT_STATUS_CHANGED');
        }
        await this.paymentRecovery.recordAcknowledged(
          candidate._id,
          booking._id,
          key,
          session,
        );
        await this.paymentRecovery.requireReview(
          candidate._id,
          reason,
          session,
        );
        await this.bookingModel.updateOne(
          { _id: booking._id },
          {
            $set: {
              paymentReviewRequired: true,
              paymentReviewReason: reason,
            },
          },
          { session },
        );
      });
    } finally {
      await session.endSession();
    }
    return payment!;
  }

  async finalizeAfterPayment(payment: PaymentDocument): Promise<void> {
    const successfulPayments = (await this.bookingModel.db
      .model('Payment')
      .find({
        bookingId: payment.bookingId,
        status: PaymentStatus.Success,
        purpose: { $ne: PaymentPurpose.DepositRefund },
        isCheckoutAnchor: { $ne: true },
      })
      .select('amount')
      .lean()
      .exec()) as Array<{ amount?: number }>;
    const totalPaid = successfulPayments.reduce(
      (sum: number, item: { amount?: number }) => sum + (item.amount || 0),
      0,
    );
    const updatedBooking = await this.bookingModel.findOneAndUpdate(
      { _id: payment.bookingId },
      { $set: { 'paymentSummary.totalPaid': totalPaid } },
      { new: true },
    );

    if (!updatedBooking) return;

    const holdConfirmation =
      await this.photographyHoldService.confirmForBooking(payment.bookingId);

    const subsidy = updatedBooking.pricingSummary?.platformSubsidyAmount || 0;
    const isPaid =
      totalPaid + subsidy >= updatedBooking.pricingSummary.grandTotal;

    let isConfirmedEligible = false;
    if (updatedBooking.bookingType === BookingType.Photography) {
      isConfirmedEligible =
        totalPaid >=
        (updatedBooking.pricingSummary.amountDueNow ??
          updatedBooking.pricingSummary.depositTotal);
    } else if (updatedBooking.bookingType === BookingType.Combo) {
      const items = await this.bookingModel.db
        .model('BookingItem')
        .find({ bookingId: updatedBooking._id });
      const photoItems = items.filter(
        (i: any) => i.itemType === 'PHOTOGRAPHY_PACKAGE',
      );
      const photoRemainingTotal = photoItems.reduce(
        (sum: number, i: any) =>
          sum + Math.round(i.unitPrice * 0.7) * i.quantity,
        0,
      );

      isConfirmedEligible =
        totalPaid + subsidy >=
        updatedBooking.pricingSummary.grandTotal - photoRemainingTotal;
    } else {
      isConfirmedEligible = isPaid;
    }

    const newPaymentStatus = isPaid
      ? BookingPaymentStatus.Paid
      : totalPaid > 0
        ? BookingPaymentStatus.PartiallyPaid
        : BookingPaymentStatus.Unpaid;

    // Check reservations and slot leases BEFORE attempting to mark booking CONFIRMED
    const bookingItemModel = this.bookingModel.db.model('BookingItem');
    const productItems: any[] = await bookingItemModel.find({
      bookingId: updatedBooking._id,
      itemType: 'PRODUCT',
    });

    const now = new Date();
    const reservationModel = this.bookingModel.db.model('InventoryReservation');
    let reservationsValid = true;
    for (const item of productItems) {
      const held = await reservationModel.countDocuments({
        bookingId: updatedBooking._id,
        bookingItemId: item._id,
        $or: [
          { status: 'TEMP_RESERVED', expiresAt: { $gt: now } },
          { status: 'CONFIRMED' },
        ],
      });
      if (held < item.quantity) {
        reservationsValid = false;
        break;
      }
    }

    const itemsRequiringSlotLease = productItems.filter((item: any) => {
      return (
        item.rentalFulfillment?.slotLeaseRequired === true ||
        item.slotLeaseRequired === true
      );
    });

    let slotLeasesValid = true;
    let slotLeaseFailReason = '';
    let totalExpectedLeases = 0;
    const slotLeaseModel = this.bookingModel.db.model('InventorySlotLease');

    if (itemsRequiringSlotLease.length > 0) {
      for (const item of itemsRequiringSlotLease) {
        let rentalSlotCount = 1;
        if (item.rentalFrom && item.rentalTo) {
          const diffMs =
            new Date(item.rentalTo).getTime() -
            new Date(item.rentalFrom).getTime();
          const hours = Math.round(diffMs / (1000 * 60 * 60));
          rentalSlotCount = Math.max(1, Math.round(hours / 2));
        }
        const turnaroundSlots =
          typeof item.rentalFulfillment?.turnaroundSlotsSnapshot === 'number'
            ? item.rentalFulfillment.turnaroundSlotsSnapshot
            : 0;
        const expectedItemLeases =
          (rentalSlotCount + turnaroundSlots) * (item.quantity || 1);
        totalExpectedLeases += expectedItemLeases;

        const leases = await slotLeaseModel.find({
          bookingId: updatedBooking._id,
          bookingItemId: item._id,
        });

        if (!leases || leases.length === 0) {
          slotLeasesValid = false;
          slotLeaseFailReason =
            'Thiếu slot lease bắt buộc cho đơn thuê theo giờ.';
          break;
        }

        if (leases.some((l: any) => l.status === 'RELEASED')) {
          slotLeasesValid = false;
          slotLeaseFailReason =
            'Slot lease đã bị hủy hoặc giải phóng trước khi thanh toán.';
          break;
        }

        const hasExpiredTemp = leases.some(
          (l: any) =>
            l.status === 'TEMP' &&
            l.expiresAt &&
            new Date(l.expiresAt).getTime() <= now.getTime(),
        );
        if (hasExpiredTemp) {
          slotLeasesValid = false;
          slotLeaseFailReason =
            'Slot lease tạm thời đã hết hạn trước khi thanh toán hoàn tất.';
          break;
        }

        const activeLeases = leases.filter(
          (l: any) =>
            l.status === 'CONFIRMED' ||
            (l.status === 'TEMP' &&
              (!l.expiresAt ||
                new Date(l.expiresAt).getTime() > now.getTime())),
        );
        if (activeLeases.length < expectedItemLeases) {
          slotLeasesValid = false;
          slotLeaseFailReason =
            'Không đủ số lượng slot lease dự kiến cho đơn thuê theo giờ.';
          break;
        }
      }
    }

    const canConfirm =
      isConfirmedEligible &&
      holdConfirmation.confirmed &&
      reservationsValid &&
      slotLeasesValid;

    let targetStatus = updatedBooking.status;
    if (canConfirm) {
      if (updatedBooking.bookingType === BookingType.Photography) {
        targetStatus = BookingStatus.DepositPaid;
      } else {
        targetStatus = BookingStatus.Confirmed;
      }
    }

    let session: ClientSession | null = null;
    try {
      session = await this.bookingModel.db.startSession();
    } catch {
      session = null;
    }

    if (canConfirm) {
      // If booking requires slot lease, session/transaction is MANDATORY
      if (itemsRequiringSlotLease.length > 0 && !session) {
        await this.bookingModel.updateOne(
          { _id: payment.bookingId },
          {
            $set: {
              'paymentSummary.paymentStatus': newPaymentStatus,
              paymentReviewRequired: true,
              paymentReviewReason:
                'Không thể tạo phiên giao dịch (session/transaction) để xác nhận slot lease một cách an toàn.',
            },
          },
        );
        return;
      }

      const executeConfirmation = async (s?: ClientSession) => {
        const opts = s ? { session: s } : {};

        // 1. Confirm inventory reservations
        await reservationModel.updateMany(
          { bookingId: payment.bookingId, status: 'TEMP_RESERVED' },
          { $set: { status: 'CONFIRMED' }, $unset: { expiresAt: 1 } },
          opts,
        );

        // 2. Confirm slot leases
        if (itemsRequiringSlotLease.length > 0) {
          await slotLeaseModel.updateMany(
            { bookingId: payment.bookingId, status: 'TEMP' },
            { $set: { status: 'CONFIRMED' }, $unset: { expiresAt: 1 } },
            opts,
          );

          const remainingTemp = await slotLeaseModel.countDocuments(
            { bookingId: payment.bookingId, status: 'TEMP' },
            opts,
          );
          if (remainingTemp > 0) {
            throw new Error('INVENTORY_SLOT_LEASE_CONFIRM_FAILED');
          }

          const confirmedCount = await slotLeaseModel.countDocuments(
            { bookingId: payment.bookingId, status: 'CONFIRMED' },
            opts,
          );
          if (confirmedCount < totalExpectedLeases) {
            throw new Error('INVENTORY_SLOT_LEASE_CONFIRM_FAILED');
          }
        }

        // 3. Move booking to targetStatus (CONFIRMED / DEPOSIT_PAID)
        const moved = await this.bookingModel.findOneAndUpdate(
          { _id: payment.bookingId, status: updatedBooking.status },
          {
            $set: {
              status: targetStatus,
              'paymentSummary.paymentStatus': newPaymentStatus,
            },
            $push: {
              statusTimeline: {
                status: targetStatus,
                changedAt: new Date(),
                note: 'Thanh toán thành công đơn hàng',
              },
            },
          },
          { new: true, ...opts },
        );

        if (!moved) {
          throw new Error('BOOKING_STATUS_TRANSITION_FAILED');
        }

        return moved;
      };

      try {
        if (session) {
          await session.withTransaction(async () => {
            await executeConfirmation(session);
          });
        } else {
          await executeConfirmation();
        }
      } catch (err: any) {
        // Confirmation failed -> booking must NOT become CONFIRMED!
        await this.bookingModel.updateOne(
          { _id: payment.bookingId },
          {
            $set: {
              'paymentSummary.paymentStatus': newPaymentStatus,
              paymentReviewRequired: true,
              paymentReviewReason:
                err.message === 'INVENTORY_SLOT_LEASE_CONFIRM_FAILED'
                  ? 'Không thể xác nhận đầy đủ số lượng slot lease dự kiến.'
                  : 'Không thể xác nhận giữ chỗ hoặc trạng thái đơn hàng.',
            },
          },
        );
        return;
      } finally {
        if (session) {
          await session.endSession();
        }
      }

      // After successful confirmation:
      // Redeem voucher
      const r = await this.promotionsService.redeemVoucher(payment.bookingId);
      if (!r) {
        const redemption = await this.promotionsService.findRedemptionByBooking(
          payment.bookingId,
        );
        if (redemption?.status === 'RELEASED') {
          await this.bookingModel.updateOne(
            { _id: payment.bookingId },
            {
              $set: {
                paymentReviewRequired: true,
                paymentReviewReason:
                  'Tiền về sau khi lượt voucher đã bị hệ thống nhả tự động.',
              },
            },
          );
        }
      }
    } else {
      // cannot confirm: e.g. holds expired, leases missing/expired/released
      const reviewReason = !holdConfirmation.confirmed
        ? 'Lịch giữ chỗ hoặc trang phục đã hết hạn trước khi thanh toán hoàn tất.'
        : !reservationsValid
          ? 'Tồn kho trang phục không còn khả dụng hoặc đã hết hạn giữ chỗ.'
          : slotLeaseFailReason ||
            'Đơn hàng không đủ điều kiện xác nhận sau thanh toán.';

      await this.bookingModel.updateOne(
        { _id: payment.bookingId },
        {
          $set: {
            'paymentSummary.paymentStatus': newPaymentStatus,
            paymentReviewRequired: true,
            paymentReviewReason: reviewReason,
          },
        },
      );
    }

    try {
      if (holdConfirmation.paymentReviewRequired) {
        await this.notificationsService.createNotification(
          updatedBooking.customerId.toString(),
          'Thanh toán đang chờ kiểm tra',
          'Hệ thống đã ghi nhận ' +
            payment.amount.toLocaleString('vi-VN') +
            'đ cho đơn ' +
            updatedBooking.bookingCode +
            ', nhưng lịch chụp giữ chỗ đã hết hạn. Chúng tôi sẽ liên hệ để xác nhận lại lịch hoặc hỗ trợ hoàn tiền.',
          NotificationType.Payment,
          { bookingId: updatedBooking._id, paymentReviewRequired: true },
        );
      } else {
        await this.notificationsService.createNotification(
          updatedBooking.customerId.toString(),
          'Thanh toán thành công',
          'Bạn đã thanh toán thành công số tiền ' +
            payment.amount.toLocaleString('vi-VN') +
            'đ cho đơn hàng ' +
            updatedBooking.bookingCode +
            '.',
          NotificationType.Payment,
          { bookingId: updatedBooking._id },
        );

        const realtimeRecipients = new Set<string>([
          updatedBooking.customerId.toString(),
        ]);

        if (updatedBooking.providerIds?.length) {
          const providers = await this.bookingModel.db
            .model('Provider')
            .find({ _id: { $in: updatedBooking.providerIds } })
            .select('userId')
            .lean();

          for (const provider of providers as Array<{
            userId?: Types.ObjectId;
          }>) {
            if (!provider.userId) continue;
            const providerUserId = provider.userId.toString();
            realtimeRecipients.add(providerUserId);
            await this.notificationsService.createNotification(
              providerUserId,
              'Lịch đặt mới được thanh toán',
              `Đơn đặt lịch ${updatedBooking.bookingCode} đã được khách hàng thanh toán cọc thành công.`,
              NotificationType.Booking,
              { bookingId: updatedBooking._id },
            );
          }
        }

        if (typeof this.notificationsService?.emitBookingUpdate === 'function') {
          this.notificationsService.emitBookingUpdate(
            {
              bookingId: updatedBooking._id.toString(),
              bookingCode: updatedBooking.bookingCode,
              status: canConfirm ? targetStatus : updatedBooking.status,
            },
            Array.from(realtimeRecipients),
          );
        }
      }
    } catch (e) {
      console.error('Failed to create payment/booking notifications:', e);
    }

    // Tạo Escrow Entry ghi nhận tiền ký quỹ
    await this.createEscrowEntry(
      updatedBooking._id,
      updatedBooking.pricingSummary.grandTotal,
      updatedBooking.pricingSummary.depositTotal,
    );

    // Tự động kích hoạt các đơn hàng con trong cùng gói thanh toán gộp 1 lần
    if (payment.relatedBookingIds && payment.relatedBookingIds.length > 0) {
      for (const relId of payment.relatedBookingIds) {
        try {
          const relBooking = await this.bookingModel.findById(relId);
          if (!relBooking) continue;
          if (
            relBooking.status === BookingStatus.Confirmed ||
            relBooking.status === BookingStatus.DepositPaid
          ) {
            continue;
          }

          const relAmount = relBooking.pricingSummary?.grandTotal || 0;

          const childPayment = await this.paymentsRepository.createPayment({
            bookingId: relId,
            paymentCode: `SUB_${payment.paymentCode}_${relId.toString().slice(-4)}`,
            amount: relAmount,
            purpose: payment.purpose,
            paymentMethod: payment.paymentMethod,
            status: PaymentStatus.Success,
            paidAt: payment.paidAt || new Date(),
            payos: {
              orderCode: Math.floor(100000 + Math.random() * 900000),
              description: `Thanh toan don hang ${relBooking.bookingCode} (gop theo ${payment.paymentCode})`,
            },
          });

          await this.finalizeAfterPayment(childPayment);
        } catch (err) {
          this.logger.error(
            `Lỗi khi tự động kích hoạt đơn hàng liên quan ${relId}:`,
            err,
          );
        }
      }
    }
  }

  async handlePaymentOnClosedBooking(bookingId: Types.ObjectId): Promise<void> {
    const current = await this.bookingModel.findById(bookingId);
    if (current?.paymentSummary?.paymentStatus === BookingPaymentStatus.Paid) {
      return;
    }
    await this.bookingModel.updateOne(
      { _id: bookingId },
      {
        $set: {
          paymentReviewRequired: true,
          paymentReviewReason:
            'Thanh toán ghi nhận trên đơn đã đóng hoặc hết hạn. Chờ đối soát hoàn tiền.',
        },
      },
    );
  }

  async cancelPayment(paymentCode: string): Promise<PaymentDocument> {
    return this.failPayment(paymentCode, PaymentStatus.Cancelled);
  }

  async failPayment(
    paymentCode: string,
    status:
      | PaymentStatus.Failed
      | PaymentStatus.Cancelled = PaymentStatus.Failed,
  ): Promise<PaymentDocument> {
    const candidate =
      await this.paymentsRepository.findPaymentByCode(paymentCode);
    if (!candidate) throw new NotFoundException('Payment not found');
    if (candidate.checkoutSessionId && this.checkoutSessionModel) {
      return this.failCheckoutSession(candidate, status);
    }
    const candidateBooking = await this.bookingModel
      .findById(candidate.bookingId)
      .lean();
    if (
      candidateBooking?.contractFlowVersion === 2 &&
      candidateBooking.bookingType !== BookingType.Photography
    ) {
      if (!this.contractsV2Enabled)
        throw new ServiceUnavailableException('CONTRACTS_V2_DISABLED');
      return this.failV2Payment(candidate, status);
    }
    const session = await this.bookingModel.db.startSession();
    let result: PaymentDocument | null = null;
    try {
      await session.withTransaction(async () => {
        const payment = await this.paymentsRepository.updatePendingStatus(
          paymentCode,
          status,
          session,
        );
        if (!payment) {
          const existing = await this.paymentsRepository.findPaymentByCode(
            paymentCode,
            session,
          );
          if (!existing) throw new NotFoundException('Payment not found');
          if (existing.status === status) {
            result = existing;
            return;
          }
          throw new BadRequestException(
            `Cannot fail payment with status: ${existing.status}`,
          );
        }

        result = payment;
        const bookingId = payment.bookingId;
        const releasedStatus =
          status === PaymentStatus.Cancelled ? 'CANCELLED' : 'EXPIRED';
        await this.bookingModel.updateOne(
          { _id: bookingId, status: BookingStatus.PendingPayment },
          {
            $set: { status: BookingStatus.Cancelled },
            $push: {
              statusTimeline: {
                status: BookingStatus.Cancelled,
                changedAt: new Date(),
                note:
                  status === PaymentStatus.Cancelled
                    ? 'Thanh toán đã bị hủy'
                    : 'Thanh toán thất bại hoặc hết hạn',
              },
            },
          },
          { session },
        );
        await this.bookingModel.db
          .model('BookingSchedule')
          .updateMany(
            { bookingId, status: 'HELD' },
            { $set: { status: releasedStatus } },
            { session },
          );
        await this.bookingModel.db
          .model('InventoryReservation')
          .updateMany(
            { bookingId, status: 'TEMP_RESERVED' },
            { $set: { status: releasedStatus }, $unset: { expiresAt: 1 } },
            { session },
          );
        await this.releaseBookingSlotLeases(
          bookingId,
          session,
          status === PaymentStatus.Cancelled ? 'CANCELLED' : 'EXPIRED',
        );
        await this.promotionsService.releaseVoucher(bookingId, session);
      });
      const finalPayment: PaymentDocument | null = result;
      if (!finalPayment) throw new NotFoundException('Payment not found');

      try {
        const booking = await this.bookingModel
          .findById((finalPayment as any).bookingId)
          .select('customerId bookingCode')
          .lean();
        if (booking) {
          const customerId = (
            (booking.customerId as any)?._id || booking.customerId
          ).toString();
          await this.notificationsService.createNotification(
            customerId,
            status === PaymentStatus.Cancelled
              ? 'Giao dịch thanh toán đã hủy'
              : 'Thanh toán thất bại / hết hạn',
            `Giao dịch thanh toán cho đơn hàng ${booking.bookingCode} đã bị ${status === PaymentStatus.Cancelled ? 'hủy' : 'hết hạn/thất bại'}. Các mục giữ chỗ đã được giải phóng.`,
            NotificationType.Payment,
            { bookingId: (finalPayment as any).bookingId },
          );
        }
      } catch (e) {
        this.logger.warn('Failed to send failPayment notification:', e);
      }

      return finalPayment;
    } finally {
      await session.endSession();
    }
  }

  private async failV2Payment(
    candidate: PaymentDocument,
    status: PaymentStatus.Failed | PaymentStatus.Cancelled,
  ): Promise<PaymentDocument> {
    if (candidate.status === PaymentStatus.Success) return candidate;
    if (candidate.status === status) return candidate;
    const session = await this.bookingModel.db.startSession();
    let result: PaymentDocument | null = null;
    try {
      await session.withTransaction(async () => {
        const now = new Date();
        const booking = await this.bookingModel
          .findById(candidate.bookingId)
          .session(session)
          .lean();
        if (!booking) throw new NotFoundException('Booking not found');
        if (booking.status === BookingStatus.PendingPayment) {
          const moved = await this.bookingModel.updateOne(
            {
              _id: booking._id,
              contractFlowVersion: 2,
              status: BookingStatus.PendingPayment,
              $or: [
                ...freePaymentClaimBranches(now),
                {
                  'paymentExpiryClaim.phase': 'INTENT',
                  'paymentExpiryClaim.paymentId': candidate._id,
                },
              ],
            },
            {
              $set: {
                status: BookingStatus.Cancelled,
                paymentExpiryClaim: newPaymentClaim(
                  'EXPIRY',
                  now,
                  new Date(now.getTime() + 60_000),
                ),
              },
              $push: {
                statusTimeline: {
                  status: BookingStatus.Cancelled,
                  changedAt: now,
                  note: 'V2_PAYMENT_FAILED',
                },
              },
            },
            { session },
          );
          if (moved.modifiedCount !== 1)
            throw new ConflictException('PAYMENT_EXPIRY_CLAIM_BUSY');
          await this.bookingModel.db
            .model('BookingSchedule')
            .updateMany(
              { bookingId: booking._id, status: 'HELD' },
              { $set: { status: 'CANCELLED' } },
              { session },
            );
          await this.bookingModel.db
            .model('InventoryReservation')
            .updateMany(
              { bookingId: booking._id, status: 'TEMP_RESERVED' },
              { $set: { status: 'CANCELLED' }, $unset: { expiresAt: 1 } },
              { session },
            );
          await this.releaseBookingSlotLeases(
            booking._id,
            session,
            status === PaymentStatus.Cancelled ? 'CANCELLED' : 'EXPIRED',
          );
          await this.promotionsService.releaseVoucher(booking._id, session);
        } else if (booking.status !== BookingStatus.Cancelled) {
          throw new ConflictException('BOOKING_ALREADY_FINALIZED');
        }
        result = await this.paymentsRepository.model.findOneAndUpdate(
          { _id: candidate._id, status: PaymentStatus.Pending },
          { $set: { status } },
          { new: true, session },
        );
        if (!result) throw new ConflictException('PAYMENT_STATUS_CHANGED');
      });
    } finally {
      await session.endSession();
    }
    return result!;
  }

  async createEscrowEntry(
    bookingId: Types.ObjectId,
    totalAmountCollected: number,
    damageDepositAmount: number,
  ): Promise<BookingEscrow> {
    return this.escrowRepository.createOrUpdateEscrow(
      bookingId,
      totalAmountCollected,
      damageDepositAmount,
    );
  }

  async executeAutoTransfer(
    bankCode: string,
    accountNumber: string,
    accountHolder: string,
    amount: number,
    reference: string,
  ) {
    return this.bankingService.executeAutoTransfer(
      bankCode,
      accountNumber,
      accountHolder,
      amount,
      reference,
    );
  }

  async executeProfitSplit(booking: {
    _id: Types.ObjectId | string;
  }): Promise<void> {
    await this.settlementsService.createSettlementsForBooking(
      booking._id.toString(),
    );
  }

  async creditWalletsForBooking(bookingId: Types.ObjectId): Promise<void> {
    const settlementModel = this.bookingModel.db.model('Settlement');
    const settlements = (await settlementModel
      .find({
        bookingId,
        status: SettlementStatus.ReadyToSettle,
        walletCreditedAt: null,
      })
      .exec()) as Array<{
      _id: Types.ObjectId;
      providerId: Types.ObjectId;
      payableAmount?: number;
      netAmount?: number;
      compensationAmount?: number;
      settlementCode?: string;
    }>;

    if (!settlements || settlements.length === 0) {
      return;
    }

    const providerModel = this.bookingModel.db.model('Provider');
    const now = new Date();
    const canUseTransaction =
      typeof this.bookingModel?.db?.startSession === 'function';

    for (const s of settlements) {
      const payableAmt = s.payableAmount || 0;
      const netAmt = (s.netAmount || 0) + (s.compensationAmount || 0);

      const executeCredit = async (session?: ClientSession) => {
        const updated = await settlementModel.findOneAndUpdate(
          {
            _id: s._id,
            status: SettlementStatus.ReadyToSettle,
            walletCreditedAt: null,
          },
          {
            $set: {
              walletCreditedAt: now,
              walletCreditedAmount: payableAmt,
            },
          },
          session ? { new: true, session } : { new: true },
        );

        if (updated) {
          await providerModel.updateOne(
            { _id: s.providerId },
            {
              $inc: {
                'wallet.availableBalance': payableAmt,
                'wallet.totalEarned': netAmt,
              },
              $set: { 'wallet.lastUpdatedAt': now },
            },
            session ? { session } : undefined,
          );
          this.logger.log(
            `Cộng ví Provider ${s.providerId}: +${payableAmt} availableBalance, +${netAmt} totalEarned từ Settlement ${s.settlementCode || s._id}`,
          );
        }
      };

      if (canUseTransaction) {
        const session = await this.bookingModel.db.startSession();
        try {
          await session.withTransaction(async () => {
            await executeCredit(session);
          });
        } finally {
          await session.endSession();
        }
      } else {
        await executeCredit();
      }
    }
  }

  async settleBooking(bookingIdStr: string): Promise<any> {
    const bookingId = new Types.ObjectId(bookingIdStr);
    const booking = await this.bookingModel.findById(bookingId);
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    // 1. Chặn đứng đơn đã hủy hoặc escrow không ở trạng thái Held
    const escrow = await this.escrowRepository.trySettleEscrow(bookingId);
    if (!escrow) {
      const currentEscrow =
        await this.escrowRepository.findByBookingId(bookingId);
      if (currentEscrow && currentEscrow.status === EscrowStatus.Settled) {
        return { message: 'Booking already settled' };
      }
      throw new ConflictException(
        `Escrow của đơn đặt lịch không ở trạng thái Held (hiện tại: ${currentEscrow?.status || 'NOT_FOUND'}), không thể chia tiền.`,
      );
    }

    try {
      // 2. Tạo Settlement cho các Provider (nếu chưa có)
      await this.executeProfitSplit(booking);

      // 3. Tự động hoàn cọc giữ đồ áo dài (chỉ tính cọc áo dài, không lấy depositTotal của chụp ảnh)
      if (booking.bookingType !== BookingType.Photography) {
        try {
          const items = await this.bookingModel.db
            .model('BookingItem')
            .find({ bookingId: booking._id })
            .lean()
            .exec();
          const rentalItems = items.filter(
            (i: any) =>
              i.itemType === 'PRODUCT' ||
              i.itemType === BookingItemType.Product,
          );
          const rentalDepositTotal = rentalItems.reduce(
            (sum: number, i: any) =>
              sum + (i.depositAmount || 0) * (i.quantity || 1),
            0,
          );
          const depositAmt =
            (booking as any).rentalDepositRefund?.amount ?? rentalDepositTotal;

          if (
            depositAmt > 0 &&
            !['NO_REFUND', 'REFUNDED', 'REQUESTED'].includes(
              (booking as any).rentalDepositRefund?.status,
            )
          ) {
            const intents = await this.createRefundIntents(
              booking._id,
              depositAmt,
              'RENTAL_DEPOSIT_RETURN',
            );
            for (const intent of intents) {
              await this.executeRefundIntent(intent.paymentCode);
            }
          }
        } catch (coordErr) {
          this.logger.error(
            `Lỗi khi hoàn cọc giữ đồ trong settleBooking cho ${bookingIdStr}:`,
            coordErr,
          );
        }
      }

      // 4. Cộng ví chuẩn xác cho từng Provider theo từng Settlement (thay thế khối cũ L836)
      await this.creditWalletsForBooking(bookingId);
    } catch (err) {
      // Revert lại trạng thái Held nếu gặp lỗi để có thể retry
      await this.escrowRepository.updateEscrowStatus(
        bookingId,
        EscrowStatus.Held,
      );
      throw err;
    }

    return {
      message: 'Settlement completed and wallets credited successfully',
    };
  }

  async refundDeposit(
    bookingIdStr: string,
    refundAmount?: number,
  ): Promise<RefundResult | { message: string }> {
    const bookingId = new Types.ObjectId(bookingIdStr);
    const booking = await this.bookingModel.findById(bookingId);
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    const refundable = await this.getRefundableAmount(bookingId);
    const amountToRefund =
      refundAmount !== undefined
        ? refundAmount
        : Math.min(booking.pricingSummary?.depositTotal || 0, refundable);

    if (amountToRefund <= 0) {
      return { message: 'No deposit to refund' };
    }

    const intents = await this.createRefundIntents(
      bookingId,
      amountToRefund,
      'DEPOSIT_REFUND',
    );

    let lastResult: any = {
      status: 'PENDING',
      amount: amountToRefund,
      orderCode: 0,
    };

    for (const intent of intents) {
      const res = await this.executeRefundIntent(intent.paymentCode);
      if (res?.status === PaymentStatus.Success) {
        lastResult = {
          status: 'COMPLETED',
          amount: intent.amount,
          orderCode: intent.originalPaymentId,
          refundId: intent.paymentCode,
        };
      } else {
        lastResult = {
          status: res?.status || 'PENDING',
          amount: intent.amount,
          orderCode: intent.originalPaymentId,
          refundId: intent.paymentCode,
          error: res?.lastError,
        };
      }
    }

    const escrow = await this.escrowRepository.findByBookingId(bookingId);
    if (escrow && escrow.status === EscrowStatus.Held) {
      const remainingRefundable = await this.getRefundableAmount(bookingId);
      if (remainingRefundable <= 0) {
        escrow.status = EscrowStatus.Refunded;
      } else {
        escrow.status = EscrowStatus.DisputedResolved;
      }
      await escrow.save();
    }

    if (lastResult.status === 'COMPLETED') {
      try {
        const customerId = (
          (booking.customerId as any)?._id || booking.customerId
        ).toString();
        await this.notificationsService.createNotification(
          customerId,
          'Hoàn tiền cọc thành công',
          `Hệ thống đã hoàn trả thành công số tiền cọc ${amountToRefund.toLocaleString('vi-VN')}đ cho đơn hàng ${booking.bookingCode}. Tiền sẽ về tài khoản của bạn theo quy định ngân hàng.`,
          NotificationType.Refund,
          { bookingId: booking._id, refundAmount: amountToRefund },
        );
      } catch (error) {
        this.logger.warn('Failed to send refundDeposit notification:', error);
      }
    }

    return lastResult;
  }

  async resolveDispute(
    bookingIdStr: string,
    refundToCustomer: number,
    payToProvider: number,
    providerIdStr?: string,
  ): Promise<{
    message: string;
    refundResult: unknown;
    transferResult: unknown;
  }> {
    if (!Types.ObjectId.isValid(bookingIdStr)) {
      throw new BadRequestException('Invalid bookingId');
    }
    if (
      !Number.isFinite(refundToCustomer) ||
      refundToCustomer < 0 ||
      !Number.isFinite(payToProvider) ||
      payToProvider < 0
    ) {
      throw new BadRequestException(
        'Số tiền hoàn trả và chi trả phải là số không âm hợp lệ.',
      );
    }

    const bookingId = new Types.ObjectId(bookingIdStr);
    const booking = await this.bookingModel.findById(bookingId);
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    let targetProviderId: Types.ObjectId | null = null;
    if (payToProvider > 0) {
      const providerIds = booking.providerIds || [];
      if (providerIds.length === 0) {
        throw new BadRequestException(
          'Đơn hàng không có đối tác để chi trả.',
        );
      }
      if (providerIds.length > 1) {
        if (!providerIdStr || !Types.ObjectId.isValid(providerIdStr)) {
          throw new BadRequestException(
            'Đơn hàng có nhiều đối tác, vui lòng chỉ định providerId nhận tiền.',
          );
        }
        const belongsToBooking = providerIds.some(
          (id) => id.toString() === providerIdStr,
        );
        if (!belongsToBooking) {
          throw new BadRequestException(
            'providerId không thuộc đơn hàng này.',
          );
        }
        targetProviderId = new Types.ObjectId(providerIdStr);
      } else {
        if (
          providerIdStr &&
          (!Types.ObjectId.isValid(providerIdStr) ||
            providerIds[0].toString() !== providerIdStr)
        ) {
          throw new BadRequestException(
            'providerId không thuộc đơn hàng này.',
          );
        }
        targetProviderId = providerIds[0];
      }
    }

    const escrow = await this.escrowRepository.findByBookingId(bookingId);
    if (!escrow) {
      throw new NotFoundException('Booking escrow not found');
    }

    if (
      escrow.status !== EscrowStatus.Held &&
      escrow.status !== EscrowStatus.Disputed
    ) {
      throw new ConflictException(
        'Tranh chấp cho đơn hàng này đã được giải quyết hoặc ký quỹ không còn khả dụng.',
      );
    }

    if (refundToCustomer + payToProvider > escrow.damageDepositAmount) {
      throw new BadRequestException(
        `Total resolution amount (${refundToCustomer + payToProvider}) cannot exceed deposit amount (${escrow.damageDepositAmount})`,
      );
    }

    const lockedPrevEscrow =
      await this.escrowRepository.tryLockDisputeResolution(bookingId);
    if (!lockedPrevEscrow) {
      throw new ConflictException(
        'Tranh chấp cho đơn hàng này đang được xử lý hoặc đã giải quyết.',
      );
    }

    let refundResult: RefundResult | { message: string } | null = null;
    let transferResult: TransferResult | null = null;

    try {
      if (refundToCustomer > 0) {
        refundResult = await this.refundDeposit(bookingIdStr, refundToCustomer);
      }

      if (payToProvider > 0 && targetProviderId) {
        const providerDoc2 = await this.bookingModel.db
          .model('Provider')
          .findById(targetProviderId)
          .select('+paymentAccounts')
          .lean()
          .exec();

        const provider2 = providerDoc2 as ProviderDoc | null;
        let bankName = 'VietinBank';
        let accountNumber = '1029384756';
        let accountHolder = 'PROVIDER STUDIO';

        if (provider2?.paymentAccounts && provider2.paymentAccounts.length > 0) {
          const activeAccount: PaymentAccountDoc =
            provider2.paymentAccounts.find((a) => a.isDefault) ??
            provider2.paymentAccounts[0];
          bankName = activeAccount.bankName ?? bankName;
          accountNumber =
            activeAccount.accountNumber ||
            activeAccount.accountNumberMasked ||
            accountNumber;
          accountHolder = activeAccount.accountHolder ?? accountHolder;
        }

        const transactionReference = `DISPUTE_${booking.bookingCode}`;
        transferResult = await this.bankingService.executeAutoTransfer(
          bankName,
          accountNumber,
          accountHolder,
          payToProvider,
          transactionReference,
        );

        await this.transferRepository.createTransfer({
          bookingId,
          providerId: targetProviderId,
          amountSent: payToProvider,
          destinationBankAccount: {
            bankName,
            accountNumber,
            accountHolder,
          },
          status: transferResult.success
            ? SettlementTransferStatus.Success
            : SettlementTransferStatus.Failed,
          transactionReference,
          errorMessage: transferResult.error || null,
        });

        if (!transferResult.success) {
          throw new BadRequestException(
            `Bank transfer to provider failed: ${transferResult.error}`,
          );
        }
      }
    } catch (err) {
      await this.escrowRepository.updateEscrowStatus(
        bookingId,
        lockedPrevEscrow.status,
      );
      throw err;
    }

    booking.status = BookingStatus.Completed;
    booking.statusTimeline.push({
      status: BookingStatus.Completed,
      changedAt: new Date(),
      note: `Tranh chấp đã giải quyết bởi Admin. Hoàn khách: ${refundToCustomer.toLocaleString('vi-VN')}đ, trả shop: ${payToProvider.toLocaleString('vi-VN')}đ.`,
    });
    await booking.save();

    try {
      const customerId = (
        (booking.customerId as any)?._id || booking.customerId
      ).toString();
      await this.notificationsService.createNotification(
        customerId,
        'Tranh chấp đã được xử lý',
        `Tranh chấp đơn hàng ${booking.bookingCode} đã được giải quyết. Hoàn tiền: ${refundToCustomer.toLocaleString('vi-VN')}đ.`,
        NotificationType.Dispute,
        { bookingId: booking._id, refundToCustomer, payToProvider },
      );

      if (booking.providerIds && booking.providerIds.length > 0) {
        const providers = await this.bookingModel.db
          .model('Provider')
          .find({ _id: { $in: booking.providerIds } })
          .select('userId')
          .lean();

        for (const prov of providers as any[]) {
          if (prov.userId) {
            await this.notificationsService.createNotification(
              prov.userId.toString(),
              'Tranh chấp đã được xử lý',
              `Tranh chấp đơn hàng ${booking.bookingCode} đã được Admin giải quyết xong. Quyết toán: ${payToProvider.toLocaleString('vi-VN')}đ.`,
              NotificationType.Dispute,
              { bookingId: booking._id, refundToCustomer, payToProvider },
            );
          }
        }
      }
    } catch (e) {
      this.logger.warn('Failed to send resolveDispute notification:', e);
    }

    return {
      message: 'Dispute resolved successfully',
      refundResult,
      transferResult,
    };
  }

  async cancelSettlementsForBooking(bookingIdStr: string): Promise<void> {
    await this.settlementsService.cancelSettlementsForBooking(
      bookingIdStr,
      'PAYMENT_CANCELLED',
    );
  }

  private async createCheckoutSessionPayment(
    bookings: Array<Booking & { _id: Types.ObjectId }>,
    fallbackPurpose: PaymentPurpose,
    purposeByBookingId: Map<string, PaymentPurpose>,
    orderedIds: string[],
  ): Promise<PaymentDocument> {
    const bookingById = new Map(bookings.map((b) => [b._id.toString(), b]));
    const orderedBookings = orderedIds
      .map((id) => bookingById.get(id))
      .filter((b): b is Booking & { _id: Types.ObjectId } => Boolean(b));

    const primaryBooking = orderedBookings[0];
    const currency =
      (primaryBooking.pricingSummary as any)?.currency || 'VND';

    const allocations: CheckoutAllocation[] = [];
    for (const b of orderedBookings) {
      const itemPurpose =
        purposeByBookingId.get(b._id.toString()) ?? fallbackPurpose;
      const itemAmount = await this.calculatePaymentAmount(b, itemPurpose);
      if (itemAmount < 0 || !Number.isFinite(itemAmount)) {
        throw new BadRequestException(
          `Số tiền thanh toán không hợp lệ cho đơn ${b.bookingCode || b._id}.`,
        );
      }

      const isV2 =
        b.contractFlowVersion === 2 && b.bookingType !== BookingType.Photography;
      let contractBinding: ContractPaymentBinding | null = null;
      let intentKey: string | undefined;

      if (isV2) {
        if (!this.contractsV2Enabled) {
          throw new ServiceUnavailableException('CONTRACTS_V2_DISABLED');
        }
        if (itemPurpose === PaymentPurpose.RemainingPayment) {
          throw new ConflictException('V2_REMAINING_PAYMENT_NOT_IMPLEMENTED');
        }
        const decision = await this.contractCheckoutGuard.evaluate(
          b._id.toString(),
          itemAmount,
          itemPurpose,
        );
        if (!decision.binding) {
          throw new ConflictException('CONTRACT_BINDING_REQUIRED');
        }
        contractBinding = decision.binding;
        intentKey = contractIntentKey(contractBinding);
      }

      allocations.push({
        bookingId: b._id,
        bookingCode: b.bookingCode,
        purpose: itemPurpose,
        amount: itemAmount,
        contractFlowVersion: b.contractFlowVersion ?? null,
        contractBinding,
        contractIntentKey: intentKey,
        status: CheckoutAllocationStatus.Pending,
      });
    }

    const totalAmount = allocations.reduce((sum, a) => sum + a.amount, 0);
    const allocationSum = allocations.reduce((s, a) => s + a.amount, 0);
    if (allocationSum !== totalAmount) {
      throw new ConflictException('ALLOCATION_TOTAL_MISMATCH');
    }

    // Reuse active PENDING checkout session with identical customer & allocations
    const existingPendingSessions = (await this.checkoutSessionModel!.find({
      customerId: primaryBooking.customerId,
      status: CheckoutSessionStatus.Pending,
      totalAmount,
    })
      .sort({ createdAt: -1 })
      .limit(5)
      .exec()) as CheckoutSessionDocument[];

    const matchingSession = existingPendingSessions.find((s) => {
      if (s.allocations.length !== allocations.length) return false;
      return s.allocations.every((sa, idx) => {
        const next = allocations[idx];
        return (
          sa.bookingId.toString() === next.bookingId.toString() &&
          sa.purpose === next.purpose &&
          sa.amount === next.amount &&
          (sa.contractIntentKey || null) === (next.contractIntentKey || null)
        );
      });
    });

    if (matchingSession?.anchorPaymentId) {
      const existingAnchor = await this.paymentsRepository.model.findById(
        matchingSession.anchorPaymentId,
      );
      if (existingAnchor && existingAnchor.status === PaymentStatus.Pending) {
        if (existingAnchor.payos) {
          existingAnchor.payos.checkoutUrl =
            this.resolvePendingCheckoutUrl(existingAnchor);
        }
        return existingAnchor;
      }
    }

    const suffix = `${Date.now().toString().slice(-8)}${Math.floor(10 + Math.random() * 90)}`;
    const sessionCode = `CS_${suffix}`;
    const paymentCode =
      totalAmount <= 0 ? `PAY0D_${suffix}` : `PAYCS_${suffix}`;
    const orderCode = Math.floor(100000 + Math.random() * 900000);
    const frontendBase = getPrimaryFrontendUrl(process.env.FRONTEND_URL);
    const checkoutUrl =
      totalAmount <= 0
        ? `${frontendBase}/checkout/result?paymentCode=${paymentCode}`
        : this.getSimulatorCheckoutUrl(paymentCode);
    const description = `Thanh toan ${orderedBookings.length} don (${orderedBookings.map((b) => b.bookingCode).join(', ')})`;

    const sessionDoc = (await this.checkoutSessionModel!.create({
      sessionCode,
      customerId: primaryBooking.customerId,
      currency,
      totalAmount,
      allocations,
      status:
        totalAmount <= 0
          ? CheckoutSessionStatus.Paid
          : CheckoutSessionStatus.Pending,
      payos: {
        orderCode,
        paymentLinkId: `link_${paymentCode}`,
        checkoutUrl,
        qrCode: totalAmount <= 0 ? `zero_${paymentCode}` : `mock_qr_${paymentCode}`,
      },
      paidAt: totalAmount <= 0 ? new Date() : undefined,
    })) as CheckoutSessionDocument;

    const anchorPayment = await this.paymentsRepository.createPayment({
      bookingId: primaryBooking._id,
      relatedBookingIds: orderedBookings.slice(1).map((booking) => booking._id),
      checkoutSessionId: sessionDoc._id,
      isCheckoutAnchor: true,
      paymentCode,
      amount: totalAmount,
      purpose: allocations[0].purpose,
      paymentMethod: 'PAYOS_SIMULATOR',
      status: totalAmount <= 0 ? PaymentStatus.Success : PaymentStatus.Pending,
      paidAt: totalAmount <= 0 ? new Date() : null,
      payos: {
        orderCode,
        paymentLinkId: `link_${paymentCode}`,
        checkoutUrl,
        qrCode: totalAmount <= 0 ? `zero_${paymentCode}` : `mock_qr_${paymentCode}`,
        description,
      },
    });

    sessionDoc.anchorPaymentId = anchorPayment._id;
    await sessionDoc.save();

    if (totalAmount <= 0) {
      await this.confirmCheckoutSession(anchorPayment, {
        source: 'SIMULATOR',
      });
    }

    return anchorPayment;
  }

  private async confirmCheckoutSession(
    anchorPayment: PaymentDocument,
    evidence?: { source: 'WEBHOOK' | 'SIMULATOR'; orderCode?: number },
  ): Promise<PaymentDocument> {
    const sessionDoc = (await this.checkoutSessionModel!.findById(
      anchorPayment.checkoutSessionId,
    )) as CheckoutSessionDocument | null;
    if (!sessionDoc) {
      throw new NotFoundException('Checkout session not found');
    }

    const hasV2 = sessionDoc.allocations.some(
      (a) => a.contractFlowVersion === 2 && Boolean(a.contractBinding),
    );
    if (hasV2 && !this.contractsV2Enabled) {
      throw new ServiceUnavailableException('CONTRACTS_V2_DISABLED');
    }
    if (
      hasV2 &&
      anchorPayment.status === PaymentStatus.Pending &&
      !evidence
    ) {
      throw new ForbiddenException('V2_PAYMENT_EVIDENCE_REQUIRED');
    }
    if (
      evidence?.source === 'WEBHOOK' &&
      evidence.orderCode !== undefined &&
      evidence.orderCode !== anchorPayment.payos?.orderCode
    ) {
      throw new ConflictException('PAYMENT_ORDER_MISMATCH');
    }

    if (
      anchorPayment.status !== PaymentStatus.Pending &&
      anchorPayment.status !== PaymentStatus.Success
    ) {
      throw new BadRequestException(
        `Cannot confirm checkout session payment with status: ${anchorPayment.status}`,
      );
    }

    const now = new Date();
    if (anchorPayment.status === PaymentStatus.Pending) {
      await this.paymentsRepository.model.updateOne(
        { _id: anchorPayment._id, status: PaymentStatus.Pending },
        { $set: { status: PaymentStatus.Success, paidAt: now } },
      );
    }
    if (sessionDoc.status === CheckoutSessionStatus.Pending) {
      sessionDoc.status = CheckoutSessionStatus.Paid;
      sessionDoc.paidAt = now;
    }

    let anyReview = false;

    for (let idx = 0; idx < sessionDoc.allocations.length; idx++) {
      const alloc = sessionDoc.allocations[idx];
      if (alloc.status === CheckoutAllocationStatus.Finalized) {
        continue;
      }

      const childPaymentCode = `SUB_${sessionDoc.sessionCode}_${alloc.bookingId.toString().slice(-6)}`;
      try {
        const relBooking = await this.bookingModel.findById(alloc.bookingId);
        if (!relBooking) {
          alloc.status = CheckoutAllocationStatus.ReviewRequired;
          alloc.errorCode = 'BOOKING_NOT_FOUND';
          anyReview = true;
          continue;
        }

        const isAllocV2 =
          relBooking.contractFlowVersion === 2 &&
          relBooking.bookingType !== BookingType.Photography &&
          Boolean(alloc.contractBinding);

        if (isAllocV2 && alloc.contractIntentKey) {
          const duplicatePaid = await this.paymentsRepository.model.findOne({
            _id: { $ne: alloc.childPaymentId },
            bookingId: alloc.bookingId,
            contractIntentKey: alloc.contractIntentKey,
            status: PaymentStatus.Success,
          });
          if (
            duplicatePaid &&
            duplicatePaid.paymentCode !== childPaymentCode
          ) {
            alloc.status = CheckoutAllocationStatus.ReviewRequired;
            alloc.errorCode = 'DUPLICATE_PAID_INTENT';
            await this.bookingModel.updateOne(
              { _id: alloc.bookingId },
              {
                $set: {
                  paymentReviewRequired: true,
                  paymentReviewReason:
                    'Đơn hàng đã có giao dịch V2 thành công trước đó. Chờ đối soát hoàn tiền.',
                },
              },
            );
            anyReview = true;
            continue;
          }

          await this.paymentsRepository.model.updateMany(
            {
              bookingId: alloc.bookingId,
              contractIntentKey: alloc.contractIntentKey,
              paymentCode: { $ne: childPaymentCode },
              status: PaymentStatus.Pending,
            },
            {
              $set: {
                status: PaymentStatus.Cancelled,
                supersededAt: now,
                supersededReason: 'SUPERSEDED_BY_CHECKOUT_SESSION',
              },
              $unset: { contractIntentKey: 1 },
            },
          );
        }

        let childPayment =
          await this.paymentsRepository.findPaymentByCode(childPaymentCode);

        if (!childPayment) {
          childPayment = await this.paymentsRepository.createPayment({
            bookingId: alloc.bookingId,
            relatedBookingIds: [],
            checkoutSessionId: sessionDoc._id,
            payosAnchorPaymentId: anchorPayment._id,
            paymentCode: childPaymentCode,
            amount: alloc.amount,
            purpose: alloc.purpose,
            paymentMethod: anchorPayment.paymentMethod,
            status: isAllocV2 ? PaymentStatus.Pending : PaymentStatus.Success,
            paidAt: isAllocV2 ? null : now,
            contractBinding: isAllocV2 ? (alloc.contractBinding ?? null) : null,
            contractIntentKey:
              isAllocV2 && alloc.contractIntentKey
                ? alloc.contractIntentKey
                : null,
            // The child is an allocation ledger, not a second PayOS request.
            // Leaving payos empty prevents a fake orderCode from being used
            // by cancellation/refund code.
            payos: null,
          });
        }

        alloc.childPaymentId = childPayment._id;

        if (isAllocV2) {
          const confirmedChild = await this.confirmV2Payment(
            childPayment,
            relBooking,
          );
          const refreshedBooking = await this.bookingModel
            .findById(alloc.bookingId)
            .lean();
          if (
            confirmedChild.needsManualReview ||
            refreshedBooking?.paymentReviewRequired
          ) {
            alloc.status = CheckoutAllocationStatus.ReviewRequired;
            alloc.errorCode =
              refreshedBooking?.paymentReviewReason ||
              confirmedChild.lastError ||
              'V2_FINALIZATION_REVIEW';
            anyReview = true;
          } else {
            alloc.status = CheckoutAllocationStatus.Finalized;
            alloc.errorCode = undefined;
          }
        } else {
          if (relBooking.status === BookingStatus.Cancelled) {
            await this.paymentsRepository.model.updateOne(
              { _id: childPayment._id },
              {
                $set: {
                  status: PaymentStatus.Success,
                  needsManualReview: true,
                  paidAt: now,
                },
              },
            );
            await this.bookingModel.updateOne(
              { _id: alloc.bookingId },
              {
                $set: {
                  paymentReviewRequired: true,
                  paymentReviewReason:
                    'Thanh toán ghi nhận sau khi đơn đã hủy. Hệ thống tự động xếp hàng hoàn tiền.',
                },
              },
            );
            try {
              const intents = await this.createRefundIntents(
                alloc.bookingId,
                alloc.amount,
                'LATE_PAYMENT_CLOSED_BOOKING',
              );
              for (const intent of intents) {
                this.executeRefundIntent(intent.paymentCode).catch((err) =>
                  this.logger.warn(
                    `Thực thi hoàn tiền trễ ${intent.paymentCode} lỗi: ${err}`,
                  ),
                );
              }
            } catch (refundErr) {
              this.logger.error(
                `Lỗi tạo refund intent cho allocation ${alloc.bookingId}:`,
                refundErr,
              );
            }
            alloc.status = CheckoutAllocationStatus.ReviewRequired;
            alloc.errorCode = 'LATE_PAYMENT_CLOSED_BOOKING';
            anyReview = true;
          } else {
            if (childPayment.status !== PaymentStatus.Success) {
              childPayment =
                (await this.paymentsRepository.confirmPayment(
                  childPayment.paymentCode,
                )) || childPayment;
            }
            await this.finalizeAfterPayment(childPayment);
            const refreshedBooking = await this.bookingModel
              .findById(alloc.bookingId)
              .lean();
            if (refreshedBooking?.paymentReviewRequired) {
              alloc.status = CheckoutAllocationStatus.ReviewRequired;
              alloc.errorCode =
                refreshedBooking.paymentReviewReason || 'FINALIZATION_REVIEW';
              anyReview = true;
            } else {
              alloc.status = CheckoutAllocationStatus.Finalized;
              alloc.errorCode = undefined;
            }
          }
        }
      } catch (err: any) {
        anyReview = true;
        const errMsg =
          typeof err?.message === 'string' && err.message.trim()
            ? err.message.slice(0, 160)
            : 'ALLOCATION_FINALIZATION_FAILED';
        alloc.status = CheckoutAllocationStatus.ReviewRequired;
        alloc.errorCode = errMsg;
        await this.bookingModel.updateOne(
          { _id: alloc.bookingId },
          {
            $set: {
              paymentReviewRequired: true,
              paymentReviewReason: errMsg,
            },
          },
        );
        this.logger.error(
          `Allocation ${alloc.bookingId} trong CheckoutSession ${sessionDoc.sessionCode} cần kiểm tra thủ công: ${errMsg}`,
        );
      }
    }

    sessionDoc.status = anyReview
      ? CheckoutSessionStatus.PartialReview
      : CheckoutSessionStatus.Finalized;
    await sessionDoc.save();

    const updatedAnchor = await this.paymentsRepository.model.findOneAndUpdate(
      { _id: anchorPayment._id },
      { $set: { needsManualReview: anyReview } },
      { new: true },
    );

    return updatedAnchor || anchorPayment;
  }

  private async failCheckoutSession(
    anchorPayment: PaymentDocument,
    status: PaymentStatus.Failed | PaymentStatus.Cancelled,
  ): Promise<PaymentDocument> {
    const sessionDoc = (await this.checkoutSessionModel!.findById(
      anchorPayment.checkoutSessionId,
    )) as CheckoutSessionDocument | null;

    const existing = await this.paymentsRepository.findPaymentByCode(
      anchorPayment.paymentCode,
    );
    if (!existing) throw new NotFoundException('Payment not found');
    if (existing.status === status) return existing;
    if (existing.status !== PaymentStatus.Pending) {
      throw new BadRequestException(
        `Cannot fail payment with status: ${existing.status}`,
      );
    }

    const updatedPayment = await this.paymentsRepository.updatePendingStatus(
      anchorPayment.paymentCode,
      status,
    );
    const releasedStatus =
      status === PaymentStatus.Cancelled ? 'CANCELLED' : 'EXPIRED';
    const now = new Date();

    if (sessionDoc) {
      for (const alloc of sessionDoc.allocations) {
        try {
          const booking = await this.bookingModel.findById(alloc.bookingId);
          if (!booking || booking.status !== BookingStatus.PendingPayment) {
            alloc.status = CheckoutAllocationStatus.Failed;
            continue;
          }
          const txSession = await this.bookingModel.db.startSession();
          try {
            await txSession.withTransaction(async () => {
              await this.bookingModel.updateOne(
                { _id: booking._id, status: BookingStatus.PendingPayment },
                {
                  $set: { status: BookingStatus.Cancelled },
                  $push: {
                    statusTimeline: {
                      status: BookingStatus.Cancelled,
                      changedAt: now,
                      note:
                        status === PaymentStatus.Cancelled
                          ? 'Thanh toán gộp đã bị hủy'
                          : 'Thanh toán gộp thất bại hoặc hết hạn',
                    },
                  },
                },
                { session: txSession },
              );
              await this.bookingModel.db
                .model('BookingSchedule')
                .updateMany(
                  { bookingId: booking._id, status: 'HELD' },
                  { $set: { status: releasedStatus } },
                  { session: txSession },
                );
              await this.bookingModel.db
                .model('InventoryReservation')
                .updateMany(
                  { bookingId: booking._id, status: 'TEMP_RESERVED' },
                  { $set: { status: releasedStatus }, $unset: { expiresAt: 1 } },
                  { session: txSession },
                );
              await this.releaseBookingSlotLeases(
                booking._id,
                txSession,
                status === PaymentStatus.Cancelled ? 'CANCELLED' : 'EXPIRED',
              );
              await this.promotionsService.releaseVoucher(
                booking._id,
                txSession,
              );
            });
          } finally {
            await txSession.endSession();
          }
          alloc.status = CheckoutAllocationStatus.Failed;
        } catch (err) {
          this.logger.warn(
            `Không thể giải phóng booking ${alloc.bookingId} khi fail CheckoutSession:`,
            err,
          );
        }
      }
      sessionDoc.status =
        status === PaymentStatus.Cancelled
          ? CheckoutSessionStatus.Cancelled
          : CheckoutSessionStatus.Failed;
      await sessionDoc.save();
    }

    return updatedPayment || existing;
  }

  private async getCheckoutSessionStatus(
    payment: PaymentDocument,
    primaryBooking: Booking & { _id: Types.ObjectId },
  ) {
    const sessionDoc = (await this.checkoutSessionModel!.findById(
      payment.checkoutSessionId,
    ).lean()) as CheckoutSession | null;

    if (!sessionDoc) {
      const needsManualReview = Boolean(
        payment.needsManualReview || primaryBooking.paymentReviewRequired,
      );
      return {
        paymentCode: payment.paymentCode,
        paymentStatus: payment.status,
        bookingId: primaryBooking._id.toString(),
        bookingCode: primaryBooking.bookingCode ?? '',
        bookingType: primaryBooking.bookingType,
        bookingStatus: primaryBooking.status,
        bookingPaymentStatus: primaryBooking.paymentSummary?.paymentStatus,
        confirmed:
          (primaryBooking.status === BookingStatus.Confirmed ||
            primaryBooking.status === BookingStatus.DepositPaid) &&
          !needsManualReview,
        needsManualReview,
        reviewReason:
          primaryBooking.paymentReviewReason ?? payment.lastError ?? null,
        contractFlowVersion: primaryBooking.contractFlowVersion ?? null,
        paymentMethod: payment.paymentMethod,
        amount: payment.amount,
        checkoutUrl:
          payment.status === PaymentStatus.Pending
            ? this.resolvePendingCheckoutUrl(payment)
            : null,
      };
    }

    const bookingIds = sessionDoc.allocations.map((a) => a.bookingId);
    const bookings = (await this.bookingModel
      .find({ _id: { $in: bookingIds } })
      .lean()) as Array<Booking & { _id: Types.ObjectId }>;
    const bookingMap = new Map(bookings.map((b) => [b._id.toString(), b]));

    const allocationDetails = sessionDoc.allocations.map((a) => {
      const b = bookingMap.get(a.bookingId.toString());
      const allocReview =
        a.status === CheckoutAllocationStatus.ReviewRequired ||
        Boolean(b?.paymentReviewRequired);
      const allocConfirmed =
        a.status === CheckoutAllocationStatus.Finalized &&
        (b?.status === BookingStatus.Confirmed ||
          b?.status === BookingStatus.DepositPaid) &&
        !allocReview;
      return {
        bookingId: a.bookingId.toString(),
        bookingCode: b?.bookingCode ?? a.bookingCode ?? '',
        bookingType: b?.bookingType ?? null,
        bookingStatus: b?.status ?? BookingStatus.PendingPayment,
        purpose: a.purpose,
        amount: a.amount,
        status: a.status,
        confirmed: allocConfirmed,
        needsManualReview: allocReview,
        reviewReason: b?.paymentReviewReason ?? a.errorCode ?? null,
        contractFlowVersion: b?.contractFlowVersion ?? a.contractFlowVersion ?? null,
      };
    });

    const anyReview = Boolean(
      payment.needsManualReview ||
        sessionDoc.status === CheckoutSessionStatus.PartialReview ||
        allocationDetails.some((d) => d.needsManualReview),
    );
    const allConfirmed =
      allocationDetails.length > 0 &&
      allocationDetails.every((d) => d.confirmed);
    const firstReviewReason =
      allocationDetails.find((d) => d.reviewReason)?.reviewReason ??
      payment.lastError ??
      null;

    return {
      paymentCode: payment.paymentCode,
      paymentStatus: payment.status,
      checkoutSessionId: sessionDoc.sessionCode,
      checkoutSessionStatus: sessionDoc.status,
      bookingId: primaryBooking._id.toString(),
      bookingCode: allocationDetails
        .map((d) => d.bookingCode)
        .filter(Boolean)
        .join(', '),
      bookingType: primaryBooking.bookingType,
      bookingStatus: primaryBooking.status,
      bookingPaymentStatus: primaryBooking.paymentSummary?.paymentStatus,
      confirmed: allConfirmed && !anyReview,
      needsManualReview: anyReview,
      reviewReason: firstReviewReason,
      contractFlowVersion: primaryBooking.contractFlowVersion ?? null,
      paymentMethod: payment.paymentMethod,
      amount: payment.amount,
      allocations: allocationDetails,
      checkoutUrl:
        payment.status === PaymentStatus.Pending
          ? this.resolvePendingCheckoutUrl(payment)
          : null,
    };
  }

  async isCheckoutSessionV2(
    checkoutSessionId?: Types.ObjectId | string | null,
  ): Promise<{ isV2: boolean; currency: string }> {
    if (!checkoutSessionId || !this.checkoutSessionModel) {
      return { isV2: false, currency: 'VND' };
    }
    const sessionDoc = (await this.checkoutSessionModel
      .findById(checkoutSessionId)
      .lean()) as CheckoutSession | null;
    if (!sessionDoc) return { isV2: false, currency: 'VND' };
    const isV2 = sessionDoc.allocations.some(
      (a) => a.contractFlowVersion === 2 && Boolean(a.contractBinding),
    );
    return { isV2, currency: sessionDoc.currency || 'VND' };
  }
}
