import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type UserDocument = HydratedDocument<User>;

export enum UserStatus {
  PendingEmailVerification = 'PENDING_EMAIL_VERIFICATION',
  Active = 'ACTIVE',
  Suspended = 'SUSPENDED',
  Banned = 'BANNED',
  Deleted = 'DELETED',
}

export enum Gender {
  Male = 'MALE',
  Female = 'FEMALE',
  Other = 'OTHER',
}

export enum AuthProviderType {
  Local = 'LOCAL',
  Google = 'GOOGLE',
}

export enum FavoriteTargetType {
  Product = 'PRODUCT',
  Provider = 'PROVIDER',
}

export enum MembershipLevel {
  Bronze = 'BRONZE',
  Silver = 'SILVER',
  Gold = 'GOLD',
}

export enum ProviderStatus {
  PendingApproval = 'PENDING_APPROVAL',
  Active = 'ACTIVE',
  Rejected = 'REJECTED',
  Suspended = 'SUSPENDED',
}

export interface UserAuthProvider {
  provider: AuthProviderType;
  providerUserId?: string | null;
}

export interface UserAuth {
  email: string;
  emailNormalized: string;
  phone?: string | null;
  phoneNormalized?: string | null;
  passwordHash?: string | null;
  emailVerified: boolean;
  phoneVerified: boolean;
  authProviders: UserAuthProvider[];
}

export interface UserProfile {
  fullName: string;
  avatarUrl?: string | null;
  gender?: Gender | null;
  dateOfBirth?: Date | null;
}

export interface UserPreferences {
  stylePreferences: string[];
  favoriteColors: string[];
  preferredMaterials: string[];
  preferredAoDaiStyles: string[];
  preferredPhotographyStyles: string[];
  sizeInfo: {
    height?: number | null;
    weight?: number | null;
    preferredSize?: string | null;
    bodyShape?: string | null;
    chest?: number | null;
    waist?: number | null;
    hip?: number | null;
    shoulder?: number | null;
    bicep?: number | null;
    fitPreference?: 'SLIM' | 'REGULAR' | 'COMFORT' | null;
  };
  budgetRange: {
    min?: number | null;
    max?: number | null;
  };
  preferredLocations: string[];
  preferredOccasions: string[];
  note?: string | null;
}

export interface UserNotificationPreferences {
  marketingEmail: boolean;
  appPush: boolean;
}

export interface UserPushToken {
  token: string;
  platform: 'android' | 'ios';
  updatedAt: Date;
}

export interface UserAddress {
  label: string;
  recipientName?: string | null;
  phone?: string | null;
  addressLine: string;
  ward?: string | null;
  district?: string | null;
  city?: string | null;
  note?: string | null;
  isDefault: boolean;
}

export interface UserFavorite {
  targetType: FavoriteTargetType;
  targetId: Types.ObjectId;
  addedAt: Date;
}

export interface UserLoyalty {
  pointsBalance: number;
  membershipLevel: MembershipLevel;
}

export interface UserProviderProfile {
  providerId?: Types.ObjectId | null;
  providerStatus?: ProviderStatus | null;
}

export interface UserSecurity {
  lastLoginAt?: Date | null;
  passwordChangedAt?: Date | null;
  failedLoginAttempts: number;
  lockedUntil?: Date | null;
  lockedAt?: Date | null;
  lockedBy?: Types.ObjectId | null;
  lockedReason?: string | null;
}

