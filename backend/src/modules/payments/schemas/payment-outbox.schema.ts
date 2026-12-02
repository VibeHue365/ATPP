import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type PaymentOutboxDocument = HydratedDocument<PaymentOutbox>;

export enum PaymentOutboxEventType {
  CancelPenaltyTransfer = 'CANCEL_PENALTY_TRANSFER',
  CancelRefundRequest = 'CANCEL_REFUND_REQUEST',
  CancelRefundIntent = 'CANCEL_REFUND_INTENT',
}

export enum PaymentOutboxStatus {
  Pending = 'PENDING',
  Processing = 'PROCESSING',
  Done = 'DONE',
  Failed = 'FAILED',
}

@Schema({ collection: 'payment_outbox', timestamps: true })
export class PaymentOutbox {
  @Prop({ required: true, unique: true })
  idempotencyKey: string;

  @Prop({ type: String, enum: PaymentOutboxEventType, required: true })
  eventType: PaymentOutboxEventType;

  @Prop({ type: Types.ObjectId, ref: 'Booking', required: true, index: true })
  bookingId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  payload: Record<string, any>;

  @Prop({
    type: String,
    enum: PaymentOutboxStatus,
    default: PaymentOutboxStatus.Pending,
    index: true,
  })
  status: PaymentOutboxStatus;

  @Prop({ default: 0 })
  attempts: number;

  @Prop({ default: () => new Date(), index: true })
  nextRunAt: Date;

  @Prop({ type: String, default: null })
  lastError?: string | null;

  @Prop({ type: Date, default: null })
  processedAt?: Date | null;
}

export const PaymentOutboxSchema = SchemaFactory.createForClass(PaymentOutbox);
PaymentOutboxSchema.index({ status: 1, nextRunAt: 1 });
