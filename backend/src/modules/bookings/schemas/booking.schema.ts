import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type BookingDocument = HydratedDocument<Booking>;

export enum BookingType {
  AoDaiRental = 'AODAI_RENTAL',
  Photography = 'PHOTOGRAPHY',
  Combo = 'COMBO',
}

export enum BookingStatus {
  Draft = 'DRAFT',
  PendingPayment = 'PENDING_PAYMENT',
  DepositPaid = 'DEPOSIT_PAID',
  Confirmed = 'CONFIRMED',
  PickupPending = 'PICKUP_PENDING',
  PickedUp = 'PICKED_UP',
  ReturnPending = 'RETURN_PENDING',
  Returned = 'RETURNED',
  Overdue = 'OVERDUE',
  LostItem = 'LOST_ITEM',
  /** Photography only: provider has started the shoot session */
  InProgress = 'IN_PROGRESS',
  /** Photography only: shoot done, waiting for customer confirmation (48h window) */
  AwaitingReview = 'AWAITING_REVIEW',
  /** Combo only: photos approved by customer while rental lifecycle is still ongoing */
  ComboPhotosApproved = 'COMBO_PHOTOS_APPROVED',
  Completed = 'COMPLETED',
  Cancelled = 'CANCELLED',
  Disputed = 'DISPUTED',
  PartiallyRefunded = 'PARTIALLY_REFUNDED',
  Refunded = 'REFUNDED',
}

export enum PaymentStatus {
  Unpaid = 'UNPAID',
  PartiallyPaid = 'PARTIALLY_PAID',
  Paid = 'PAID',
  Refunded = 'REFUNDED',
}

export interface BookingPricingSummary {
  subTotal: number;
  depositTotal: number;
  discountAmount: number;
  comboDiscountTotal?: number;
  voucherDiscountTotal?: number;
  platformSubsidyAmount?: number;
  amountDueNow?: number;
  travelFee: number;
  overtimeFee: number;
  lateFee: number;
  damageFee: number;
  serviceFee?: number;
  grandTotal: number;
}

export interface VoucherSnapshot {
  promotionId: Types.ObjectId;
  code: string;
  name: string;
  discountType: string;
  discountValue: number;
  discountAmount: number;
  scope: 'SHOP' | 'PLATFORM';
  providerId?: Types.ObjectId | null;
}

export interface BookingPaymentSummary {
  totalPaid: number;
  totalRefunded: number;
  paymentStatus: PaymentStatus;
}

export type BookingCancellationRefundStatus =
  | 'NONE'
  | 'REFUND_PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'MANUAL_REVIEW';

export interface BookingCancellation {
  cancelledBy?: Types.ObjectId | null;
  reason?: string | null;
  cancelledAt?: Date | null;
  refundAmount?: number | null;
  refundStatus?: BookingCancellationRefundStatus | null;
  refundCompletedAt?: Date | null;
}

export interface BookingStatusTimelineEntry {
  status: BookingStatus;
  changedAt: Date;
  changedBy?: Types.ObjectId | null;
  note?: string | null;
}

@Schema({ collection: 'bookings', timestamps: true })
export class Booking {
  @Prop({
    required: true,
    unique: true,
    index: true,
    trim: true,
    uppercase: true,
  })
  bookingCode: string;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  customerId: Types.ObjectId;

  @Prop({ type: [Types.ObjectId], ref: 'Provider', default: [] })
  providerIds: Types.ObjectId[];

  @Prop({
    type: String,
    enum: Object.values(BookingType),
    required: true,
  })
  bookingType: BookingType;

  @Prop({
    type: Types.ObjectId,
    ref: 'ComboPromotion',
    default: null,
    index: true,
  })
  comboPromotionId?: Types.ObjectId | null;

  @Prop({
    type: String,
    enum: Object.values(BookingStatus),
    default: BookingStatus.Draft,
    index: true,
  })
  status: BookingStatus;

  @Prop({
    type: {
      subTotal: { type: Number, required: true, min: 0 },
      depositTotal: { type: Number, default: 0, min: 0 },
      discountAmount: { type: Number, default: 0, min: 0 },
      comboDiscountTotal: { type: Number, default: 0, min: 0 },
      voucherDiscountTotal: { type: Number, default: 0, min: 0 },
      platformSubsidyAmount: { type: Number, default: 0, min: 0 },
      amountDueNow: { type: Number, default: 0, min: 0 },
      travelFee: { type: Number, default: 0, min: 0 },
      overtimeFee: { type: Number, default: 0, min: 0 },
      lateFee: { type: Number, default: 0, min: 0 },
      damageFee: { type: Number, default: 0, min: 0 },
      serviceFee: { type: Number, default: 0, min: 0 },
      grandTotal: { type: Number, required: true, min: 0 },
    },
    required: true,
  })
  pricingSummary: BookingPricingSummary;

