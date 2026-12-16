import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, ClientSession } from 'mongoose';
import {
  SecurityRequestContext,
  SecurityLogService,
} from '../../auth/services/security-log.service';
import { AdminAuditAction } from '../../auth/schemas/admin-audit-log.schema';
import {
  Booking,
  BookingStatus,
  PaymentStatus as BookingPaymentStatus,
} from '../../bookings/schemas/booking.schema';
import { BookingItem } from '../../bookings/schemas/booking-item.schema';
import { Payment, PaymentStatus } from '../../payments/schemas/payment.schema';
import { Provider } from '../../providers/schemas/provider.schema';
import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationType } from '../../notifications/schemas/notification.schema';
import { SETTLEMENT_ERROR_CODES } from '../constants/settlement-error-codes';
import { SettlementStatus } from '../constants/settlement-status.enum';
import {
  HoldSettlementDto,
  MarkSettlementSettledDto,
  RegenerateSettlementsDto,
  RejectSettlementDto,
  ReleaseSettlementDto,
  AutoPayoutSettlementDto,
} from '../dto/settlement.dto';
import {
  SettlementTransfer,
  SettlementTransferStatus,
} from '../../payments/schemas/settlement-transfer.schema';
import { MockBankingService } from '../../payments/services/mock-banking.service';
import { Settlement } from '../schemas/settlement.schema';
import {
  PayoutRequest,
  PayoutRequestStatus,
} from '../schemas/payout-request.schema';
import { SettlementAdjustment } from '../schemas/settlement-adjustment.schema';
import { SettlementCalculationService } from './settlement-calculation.service';
import { SettlementCodeService } from './settlement-code.service';

@Injectable()
export class SettlementsService {
  constructor(
    @InjectModel(Settlement.name)
    private readonly settlementModel: Model<Settlement>,
    @InjectModel(Booking.name)
    private readonly bookingModel: Model<Booking>,
    @InjectModel(BookingItem.name)
    private readonly bookingItemModel: Model<BookingItem>,
    @InjectModel(Payment.name)
    private readonly paymentModel: Model<Payment>,
    @InjectModel(SettlementAdjustment.name)
    private readonly adjustmentModel: Model<SettlementAdjustment>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<Provider>,
    private readonly calculationService: SettlementCalculationService,
    private readonly codeService: SettlementCodeService,
    private readonly securityLogService: SecurityLogService,
    private readonly notificationsService: NotificationsService,
    @Optional()
    private readonly mockBankingService?: MockBankingService,
    @Optional()
    @InjectModel(SettlementTransfer.name)
    private readonly settlementTransferModel?: Model<SettlementTransfer>,
    @Optional()
    @InjectModel(PayoutRequest.name)
    private readonly payoutRequestModel?: Model<PayoutRequest>,
  ) {}

