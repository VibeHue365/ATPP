import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';

import { Types } from 'mongoose';
import { AdminAuditAction } from '../../auth/schemas/admin-audit-log.schema';
import { SecurityEventType } from '../../auth/schemas/security-event.schema';
import {
  SecurityLogService,
  SecurityRequestContext,
} from '../../auth/services/security-log.service';
import { UserDocument, UserProfile, UserStatus } from '../schemas/user.schema';
import {
  AccountLockType,
  AdminListUsersQueryDto,
  LockUserDto,
  UnlockUserDto,
  UserRole,
  UpdateUserRolesDto,
  UpdateUserStatusDto,
} from '../dto/admin-users.dto';
import { UpdateProfileDto } from '../dto/update-profile.dto';
import { UpdatePreferencesDto } from '../dto/update-preferences.dto';
import { UpdateNotificationSettingsDto } from '../dto/update-notification-settings.dto';
import {
  CreateUserAddressDto,
  UpdateUserAddressDto,
} from '../dto/user-address.dto';
import { UserProfileMapper } from '../mappers/user-profile.mapper';
import { UsersRepository } from '../repositories/users.repository';
import { PublicMediaService } from '../../storage/services/public-media.service';

const assignableRoles: string[] = Object.values(UserRole);

@Injectable()
export class UsersService {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly userProfileMapper: UserProfileMapper,
    private readonly securityLogService: SecurityLogService,
    private readonly publicMedia: PublicMediaService,
  ) {}

  async getMe(
    userId: string,
    roles: string[] = [],
  ): Promise<Record<string, unknown>> {
    const userObjectId = this.toObjectId(userId);
    const user = await this.usersRepository.findUserById(userObjectId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    return this.toMeResponse(user, roles);
  }

  toMeResponse(
    user: UserDocument,
    roles: string[] = [],
  ): Record<string, unknown> {
    return this.userProfileMapper.toMeResponse(user, roles);
  }

  async updateProfile(
    userId: string,
    dto: UpdateProfileDto,
    _ipAddress?: string,
    _userAgent?: string,
    roles: string[] = [],
  ): Promise<Record<string, unknown>> {
    const userObjectId = this.toObjectId(userId);
    const update: Partial<UserProfile> & {
      phone?: string | null;
      phoneNormalized?: string | null;
    } = {};

    if (dto.fullName !== undefined) update.fullName = dto.fullName;
    if (dto.phone !== undefined) {
      const phoneNormalized = this.normalizePhone(dto.phone);

      if (!phoneNormalized) {
        // An empty field means "no phone". Store null, not "": "" is a real value for the unique
        // phone index, so a second account saving an empty phone was rejected as a duplicate.
        update.phone = null;
        update.phoneNormalized = null;
      } else {
        const phoneUsedByAnotherUser =
          await this.usersRepository.isPhoneUsedByAnotherUser(
            phoneNormalized,
            userObjectId,
          );

        if (phoneUsedByAnotherUser) {
          throw new BadRequestException('Phone already exists');
        }

        update.phone = dto.phone.trim();
        update.phoneNormalized = phoneNormalized;
      }
    }
    if (dto.gender !== undefined) update.gender = dto.gender;
    if (dto.dateOfBirth !== undefined)
      update.dateOfBirth = new Date(dto.dateOfBirth);

    const hasAddressOrNote =
      dto.address !== undefined || dto.note !== undefined;
    const changedFields = Object.keys(update);
    if (changedFields.length === 0 && !hasAddressOrNote) {
      throw new BadRequestException('No valid profile fields to update');
    }

    if (changedFields.length > 0) {
      await this.usersRepository.updateProfile(userObjectId, update);
    }

    if (hasAddressOrNote) {
      const user = await this.findUserForAddresses(userId);
      const addresses = this.addressEntries(user);
      const defaultAddr = addresses.find((a) => a.isDefault) || addresses[0];
      const trimmedAddress =
        dto.address !== undefined ? dto.address.trim() : undefined;
      const trimmedNote = dto.note !== undefined ? dto.note.trim() : undefined;

      if (defaultAddr) {
        if (trimmedAddress !== undefined && trimmedAddress.length > 0) {
          defaultAddr.addressLine = trimmedAddress;
        }
        if (trimmedNote !== undefined) {
          defaultAddr.note = trimmedNote || null;
        }
      } else if (trimmedAddress && trimmedAddress.length > 0) {
        addresses.push({
          label: 'Mặc định',
          recipientName: dto.fullName || user.profile?.fullName || null,
          phone: dto.phone || user.auth?.phone || null,
          addressLine: trimmedAddress,
          note: trimmedNote || null,
          isDefault: true,
        });
      }

      if (trimmedNote !== undefined) {
        await this.usersRepository.updatePreferences(userObjectId, {
          preferences: { note: trimmedNote },
        });
      }
      await user.save();
    }

    return this.getMe(userId, roles);
  }

  async listAddresses(userId: string): Promise<Record<string, unknown>[]> {
    const user = await this.findUserForAddresses(userId);
    return this.toAddressResponses(user);
  }

  async createAddress(
    userId: string,
    dto: CreateUserAddressDto,
  ): Promise<Record<string, unknown>> {
    const user = await this.findUserForAddresses(userId);
    const addresses = this.addressEntries(user);
    const shouldBecomeDefault =
      dto.isDefault === true || addresses.length === 0;
    if (shouldBecomeDefault)
      addresses.forEach((address) => {
        address.isDefault = false;
      });
    addresses.push({
      ...this.normalizeAddress(dto),
      isDefault: shouldBecomeDefault,
    });
    await user.save();
    return this.toAddressResponses(user).at(-1)!;
  }

  async updateAddress(
    userId: string,
    addressId: string,
    dto: UpdateUserAddressDto,
  ): Promise<Record<string, unknown>> {
    if (Object.keys(dto).length === 0)
      throw new BadRequestException('No address fields to update');
    const user = await this.findUserForAddresses(userId);
    const address = this.findAddressEntry(user, addressId);
    Object.assign(address, this.normalizeAddress(dto));
    await user.save();
    return this.toAddressResponse(address);
  }

  async removeAddress(userId: string, addressId: string): Promise<void> {
    const user = await this.findUserForAddresses(userId);
    const addresses = this.addressEntries(user);
    const index = addresses.findIndex(
      (address) => String(address._id) === addressId,
    );
    if (index < 0) throw new NotFoundException('Address not found');
    const [removed] = addresses.splice(index, 1);
    if (removed.isDefault && addresses.length > 0)
      addresses[0].isDefault = true;
    await user.save();
  }

  async setDefaultAddress(
    userId: string,
    addressId: string,
  ): Promise<Record<string, unknown>> {
    const user = await this.findUserForAddresses(userId);
    const selected = this.findAddressEntry(user, addressId);
    this.addressEntries(user).forEach((address) => {
      address.isDefault = String(address._id) === String(selected._id);
    });
    await user.save();
    return this.toAddressResponse(selected);
  }

  private async findUserForAddresses(userId: string): Promise<UserDocument> {
    const user = await this.usersRepository.findUserById(
      this.toObjectId(userId),
    );
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  private addressEntries(user: UserDocument): Array<Record<string, any>> {
    return user.addresses || [];
  }

  private findAddressEntry(
    user: UserDocument,
    addressId: string,
  ): Record<string, any> {
    if (!Types.ObjectId.isValid(addressId))
      throw new NotFoundException('Address not found');
    const address = this.addressEntries(user).find(
      (entry) => String(entry._id) === addressId,
    );
    if (!address) throw new NotFoundException('Address not found');
    return address;
  }

  private normalizeAddress(
    dto: Partial<CreateUserAddressDto>,
  ): Record<string, unknown> {
    const normalized: Record<string, unknown> = {};
    const textFields = [
      'label',
      'recipientName',
      'phone',
      'addressLine',
      'ward',
      'district',
      'city',
      'note',
    ] as const;
    for (const field of textFields) {
      if (dto[field] !== undefined)
        normalized[field] = dto[field]?.trim() || null;
    }
    return normalized;
  }

  private toAddressResponses(user: UserDocument): Record<string, unknown>[] {
    return this.addressEntries(user).map((address) =>
      this.toAddressResponse(address),
    );
  }

  private toAddressResponse(
    address: Record<string, any>,
  ): Record<string, unknown> {
    return {
      id: String(address._id),
      label: address.label,
      recipientName: address.recipientName ?? null,
      phone: address.phone ?? null,
      addressLine: address.addressLine,
      ward: address.ward ?? null,
      district: address.district ?? null,
      city: address.city ?? null,
      note: address.note ?? null,
      isDefault: Boolean(address.isDefault),
    };
  }
  async updateAvatar(
    userId: string,
    file: Express.Multer.File | undefined,
    _ipAddress?: string,
    _userAgent?: string,
    roles: string[] = [],
  ): Promise<Record<string, unknown>> {
    if (!file) {
      throw new BadRequestException('Avatar file is required');
    }

    const allowedMimeTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedMimeTypes.includes(file.mimetype)) {
      throw new UnsupportedMediaTypeException(
        'Only jpg, png, and webp images are allowed',
      );
    }

    if (!this.hasValidImageSignature(file)) {
      throw new UnsupportedMediaTypeException(
        'Avatar file content is not a supported image',
      );
    }

    const userObjectId = this.toObjectId(userId);
    const existingUser = await this.usersRepository.findUserById(userObjectId);
    if (!existingUser) {
      throw new NotFoundException('User not found');
    }

    const uploaded = await this.publicMedia.uploadImage('avatars', file);
    const avatarUrl = uploaded.url;

    await this.usersRepository.updateProfile(userObjectId, { avatarUrl });

    // Remove a previous MinIO avatar only after the replacement is saved.
    // Legacy local URLs are retained so historical files remain accessible.
    if (
      existingUser.profile?.avatarUrl &&
      existingUser.profile?.avatarUrl !== avatarUrl
    ) {
      await this.publicMedia
        .deleteByUrl(existingUser.profile?.avatarUrl)
        .catch(() => undefined);
    }

    return this.getMe(userId, roles);
  }

  async adminListUsers(
    query: AdminListUsersQueryDto,
  ): Promise<Record<string, unknown>> {
    const page = Math.max(Number(query.page ?? 1), 1);
    const limit = Math.min(Math.max(Number(query.limit ?? 20), 1), 100);
    const [{ items, total }, metrics] = await Promise.all([
      this.usersRepository.listUsersForAdmin({
        keyword: query.keyword,
        role: query.role,
        status: query.status,
        page,
        limit,
      }),
      this.usersRepository.getUserMetrics(),
    ]);

    return {
      items: items.map((user) => this.toAdminUserResponse(user)),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      metrics,
    };
  }

  async adminGetMetrics(): Promise<Record<string, unknown>> {
    return this.usersRepository.getUserMetrics();
  }

  async adminGetUser(userId: string): Promise<Record<string, unknown>> {
    const user = await this.usersRepository.findUserById(
      this.toObjectId(userId),
    );
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const recentLoginHistory =
      await this.usersRepository.listRecentLoginHistory(user._id);
    return {
      ...this.toAdminUserResponse(user, true),
      recentLoginHistory: recentLoginHistory.map((entry) => ({
        id: entry._id.toString(),
        provider: entry.provider,
        status: entry.status,
        ipAddress: entry.ipAddress ?? null,
        userAgent: entry.userAgent ?? null,
        loggedInAt: entry.loggedInAt,
        failureReason: entry.failureReason ?? null,
      })),
    };
  }

  async adminUpdateRoles(
    actorId: string,
    userId: string,
    dto: UpdateUserRolesDto,
    context?: SecurityRequestContext,
  ): Promise<Record<string, unknown>> {
    const actorObjectId = this.toObjectId(actorId);
    const targetUserId = this.toObjectId(userId);
    const normalizedRoles = this.normalizeRoles(dto.roles);
    const activeRoleCodes =
      await this.usersRepository.findActiveRoleCodes(normalizedRoles);
    const inactiveRole = normalizedRoles.find(
      (role) => !activeRoleCodes.includes(role),
    );
    if (inactiveRole) {
      throw new BadRequestException(
        `Role is missing or inactive: ${inactiveRole}`,
      );
    }
    const targetUser = await this.usersRepository.findUserById(targetUserId);

    if (!targetUser) {
      throw new NotFoundException('User not found');
    }

    if (
      targetUser.roles.includes('ADMIN') &&
      targetUser.accountStatus === UserStatus.Active &&
      !normalizedRoles.includes('ADMIN') &&
      (await this.usersRepository.countActiveAdmins()) <= 1
    ) {
      throw new BadRequestException('Cannot remove the last admin role');
    }

    if (
      actorObjectId.equals(targetUserId) &&
      !normalizedRoles.includes('ADMIN')
    ) {
      throw new ForbiddenException('Cannot remove your own admin role');
    }

    const updated = await this.usersRepository.updateRoles(
      targetUserId,
      normalizedRoles,
      normalizedRoles[0],
    );

    if (!updated) {
      throw new NotFoundException('User not found');
    }

    await this.securityLogService.recordAdminAudit({
      actorId: actorObjectId,
      targetUserId,
      action: AdminAuditAction.UserRoleUpdated,
      before: this.toUserAuditState(targetUser),
      after: this.toUserAuditState(updated),
      reason: dto.reason,
      context,
    });

    return this.toAdminUserResponse(updated, true);
  }

  async adminUpdateStatus(
    actorId: string,
    userId: string,
    dto: UpdateUserStatusDto,
    context?: SecurityRequestContext,
  ): Promise<Record<string, unknown>> {
    if (dto.status === UserStatus.Deleted) {
      throw new BadRequestException('Deleted status is not supported here');
    }

    const actorObjectId = this.toObjectId(actorId);
    const targetUserId = this.toObjectId(userId);

    if (
      actorObjectId.equals(targetUserId) &&
      dto.status !== UserStatus.Active
    ) {
      throw new ForbiddenException('Cannot disable your own account');
    }

    const targetUser = await this.usersRepository.findUserById(targetUserId);

    if (!targetUser) {
      throw new NotFoundException('User not found');
    }

    if (
      targetUser.roles.includes('ADMIN') &&
      targetUser.accountStatus === UserStatus.Active &&
      dto.status !== UserStatus.Active &&
      (await this.usersRepository.countActiveAdmins()) <= 1
    ) {
      throw new BadRequestException('Cannot disable the last admin account');
    }

    const updated = await this.usersRepository.updateAccountStatus(
      targetUserId,
      dto.status,
      dto.reason,
    );

    if (!updated) {
      throw new NotFoundException('User not found');
    }

    if (dto.status !== UserStatus.Active) {
      await this.usersRepository.revokeActiveSessions(
        targetUserId,
        'ADMIN_STATUS_CHANGED',
      );
    }

    await this.securityLogService.recordAdminAudit({
      actorId: actorObjectId,
      targetUserId,
      action: AdminAuditAction.UserStatusUpdated,
      before: this.toUserAuditState(targetUser),
      after: this.toUserAuditState(updated),
      reason: dto.reason,
      context,
    });

    return this.toAdminUserResponse(updated, true);
  }

  async adminLockUser(
    actorId: string,
    userId: string,
    dto: LockUserDto,
    context?: SecurityRequestContext,
  ): Promise<Record<string, unknown>> {
    const actorObjectId = this.toObjectId(actorId);
    const targetUserId = this.toObjectId(userId);

    if (actorObjectId.equals(targetUserId)) {
      throw new ForbiddenException('Cannot lock your own account');
    }

    const targetUser = await this.usersRepository.findUserById(targetUserId);

    if (!targetUser) {
      throw new NotFoundException('User not found');
    }

    if (
      targetUser.roles.includes('ADMIN') &&
      targetUser.accountStatus === UserStatus.Active &&
      (await this.usersRepository.countActiveAdmins()) <= 1
    ) {
      throw new BadRequestException('Cannot lock the last admin account');
    }

    const lockedUntil =
      dto.type === AccountLockType.Suspended
        ? new Date(dto.lockedUntil as string)
        : null;

    if (lockedUntil && lockedUntil.getTime() <= Date.now()) {
      throw new BadRequestException('lockedUntil must be in the future');
    }

    const updated = await this.usersRepository.lockUser(
      targetUserId,
      dto.type === AccountLockType.Suspended
        ? UserStatus.Suspended
        : UserStatus.Banned,
      actorObjectId,
      dto.reason,
      lockedUntil,
    );

    if (!updated) {
      throw new NotFoundException('User not found');
    }

    await Promise.all([
      this.usersRepository.revokeActiveSessions(targetUserId, 'ADMIN_LOCK'),
      this.securityLogService.recordAdminAudit({
        actorId: actorObjectId,
        targetUserId,
        action: AdminAuditAction.UserLocked,
        before: this.toUserAuditState(targetUser),
        after: this.toUserAuditState(updated),
        reason: dto.reason,
        context,
      }),
      this.securityLogService.recordSecurityEvent({
        type: SecurityEventType.AccountLocked,
        userId: targetUserId,
        metadata: {
          status: updated.accountStatus,
          lockedUntil: updated.security?.lockedUntil ?? null,
          lockedBy: actorObjectId.toString(),
        },
        context,
      }),
    ]);

    return this.toAdminUserResponse(updated, true);
  }

  async adminUnlockUser(
    actorId: string,
    userId: string,
    dto: UnlockUserDto,
    context?: SecurityRequestContext,
  ): Promise<Record<string, unknown>> {
    const actorObjectId = this.toObjectId(actorId);
    const targetUserId = this.toObjectId(userId);
    const targetUser = await this.usersRepository.findUserById(targetUserId);

    if (!targetUser) {
      throw new NotFoundException('User not found');
    }

    if (targetUser.accountStatus === UserStatus.Active) {
      throw new BadRequestException('User account is not locked');
    }

    const updated = await this.usersRepository.unlockUser(targetUserId);

    if (!updated) {
      throw new NotFoundException('User not found');
    }

    await Promise.all([
      this.securityLogService.recordAdminAudit({
        actorId: actorObjectId,
        targetUserId,
        action: AdminAuditAction.UserUnlocked,
        before: this.toUserAuditState(targetUser),
        after: this.toUserAuditState(updated),
        reason: dto.reason,
        context,
      }),
      this.securityLogService.recordSecurityEvent({
        type: SecurityEventType.AccountUnlocked,
        userId: targetUserId,
        metadata: {
          unlockedBy: actorObjectId.toString(),
          reason: dto.reason,
        },
        context,
      }),
    ]);

    return this.toAdminUserResponse(updated, true);
  }

  private toObjectId(userId: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid user id');
    }

    return new Types.ObjectId(userId);
  }

  private normalizePhone(phone: string): string {
    return phone.replace(/\s/g, '');
  }

  async updatePreferences(
    userId: string,
    dto: UpdatePreferencesDto,
    roles: string[] = [],
  ): Promise<Record<string, unknown>> {
    const userObjectId = this.toObjectId(userId);
    await this.usersRepository.updatePreferences(userObjectId, dto);

    if (dto.address !== undefined) {
      const user = await this.findUserForAddresses(userId);
      const addresses = this.addressEntries(user);
      const defaultAddr = addresses.find((a) => a.isDefault) || addresses[0];
      const trimmedAddress = dto.address.trim();

      if (defaultAddr) {
        if (trimmedAddress) {
          defaultAddr.addressLine = trimmedAddress;
        }
        if (dto.preferences?.note !== undefined) {
          defaultAddr.note = dto.preferences.note?.trim() || null;
        }
      } else if (trimmedAddress) {
        addresses.push({
          label: 'Mặc định',
          recipientName: user.profile?.fullName || null,
          phone: user.auth?.phone || null,
          addressLine: trimmedAddress,
          note: dto.preferences?.note?.trim() || null,
          isDefault: true,
        });
      }
      await user.save();
    }

    return this.getMe(userId, roles);
  }

  async getNotificationSettings(userId: string): Promise<{
    marketingEmail: boolean;
    appPush: boolean;
  }> {
    const user = await this.usersRepository.findUserById(
      this.toObjectId(userId),
    );
    if (!user) throw new NotFoundException('User not found');

    return {
      marketingEmail: user.notificationPreferences?.marketingEmail !== false,
      appPush: user.notificationPreferences?.appPush !== false,
    };
  }

  async updateNotificationSettings(
    userId: string,
    dto: UpdateNotificationSettingsDto,
  ): Promise<{ marketingEmail: boolean; appPush: boolean }> {
    const userObjectId = this.toObjectId(userId);
    const user = await this.usersRepository.findUserById(userObjectId);
    if (!user) throw new NotFoundException('User not found');

    await this.usersRepository.updateNotificationSettings(userObjectId, dto);
    return {
      marketingEmail:
        dto.marketingEmail ??
        user.notificationPreferences?.marketingEmail !== false,
      appPush: dto.appPush ?? user.notificationPreferences?.appPush !== false,
    };
  }

  /**
   * Details of every favorite, in the order they were added. Hidden products (in review, paused)
   * are kept with `isPublic: false`; favorites whose target no longer exists come back as
   * `missing: true`, so the page can show them and the user can remove them.
   */
  async getFavoriteDetails(userId: string): Promise<{
    products: Record<string, unknown>[];
    providers: Record<string, unknown>[];
  }> {
    const user = await this.usersRepository.findUserById(this.toObjectId(userId));
    if (!user) {
      throw new NotFoundException('User not found');
    }
    const favorites = user.favorites || [];
    const isProduct = (type: string) => String(type).toUpperCase() === 'PRODUCT';
    const isProvider = (type: string) =>
      ['PROVIDER', 'PHOTOGRAPHER'].includes(String(type).toUpperCase());
    const validIds = (list: typeof favorites) =>
      list
        .map((f) => String(f.targetId))
        .filter((id) => Types.ObjectId.isValid(id))
        .map((id) => new Types.ObjectId(id));

    const productFavs = favorites.filter((f) => isProduct(f.targetType));
    const providerFavs = favorites.filter((f) => isProvider(f.targetType));
    const { products, providers } = await this.usersRepository.findFavoriteTargets(
      validIds(productFavs),
      validIds(providerFavs),
    );
    const productById = new Map(products.map((p) => [String(p._id), p]));
    const providerById = new Map(providers.map((p) => [String(p._id), p]));

    return {
      products: productFavs.map((f) => {
        const id = String(f.targetId);
        const product = productById.get(id);
        if (!product) return { _id: id, targetType: f.targetType, missing: true };
        return {
          _id: id,
          targetType: f.targetType,
          name: product.name,
          images: product.images || [],
          basePrice: product.basePrice,
          materials: product.materials || [],
          providerId: product.providerId ? String(product.providerId) : null,
          isPublic:
            product.status === 'ACTIVE' && product.moderationStatus === 'APPROVED',
        };
      }),
      providers: providerFavs.map((f) => {
        const id = String(f.targetId);
        const provider = providerById.get(id);
        if (!provider) return { _id: id, targetType: f.targetType, missing: true };
        return {
          _id: id,
          targetType: f.targetType,
          businessName: provider.businessName,
          capabilities: provider.capabilities || [],
          media: provider.media || null,
          city: provider.address?.city || null,
          rating: provider.rating ?? null,
          isPublic: provider.status === 'ACTIVE',
        };
      }),
    };
  }

  async toggleFavorite(
    userId: string,
    targetType: string,
    targetId: string,
    roles: string[] = [],
  ): Promise<Record<string, unknown>> {
    const userObjectId = this.toObjectId(userId);
    if (!Types.ObjectId.isValid(targetId)) {
      throw new BadRequestException('Invalid target id');
    }
    const targetObjectId = new Types.ObjectId(targetId);
    await this.usersRepository.toggleFavorite(
      userObjectId,
      targetType,
      targetObjectId,
    );
    return this.getMe(userId, roles);
  }

  private normalizeRoles(roles: string[]): string[] {
    const normalizedRoles = [
      ...new Set(roles.map((role) => role.toUpperCase())),
    ];

    if (normalizedRoles.length === 0) {
      throw new BadRequestException('At least one role is required');
    }

    const invalidRole = normalizedRoles.find(
      (role) => !assignableRoles.includes(role),
    );
    if (invalidRole) {
      throw new BadRequestException(`Unsupported role: ${invalidRole}`);
    }

    return normalizedRoles;
  }

  private toAdminUserResponse(
    user: UserDocument,
    includeDetail = false,
  ): Record<string, unknown> {
    const base = {
      id: user._id.toString(),
      userCode:
        user.userCode || `USR${user._id.toString().slice(-3).toUpperCase()}`,
      email: user.auth.email,
      phone: user.auth.phone ?? null,
      fullName: user.profile.fullName,
      avatarUrl: user.profile.avatarUrl ?? null,
      roles: user.roles,
      defaultRole: user.defaultRole,
      status: user.accountStatus,
      emailVerified: user.auth.emailVerified,
      phoneVerified: user.auth.phoneVerified,
      provider: user.provider ?? null,
      lockedUntil: user.security?.lockedUntil ?? null,
      lockedAt: user.security?.lockedAt ?? null,
      lockedBy: user.security?.lockedBy?.toString?.() ?? null,
      lockedReason: user.security?.lockedReason ?? null,
      lastLoginAt: user.security?.lastLoginAt ?? null,
      createdAt: user.get('createdAt'),
      updatedAt: user.get('updatedAt'),
    };

    if (!includeDetail) {
      return base;
    }

    return {
      ...base,
      gender: user.profile.gender ?? null,
      dateOfBirth: user.profile.dateOfBirth ?? null,
      authProviders: user.auth.authProviders.map((provider) => ({
        provider: provider.provider,
        providerUserId: provider.providerUserId ?? null,
      })),
      membershipLevel: user.loyalty?.membershipLevel ?? null,
      pointsBalance: user.loyalty?.pointsBalance ?? 0,
    };
  }

  private toUserAuditState(user: UserDocument): Record<string, unknown> {
    return {
      id: user._id.toString(),
      roles: user.roles,
      defaultRole: user.defaultRole,
      accountStatus: user.accountStatus,
      security: {
        lockedUntil: user.security?.lockedUntil ?? null,
        lockedAt: user.security?.lockedAt ?? null,
        lockedBy: user.security?.lockedBy?.toString?.() ?? null,
        lockedReason: user.security?.lockedReason ?? null,
      },
    };
  }

  private hasValidImageSignature(file: Express.Multer.File): boolean {
    const header = file.buffer?.subarray(0, 12);
    if (!header?.length) return false;
    if (file.mimetype === 'image/jpeg')
      return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    if (file.mimetype === 'image/png')
      return (
        header[0] === 0x89 &&
        header[1] === 0x50 &&
        header[2] === 0x4e &&
        header[3] === 0x47
      );
    return (
      file.mimetype === 'image/webp' &&
      header.toString('ascii', 0, 4) === 'RIFF' &&
      header.toString('ascii', 8, 12) === 'WEBP'
    );
  }
}
