import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { IdentityPurpose } from './identity-document.schema';

export type IdentityAuditLogDocument = HydratedDocument<IdentityAuditLog>;

export enum IdentityAuditAction {
  ConsentAccepted = 'CONSENT_ACCEPTED',
  Uploaded = 'UPLOADED',
  OcrCompleted = 'OCR_COMPLETED',
  OcrFailed = 'OCR_FAILED',
  ViewGranted = 'VIEW_GRANTED',
  ViewDenied = 'VIEW_DENIED',
  CounterVerified = 'COUNTER_VERIFIED',
  CounterVerificationReset = 'COUNTER_VERIFICATION_RESET',
  ReuploadRequested = 'REUPLOAD_REQUESTED',
  ProxyRequested = 'PROXY_REQUESTED',
  ProxyApproved = 'PROXY_APPROVED',
  ProxyRejected = 'PROXY_REJECTED',
  LegalHoldApplied = 'LEGAL_HOLD_APPLIED',
  LegalHoldReleased = 'LEGAL_HOLD_RELEASED',
  PurgedAuto = 'PURGED_AUTO',
  PurgedByUser = 'PURGED_BY_USER',
}

@Schema({ collection: 'identity_audit_logs', timestamps: false })
export class IdentityAuditLog {
  @Prop({ type: Types.ObjectId, ref: 'IdentityDocument', default: null, index: true })
  documentId?: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null, index: true })
  ownerUserId?: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null, index: true })
  actorUserId?: Types.ObjectId | null;

  @Prop({ type: String, required: true })
  actorRole: string;

  @Prop({ type: String, default: null })
  actorLabel?: string | null;

  @Prop({
    type: String,
    enum: Object.values(IdentityAuditAction),
    required: true,
    index: true,
  })
  action: IdentityAuditAction;

  @Prop({
    type: String,
    enum: Object.values(IdentityPurpose),
    required: true,
    index: true,
  })
  purpose: IdentityPurpose;

  @Prop({ type: String, required: true, index: true })
  contextId: string;

  @Prop({ type: String, default: null })
  side?: 'front' | 'back' | null;

  @Prop({ type: String, default: null })
  reason?: string | null;

  @Prop({ type: String, default: null })
  denialReason?: string | null;

  @Prop({ type: Boolean, default: false })
  watermarkApplied: boolean;

  @Prop({ type: String, default: null })
  ipAddress?: string | null;

  @Prop({ type: String, default: null })
  userAgent?: string | null;

  @Prop({ type: Object, default: {} })
  metadata?: Record<string, unknown>;

  @Prop({ type: String, required: true })
  prevHash: string;

  @Prop({ type: String, required: true, index: true })
  entryHash: string;

  @Prop({ type: Date, required: true, default: () => new Date(), index: true })
  createdAt: Date;
}

export const IdentityAuditLogSchema =
  SchemaFactory.createForClass(IdentityAuditLog);