  @Prop({
    type: {
      totalPaid: { type: Number, default: 0, min: 0 },
      totalRefunded: { type: Number, default: 0, min: 0 },
      paymentStatus: {
        type: String,
        enum: Object.values(PaymentStatus),
        default: PaymentStatus.Unpaid,
      },
    },
    default: {
      totalPaid: 0,
      totalRefunded: 0,
      paymentStatus: PaymentStatus.Unpaid,
    },
  })
  paymentSummary: BookingPaymentSummary;

  @Prop({ type: Types.ObjectId, ref: 'DigitalContract', default: null })
  contractId?: Types.ObjectId | null;

  // Null means the booking predates the contract flow. Phase 2 does not set it.
  @Prop({ type: Number, enum: [2], default: null })
  contractFlowVersion?: 2 | null;

  /** Optimistic concurrency control revision counter */
  @Prop({ type: Number, default: 0, min: 0 })
  revision?: number;

  /** V2 only: payment that finalized this booking. */
  @Prop({ type: Types.ObjectId, ref: 'Payment', default: null, index: true })
  finalizedPaymentId?: Types.ObjectId | null;

  /** V2 only: contract intent key of the finalized payment binding. */
  @Prop({ type: String, default: null, trim: true })
  finalizedContractKey?: string | null;

  /** V2 only: one CAS token shared by payment finalization and hold expiry. */
  @Prop({
    type: {
      phase: {
        type: String,
        enum: ['INTENT', 'FINALIZING', 'EXPIRY'],
        required: true,
      },
      token: { type: String, required: true },
      claimedAt: { type: Date, required: true },
      leaseUntil: { type: Date, required: true },
      paymentId: { type: Types.ObjectId, ref: 'Payment', default: null },
    },
    default: null,
  })
  paymentExpiryClaim?: {
    phase: 'INTENT' | 'FINALIZING' | 'EXPIRY';
    token: string;
    claimedAt: Date;
    leaseUntil: Date;
    paymentId?: Types.ObjectId | null;
  } | null;

  @Prop({
    type: {
      cancelledBy: { type: Types.ObjectId, ref: 'User', default: null },
      reason: { type: String, default: null },
      cancelledAt: { type: Date, default: null },
      refundAmount: { type: Number, default: 0 },
      refundStatus: {
        type: String,
        enum: ['NONE', 'REFUND_PENDING', 'PROCESSING', 'COMPLETED', 'MANUAL_REVIEW'],
        default: null,
      },
      refundCompletedAt: { type: Date, default: null },
    },
    default: {},
  })
  cancellation: BookingCancellation;

  @Prop({
    type: [
      {
        _id: false,
        status: {
          type: String,
          enum: Object.values(BookingStatus),
          required: true,
        },
        changedAt: { type: Date, default: Date.now },
        changedBy: { type: Types.ObjectId, ref: 'User', default: null },
        note: { type: String, default: null },
      },
    ],
    default: [],
  })
  statusTimeline: BookingStatusTimelineEntry[];

  @Prop({ type: Date, default: null })
  settlementsGeneratedAt?: Date | null;

  @Prop({ type: Date, default: null })
  settlementGenerationFailedAt?: Date | null;

  /** Key from the client retrying a photography hold request. */
  @Prop({ type: String, default: null, trim: true, maxlength: 160 })
  holdIdempotencyKey?: string | null;

  /** Key from the client retrying a standalone rental checkout request. */
  @Prop({ type: String, default: null, trim: true, maxlength: 160 })
  rentalCheckoutIdempotencyKey?: string | null;

  /** Immutable cancellation terms used for the customer's checkout. */
  @Prop({
    type: {
      refundRules: {
        type: [
          {
            _id: false,
            noticeDays: { type: Number, required: true, min: 0, max: 365 },
            refundPercent: { type: Number, required: true, min: 0, max: 100 },
          },
        ],
        default: [],
      },
      additionalNotes: { type: String, default: null },
    },
    default: null,
  })
  cancellationPolicySnapshot?: {
    refundRules: Array<{ noticeDays: number; refundPercent: number }>;
    additionalNotes?: string | null;
  } | null;

