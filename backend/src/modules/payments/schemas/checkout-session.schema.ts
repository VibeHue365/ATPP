import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { ContractPaymentBinding, PaymentPurpose } from './payment.schema';

export type CheckoutSessionDocument = HydratedDocument<CheckoutSession>;

export enum CheckoutSessionStatus {
  Pending = 'PENDING',
  Paid = 'PAID',
  Finalized = 'FINALIZED',
  PartialReview = 'PARTIAL_REVIEW',
  Failed = 'FAILED',
  Cancelled = 'CANCELLED',
}

export enum CheckoutAllocationStatus {
  Pending = 'PENDING',
  Paid = 'PAID',
  Finalized = 'FINALIZED',
  ReviewRequired = 'REVIEW_REQUIRED',
  Failed = 'FAILED',
}

@Schema({ _id: false })
export class CheckoutAllocation {
  @Prop({ type: Types.ObjectId, ref: 'Booking', required: true })
  bookingId: Types.ObjectId;

  @Prop()
  bookingCode?: string;

  @Prop({ type: String, enum: PaymentPurpose, required: true })
  purpose: PaymentPurpose;

  @Prop({ required: true, min: 0 })
  amount: number;

  @Prop({ type: Number, default: null })
  contractFlowVersion?: number | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  contractBinding?: ContractPaymentBinding | null;

  @Prop()
  contractIntentKey?: string;

  @Prop({ type: Types.ObjectId, ref: 'Payment' })
  childPaymentId?: Types.ObjectId;

  @Prop({
    type: String,
    enum: CheckoutAllocationStatus,
    default: CheckoutAllocationStatus.Pending,
  })
  status: CheckoutAllocationStatus;

  @Prop()
  errorCode?: string;
}

export const CheckoutAllocationSchema =
  SchemaFactory.createForClass(CheckoutAllocation);

@Schema({ _id: false })
export class CheckoutSessionPayos {
  @Prop()
  orderCode: number;

  @Prop()
  paymentLinkId: string;

  @Prop()
  checkoutUrl: string;

  @Prop()
  qrCode: string;
}

@Schema({ collection: 'checkout_sessions', timestamps: true })
export class CheckoutSession {
  @Prop({ required: true, unique: true })
  sessionCode: string;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  customerId: Types.ObjectId;

  @Prop({ default: 'VND' })
  currency: string;

  @Prop({ required: true, min: 0 })
  totalAmount: number;

  @Prop({ type: [CheckoutAllocationSchema], default: [] })
  allocations: CheckoutAllocation[];

  @Prop({
    type: String,
    enum: CheckoutSessionStatus,
    default: CheckoutSessionStatus.Pending,
    index: true,
  })
  status: CheckoutSessionStatus;

  @Prop({ type: Types.ObjectId, ref: 'Payment' })
  anchorPaymentId?: Types.ObjectId;

  @Prop({ type: CheckoutSessionPayos })
  payos?: CheckoutSessionPayos;

  @Prop()
  paidAt?: Date;

  @Prop({ type: MongooseSchema.Types.Mixed })
  meta?: Record<string, any>;
}

export const CheckoutSessionSchema =
  SchemaFactory.createForClass(CheckoutSession);

CheckoutSessionSchema.index(
  { 'payos.orderCode': 1 },
  { unique: true, sparse: true },
);
