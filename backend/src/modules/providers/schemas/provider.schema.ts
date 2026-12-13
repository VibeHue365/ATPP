import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ProviderDocument = HydratedDocument<Provider>;

export enum ProviderCapability {
  AoDaiRental = 'AODAI_RENTAL',
  Photography = 'PHOTOGRAPHY',
}

export enum ProviderStatus {
  PendingApproval = 'PENDING_APPROVAL',
  Active = 'ACTIVE',
  Rejected = 'REJECTED',
  Suspended = 'SUSPENDED',
}

export enum PaymentAccountType {
  BankAccount = 'BANK_ACCOUNT',
}

export enum PaymentAccountStatus {
  Active = 'ACTIVE',
  Inactive = 'INACTIVE',
}

export interface ProviderContact {
  email: string;
  phone: string;
  website?: string | null;
}

export interface GeoPoint {
  type: 'Point';
  /** GeoJSON coordinate order: [longitude, latitude]. */
  coordinates: [number, number];
}

export interface ProviderRentalSettings {
  useBusinessAddressForPickup: boolean;
  pickupLocation?: ProviderAddress | null;
  /**
   * Turnaround time in 2-hour slots for inspection, cleaning and preparation after return.
   * 0 = 0h, 1 = 2h (default), 2 = 4h, 3 = 6h.
   */
  turnaroundSlots?: number;
}

export interface ProviderPhotographySettings {
  /** Maximum straight-line distance from the provider base location in kilometres. */
  serviceRadiusKm?: number | null;
  /** Maximum concurrent photography sessions allowed in the same time window (<= active staff count). */
  maxConcurrentSessions?: number | null;
  /** Optional cap on total photography sessions accepted in one local day. */
  maxDailySessions?: number | null;
}

export interface ProviderAddress {
  addressLine: string;
  ward?: string | null;
  district?: string | null;
  city?: string | null;
  geo?: GeoPoint | null;
}

export interface ProviderMedia {
  logoUrl?: string | null;
  coverUrl?: string | null;
  images: string[];
}

export interface ProviderPolicies {
  cancellationPolicy?: string | null;
  rentalPolicy?: string | null;
  /** Structured rules used by the legacy service-profile editor. */
  cancellationPolicyConfig?: {
    refundRules: Array<{ noticeDays: number; refundPercent: number }>;
    additionalNotes?: string | null;
  } | null;
}

export interface PaymentAccount {
  accountType: PaymentAccountType;
  bankName: string;
  bankCode?: string;
  accountNumber?: string;
  accountNumberMasked: string;
  accountHolder: string;
  isDefault: boolean;
  status: PaymentAccountStatus;
}

export interface ProviderRating {
  averageRating: number;
  totalReviews: number;
}

@Schema({ collection: 'providers', timestamps: true })
export class Provider {
  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true,
    index: true,
  })
  userId: Types.ObjectId;

  @Prop({ required: true, trim: true })
  businessName: string;

  @Prop({
    type: [String],
    enum: Object.values(ProviderCapability),
    default: [],
  })
  capabilities: ProviderCapability[];

  @Prop({
    type: {
      email: { type: String, required: true, trim: true, lowercase: true },
      phone: { type: String, required: true, trim: true },
      website: { type: String, default: null },
    },
    required: true,
  })
  contact: ProviderContact;

  @Prop({
    type: {
      addressLine: { type: String, required: true, trim: true },
      ward: { type: String, default: null, trim: true },
      district: { type: String, default: null, trim: true },
      city: { type: String, default: null, trim: true },
      geo: { type: Object, default: null },
    },
    required: true,
  })
  address: ProviderAddress;

  @Prop({
    type: Object,
    default: {
      useBusinessAddressForPickup: true,
      pickupLocation: null,
      turnaroundSlots: 1,
    },
  })
  rentalSettings: ProviderRentalSettings;

  @Prop({ type: Boolean, default: false })
  useSlotLeases: boolean;

  @Prop({ type: Object, default: { serviceRadiusKm: null } })
  photographySettings: ProviderPhotographySettings;

  @Prop({
    type: {
      logoUrl: { type: String, default: null },
      coverUrl: { type: String, default: null },
      images: { type: [String], default: [] },
    },
    default: {},
  })
  media: ProviderMedia;

  @Prop({
    type: {
      cancellationPolicy: { type: String, default: null },
      rentalPolicy: { type: String, default: null },
      cancellationPolicyConfig: {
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
          additionalNotes: { type: String, default: null, trim: true },
        },
        default: null,
      },
    },
    default: {},
  })
  policies: ProviderPolicies;

  @Prop({
    type: [
      {
        _id: false,
        accountType: {
          type: String,
          enum: Object.values(PaymentAccountType),
          default: PaymentAccountType.BankAccount,
        },
        bankName: { type: String, required: true },
        bankCode: { type: String, default: null },
        accountNumber: { type: String, default: null },
        accountNumberMasked: { type: String, required: true },
        accountHolder: { type: String, required: true },
        isDefault: { type: Boolean, default: false },
        status: {
          type: String,
          enum: Object.values(PaymentAccountStatus),
          default: PaymentAccountStatus.Active,
        },
      },
    ],
    default: [],
    select: false,
  })
  paymentAccounts: PaymentAccount[];

  @Prop({
    type: {
      averageRating: { type: Number, default: 0 },
      totalReviews: { type: Number, default: 0 },
    },
    default: { averageRating: 0, totalReviews: 0 },
  })
  rating: ProviderRating;

  @Prop({
    type: String,
    enum: Object.values(ProviderStatus),
    default: ProviderStatus.PendingApproval,
    index: true,
  })
  status: ProviderStatus;

  @Prop({ type: Date, default: null })
  approvedAt?: Date | null;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  approvedBy?: Types.ObjectId | null;

  @Prop({ type: Number, default: 0 })
  comboDiscountPercent: number;

  @Prop({ type: Number, default: 0, select: false })
  violationCount: number;

  /**
   * Virtual escrow wallet — tracks provider earnings without a separate collection.
   * pendingBalance:   sum of estimated net amounts for CONFIRMED bookings not yet COMPLETED.
   * availableBalance: sum of actual net amounts from COMPLETED settlements (ready to withdraw).
   * totalEarned:      cumulative lifetime earnings (only increases).
   * lastUpdatedAt:    last time any balance field changed (for cache invalidation).
   */
  @Prop({
    type: {
      pendingBalance: { type: Number, default: 0, min: 0 },
      availableBalance: { type: Number, default: 0, min: 0 },
      totalEarned: { type: Number, default: 0, min: 0 },
      lastUpdatedAt: { type: Date, default: null },
    },
    default: {
      pendingBalance: 0,
      availableBalance: 0,
      totalEarned: 0,
      lastUpdatedAt: null,
    },
    select: false,
  })
  wallet: {
    pendingBalance: number;
    availableBalance: number;
    totalEarned: number;
    lastUpdatedAt: Date | null;
  };
}

export const ProviderSchema = SchemaFactory.createForClass(Provider);
ProviderSchema.index({ userId: 1, status: 1 });
ProviderSchema.index({ capabilities: 1 });
ProviderSchema.index({ 'address.city': 1 });
ProviderSchema.index({ 'address.geo': '2dsphere' });
ProviderSchema.index({ 'rentalSettings.pickupLocation.geo': '2dsphere' });
