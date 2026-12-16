import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type PayoutRequestDocument = HydratedDocument<PayoutRequest>;

export enum PayoutRequestStatus {
  Pending = 'PENDING',
  Approved = 'APPROVED',
  Rejected = 'REJECTED',
}

@Schema({ collection: 'payout_requests', timestamps: true })
export class PayoutRequest {
  @Prop({ required: true, unique: true, index: true })
  requestCode: string;

  @Prop({ type: Types.ObjectId, ref: 'Provider', required: true, index: true })
  providerId: Types.ObjectId;

  @Prop({ type: [Types.ObjectId], ref: 'Settlement', default: [] })
  settlementIds: Types.ObjectId[];

  @Prop({ type: Number, required: true, min: 0 })
  settlementCount: number;

  @Prop({ type: Number, required: true, min: 0 })
  totalAmount: number;

  @Prop({
    type: {
      bankName: { type: String, required: true },
      bankCode: { type: String, default: null },
      accountNumber: { type: String, default: null },
      accountNumberMasked: { type: String, required: true },
      accountHolder: { type: String, required: true },
    },
    required: true,
  })
  bankSnapshot: {
    bankName: string;
    bankCode?: string | null;
    accountNumber?: string | null;
    accountNumberMasked: string;
    accountHolder: string;
  };

  @Prop({
    type: String,
    enum: Object.values(PayoutRequestStatus),
    default: PayoutRequestStatus.Pending,
    index: true,
  })
  status: PayoutRequestStatus;

  @Prop({ type: String, default: null })
  note?: string | null;

  @Prop({ type: String, default: null })
  rejectionReason?: string | null;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  processedBy?: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  processedAt?: Date | null;

  @Prop({ type: [String], default: [] })
  payoutReferences: string[];
}

export const PayoutRequestSchema = SchemaFactory.createForClass(PayoutRequest);
PayoutRequestSchema.index({ providerId: 1, status: 1, createdAt: -1 });
PayoutRequestSchema.index(
  { providerId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: PayoutRequestStatus.Pending },
  },
);
PayoutRequestSchema.index({ status: 1, createdAt: -1 });
