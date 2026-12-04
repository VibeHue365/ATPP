import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type IdentityDocumentRecord = HydratedDocument<IdentityDocument>;

export enum IdentityPurpose {
  ProviderKyc = 'PROVIDER_KYC',
  BookingHandover = 'BOOKING_HANDOVER',
}

export enum IdentityRetentionStatus {
  Active = 'ACTIVE',
  LegalHold = 'LEGAL_HOLD',
  Purged = 'PURGED',
}

export enum IdentityOcrSummaryStatus {
  NotStarted = 'NOT_STARTED',
  OcrPassed = 'OCR_PASSED',
  NeedsManualReview = 'NEEDS_MANUAL_REVIEW',
  OcrFailed = 'OCR_FAILED',
}

export interface IdentityStoredSide {
  bucket: string;
  storageKey: string;
  mimeType: string;
  size: number;
  sha256: string;
  uploadedAt: Date;
}

export interface IdentityConsentInfo {
  accepted: boolean;
  version: string;
  acceptedAt: Date;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface IdentityEncryptionInfo {
  algorithm: string;
  keyId: string;
  /** Encrypted DEK wrapped by KEK. Nullified on purge (Crypto-Shredding). */
  encryptedDek: string | null;
}

export interface IdentityExtractedInfo {
  idNumberEncrypted: string | null;
  idNumberMasked: string | null;
  identityFingerprint: { keyId: string; value: string } | null;
  fullName: string | null;
  ocrStatus: IdentityOcrSummaryStatus;
  ocrConfidence: number | null;
  warnings: string[];
  processedAt: Date | null;
}

export interface IdentityRetentionInfo {
  status: IdentityRetentionStatus;
  expiresAt: Date | null;
  legalHoldReason: string | null;
  legalHoldAppliedAt: Date | null;
  purgedAt: Date | null;
  purgeReason: string | null;
}

@Schema({ collection: 'identity_documents', timestamps: true })
export class IdentityDocument {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  ownerUserId: Types.ObjectId;

  @Prop({
    type: String,
    enum: Object.values(IdentityPurpose),
    required: true,
  })
  purpose: IdentityPurpose;

  @Prop({ type: String, required: true })
  contextId: string;

  @Prop({ type: String, default: null })
  contextCode?: string | null;

  @Prop({ type: Object, required: true })
  consent: IdentityConsentInfo;

  @Prop({ type: Object, default: null })
  front?: IdentityStoredSide | null;

  @Prop({ type: Object, default: null })
  back?: IdentityStoredSide | null;

  @Prop({ type: Object, required: true })
  encryption: IdentityEncryptionInfo;

  @Prop({ type: Object, required: true })
  extracted: IdentityExtractedInfo;

  @Prop({ type: Object, required: true })
  retention: IdentityRetentionInfo;

  @Prop({ type: String, default: null })
  capturedByRole?: string | null;

  @Prop({ type: String, default: null })
  notes?: string | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const IdentityDocumentSchema =
  SchemaFactory.createForClass(IdentityDocument);

IdentityDocumentSchema.index({ purpose: 1, contextId: 1 }, { unique: true });
IdentityDocumentSchema.index({
  'retention.status': 1,
  'retention.expiresAt': 1,
});
