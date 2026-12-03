import { Injectable } from '@nestjs/common';
import { createSafeRegex } from '../../../common/utils/regex.util';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model, Types } from 'mongoose';
import {
  AuthProviderType,
  User,
  UserAuthProvider,
  UserDocument,
  UserProfile,
  UserStatus,
} from '../schemas/user.schema';
import { UpdatePreferencesDto } from '../dto/update-preferences.dto';
import { UpdateNotificationSettingsDto } from '../dto/update-notification-settings.dto';

export interface AdminUserListFilters {
  keyword?: string;
  role?: string;
  status?: UserStatus;
  page: number;
  limit: number;
}

@Injectable()
export class UsersRepository {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<User>,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async existsByEmail(emailNormalized: string): Promise<boolean> {
    return Boolean(
      await this.userModel.exists({
        'auth.emailNormalized': emailNormalized,
        deletedAt: null,
      }),
    );
  }

  async existsByPhone(phoneNormalized: string): Promise<boolean> {
    return Boolean(
      await this.userModel.exists({
        'auth.phoneNormalized': phoneNormalized,
        deletedAt: null,
      }),
    );
  }

  async isPhoneUsedByAnotherUser(
    phoneNormalized: string,
    userId: Types.ObjectId,
  ): Promise<boolean> {
    return Boolean(
      await this.userModel.exists({
        _id: { $ne: userId },
        'auth.phoneNormalized': phoneNormalized,
        deletedAt: null,
      }),
    );
  }

  createUser(data: Partial<User>): Promise<UserDocument> {
    return this.userModel.create(data);
  }

  findUserByEmail(emailNormalized: string): Promise<UserDocument | null> {
    return this.userModel.findOne({
      'auth.emailNormalized': emailNormalized,
      deletedAt: null,
    });
  }

  findUserByEmailWithPassword(
    emailNormalized: string,
  ): Promise<UserDocument | null> {
    return this.userModel
      .findOne({
        'auth.emailNormalized': emailNormalized,
        deletedAt: null,
      })
      .select('+auth.passwordHash');
  }

  findActiveUserByEmail(emailNormalized: string): Promise<UserDocument | null> {
    return this.userModel.findOne({
      'auth.emailNormalized': emailNormalized,
      accountStatus: UserStatus.Active,
      deletedAt: null,
    });
  }

  findUserById(userId: Types.ObjectId): Promise<UserDocument | null> {
    return this.userModel.findOne({ _id: userId, deletedAt: null });
  }

  /**
   * Products and providers a user has favorited, whatever their public visibility, so the
   * favorites page can show items that are hidden for now (e.g. a product back in review).
   * Models are read from the shared connection: they belong to the products/providers modules.
   */
  async findFavoriteTargets(
    productIds: Types.ObjectId[],
    providerIds: Types.ObjectId[],
  ): Promise<{ products: any[]; providers: any[] }> {
    const db = this.userModel.db;
    const [products, providers] = await Promise.all([
      productIds.length > 0
        ? db
            .model('Product')
            .find({ _id: { $in: productIds }, deletedAt: null })
            .select('name images basePrice materials status moderationStatus providerId')
            .lean()
            .exec()
        : Promise.resolve([]),
      providerIds.length > 0
        ? db
            .model('Provider')
            .find({ _id: { $in: providerIds }, deletedAt: null })
            .select('businessName capabilities status media address rating')
            .lean()
            .exec()
        : Promise.resolve([]),
    ]);
    return { products: products as any[], providers: providers as any[] };
  }

  findUserByIdWithPassword(
    userId: Types.ObjectId,
  ): Promise<UserDocument | null> {
    return this.userModel
      .findOne({ _id: userId, deletedAt: null })
      .select('+auth.passwordHash');
  }

  async listUsersForAdmin(
    filters: AdminUserListFilters,
  ): Promise<{ items: UserDocument[]; total: number }> {
    const query: Record<string, unknown> = {
      deletedAt: null,
      roles: { $nin: ['ADMIN'] },
    };

    if (filters.role) {
      query.roles = {
        $in: [filters.role.toUpperCase()],
        $nin: ['ADMIN'],
      };
    }

    if (filters.status) {
      query.accountStatus = filters.status;
    }

    if (filters.keyword) {
      const regex = createSafeRegex(filters.keyword);
      if (regex) {
        query.$or = [
          { userCode: regex },
          { 'profile.fullName': regex },
          { 'auth.email': regex },
          { 'auth.phone': regex },
        ];
      }
    }

    const skip = (filters.page - 1) * filters.limit;
    const [items, total] = await Promise.all([
      this.userModel
        .find(query)
        .sort({ userCode: 1, createdAt: -1 })
        .skip(skip)
        .limit(filters.limit),
      this.userModel.countDocuments(query),
    ]);

    return { items, total };
  }