  async createSettlementsForBooking(bookingId: string): Promise<Settlement[]> {
    const bookingObjectId = this.toObjectId(bookingId);
    const booking = await this.bookingModel.findById(bookingObjectId);

    if (!booking) {
      throw new NotFoundException(SETTLEMENT_ERROR_CODES.BookingNotFound);
    }

    if (!this.isEligibleForSettlement(booking)) {
      throw new BadRequestException(SETTLEMENT_ERROR_CODES.BookingNotCompleted);
    }

    const validPaymentStatuses = [
      BookingPaymentStatus.Paid,
      BookingPaymentStatus.PartiallyPaid,
      BookingPaymentStatus.Refunded,
    ];
    const isPaid =
      validPaymentStatuses.includes(booking.paymentSummary?.paymentStatus) &&
      (booking.paymentSummary?.totalPaid || 0) > 0;
    if (!isPaid) {
      throw new BadRequestException(SETTLEMENT_ERROR_CODES.BookingNotPaid);
    }

    const items = await this.loadBookingItems(bookingObjectId);
    if (items.length === 0) {
      throw new BadRequestException(SETTLEMENT_ERROR_CODES.NoBookingItems);
    }

    const existing = await this.settlementModel.find({
      bookingId: bookingObjectId,
    });
    const existingProviderMap = new Map(
      existing.map((s) => [s.providerId.toString(), s]),
    );

    const latestPayment = await this.paymentModel
      .findOne({
        bookingId: bookingObjectId,
        status: PaymentStatus.Success,
      })
      .sort({ paidAt: -1, createdAt: -1 });

    const payloads =
      await this.calculationService.calculateSettlementsForBooking(
        {
          _id: booking._id,
          bookingCode: booking.bookingCode,
          status: booking.status,
          paymentSummary: booking.paymentSummary,
        },
        items,
        latestPayment
          ? {
              _id: latestPayment._id,
              amount: latestPayment.amount,
              status: latestPayment.status,
              paidAt: latestPayment.paidAt,
            }
          : null,
        false,
      );

    const missingPayloads = payloads.filter(
      (p) => !existingProviderMap.has(p.providerId.toString()),
    );

    if (missingPayloads.length === 0) {
      return existing;
    }

    const settlementCodes: string[] = [];
    const documents = [];
    for (const payload of missingPayloads) {
      const settlementCode = await this.codeService.generateSettlementCode();
      settlementCodes.push(settlementCode);
      documents.push({ settlementCode, ...payload });
    }

    try {
      const created = await this.settlementModel.insertMany(documents, {
        ordered: false,
      });
      await this.markGenerationSuccess(bookingObjectId);
      await this.auditCreated(created);

      // Tự động cộng khoản phạt quá hạn / bồi thường cọc (nếu có) vào Settlement vừa tạo
      const overdue = (booking as any).overdueTracking;
      const overdueComp =
        overdue?.reversedAt && (overdue?.calculatedLateFee || 0) > 0
          ? Number(overdue.calculatedLateFee)
          : booking.status === BookingStatus.LostItem &&
              (overdue?.walletCreditedAmount || 0) > 0
            ? Number(overdue.walletCreditedAmount)
            : 0;
      if (overdueComp > 0 && created.length > 0) {
        await this.applyCompensationForBooking(
          bookingId,
          created[0].providerId,
          overdueComp,
          `Bồi thường cọc quá hạn (+${overdueComp.toLocaleString('vi-VN')}đ)`,
        );
      }
    } catch (error) {
      if (!this.isDuplicateKeyError(error)) {
        await this.settlementModel.deleteMany({
          settlementCode: { $in: settlementCodes },
        });
        await this.markGenerationFailure(bookingObjectId, error);
        throw new BadRequestException(SETTLEMENT_ERROR_CODES.GenerationFailed);
      }
    }

    return this.settlementModel
      .find({ bookingId: bookingObjectId })
      .sort({ providerId: 1 });
  }

  async regenerateSettlementsForBooking(
    bookingId: string,
    actorId: string,
    dto: RegenerateSettlementsDto,
    context?: SecurityRequestContext,
  ): Promise<Settlement[]> {
    const bookingObjectId = this.toObjectId(bookingId);
    const booking = await this.bookingModel.findById(bookingObjectId);

    if (!booking) {
      throw new NotFoundException(SETTLEMENT_ERROR_CODES.BookingNotFound);
    }

    if (booking.status !== BookingStatus.Completed) {
      throw new BadRequestException(SETTLEMENT_ERROR_CODES.BookingNotCompleted);
    }

    const items = await this.loadBookingItems(bookingObjectId);
    const distinctProviderCount = this.countDistinctProviders(items);
    const existing = await this.assertNoPartialStateOrReturnExisting(
      bookingObjectId,
      distinctProviderCount,
    );

    if (existing) {
      return existing;
    }

    const settlements = await this.createSettlementsForBooking(bookingId);
    await this.auditMany(
      settlements,
      actorId,
      AdminAuditAction.SettlementRegenerated,
      dto.reason,
      context,
    );

    return settlements;
  }

  async holdSettlement(
    actorId: string,
    settlementId: string,
    dto: HoldSettlementDto,
    context?: SecurityRequestContext,
  ): Promise<Settlement> {
    const id = this.toObjectId(settlementId);
    const before = await this.findByIdOrThrow(id);
    const settlement = await this.settlementModel.findOneAndUpdate(
      { _id: id, status: SettlementStatus.ReadyToSettle },
      {
        $set: {
          status: SettlementStatus.OnHold,
          holdReason: dto.reason,
        },
      },
      { new: true },
    );

    if (!settlement) {
      throw new BadRequestException(
        SETTLEMENT_ERROR_CODES.StatusTransitionInvalid,
      );
    }

    await this.auditOne(
      settlement,
      actorId,
      AdminAuditAction.SettlementHeld,
      dto.reason,
      context,
      before,
    );

    await this.notifyProvider(
      settlement,
      'Yêu cầu chi trả đang tạm giữ',
      `Khoản chi trả ${settlement.settlementCode} trị giá ${(settlement.payableAmount ?? 0).toLocaleString('vi-VN')}đ đang được tạm giữ. Lý do: ${dto.reason}`,
    );

    return settlement;
  }