  /** Present only while a photography schedule is temporarily held. */
  @Prop({ type: Date, default: null, index: true })
  holdExpiresAt?: Date | null;

  /** A payment received after expiry must be reviewed/refunded manually. */
  @Prop({ type: Boolean, default: false })
  paymentReviewRequired: boolean;

  @Prop({ type: String, default: null, trim: true })
  paymentReviewReason?: string | null;

  @Prop({ type: String, default: null, trim: true })
  settlementGenerationError?: string | null;

  /**
   * Photography only: timestamp when booking entered AWAITING_REVIEW.
   * Used by the auto-complete cron job to calculate the 48-hour window.
   */
  @Prop({ type: Date, default: null, index: true })
  awaitingReviewSince?: Date | null;

  /** Timestamp when rental item was marked returned by shop */
  @Prop({ type: Date, default: null, index: true })
  returnedAt?: Date | null;

  @Prop({ type: Boolean, default: false })
  photosApproved?: boolean;

  /**
   * Photography only: estimated net amount credited to provider's pendingBalance
   * when booking enters CONFIRMED. Used at settlement time to deduct the exact
   * same figure (preventing ghost-balance drift if fees change).
   */
  @Prop({ type: Number, default: null })
  estimatedNetAmount?: number | null;

  /** Store pickup only: timestamp when shop clicks "Bàn giao đồ" (moves to PICKUP_PENDING) */
  @Prop({ type: Date, default: null, index: true })
  handoverInitiatedAt?: Date | null;

  /** Store pickup only: photos uploaded by shop at handover time (when moving to PICKUP_PENDING) */
  @Prop({ type: [String], default: [] })
  handoverPhotos?: string[];

  /** CCCD khách thuê chụp/lưu khi bàn giao đồ tại quầy (bảo mật qua IdentityModule) */
  @Prop({
    type: {
      identityDocumentId: { type: String, default: null },
      hasIdentityCard: { type: Boolean, default: false },
      hasFrontImage: { type: Boolean, default: false },
      hasBackImage: { type: Boolean, default: false },
      frontImage: { type: String, default: null },
      backImage: { type: String, default: null },
      idNumber: { type: String, default: null },
      idNumberMasked: { type: String, default: null },
      fullName: { type: String, default: null },
      ocrStatus: { type: String, default: null },
      ocrWarnings: { type: [String], default: [] },
      capturedAt: { type: Date, default: null },
      capturedBy: { type: String, default: 'CUSTOMER' },
      notes: { type: String, default: null },
      purgedAt: { type: Date, default: null },
      purgeReason: { type: String, default: null },
    },
    default: null,
  })
  customerIdentityCard?: {
    identityDocumentId?: string | null;
    hasIdentityCard?: boolean;
    hasFrontImage?: boolean;
    hasBackImage?: boolean;
    frontImage?: string | null;
    backImage?: string | null;
    idNumber?: string | null;
    idNumberMasked?: string | null;
    fullName?: string | null;
    ocrStatus?: string | null;
    ocrWarnings?: string[];
    capturedAt?: Date | null;
    capturedBy?: string | null;
    notes?: string | null;
    purgedAt?: Date | null;
    purgeReason?: string | null;
  } | null;

  /** Rental only: ủy quyền người nhận hộ (chính chủ khai báo trước hoặc duyệt yêu cầu từ quầy) */
  @Prop({
    type: {
      mode: {
        type: String,
        enum: ['SELF', 'PROXY'],
        default: 'SELF',
      },
      status: {
        type: String,
        enum: ['NONE', 'REQUESTED_BY_PROVIDER', 'APPROVED', 'REJECTED'],
        default: 'NONE',
      },
      proxyFullName: { type: String, default: null },
      proxyPhone: { type: String, default: null },
      proxyRelationship: { type: String, default: null },
      responsibilityAccepted: { type: Boolean, default: false },
      requestedBy: {
        type: String,
        enum: ['CUSTOMER', 'PROVIDER', null],
        default: null,
      },
      requestedByUserId: { type: String, default: null },
      requestedAt: { type: Date, default: null },
      providerNote: { type: String, default: null },
      respondedAt: { type: Date, default: null },
      respondedByUserId: { type: String, default: null },
      customerNote: { type: String, default: null },
      rejectionReason: { type: String, default: null },
    },
    default: null,
  })
  pickupAuthorization?: {
    mode: 'SELF' | 'PROXY';
    status: 'NONE' | 'REQUESTED_BY_PROVIDER' | 'APPROVED' | 'REJECTED';
    proxyFullName?: string | null;
    proxyPhone?: string | null;
    proxyRelationship?: string | null;
    responsibilityAccepted?: boolean;
    requestedBy?: 'CUSTOMER' | 'PROVIDER' | null;
    requestedByUserId?: string | null;
    requestedAt?: Date | null;
    providerNote?: string | null;
    respondedAt?: Date | null;
    respondedByUserId?: string | null;
    customerNote?: string | null;
    rejectionReason?: string | null;
  } | null;