@Schema({ collection: 'users', timestamps: true })
export class User {
  @Prop({
    type: {
      email: { type: String, required: true, trim: true },
      emailNormalized: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
      },
      phone: { type: String, default: null, trim: true },
      phoneNormalized: { type: String, default: null, trim: true },
      passwordHash: { type: String, default: null, select: false },
      emailVerified: { type: Boolean, default: false },
      phoneVerified: { type: Boolean, default: false },
      authProviders: [
        {
          _id: false,
          provider: {
            type: String,
            enum: Object.values(AuthProviderType),
            required: true,
          },
          providerUserId: { type: String, default: null, trim: true },
        },
      ],
    },
    required: true,
  })
  auth: UserAuth;

  @Prop({ type: String, trim: true, sparse: true, index: true })
  userCode?: string;

  @Prop({ type: [String], default: ['CUSTOMER'], index: true })
  roles: string[];

  @Prop({ type: String, default: 'CUSTOMER', trim: true, uppercase: true })
  defaultRole: string;

  @Prop({
    enum: UserStatus,
    default: UserStatus.PendingEmailVerification,
    index: true,
  })
  accountStatus: UserStatus;

  /** Cờ hạn chế tài khoản khi có đơn thuê quá hạn (T+2h) */
  @Prop({ type: Boolean, default: false, index: true })
  isRestricted: boolean;

  @Prop({ type: String, default: null })
  restrictedReason?: string | null;

  @Prop({ type: Date, default: null })
  restrictedAt?: Date | null;

  @Prop({ type: Date, default: null })
  restrictedUntil?: Date | null;

  @Prop({ type: Boolean, default: false })
  hasCompletedOnboarding: boolean;

  @Prop({
    type: {
      fullName: { type: String, required: true, trim: true },
      avatarUrl: { type: String, default: null },
      gender: { type: String, enum: Object.values(Gender), default: null },
      dateOfBirth: { type: Date, default: null },
    },
    required: true,
  })
  profile: UserProfile;

  @Prop({
    type: {
      stylePreferences: { type: [String], default: [] },
      favoriteColors: { type: [String], default: [] },
      preferredMaterials: { type: [String], default: [] },
      preferredAoDaiStyles: { type: [String], default: [] },
      preferredPhotographyStyles: { type: [String], default: [] },
      sizeInfo: {
        height: { type: Number, default: null },
        weight: { type: Number, default: null },
        preferredSize: { type: String, default: null },
        bodyShape: { type: String, default: null },
        chest: { type: Number, min: 1, max: 300, default: null },
        waist: { type: Number, min: 1, max: 300, default: null },
        hip: { type: Number, min: 1, max: 300, default: null },
        shoulder: { type: Number, min: 1, max: 300, default: null },
        bicep: { type: Number, min: 1, max: 300, default: null },
        fitPreference: {
          type: String,
          enum: ['SLIM', 'REGULAR', 'COMFORT', null],
          default: null,
        },
      },
      budgetRange: {
        min: { type: Number, default: null },
        max: { type: Number, default: null },
      },
      preferredLocations: { type: [String], default: [] },
      preferredOccasions: { type: [String], default: [] },
      note: { type: String, default: null, trim: true },
    },
    default: {},
  })
  preferences: UserPreferences;

  @Prop({
    type: {
      marketingEmail: { type: Boolean, default: true },
      appPush: { type: Boolean, default: true },
    },
    default: { marketingEmail: true, appPush: true },
  })
  notificationPreferences: UserNotificationPreferences;

  @Prop({
    type: [
      {
        _id: false,
        token: { type: String, required: true },
        platform: { type: String, enum: ['android', 'ios'], required: true },
        updatedAt: { type: Date, default: Date.now },
      },
    ],
    default: [],
  })
  pushTokens: UserPushToken[];

  /**
   * Read receipts for inbox entries assembled from admin workflow APIs
   * (verification, dispute and reported-review records). Those entries do not
   * live in the notifications collection, so their stable source IDs are kept
   * on the admin account instead.
   */
  @Prop({ type: [String], default: [] })
  derivedNotificationReadIds: string[];

  @Prop({
    type: [
      {
        label: { type: String, required: true, trim: true },
        recipientName: { type: String, default: null, trim: true },
        phone: { type: String, default: null, trim: true },
        addressLine: { type: String, required: true, trim: true },
        ward: { type: String, default: null, trim: true },
        district: { type: String, default: null, trim: true },
        city: { type: String, default: null, trim: true },
        note: { type: String, default: null, trim: true },
        isDefault: { type: Boolean, default: false },
      },
    ],
    default: [],
  })
  addresses: UserAddress[];

  @Prop({
    type: [
      {
        targetType: {
          type: String,
          enum: Object.values(FavoriteTargetType),
          required: true,
        },
        targetId: { type: Types.ObjectId, required: true },
        addedAt: { type: Date, default: Date.now },
      },
    ],
    default: [],
  })
  favorites: UserFavorite[];

  @Prop({
    type: {
      pointsBalance: { type: Number, default: 0 },
      membershipLevel: {
        type: String,
        enum: Object.values(MembershipLevel),
        default: MembershipLevel.Bronze,
      },
    },
    default: {},
  })
  loyalty: UserLoyalty;

  @Prop({
    type: {
      providerId: { type: Types.ObjectId, default: null },
      providerStatus: {
        type: String,
        enum: Object.values(ProviderStatus),
        default: null,
      },
    },
    default: {},
  })
  provider: UserProviderProfile;

  @Prop({
    type: {
      lastLoginAt: { type: Date, default: null },
      passwordChangedAt: { type: Date, default: null },
      failedLoginAttempts: { type: Number, default: 0 },
      lockedUntil: { type: Date, default: null },
      lockedAt: { type: Date, default: null },
      lockedBy: { type: Types.ObjectId, ref: 'User', default: null },
      lockedReason: { type: String, default: null, trim: true },
    },
    default: {},
  })
  security: UserSecurity;

  @Prop({ type: Date, default: null, index: true })
  deletedAt?: Date | null;
}

export const UserSchema = SchemaFactory.createForClass(User);
UserSchema.index(
  { 'auth.emailNormalized': 1 },
  {
    unique: true,
    partialFilterExpression: { 'auth.emailNormalized': { $type: 'string' } },
  },
);
UserSchema.index({ accountStatus: 1, roles: 1, deletedAt: 1 });
UserSchema.index({ roles: 1, deletedAt: 1 });
UserSchema.index(
  { 'auth.phoneNormalized': 1 },
  {
    unique: true,
    partialFilterExpression: { 'auth.phoneNormalized': { $type: 'string' } },
  },
);
UserSchema.index(
  {
    'auth.authProviders.provider': 1,
    'auth.authProviders.providerUserId': 1,
  },
  {
    partialFilterExpression: {
      'auth.authProviders.providerUserId': { $type: 'string' },
    },
  },
);
UserSchema.index(
  {
    'profile.fullName': 'text',
    'auth.email': 'text',
    'auth.emailNormalized': 'text',
    'auth.phone': 'text',
    'auth.phoneNormalized': 'text',
  },
  {
    name: 'users_keyword_text',
    weights: {
      'profile.fullName': 5,
      'auth.email': 4,
      'auth.emailNormalized': 4,
      'auth.phone': 3,
      'auth.phoneNormalized': 3,
    },
  },
);