  async releaseSettlement(
    actorId: string,
    settlementId: string,
    dto: ReleaseSettlementDto,
    context?: SecurityRequestContext,
  ): Promise<Settlement> {
    const id = this.toObjectId(settlementId);
    const before = await this.findByIdOrThrow(id);
    const settlement = await this.settlementModel.findOneAndUpdate(
      { _id: id, status: SettlementStatus.OnHold },
      {
        $set: {
          status: SettlementStatus.ReadyToSettle,
          holdReason: null,
        },
      },
      { new: true },
    );

    if (!settlement) {
      throw new BadRequestException(
        SETTLEMENT_ERROR_CODES.StatusTransitionInvalid,
      );
    }

    await this.auditOne(
      settlement,
      actorId,
      AdminAuditAction.SettlementReleased,
      dto.reason,
      context,
      before,
    );

    await this.notifyProvider(
      settlement,
      'Yêu cầu chi trả đã được phê duyệt',
      `Khoản chi trả ${settlement.settlementCode} trị giá ${(settlement.payableAmount ?? 0).toLocaleString('vi-VN')}đ đã sẵn sàng để thanh toán.`,
    );

    return settlement;
  }

  async rejectSettlement(
    actorId: string,
    settlementId: string,
    dto: RejectSettlementDto,
    context?: SecurityRequestContext,
  ): Promise<Settlement> {
    const id = this.toObjectId(settlementId);
    const before = await this.findByIdOrThrow(id);
    const settlement = await this.settlementModel.findOneAndUpdate(
      {
        _id: id,
        status: {
          $in: [SettlementStatus.ReadyToSettle, SettlementStatus.OnHold],
        },
      },
      {
        $set: {
          status: SettlementStatus.Cancelled,
          holdReason: dto.reason,
        },
      },
      { new: true },
    );

    if (!settlement) {
      throw new BadRequestException(
        SETTLEMENT_ERROR_CODES.StatusTransitionInvalid,
      );
    }

    await this.auditOne(
      settlement,
      actorId,
      AdminAuditAction.SettlementCancelled,
      dto.reason,
      context,
      before,
    );
    await this.notifyProvider(
      settlement,
      'Yêu cầu chi trả đã bị từ chối',
      `Khoản chi trả ${settlement.settlementCode} trị giá ${(settlement.payableAmount ?? 0).toLocaleString('vi-VN')}đ đã bị từ chối. Lý do: ${dto.reason}`,
    );

    return settlement;
  }