  /** Rental only: xác nhận của cửa hàng đã đối chiếu CCCD bản gốc / VNeID trực tiếp tại quầy */
  @Prop({
    type: {
      verified: { type: Boolean, default: false },
      verifiedAt: { type: Date, default: null },
      verifiedByUserId: { type: String, default: null },
      verifiedByProviderId: { type: String, default: null },
      verifiedByLabel: { type: String, default: null },
      verificationMethod: {
        type: String,
        enum: ['PHYSICAL_CCCD', 'VNEID', null],
        default: null,
      },
      recipientMode: {
        type: String,
        enum: ['SELF', 'PROXY', null],
        default: null,
      },
      recipientNameSnapshot: { type: String, default: null },
      recipientPhoneSnapshot: { type: String, default: null },
      proxyIdLast4: { type: String, default: null },
      identityDocumentId: { type: String, default: null },
      note: { type: String, default: null },
    },
    default: null,
  })
  identityCounterVerification?: {
    verified: boolean;
    verifiedAt?: Date | null;
    verifiedByUserId?: string | null;
    verifiedByProviderId?: string | null;
    verifiedByLabel?: string | null;
    verificationMethod?: 'PHYSICAL_CCCD' | 'VNEID' | null;
    recipientMode?: 'SELF' | 'PROXY' | null;
    recipientNameSnapshot?: string | null;
    recipientPhoneSnapshot?: string | null;
    proxyIdLast4?: string | null;
    identityDocumentId?: string | null;
    note?: string | null;
  } | null;

  /** Rental only: yêu cầu của cửa hàng đề nghị khách tự tải lại ảnh CCCD mới */
  @Prop({
    type: {
      status: {
        type: String,
        enum: ['NONE', 'PENDING', 'RESOLVED'],
        default: 'NONE',
      },
      reasonCode: {
        type: String,
        enum: [
          'IMAGE_BLURRY',
          'NAME_MISMATCH',
          'NOT_MATCH_PERSON',
          'PROXY_CCCD_REQUIRED',
          'OTHER',
          null,
        ],
        default: null,
      },
      reason: { type: String, default: null },
      requestedAt: { type: Date, default: null },
      requestedByUserId: { type: String, default: null },
      requestedByProviderId: { type: String, default: null },
      resolvedAt: { type: Date, default: null },
    },
    default: null,
  })
  identityReuploadRequest?: {
    status: 'NONE' | 'PENDING' | 'RESOLVED';
    reasonCode?:
      | 'IMAGE_BLURRY'
      | 'NAME_MISMATCH'
      | 'NOT_MATCH_PERSON'
      | 'PROXY_CCCD_REQUIRED'
      | 'OTHER'
      | null;
    reason?: string | null;
    requestedAt?: Date | null;
    requestedByUserId?: string | null;
    requestedByProviderId?: string | null;
    resolvedAt?: Date | null;
  } | null;

  /** Rental only: customer return evidence photos and note when customer requests return (moving to RETURN_PENDING) */
  @Prop({ type: Object, default: null })
  customerReturnEvidence?: {
    files?: string[];
    returnedAt?: Date | null;
    note?: string | null;
  } | null;

  /** Photography only: result photos delivered by photographer when moving to AWAITING_REVIEW */
  @Prop({ type: [String], default: [] })
  deliveredPhotos?: string[];

  /** Photography only: Google Drive / Dropbox album link delivered by photographer */
  @Prop({ type: String, default: null, trim: true })
  deliveryDriveUrl?: string | null;