  async getUserMetrics(): Promise<{
    totalUsers: number;
    customers: number;
    providers: number;
    admins: number;
  }> {
    const [totalUsers, customers, providers, admins] = await Promise.all([
      this.userModel.countDocuments({ deletedAt: null }),
      this.userModel.countDocuments({ roles: 'CUSTOMER', deletedAt: null }),
      this.userModel.countDocuments({ roles: 'PROVIDER', deletedAt: null }),
      this.userModel.countDocuments({
        roles: { $in: ['ADMIN', 'SUPPORT'] },
        deletedAt: null,
      }),
    ]);

    return { totalUsers, customers, providers, admins };
  }

  async countUsersByRoles(): Promise<Record<string, number>> {
    const pipeline = [
      { $match: { deletedAt: null } },
      { $unwind: '$roles' },
      { $group: { _id: '$roles', count: { $sum: 1 } } },
    ];
    const results = await this.userModel.aggregate(pipeline);
    const counts: Record<string, number> = {};
    results.forEach((r: any) => {
      counts[r._id] = r.count;
    });
    return counts;
  }

  async updateRoles(
    userId: Types.ObjectId,
    roles: string[],
    defaultRole: string,
  ): Promise<UserDocument | null> {
    return this.userModel.findOneAndUpdate(
      { _id: userId, deletedAt: null },
      { $set: { roles, defaultRole } },
      { new: true },
    );
  }

  async updateAccountStatus(
    userId: Types.ObjectId,
    status: UserStatus,
    reason?: string,
  ): Promise<UserDocument | null> {
    const update: Record<string, unknown> = { accountStatus: status };

    if (status === UserStatus.Active) {
      update['security.lockedUntil'] = null;
      update['security.lockedAt'] = null;
      update['security.lockedBy'] = null;
      update['security.lockedReason'] = null;
    } else if (reason !== undefined) {
      update['security.lockedReason'] = reason;
    }

    return this.userModel.findOneAndUpdate(
      { _id: userId, deletedAt: null },
      { $set: update },
      { new: true },
    );
  }

  async lockUser(
    userId: Types.ObjectId,
    status: UserStatus.Suspended | UserStatus.Banned,
    actorId: Types.ObjectId,
    reason?: string,
    lockedUntil?: Date | null,
  ): Promise<UserDocument | null> {
    return this.userModel.findOneAndUpdate(
      { _id: userId, deletedAt: null },
      {
        $set: {
          accountStatus: status,
          'security.lockedUntil': lockedUntil ?? null,
          'security.lockedAt': new Date(),
          'security.lockedBy': actorId,
          'security.lockedReason': reason ?? null,
        },
      },
      { new: true },
    );
  }

  async unlockUser(userId: Types.ObjectId): Promise<UserDocument | null> {
    return this.userModel.findOneAndUpdate(
      { _id: userId, deletedAt: null },
      {
        $set: { accountStatus: UserStatus.Active },
        $unset: {
          'security.lockedUntil': '',
          'security.lockedAt': '',
          'security.lockedBy': '',
          'security.lockedReason': '',
        },
      },
      { new: true },
    );
  }

  countActiveAdmins(): Promise<number> {
    return this.userModel.countDocuments({
      roles: 'ADMIN',
      accountStatus: UserStatus.Active,
      deletedAt: null,
    });
  }

  async findActiveRoleCodes(roleCodes: string[]): Promise<string[]> {
    const roles = await this.connection
      .collection<{ code: string }>('roles')
      .find(
        { code: { $in: roleCodes }, status: 'ACTIVE' },
        { projection: { code: 1 } },
      )
      .toArray();
    return roles.map((role) => role.code);
  }