  async markSettled(
    actorId: string | null,
    settlementId: string,
    dto: MarkSettlementSettledDto,
    context?: SecurityRequestContext,
  ): Promise<Settlement> {
    const id = this.toObjectId(settlementId);
    const before = await this.findByIdOrThrow(id);
    const session = await this.settlementModel.db.startSession();
    let settlement: Settlement | null = null;
    let adjustmentAmount = 0;

    try {
      await session.withTransaction(async () => {
        adjustmentAmount = await this.applyPendingAdjustments(
          before,
          session,
        );
        settlement = await this.settlementModel.findOneAndUpdate(
          {
            _id: id,
            status: SettlementStatus.ReadyToSettle,
            payableAmount: { $gte: 0 },
          },
          {
            $set: {
              status: SettlementStatus.Settled,
              settledBy: actorId ? this.toObjectId(actorId) : null,
              settledAt: new Date(),
              walletDebitedAt: new Date(),
              payoutReference: dto.payoutReference ?? null,
              note:
                [
                  dto.note,
                  adjustmentAmount > 0
                    ? `Applied refund adjustment: ${adjustmentAmount}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' | ') || null,
            },
          },
          { new: true, session },
        );

        if (!settlement) {
          throw new BadRequestException(
            SETTLEMENT_ERROR_CODES.StatusTransitionInvalid,
          );
        }

        // Trừ đúng số tiền đã cộng ví trước đó
        const creditedAmount = settlement.walletCreditedAmount ?? 0;
        if (creditedAmount > 0) {
          const providerModel = this.settlementModel.db.model('Provider');
          await providerModel.updateOne(
            { _id: settlement.providerId },
            {
              $inc: {
                'wallet.availableBalance': -creditedAmount,
              },
              $set: {
                'wallet.lastUpdatedAt': new Date(),
              },
            },
            { session },
          );
        }
      });
    } finally {
      await session.endSession();
    }

    await this.auditOne(
      settlement!,
      actorId,
      AdminAuditAction.SettlementMarkedSettled,
      dto.note ?? dto.payoutReference ?? null,
      context,
      before,
    );

    await this.notifyProvider(
      settlement!,
      'Chi trả thành công',
      `Khoản chi trả ${settlement!.settlementCode} trị giá ${(settlement!.payableAmount ?? 0).toLocaleString('vi-VN')}đ đã được thanh toán thành công.${dto.payoutReference ? ` Mã giao dịch: ${dto.payoutReference}.` : ''}`,
    );

    return settlement!;
  }

  async autoPayout(
    actorId: string | null,
    settlementId: string,
    dto: AutoPayoutSettlementDto,
    context?: SecurityRequestContext,
  ): Promise<{ settlement: Settlement; transfer: { transactionReference: string; bankName: string; accountNumberMasked: string; accountHolder: string } }> {
    const id = this.toObjectId(settlementId);
    const before = await this.findByIdOrThrow(id);
    if (before.status !== SettlementStatus.ReadyToSettle || before.payableAmount < 0) {
      throw new BadRequestException(SETTLEMENT_ERROR_CODES.StatusTransitionInvalid);
    }

    const provider = await this.providerModel
      .findById(before.providerId)
      .select('+paymentAccounts')
      .lean();
    if (!provider) {
      throw new NotFoundException('Không tìm thấy nhà cung cấp');
    }

    const accounts = provider.paymentAccounts || [];
    const activeAccount =
      accounts.find((acc) => acc.isDefault && acc.status === 'ACTIVE') ||
      accounts.find((acc) => acc.isDefault) ||
      accounts[0];

    if (!activeAccount || !activeAccount.bankName || !(activeAccount.accountNumber || activeAccount.accountNumberMasked)) {
      throw new BadRequestException(
        'Nhà cung cấp chưa cập nhật thông tin tài khoản ngân hàng nhận giải ngân.',
      );
    }

    const adjustmentAmount = await this.applyPendingAdjustments(before);
    const refreshed = await this.findByIdOrThrow(id);
    const amountToPay = Math.max(0, refreshed.payableAmount || 0);
    const destinationAccountNumber =
      activeAccount.accountNumber || activeAccount.accountNumberMasked;
    const bankIdentifier = activeAccount.bankCode || activeAccount.bankName;

    let bankTxnId = `AUTO-${before.settlementCode}-${Date.now()}`;
    if (amountToPay > 0 && this.mockBankingService) {
      const transferResult = await this.mockBankingService.executeAutoTransfer(
        bankIdentifier,
        destinationAccountNumber,
        activeAccount.accountHolder,
        amountToPay,
        before.settlementCode,
      );

      if (this.settlementTransferModel) {
        const txRef = transferResult.bankTxnId || `FAIL-${before.settlementCode}-${Date.now()}`;
        await this.settlementTransferModel.create({
          bookingId: before.bookingId,
          providerId: before.providerId,
          amountSent: amountToPay,
          destinationBankAccount: {
            bankName: activeAccount.bankName,
            accountNumber: activeAccount.accountNumberMasked || destinationAccountNumber,
            accountHolder: activeAccount.accountHolder,
          },
          status: transferResult.success
            ? SettlementTransferStatus.Success
            : SettlementTransferStatus.Failed,
          transactionReference: txRef,
          errorMessage: transferResult.error || null,
        });
      }

      if (!transferResult.success) {
        throw new BadRequestException(
          `Chuyển khoản tự động thất bại: ${transferResult.error || 'Lỗi ngân hàng'}`,
        );
      }

      if (transferResult.bankTxnId) {
        bankTxnId = transferResult.bankTxnId;
      }
    }

    const settled = await this.markSettled(
      actorId,
      settlementId,
      {
        payoutReference: bankTxnId,
        note: [
          dto.note || `Auto-payout tới ${activeAccount.bankName} (${activeAccount.accountNumberMasked})`,
          adjustmentAmount > 0 ? `Applied refund adjustment: ${adjustmentAmount}` : null,
        ]
          .filter(Boolean)
          .join(' | '),
      },
      context,
    );

    return {
      settlement: settled,
      transfer: {
        transactionReference: bankTxnId,
        bankName: activeAccount.bankName,
        accountNumberMasked: activeAccount.accountNumberMasked,
        accountHolder: activeAccount.accountHolder,
      },
    };
  }

  async createBulkPayoutRequest(
    providerId: Types.ObjectId,
    note?: string,
  ) {
    if (!this.payoutRequestModel) {
      throw new BadRequestException('PayoutRequest model is not available');
    }
    const provider = await this.providerModel
      .findById(providerId)
      .select('+paymentAccounts')
      .lean();
    if (!provider) {
      throw new NotFoundException('Không tìm thấy nhà cung cấp');
    }

    const accounts = provider.paymentAccounts || [];
    const activeAccount =
      accounts.find((acc) => acc.isDefault && acc.status === 'ACTIVE') ||
      accounts.find((acc) => acc.isDefault) ||
      accounts[0];

    if (
      !activeAccount ||
      !activeAccount.bankName ||
      !(activeAccount.accountNumber || activeAccount.accountNumberMasked)
    ) {
      throw new BadRequestException(
        'Vui lòng cập nhật tài khoản ngân hàng nhận giải ngân trước khi gửi yêu cầu quyết toán.',
      );
    }

    const existingPending = await this.payoutRequestModel
      .findOne({ providerId, status: PayoutRequestStatus.Pending })
      .lean();
    if (existingPending) {
      throw new BadRequestException(
        `Bạn đã có yêu cầu quyết toán (${existingPending.requestCode}) đang chờ Admin duyệt.`,
      );
    }

    const readySettlements = await this.settlementModel
      .find({
        providerId,
        status: SettlementStatus.ReadyToSettle,
        payableAmount: { $gt: 0 },
      })
      .select('_id payableAmount')
      .lean();

    if (readySettlements.length === 0) {
      throw new BadRequestException(
        'Hiện tại bạn không có đơn hàng nào đang chờ quyết toán.',
      );
    }

    const totalAmount = readySettlements.reduce(
      (sum, item) => sum + Number(item.payableAmount || 0),
      0,
    );
    const now = new Date();
    const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const rand = Math.floor(100000 + Math.random() * 900000);
    const requestCode = `REQ-${ymd}-${rand}`;

    try {
      const created = await this.payoutRequestModel.create({
        requestCode,
        providerId,
        settlementIds: readySettlements.map((s) => s._id),
        settlementCount: readySettlements.length,
        totalAmount,
        bankSnapshot: {
          bankName: activeAccount.bankName,
          bankCode: activeAccount.bankCode || null,
          accountNumber: activeAccount.accountNumber || null,
          accountNumberMasked: activeAccount.accountNumberMasked,
          accountHolder: activeAccount.accountHolder,
        },
        status: PayoutRequestStatus.Pending,
        note: note?.trim() || null,
      });

      return created;
    } catch (err: any) {
      if (err?.code === 11000) {
        throw new BadRequestException(
          'Bạn đã có yêu cầu quyết toán đang chờ Admin duyệt.',
        );
      }
      throw err;
    }
  }

  async getProviderPayoutRequests(providerId: Types.ObjectId) {
    if (!this.payoutRequestModel) return { items: [] };
    const items = await this.payoutRequestModel
      .find({ providerId })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    return { items };
  }

  async getAdminPayoutRequests(status?: string) {
    if (!this.payoutRequestModel) {
      return { items: [], pendingCount: 0 };
    }
    const filter: Record<string, unknown> = {};
    if (status && status !== 'ALL') {
      filter.status = status;
    }
    const [items, pendingCount] = await Promise.all([
      this.payoutRequestModel
        .find(filter)
        .populate('providerId', 'businessName paymentAccounts')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
      this.payoutRequestModel.countDocuments({
        status: PayoutRequestStatus.Pending,
      }),
    ]);
    return { items, pendingCount };
  }

  async approveBulkPayoutRequest(
    actorId: string,
    requestId: string,
    context?: SecurityRequestContext,
  ) {
    if (!this.payoutRequestModel) {
      throw new BadRequestException('PayoutRequest model is not available');
    }
    const reqDoc = await this.payoutRequestModel.findById(
      this.toObjectId(requestId),
    );
    if (!reqDoc) {
      throw new NotFoundException('Không tìm thấy yêu cầu quyết toán');
    }
    if (reqDoc.status !== PayoutRequestStatus.Pending) {
      throw new BadRequestException('Yêu cầu quyết toán này đã được xử lý trước đó.');
    }

    const payoutReferences: string[] = [];
    let settledCount = 0;

    for (const sid of reqDoc.settlementIds) {
      const st = await this.settlementModel.findById(sid).lean();
      if (!st || st.status !== SettlementStatus.ReadyToSettle) {
        continue;
      }
      const res = await this.autoPayout(
        actorId,
        sid.toString(),
        { note: `Duyệt từ yêu cầu ${reqDoc.requestCode}` },
        context,
      );
      if (res.transfer?.transactionReference) {
        payoutReferences.push(res.transfer.transactionReference);
      }
      settledCount += 1;
    }

    reqDoc.status = PayoutRequestStatus.Approved;
    reqDoc.processedBy = this.toObjectId(actorId);
    reqDoc.processedAt = new Date();
    reqDoc.payoutReferences = payoutReferences;
    await reqDoc.save();

    return {
      request: reqDoc,
      settledCount,
      payoutReferences,
    };
  }

  async rejectBulkPayoutRequest(
    actorId: string,
    requestId: string,
    reason?: string,
  ) {
    if (!this.payoutRequestModel) {
      throw new BadRequestException('PayoutRequest model is not available');
    }
    const reqDoc = await this.payoutRequestModel.findById(
      this.toObjectId(requestId),
    );
    if (!reqDoc) {
      throw new NotFoundException('Không tìm thấy yêu cầu quyết toán');
    }
    if (reqDoc.status !== PayoutRequestStatus.Pending) {
      throw new BadRequestException('Yêu cầu quyết toán này đã được xử lý trước đó.');
    }

    reqDoc.status = PayoutRequestStatus.Rejected;
    reqDoc.rejectionReason = reason?.trim() || 'Admin từ chối yêu cầu quyết toán';
    reqDoc.processedBy = this.toObjectId(actorId);
    reqDoc.processedAt = new Date();
    await reqDoc.save();

    return { request: reqDoc };
  }

  async runWeeklyAutoPayout(
    actorId: string | null = null,
    context?: SecurityRequestContext,
  ): Promise<{
    totalEligible: number;
    succeededCount: number;
    skippedOrFailedCount: number;
    errors: Array<{ settlementCode: string; reason: string }>;
  }> {
    const readyList = await this.settlementModel
      .find({
        status: SettlementStatus.ReadyToSettle,
        payableAmount: { $gt: 0 },
      })
      .select('_id settlementCode')
      .lean();

    let succeededCount = 0;
    let skippedOrFailedCount = 0;
    const errors: Array<{ settlementCode: string; reason: string }> = [];

    for (const item of readyList) {
      try {
        await this.autoPayout(
          actorId,
          item._id.toString(),
          {
            note: 'Tự động quyết toán định kỳ hàng tuần (Weekly Auto-Payout)',
          },
          context,
        );
        succeededCount += 1;
      } catch (err: unknown) {
        skippedOrFailedCount += 1;
        errors.push({
          settlementCode: item.settlementCode || item._id.toString(),
          reason: err instanceof Error ? err.message : 'Lỗi không xác định',
        });
      }
    }

    return {
      totalEligible: readyList.length,
      succeededCount,
      skippedOrFailedCount,
      errors,
    };
  }

  private async notifyProvider(
    settlement: Settlement,
    title: string,
    content: string,
  ): Promise<void> {
    try {
      const provider = await this.providerModel
        .findById(settlement.providerId)
        .select('userId')
        .lean();
      if (!provider?.userId) return;

      await this.notificationsService.createNotification(
        provider.userId.toString(),
        title,
        content,
        NotificationType.Payment,
        {
          settlementId: (settlement as any)._id,
          settlementCode: settlement.settlementCode,
          status: settlement.status,
        },
      );
    } catch (error) {
      // A notification failure must not roll back a completed financial action.
      console.warn('Settlement notification delivery failed:', error);
    }
  }

  private async applyPendingAdjustments(
    settlement: Settlement,
    session?: ClientSession,
  ): Promise<number> {
    let remainingPayable = settlement.payableAmount;
    let appliedTotal = 0;
    const adjQuery = this.adjustmentModel
      .find({ providerId: settlement.providerId, status: 'PENDING' })
      .sort({ createdAt: 1 });
    if (session && typeof adjQuery.session === 'function') {
      adjQuery.session(session);
    }
    const adjustments = await adjQuery;
    for (const adjustment of adjustments) {
      if (remainingPayable <= 0) break;
      const outstanding = adjustment.amount - (adjustment.appliedAmount || 0);
      const applied = Math.min(remainingPayable, outstanding);
      if (applied <= 0) continue;
      const nextApplied = (adjustment.appliedAmount || 0) + applied;
      await this.adjustmentModel.updateOne(
        {
          _id: adjustment._id,
          status: 'PENDING',
          appliedAmount: adjustment.appliedAmount || 0,
        },
        {
          $set: {
            appliedAmount: nextApplied,
            status: nextApplied >= adjustment.amount ? 'APPLIED' : 'PENDING',
          },
        },
        session ? { session } : undefined,
      );
      remainingPayable -= applied;
      appliedTotal += applied;
    }
    if (appliedTotal > 0) {
      await this.settlementModel.updateOne(
        {
          _id: (settlement as any)._id,
          status: SettlementStatus.ReadyToSettle,
          payableAmount: { $gte: appliedTotal },
        },
        { $inc: { payableAmount: -appliedTotal, refundAmount: appliedTotal } },
        session ? { session } : undefined,
      );
    }
    return appliedTotal;
  }

  async holdSettlementsForBooking(
    bookingId: string,
    reason: string,
    actorId?: string,
    session?: ClientSession,
  ): Promise<void> {
    await this.settlementModel.updateMany(
      {
        bookingId: this.toObjectId(bookingId),
        status: SettlementStatus.ReadyToSettle,
      },
      {
        $set: {
          status: SettlementStatus.OnHold,
          holdReason: reason,
        },
      },
      session ? { session } : undefined,
    );

    if (actorId) {
      const settlements = await this.settlementModel.find({
        bookingId: this.toObjectId(bookingId),
      });
      await this.auditMany(
        settlements,
        actorId,
        AdminAuditAction.SettlementHeld,
        reason,
      );
    }
  }

  async releaseSettlementsForBooking(
    bookingId: string,
    reason: string,
    actorId?: string,
  ): Promise<void> {
    await this.settlementModel.updateMany(
      {
        bookingId: this.toObjectId(bookingId),
        status: SettlementStatus.OnHold,
      },
      {
        $set: {
          status: SettlementStatus.ReadyToSettle,
          holdReason: null,
        },
      },
    );

    if (actorId) {
      const settlements = await this.settlementModel.find({
        bookingId: this.toObjectId(bookingId),
      });
      await this.auditMany(
        settlements,
        actorId,
        AdminAuditAction.SettlementReleased,
        reason,
      );
    }
  }

  async applyCompensationForBooking(
    bookingId: string,
    providerId: string | Types.ObjectId,
    compensationAmount: number,
    note?: string,
  ): Promise<void> {
    if (!compensationAmount || compensationAmount <= 0) return;
    const bookingObjectId = this.toObjectId(bookingId);
    const providerObjectId =
      typeof providerId === 'string' ? this.toObjectId(providerId) : providerId;

    const settlement = await this.settlementModel.findOne({
      bookingId: bookingObjectId,
      providerId: providerObjectId,
    });

    if (!settlement) {
      return;
    }

    const currentCompensation = settlement.compensationAmount || 0;
    const additionalCompensation = Math.max(
      0,
      compensationAmount - currentCompensation,
    );

    settlement.compensationAmount = compensationAmount;
    settlement.payableAmount = Math.max(
      0,
      settlement.netAmount -
        (settlement.refundAmount || 0) -
        (settlement.penaltyAmount || 0) +
        compensationAmount,
    );
    if (note) {
      settlement.note = settlement.note ? `${settlement.note} | ${note}` : note;
    }

    if (settlement.walletCreditedAt && additionalCompensation > 0) {
      const now = new Date();
      settlement.walletCreditedAmount =
        (settlement.walletCreditedAmount || 0) + additionalCompensation;
      await this.providerModel.updateOne(
        { _id: providerObjectId },
        {
          $inc: {
            'wallet.availableBalance': additionalCompensation,
            'wallet.totalEarned': additionalCompensation,
          },
          $set: { 'wallet.lastUpdatedAt': now },
        },
      );
    }

    await settlement.save();
  }

  async cancelSettlementsForBooking(
    bookingId: string,
    reason: string,
    actorId?: string,
  ): Promise<void> {
    await this.settlementModel.updateMany(
      {
        bookingId: this.toObjectId(bookingId),
        status: {
          $in: [SettlementStatus.ReadyToSettle, SettlementStatus.OnHold],
        },
      },
      {
        $set: {
          status: SettlementStatus.Cancelled,
          holdReason: reason,
        },
      },
    );

    if (actorId) {
      const settlements = await this.settlementModel.find({
        bookingId: this.toObjectId(bookingId),
      });
      await this.auditMany(
        settlements,
        actorId,
        AdminAuditAction.SettlementCancelled,
        reason,
      );
    }
  }

  private async loadBookingItems(bookingId: Types.ObjectId) {
    return this.bookingItemModel
      .find({ bookingId })
      .populate('productId')
      .populate('photographyPackageId');
  }

  private countDistinctProviders(
    items: Array<{ providerId: Types.ObjectId }>,
  ): number {
    return new Set(items.map((item) => item.providerId.toString())).size;
  }

  private async assertNoPartialStateOrReturnExisting(
    bookingId: Types.ObjectId,
    distinctProviderCount: number,
  ): Promise<Settlement[] | null> {
    const existing = await this.settlementModel
      .find({ bookingId })
      .sort({ providerId: 1 });

    if (existing.length === 0) {
      return null;
    }

    if (existing.length === distinctProviderCount) {
      return existing;
    }

    throw new BadRequestException(SETTLEMENT_ERROR_CODES.PartialStateDetected);
  }

  private isEligibleForSettlement(booking: Booking): boolean {
    if (booking.status === BookingStatus.Completed) return true;
    if (booking.status !== BookingStatus.Returned) return false;
    if ((booking.bookingType as string) === 'AODAI_RENTAL') return true;
    const isComboPhotoDelivered =
      Boolean(booking.photosApproved) ||
      Boolean((booking as any).photosApproved) ||
      Boolean((booking as any).deliveredPhotos?.length > 0) ||
      Boolean((booking as any).deliveryDriveUrl) ||
      booking.statusTimeline?.some(
        (t) =>
          t.status === BookingStatus.ComboPhotosApproved ||
          t.status === BookingStatus.Completed,
      );
    return (booking.bookingType as string) === 'COMBO' && isComboPhotoDelivered;
  }

  private async markGenerationSuccess(
    bookingId: Types.ObjectId,
  ): Promise<void> {
    await this.bookingModel.updateOne(
      { _id: bookingId },
      {
        $set: { settlementsGeneratedAt: new Date() },
        $unset: {
          settlementGenerationFailedAt: '',
          settlementGenerationError: '',
        },
      },
    );
  }

  private async markGenerationFailure(
    bookingId: Types.ObjectId,
    error: unknown,
  ): Promise<void> {
    await this.bookingModel.updateOne(
      { _id: bookingId },
      {
        $set: {
          settlementGenerationFailedAt: new Date(),
          settlementGenerationError:
            error instanceof Error ? error.message : String(error),
        },
      },
    );
  }

  private async findByIdOrThrow(id: Types.ObjectId): Promise<Settlement> {
    const settlement = await this.settlementModel.findById(id);
    if (!settlement) {
      throw new NotFoundException(SETTLEMENT_ERROR_CODES.NotFound);
    }
    return settlement;
  }

  private async auditCreated(settlements: Settlement[]): Promise<void> {
    await this.auditMany(
      settlements,
      null,
      AdminAuditAction.SettlementCreated,
      'Settlement generated after booking completed',
    );
  }

  private async auditMany(
    settlements: Settlement[],
    actorId: string | null,
    action: AdminAuditAction,
    reason?: string | null,
    context?: SecurityRequestContext,
  ): Promise<void> {
    for (const settlement of settlements) {
      await this.auditOne(settlement, actorId, action, reason, context);
    }
  }

  private async auditOne(
    settlement: Settlement,
    actorId: string | null,
    action: AdminAuditAction,
    reason?: string | null,
    context?: SecurityRequestContext,
    before?: Settlement | null,
  ): Promise<void> {
    await this.securityLogService.recordAdminAudit({
      actorId: actorId ? this.toObjectId(actorId) : null,
      targetSettlementId:
        (settlement as unknown as { _id?: Types.ObjectId })._id ?? null,
      action,
      before: before ? this.toAuditState(before) : null,
      after: this.toAuditState(settlement),
      reason,
      context,
    });
  }

  private toAuditState(settlement: Settlement): Record<string, unknown> {
    return {
      settlementCode: settlement.settlementCode,
      bookingId: settlement.bookingId?.toString(),
      providerId: settlement.providerId?.toString(),
      status: settlement.status,
      grossAmount: settlement.grossAmount,
      commissionAmount: settlement.commissionAmount,
      allocatedPlatformFee: settlement.allocatedPlatformFee,
      netAmount: settlement.netAmount,
      payableAmount: settlement.payableAmount,
      holdReason: settlement.holdReason ?? null,
    };
  }

  private isDuplicateKeyError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: number }).code === 11000
    );
  }

  private toObjectId(id: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid ObjectId');
    }

    return new Types.ObjectId(id);
  }
}