  /** Kết quả phán quyết tranh chấp từ Admin */
  @Prop({
    type: {
      decision: { type: String, default: null },
      decisionLabel: { type: String, default: null },
      refundAmount: { type: Number, default: 0 },
      compensationAmount: { type: Number, default: 0 },
      notes: { type: String, default: null },
      resolvedAt: { type: Date, default: null },
    },
    default: null,
  })
  disputeResult?: {
    decision?: string;
    decisionLabel?: string;
    refundAmount?: number;
    compensationAmount?: number;
    notes?: string;
    resolvedAt?: Date;
  } | null;

  /** Theo dõi đơn quá hạn trả trang phục (Khách A) */
  @Prop({
    type: {
      isOverdue: { type: Boolean, default: false },
      overdueSince: { type: Date, default: null },
      minutesOverdue: { type: Number, default: 0 },
      calculatedLateFee: { type: Number, default: 0 },
      maxLateFeeCap: { type: Number, default: 0 },
      notificationsSent: {
        fifteenMin: { type: Boolean, default: false },
        oneHour: { type: Boolean, default: false },
        sixHour: { type: Boolean, default: false },
        twentyFourHour: { type: Boolean, default: false },
      },
      accountRestrictedAt: { type: Date, default: null },
      lostItemProposedAt: { type: Date, default: null },
      lostItemConfirmedAt: { type: Date, default: null },
      lostItemConfirmedBy: { type: String, default: null },
      contactAttemptsCount: { type: Number, default: 0 },
      notes: { type: String, default: null },
      reversedAt: { type: Date, default: null },
      walletCreditedAt: { type: Date, default: null },
      walletCreditedAmount: { type: Number, default: 0 },
      depositRefundedAmount: { type: Number, default: 0 },
    },
    default: null,
  })
  overdueTracking?: {
    isOverdue?: boolean;
    overdueSince?: Date | null;
    minutesOverdue?: number;
    calculatedLateFee?: number;
    maxLateFeeCap?: number;
    notificationsSent?: {
      fifteenMin?: boolean;
      oneHour?: boolean;
      sixHour?: boolean;
      twentyFourHour?: boolean;
    };
    accountRestrictedAt?: Date | null;
    lostItemProposedAt?: Date | null;
    lostItemConfirmedAt?: Date | null;
    lostItemConfirmedBy?: string | null;
    contactAttemptsCount?: number;
    notes?: string | null;
    reversedAt?: Date | null;
    walletCreditedAt?: Date | null;
    walletCreditedAmount?: number;
    depositRefundedAmount?: number;
  } | null;

  /** Thuật toán Domino Recovery cứu đơn Khách B */
  @Prop({
    type: {
      hasConflict: { type: Boolean, default: false },
      sourceOverdueBookingId: { type: Types.ObjectId, ref: 'Booking', default: null },
      sourceOverdueBookingCode: { type: String, default: null },
      actionType: { type: String, enum: ['AUTO_SWAP', 'ALTERNATIVE_SELECTION', 'FULL_REFUND', null], default: null },
      swappedInventoryItemId: { type: Types.ObjectId, ref: 'InventoryItem', default: null },
      alternativeProductIds: [{ type: Types.ObjectId, ref: 'Product' }],
      status: { type: String, enum: ['DETECTED', 'SWAPPED', 'OFFERED', 'ACCEPTED_ALTERNATIVE', 'REFUNDED', 'DISMISSED'], default: 'DETECTED' },
      offeredAt: { type: Date, default: null },
      expiresAt: { type: Date, default: null },
      selectedAlternativeId: { type: Types.ObjectId, ref: 'Product', default: null },
      resolvedAt: { type: Date, default: null },
    },
    default: null,
  })
  dominoRecovery?: {
    hasConflict?: boolean;
    sourceOverdueBookingId?: Types.ObjectId | null;
    sourceOverdueBookingCode?: string | null;
    actionType?: 'AUTO_SWAP' | 'ALTERNATIVE_SELECTION' | 'FULL_REFUND' | null;
    swappedInventoryItemId?: Types.ObjectId | null;
    alternativeProductIds?: Types.ObjectId[];
    status?: 'DETECTED' | 'SWAPPED' | 'OFFERED' | 'ACCEPTED_ALTERNATIVE' | 'REFUNDED' | 'DISMISSED';
    offeredAt?: Date | null;
    expiresAt?: Date | null;
    selectedAlternativeId?: Types.ObjectId | null;
    resolvedAt?: Date | null;
  } | null;