  async revokeActiveSessions(
    userId: Types.ObjectId,
    reason: string,
  ): Promise<number> {
    const result = await this.connection
      .collection('refresh_tokens')
      .updateMany(
        { userId, revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: reason } },
      );
    return result.modifiedCount;
  }

  async listRecentLoginHistory(userId: Types.ObjectId, limit = 10) {
    return this.connection
      .collection('login_histories')
      .find(
        { userId },
        {
          projection: {
            provider: 1,
            status: 1,
            ipAddress: 1,
            userAgent: 1,
            loggedInAt: 1,
            failureReason: 1,
          },
        },
      )
      .sort({ loggedInAt: -1 })
      .limit(limit)
      .toArray();
  }

  async restoreExpiredSuspension(
    userId: Types.ObjectId,
  ): Promise<UserDocument | null> {
    return this.userModel.findOneAndUpdate(
      {
        _id: userId,
        accountStatus: UserStatus.Suspended,
        'security.lockedUntil': { $ne: null, $lte: new Date() },
        deletedAt: null,
      },
      {
        $set: { accountStatus: UserStatus.Active },
        $unset: {
          'security.lockedUntil': '',
          'security.lockedAt': '',
          'security.lockedBy': '',
          'security.lockedReason': '',
        },
      },
      { new: true },
    );
  }

  findUserByAuthProvider(
    provider: AuthProviderType,
    providerUserId: string,
  ): Promise<UserDocument | null> {
    return this.userModel.findOne({
      'auth.authProviders': {
        $elemMatch: {
          provider,
          providerUserId,
        },
      },
      deletedAt: null,
    });
  }

  async addAuthProvider(
    userId: Types.ObjectId,
    authProvider: UserAuthProvider,
  ): Promise<void> {
    await this.userModel.updateOne(
      { _id: userId },
      { $addToSet: { 'auth.authProviders': authProvider } },
    );
  }

  async addRole(userId: Types.ObjectId, roleCode: string): Promise<void> {
    await this.userModel.updateOne(
      { _id: userId },
      {
        $addToSet: { roles: roleCode },
        $set: { defaultRole: roleCode },
      },
    );
  }

  async updateProfile(
    userId: Types.ObjectId,
    update: Partial<UserProfile> & {
      phone?: string | null;
      phoneNormalized?: string | null;
    },
  ): Promise<void> {
    const $set: Record<string, unknown> = {};

    if (update.fullName !== undefined) {
      $set['profile.fullName'] = update.fullName;
    }
    if (update.avatarUrl !== undefined) {
      $set['profile.avatarUrl'] = update.avatarUrl;
    }
    if (update.gender !== undefined) {
      $set['profile.gender'] = update.gender;
    }
    if (update.dateOfBirth !== undefined) {
      $set['profile.dateOfBirth'] = update.dateOfBirth;
    }
    if (update.phone !== undefined) {
      $set['auth.phone'] = update.phone;
      $set['auth.phoneNormalized'] = update.phoneNormalized;
    }

    if (Object.keys($set).length === 0) {
      return;
    }

    await this.userModel.updateOne({ _id: userId }, { $set });
  }

  async activateEmail(userId: Types.ObjectId): Promise<void> {
    await this.userModel.updateOne(
      { _id: userId },
      {
        $set: {
          'auth.emailVerified': true,
          accountStatus: UserStatus.Active,
        },
      },
    );
  }

  async updatePassword(
    userId: Types.ObjectId,
    passwordHash: string,
  ): Promise<void> {
    await this.userModel.updateOne(
      { _id: userId },
      {
        $set: {
          'auth.passwordHash': passwordHash,
          'security.passwordChangedAt': new Date(),
        },
      },
    );
  }

  async setInitialLocalPassword(
    userId: Types.ObjectId,
    passwordHash: string,
  ): Promise<void> {
    await this.userModel.updateOne(
      { _id: userId },
      {
        $set: {
          'auth.passwordHash': passwordHash,
          'security.passwordChangedAt': new Date(),
        },
        $addToSet: {
          'auth.authProviders': {
            provider: 'LOCAL',
            providerUserId: null,
          },
        },
      },
    );
  }

  async markLoggedIn(userId: Types.ObjectId): Promise<void> {
    await this.userModel.updateOne(
      { _id: userId },
      {
        $set: { 'security.lastLoginAt': new Date() },
        $unset: { 'security.lockedUntil': '' },
      },
    );
  }

  async updatePreferences(
    userId: Types.ObjectId,
    dto: UpdatePreferencesDto,
  ): Promise<void> {
    const updateQuery: any = {};

    if (dto.hasCompletedOnboarding !== undefined) {
      updateQuery.hasCompletedOnboarding = dto.hasCompletedOnboarding;
    }

    if (dto.preferences) {
      const prefs = dto.preferences;
      if (prefs.stylePreferences !== undefined) {
        updateQuery['preferences.stylePreferences'] = prefs.stylePreferences;
      }
      if (prefs.favoriteColors !== undefined) {
        updateQuery['preferences.favoriteColors'] = prefs.favoriteColors;
      }
      if (prefs.preferredMaterials !== undefined) {
        updateQuery['preferences.preferredMaterials'] =
          prefs.preferredMaterials;
      }
      if (prefs.preferredAoDaiStyles !== undefined) {
        updateQuery['preferences.preferredAoDaiStyles'] =
          prefs.preferredAoDaiStyles;
      }
      if (prefs.preferredPhotographyStyles !== undefined) {
        updateQuery['preferences.preferredPhotographyStyles'] =
          prefs.preferredPhotographyStyles;
      }
      if (prefs.sizeInfo) {
        const size = prefs.sizeInfo;
        for (const field of [
          'chest',
          'waist',
          'hip',
          'shoulder',
          'bicep',
          'fitPreference',
        ] as const) {
          if (size[field] !== undefined)
            updateQuery[`preferences.sizeInfo.${field}`] = size[field];
        }
        if (size.height !== undefined) {
          updateQuery['preferences.sizeInfo.height'] = size.height;
        }
        if (size.weight !== undefined) {
          updateQuery['preferences.sizeInfo.weight'] = size.weight;
        }
        if (size.preferredSize !== undefined) {
          updateQuery['preferences.sizeInfo.preferredSize'] =
            size.preferredSize;
        }
        if (size.bodyShape !== undefined) {
          updateQuery['preferences.sizeInfo.bodyShape'] = size.bodyShape;
        }
      }
      if (prefs.budgetRange) {
        const budget = prefs.budgetRange;
        if (budget.min !== undefined) {
          updateQuery['preferences.budgetRange.min'] = budget.min;
        }
        if (budget.max !== undefined) {
          updateQuery['preferences.budgetRange.max'] = budget.max;
        }
      }
      if (prefs.preferredLocations !== undefined) {
        updateQuery['preferences.preferredLocations'] =
          prefs.preferredLocations;
      }
      if (prefs.preferredOccasions !== undefined) {
        updateQuery['preferences.preferredOccasions'] =
          prefs.preferredOccasions;
      }
      if (prefs.note !== undefined) {
        updateQuery['preferences.note'] = prefs.note;
      }
    }

    if (Object.keys(updateQuery).length > 0) {
      await this.userModel.updateOne({ _id: userId }, { $set: updateQuery });
    }
  }

  async updateNotificationSettings(
    userId: Types.ObjectId,
    dto: UpdateNotificationSettingsDto,
  ): Promise<void> {
    const update: Record<string, boolean> = {};
    if (dto.marketingEmail !== undefined) {
      update['notificationPreferences.marketingEmail'] = dto.marketingEmail;
    }
    if (dto.appPush !== undefined) {
      update['notificationPreferences.appPush'] = dto.appPush;
    }
    if (Object.keys(update).length === 0) return;

    await this.userModel.updateOne(
      { _id: userId, deletedAt: null },
      { $set: update },
    );
  }

  async toggleFavorite(
    userId: Types.ObjectId,
    targetType: string,
    targetId: Types.ObjectId,
  ): Promise<void> {
    const user = await this.userModel.findById(userId);
    if (!user) return;

    const favorites = user.favorites || [];
    const index = favorites.findIndex(
      (fav) =>
        fav.targetId.toString() === targetId.toString() &&
        fav.targetType === targetType,
    );

    if (index > -1) {
      await this.userModel.updateOne(
        { _id: userId },
        { $pull: { favorites: { targetId, targetType } } },
      );
    } else {
      await this.userModel.updateOne(
        { _id: userId },
        {
          $push: {
            favorites: {
              targetType,
              targetId,
              addedAt: new Date(),
            },
          },
        },
      );
    }
  }
}
