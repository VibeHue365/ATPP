import { Inject, Injectable, Logger, Optional, forwardRef } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  PaymentOutbox,
  PaymentOutboxDocument,
  PaymentOutboxEventType,
  PaymentOutboxStatus,
} from '../schemas/payment-outbox.schema';
import { MockBankingService } from './mock-banking.service';
import { RefundWorkflowService } from './refund-workflow.service';
import { PaymentsService } from './payments.service';

export interface EnqueueOutboxInput {
  idempotencyKey: string;
  eventType: PaymentOutboxEventType;
  bookingId: Types.ObjectId | string;
  payload: Record<string, any>;
}

@Injectable()
export class PaymentOutboxService {
  private readonly logger = new Logger(PaymentOutboxService.name);

  constructor(
    @InjectModel(PaymentOutbox.name)
    private readonly outboxModel: Model<PaymentOutbox>,
    @Optional()
    private readonly bankingService?: MockBankingService,
    @Optional()
    @Inject(forwardRef(() => RefundWorkflowService))
    private readonly refundWorkflowService?: RefundWorkflowService,
    @Optional()
    @Inject(forwardRef(() => PaymentsService))
    private readonly paymentsService?: PaymentsService,
  ) {}

  async enqueue(
    input: EnqueueOutboxInput,
    session?: ClientSession,
  ): Promise<void> {
    const bookingObjectId =
      typeof input.bookingId === 'string'
        ? new Types.ObjectId(input.bookingId)
        : input.bookingId;

    await this.outboxModel.updateOne(
      { idempotencyKey: input.idempotencyKey },
      {
        $setOnInsert: {
          idempotencyKey: input.idempotencyKey,
          eventType: input.eventType,
          bookingId: bookingObjectId,
          payload: input.payload,
          status: PaymentOutboxStatus.Pending,
          attempts: 0,
          nextRunAt: new Date(),
        },
      },
      { upsert: true, session },
    );
  }

  async dispatchNow(idempotencyKey: string): Promise<boolean> {
    const claimed = (await this.outboxModel.findOneAndUpdate(
      {
        idempotencyKey,
        status: { $in: [PaymentOutboxStatus.Pending, PaymentOutboxStatus.Failed] },
        attempts: { $lt: 5 },
      },
      {
        $set: { status: PaymentOutboxStatus.Processing },
        $inc: { attempts: 1 },
      },
      { new: true },
    )) as PaymentOutboxDocument | null;

    if (!claimed) return false;
    return this.executeClaimed(claimed);
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async processPending(): Promise<number> {
    const now = new Date();
    const candidates = (await this.outboxModel
      .find({
        status: { $in: [PaymentOutboxStatus.Pending, PaymentOutboxStatus.Failed] },
        nextRunAt: { $lte: now },
        attempts: { $lt: 5 },
      })
      .sort({ nextRunAt: 1 })
      .limit(20)
      .exec()) as PaymentOutboxDocument[];

    let processed = 0;
    for (const item of candidates) {
      const ok = await this.dispatchNow(item.idempotencyKey);
      if (ok) processed++;
    }
    return processed;
  }

  private async executeClaimed(item: PaymentOutboxDocument): Promise<boolean> {
    try {
      if (item.eventType === PaymentOutboxEventType.CancelPenaltyTransfer) {
        if (!this.bankingService) {
          throw new Error('BANKING_SERVICE_UNAVAILABLE');
        }
        const {
          bankName,
          accountNumber,
          accountHolder,
          amount,
          transferRef,
        } = item.payload || {};
        const transferRes = await this.bankingService.executeAutoTransfer(
          bankName,
          accountNumber,
          accountHolder,
          Number(amount || 0),
          transferRef,
        );
        if (transferRes && transferRes.success === false) {
          throw new Error(transferRes.error || 'AUTO_TRANSFER_FAILED');
        }
      } else if (
        item.eventType === PaymentOutboxEventType.CancelRefundRequest
      ) {
        if (!this.refundWorkflowService) {
          throw new Error('REFUND_WORKFLOW_UNAVAILABLE');
        }
        await this.refundWorkflowService.createFromCancellation(
          item.payload as any,
        );
      } else if (
        item.eventType === PaymentOutboxEventType.CancelRefundIntent
      ) {
        if (!this.paymentsService) {
          throw new Error('PAYMENTS_SERVICE_UNAVAILABLE');
        }
        const paymentCode = String(item.payload?.paymentCode || '');
        if (!paymentCode) {
          throw new Error('REFUND_PAYMENT_CODE_MISSING');
        }
        await this.paymentsService.executeRefundIntent(paymentCode);
      }

      await this.outboxModel.updateOne(
        { _id: item._id },
        {
          $set: {
            status: PaymentOutboxStatus.Done,
            processedAt: new Date(),
            lastError: null,
          },
        },
      );
      return true;
    } catch (err: any) {
      const message =
        typeof err?.message === 'string'
          ? err.message.slice(0, 300)
          : 'OUTBOX_EXECUTION_FAILED';
      const backoffMs = Math.min(60_000 * Math.pow(2, item.attempts), 1_800_000);
      await this.outboxModel.updateOne(
        { _id: item._id },
        {
          $set: {
            status: PaymentOutboxStatus.Failed,
            lastError: message,
            nextRunAt: new Date(Date.now() + backoffMs),
          },
        },
      );
      this.logger.warn(
        `PaymentOutbox ${item.idempotencyKey} failed (attempt ${item.attempts}): ${message}`,
      );
      return false;
    }
  }
}