  /** Pre-existing damage report submitted by customer during pickup (within 30 minutes) */
  @Prop({
    type: {
      reportedAt: { type: Date, default: null },
      description: { type: String, default: null },
      evidencePhotos: { type: [String], default: [] },
    },
    default: null,
  })
  pickupDamageReport?: {
    reportedAt: Date | null;
    description: string | null;
    evidencePhotos: string[];
  } | null;

  /** One booking-level refund request for all finalized Ao Dai item deposits. */
  @Prop({
    type: {
      status: {
        type: String,
        enum: ['PENDING', 'NO_REFUND', 'REQUESTED', 'REFUNDED', 'FAILED'],
        default: 'PENDING',
      },
      amount: { type: Number, min: 0, default: 0 },
      refundRequestId: {
        type: Types.ObjectId,
        ref: 'RefundRequest',
        default: null,
      },
      requestedAt: { type: Date, default: null },
      completedAt: { type: Date, default: null },
      failureReason: { type: String, default: null },
    },
    default: () => ({
      status: 'PENDING',
      amount: 0,
      refundRequestId: null,
      requestedAt: null,
      completedAt: null,
      failureReason: null,
    }),
  })
  rentalDepositRefund?: {
    status: 'PENDING' | 'NO_REFUND' | 'REQUESTED' | 'REFUNDED' | 'FAILED';
    amount: number;
    refundRequestId?: Types.ObjectId | null;
    requestedAt?: Date | null;
    completedAt?: Date | null;
  };

  @Prop({ type: Object, default: null })
  voucherSnapshot?: VoucherSnapshot | null;

  /** SÃ´Ì lÃ¢Ì€n Ä‘Ã£ dÆ¡Ì€i liÌ£ch do thÆ¡Ì€i tiÃªÌt (tÃ´Ìi Ä‘a 2 lÃ¢Ì€n miÃªÌƒn phiÌ) per AD-02 */
  @Prop({ type: Number, default: 0, min: 0 })
  weatherRescheduleCount: number;

  /** CÆ¡Ì€ khoÌa taÌ€i chiÌnh: true khi coÌ Proposal hoÄƒÌ£c Cancellation Ä‘ang chÆ¡Ì€ duyÃªÌ£t */
  @Prop({ type: Boolean, default: false, index: true })
  hasPendingWeatherAction: boolean;

  @Prop({ type: Types.ObjectId, ref: 'WeatherProposal', default: null })
  activeWeatherProposalId?: Types.ObjectId | null;

  @Prop({
    type: Types.ObjectId,
    ref: 'WeatherCancellationRequest',
    default: null,
  })
  activeWeatherCancellationId?: Types.ObjectId | null;

  /** MÃ´Ìc thÆ¡Ì€i gian hoaÌƒn auto-dispute sweeper */
  @Prop({ type: Date, default: null, index: true })
  disputeDeferredUntil?: Date | null;
}

export const BookingSchema = SchemaFactory.createForClass(Booking);
BookingSchema.index(
  { customerId: 1, holdIdempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { holdIdempotencyKey: { $type: 'string' } },
  },
);
BookingSchema.index(
  { customerId: 1, rentalCheckoutIdempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { rentalCheckoutIdempotencyKey: { $type: 'string' } },
  },
);
BookingSchema.index({ providerIds: 1, status: 1, createdAt: -1 });
BookingSchema.index({ createdAt: 1 });
BookingSchema.index({ status: 1, createdAt: -1 });

// Strip internal MinIO storage keys and any historical plaintext CCCD number
// whenever Booking documents are serialized to JSON/Object responses.
const sanitizeBookingIdentitySnapshot = (_doc: unknown, ret: Record<string, any>) => {
  if (ret?.customerIdentityCard && typeof ret.customerIdentityCard === 'object') {
    const card = ret.customerIdentityCard;
    const hasFront = Boolean(card.hasFrontImage || card.frontImage) && !card.purgedAt;
    const hasBack = Boolean(card.hasBackImage || card.backImage) && !card.purgedAt;
    ret.customerIdentityCard = {
      ...card,
      hasIdentityCard: Boolean(card.hasIdentityCard || hasFront || hasBack) && !card.purgedAt,
      hasFrontImage: hasFront,
      hasBackImage: hasBack,
      frontImage: null,
      backImage: null,
      idNumber: null,
    };
  }
  return ret;
};

BookingSchema.set('toJSON', { transform: sanitizeBookingIdentitySnapshot });
BookingSchema.set('toObject', { transform: sanitizeBookingIdentitySnapshot });
