import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type ContractAmendmentDocument = HydratedDocument<ContractAmendment>;

export enum ContractAmendmentStatus {
  Effective = 'EFFECTIVE',
  PendingCustomerReconfirm = 'PENDING_CUSTOMER_RECONFIRM',
  Declined = 'DECLINED',
}

export interface AmendmentScheduleSnapshot {
  rentalFrom?: Date | null;
  rentalTo?: Date | null;
  shootDate?: string | null;
  shootTimeSlot?: string | null;
  label?: string;
}

@Schema({ collection: 'contract_amendments', timestamps: true })
export class ContractAmendment {
  @Prop({
    type: Types.ObjectId,
    ref: 'DigitalContract',
    required: true,
    index: true,
  })
  contractId: Types.ObjectId;

  @Prop({
    type: Types.ObjectId,
    ref: 'ContractVersion',
    required: true,
    index: true,
  })
  baseVersionId: Types.ObjectId;

  @Prop({ required: true, min: 1 })
  amendmentNumber: number;

  @Prop({ type: Types.ObjectId, ref: 'Booking', required: true, index: true })
  bookingId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'BookingItem', required: true })
  bookingItemId: Types.ObjectId;

  @Prop({ default: 'RESCHEDULE' })
  type: string;

  @Prop({ type: Types.ObjectId, required: true })
  requestedBy: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true })
  approvedBy: Types.ObjectId;

  @Prop({ required: true })
  requestedAt: Date;

  @Prop({ required: true })
  approvedAt: Date;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  oldSchedule: AmendmentScheduleSnapshot;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  newSchedule: AmendmentScheduleSnapshot;

  @Prop({ type: String, default: null })
  reason?: string | null;

  @Prop({ type: String, default: null })
  providerNote?: string | null;

  @Prop({ default: 0 })
  priceDelta: number;

  @Prop({ default: 0 })
  depositDelta: number;

  @Prop({ default: false })
  requiresCustomerReconfirm: boolean;

  @Prop({ type: Date, default: null })
  customerReconfirmedAt?: Date | null;

  @Prop({
    type: String,
    enum: Object.values(ContractAmendmentStatus),
    default: ContractAmendmentStatus.Effective,
    index: true,
  })
  status: ContractAmendmentStatus;

  @Prop({ required: true, match: /^[a-f0-9]{64}$/ })
  contentHash: string;
}

export const ContractAmendmentSchema =
  SchemaFactory.createForClass(ContractAmendment);
ContractAmendmentSchema.index(
  { contractId: 1, amendmentNumber: 1 },
  { unique: true },
);
ContractAmendmentSchema.index({ bookingId: 1, createdAt: 1 });
