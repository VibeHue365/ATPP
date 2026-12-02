import {
  BadRequestException,
  Injectable,
  Inject,
  forwardRef,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  Notification,
  NotificationDocument,
  NotificationType,
} from './schemas/notification.schema';
import { User, UserDocument, UserStatus } from '../users/schemas/user.schema';
import { MailService } from '../auth/services/mail.service';
import { ChatGateway } from '../chat/chat.gateway';
import {
  AdminNotificationAudience,
  AdminNotificationSegment,
  AdminSendNotificationDto,
} from './dto/admin-send-notification.dto';
import {
  Provider,
  ProviderCapability,
  ProviderDocument,
} from '../providers/schemas/provider.schema';
import {
  NotificationCampaign,
  NotificationCampaignDocument,
} from './schemas/notification-campaign.schema';

@Injectable()
export class NotificationsService {
  private legacyCampaignsBackfilled = false;
  private legacyBackfillPromise: Promise<void> | null = null;

  constructor(
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    @InjectModel(NotificationCampaign.name)
    private readonly campaignModel: Model<NotificationCampaignDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
    private readonly mailService: MailService,
    @Inject(forwardRef(() => ChatGateway))
    private readonly chatGateway: ChatGateway,
  ) {}

  async findAll(userId: string): Promise<Notification[]> {
    return this.notificationModel
      .find({ userId: new Types.ObjectId(userId) })
      .sort({ createdAt: -1 })
      .exec();
  }

  async findAdminRecipients(keyword = '', limit = 20) {
    const normalizedKeyword = keyword.trim();
    const escapedKeyword = normalizedKeyword.replace(
      /[.*+?^${}()|[\]\\]/g,
      '\\$&',
    );
    const matcher = new RegExp(escapedKeyword, 'i');
    const query: Record<string, unknown> = {
      accountStatus: UserStatus.Active,
      deletedAt: null,
      roles: { $in: ['CUSTOMER', 'PROVIDER'], $nin: ['ADMIN'] },
    };

    if (normalizedKeyword) {
      query.$or = [
        { 'profile.fullName': matcher },
        { 'auth.email': matcher },
        { 'auth.phone': matcher },
        { userCode: matcher },
      ];
    }

    const users = await this.userModel
      .find(query)
      .select('_id profile.fullName auth.email auth.phone roles userCode')
      .sort({ 'profile.fullName': 1 })
      .limit(Math.min(Math.max(limit, 1), 50))
      .lean()
      .exec();

    const providerUserIds = users
      .filter((user) => user.roles?.includes('PROVIDER'))
      .map((user) => user._id);
    const providers = providerUserIds.length
      ? await this.providerModel
          .find({ userId: { $in: providerUserIds } })
          .select('userId capabilities')
          .lean()
          .exec()
      : [];
    const providerTypes = new Map(
      providers.map((provider) => [
        provider.userId.toString(),
        this.getProviderSegment(provider.capabilities ?? []),
      ]),
    );

    return users.map((user) => ({
      id: user._id.toString(),
      userCode: user.userCode ?? null,
      fullName: user.profile?.fullName ?? 'Người dùng',
      email: user.auth?.email ?? '',
      phone: user.auth?.phone ?? null,
      roles: user.roles ?? [],
      providerSegment: providerTypes.get(user._id.toString()) ?? null,
    }));
  }

  async sendAdminNotification(
    actorId: string,
    dto: AdminSendNotificationDto,
  ): Promise<{ id: string; sentCount: number }> {
    const recipientFilter: Record<string, unknown> = {
      accountStatus: UserStatus.Active,
      deletedAt: null,
    };

    if (dto.audience === AdminNotificationAudience.All) {
      recipientFilter.roles = {
        $in: ['CUSTOMER', 'PROVIDER'],
        $nin: ['ADMIN'],
      };
    } else if (dto.audience === AdminNotificationAudience.Segments) {
      const segments = new Set(dto.segments ?? []);
      const audienceFilters: Record<string, unknown>[] = [];

      if (segments.has(AdminNotificationSegment.Customer)) {
        audienceFilters.push({
          roles: { $in: ['CUSTOMER'], $nin: ['PROVIDER', 'ADMIN'] },
        });
      }

      const providerCapabilityFilters: Record<string, unknown>[] = [];
      if (segments.has(AdminNotificationSegment.ProviderPhotography)) {
        providerCapabilityFilters.push({
          capabilities: {
            $all: [ProviderCapability.Photography],
            $nin: [ProviderCapability.AoDaiRental],
          },
        });
      }
      if (segments.has(AdminNotificationSegment.ProviderAoDai)) {
        providerCapabilityFilters.push({
          capabilities: {
            $all: [ProviderCapability.AoDaiRental],
            $nin: [ProviderCapability.Photography],
          },
        });
      }
      if (segments.has(AdminNotificationSegment.ProviderBoth)) {
        providerCapabilityFilters.push({
          capabilities: {
            $all: [
              ProviderCapability.Photography,
              ProviderCapability.AoDaiRental,
            ],
          },
        });
      }

      if (providerCapabilityFilters.length > 0) {
        const providers = await this.providerModel
          .find({ $or: providerCapabilityFilters })
          .select('userId')
          .lean()
          .exec();
        audienceFilters.push({
          _id: { $in: providers.map((provider) => provider.userId) },
          roles: { $in: ['PROVIDER'], $nin: ['ADMIN'] },
        });
      }

      if (audienceFilters.length === 0) {
        throw new BadRequestException(
          'Vui lòng chọn ít nhất một nhóm người nhận',
        );
      }

      recipientFilter.$or = audienceFilters;
    } else {
      recipientFilter._id = {
        $in: [...new Set(dto.userIds ?? [])].map(
          (id) => new Types.ObjectId(id),
        ),
      };
      recipientFilter.roles = {
        $in: ['CUSTOMER', 'PROVIDER'],
        $nin: ['ADMIN'],
      };
    }

    const recipients = await this.userModel
      .find(recipientFilter)
      .select('_id notificationPreferences.appPush pushTokens')
      .lean()
      .exec();

    if (recipients.length === 0) {
      throw new BadRequestException('Không tìm thấy người nhận phù hợp');
    }

    const now = new Date();
    const campaignObjectId = new Types.ObjectId();
    const campaignId = campaignObjectId.toString();
    const metadata = {
      channel: 'ADMIN_BROADCAST',
      campaignId,
      createdBy: actorId,
      audience: dto.audience,
      segments: dto.segments ?? [],
    };
    const notifications = recipients.map((recipient) => ({
      userId: recipient._id,
      title: dto.title,
      content: dto.content,
      type: NotificationType.System,
      isRead: false,
      readAt: null,
      metadata,
      createdAt: now,
      updatedAt: now,
    }));

    const saved = await this.notificationModel.insertMany(notifications);

    try {
      await this.campaignModel.create({
        _id: campaignObjectId,
        title: dto.title,
        content: dto.content,
        audience: dto.audience,
        segments: dto.segments ?? [],
        userIds: (dto.userIds ?? []).map((id) => new Types.ObjectId(id)),
        createdBy: new Types.ObjectId(actorId),
        recipientCount: saved.length,
        sentAt: now,
      });
    } catch (error) {
      await this.notificationModel
        .deleteMany({ 'metadata.campaignId': campaignId })
        .exec()
        .catch(() => undefined);
      throw error;
    }

    const recipientsById = new Map(
      recipients.map((recipient) => [recipient._id.toString(), recipient]),
    );

    try {
      if (this.chatGateway?.server) {
        saved.forEach((notification) => {
          const recipient = recipientsById.get(notification.userId.toString());
          if (recipient?.notificationPreferences?.appPush !== false) {
            this.chatGateway.server
              .to(`user:${notification.userId.toString()}`)
              .emit('new_notification', notification);
          }
        });
      }
    } catch (wsError) {
      console.warn('Realtime admin notification delivery failed:', wsError);
    }

    try {
      const pushRecipients = recipients.filter(
        (recipient) =>
          recipient.notificationPreferences?.appPush !== false &&
          (recipient.pushTokens?.length ?? 0) > 0,
      );
      for (let offset = 0; offset < pushRecipients.length; offset += 20) {
        const batch = pushRecipients.slice(offset, offset + 20);
        const results = await Promise.allSettled(
          batch.map((recipient) =>
            this.sendExpoPush(recipient, dto.title, dto.content, metadata),
          ),
        );
        results.forEach((result) => {
          if (result.status === 'rejected') {
            console.warn(
              'Push admin notification delivery failed:',
              result.reason,
            );
          }
        });
      }
    } catch (pushError) {
      console.warn('Push admin notification delivery failed:', pushError);
    }

    return { id: campaignId, sentCount: saved.length };
  }

  async findAdminCampaigns() {
    await this.backfillLegacyCampaigns();
    const campaigns = await this.campaignModel
      .find()
      .sort({ sentAt: -1 })
      .limit(100)
      .lean()
      .exec();
    const specificUserIds = [
      ...new Set(
        campaigns.flatMap((campaign) =>
          (campaign.userIds ?? []).map((id) => id.toString()),
        ),
      ),
    ];
    const users = specificUserIds.length
      ? await this.userModel
          .find({
            _id: {
              $in: specificUserIds.map((id) => new Types.ObjectId(id)),
            },
          })
          .select('_id profile.fullName auth.email roles')
          .lean()
          .exec()
      : [];
    const usersById = new Map(
      users.map((user) => [
        user._id.toString(),
        {
          id: user._id.toString(),
          fullName: user.profile?.fullName ?? 'Người dùng',
          email: user.auth?.email ?? '',
          roles: user.roles ?? [],
        },
      ]),
    );

    return campaigns.map((campaign) => ({
      id: campaign._id.toString(),
      title: campaign.title,
      content: campaign.content,
      audience: campaign.audience,
      segments: campaign.segments ?? [],
      userIds: (campaign.userIds ?? []).map((id) => id.toString()),
      recipients: (campaign.userIds ?? [])
        .map((id) => usersById.get(id.toString()))
        .filter(Boolean),
      recipientCount: campaign.recipientCount,
      sentAt: campaign.sentAt,
      createdAt: campaign.createdAt,
      updatedAt: campaign.updatedAt,
    }));
  }

  async updateAdminCampaign(
    campaignId: string,
    actorId: string,
    dto: AdminSendNotificationDto,
  ): Promise<{ id: string; sentCount: number }> {
    const campaignObjectId = this.toCampaignObjectId(campaignId);
    const existing = await this.campaignModel
      .findById(campaignObjectId)
      .lean()
      .exec();
    if (!existing) {
      throw new NotFoundException('Không tìm thấy thông báo đã gửi');
    }

    const resent = await this.sendAdminNotification(actorId, dto);
    await Promise.all([
      this.notificationModel
        .deleteMany({ 'metadata.campaignId': campaignId })
        .exec(),
      this.campaignModel.deleteOne({ _id: campaignObjectId }).exec(),
    ]);
    return resent;
  }

  async deleteAdminCampaign(campaignId: string): Promise<{ deleted: true }> {
    const campaignObjectId = this.toCampaignObjectId(campaignId);
    const existing = await this.campaignModel
      .findById(campaignObjectId)
      .lean()
      .exec();
    if (!existing) {
      throw new NotFoundException('Không tìm thấy thông báo đã gửi');
    }
    await Promise.all([
      this.notificationModel
        .deleteMany({ 'metadata.campaignId': campaignId })
        .exec(),
      this.campaignModel.deleteOne({ _id: campaignObjectId }).exec(),
    ]);
    return { deleted: true };
  }

  private toCampaignObjectId(id: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException('Không tìm thấy thông báo đã gửi');
    }
    return new Types.ObjectId(id);
  }

  private async backfillLegacyCampaigns(): Promise<void> {
    if (this.legacyCampaignsBackfilled) return;
    if (this.legacyBackfillPromise) return this.legacyBackfillPromise;

    this.legacyBackfillPromise = (async () => {
      try {
        await this.runBackfillLegacyCampaigns();
        this.legacyCampaignsBackfilled = true;
      } finally {
        this.legacyBackfillPromise = null;
      }
    })();

    return this.legacyBackfillPromise;
  }

  private async runBackfillLegacyCampaigns(): Promise<void> {
    const legacy = await this.notificationModel
      .aggregate<{
        _id: string;
        title: string;
        content: string;
        audience: AdminNotificationAudience | 'ROLES';
        segments: AdminNotificationSegment[];
        roles: string[];
        createdBy: string;
        recipientCount: number;
        recipientIds: Types.ObjectId[];
        sentAt: Date;
      }>([
        {
          $match: {
            'metadata.channel': 'ADMIN_BROADCAST',
            'metadata.campaignId': { $type: 'string' },
          },
        },
        {
          $group: {
            _id: '$metadata.campaignId',
            title: { $first: '$title' },
            content: { $first: '$content' },
            audience: { $first: '$metadata.audience' },
            segments: { $first: '$metadata.segments' },
            roles: { $first: '$metadata.roles' },
            createdBy: { $first: '$metadata.createdBy' },
            recipientCount: { $sum: 1 },
            recipientIds: { $addToSet: '$userId' },
            sentAt: { $max: '$createdAt' },
          },
        },
      ])
      .exec();
    const valid = legacy.filter(
      (item) =>
        Types.ObjectId.isValid(item._id) &&
        Types.ObjectId.isValid(item.createdBy) &&
        [...Object.values(AdminNotificationAudience), 'ROLES'].includes(
          item.audience,
        ),
    );
    if (valid.length === 0) return;

    const existing = await this.campaignModel
      .find({
        _id: { $in: valid.map((item) => new Types.ObjectId(item._id)) },
      })
      .select('_id')
      .lean()
      .exec();
    const existingIds = new Set(existing.map((item) => item._id.toString()));
    const missing = valid.filter((item) => !existingIds.has(item._id));
    if (missing.length === 0) return;

    try {
      await this.campaignModel.insertMany(
        missing.map((item) => ({
          _id: new Types.ObjectId(item._id),
          title: item.title,
          content: item.content,
          audience:
            item.audience === 'ROLES'
              ? AdminNotificationAudience.Segments
              : item.audience,
          segments:
            item.audience === 'ROLES'
              ? [
                  ...(item.roles?.includes('CUSTOMER')
                    ? [AdminNotificationSegment.Customer]
                    : []),
                  ...(item.roles?.includes('PROVIDER')
                    ? [
                        AdminNotificationSegment.ProviderPhotography,
                        AdminNotificationSegment.ProviderAoDai,
                        AdminNotificationSegment.ProviderBoth,
                      ]
                    : []),
                ]
              : (item.segments ?? []),
          userIds:
            item.audience === AdminNotificationAudience.Users
              ? item.recipientIds
              : [],
          createdBy: new Types.ObjectId(item.createdBy),
          recipientCount: item.recipientCount,
          sentAt: item.sentAt,
          createdAt: item.sentAt,
          updatedAt: item.sentAt,
        })),
        { ordered: false },
      );
    } catch (error: unknown) {
      const mongoError = error as {
        code?: number;
        writeErrors?: Array<{ code?: number }>;
      };
      const isDuplicateOnly =
        mongoError?.code === 11000 ||
        (Array.isArray(mongoError?.writeErrors) &&
          mongoError.writeErrors.every((item) => item.code === 11000));
      if (!isDuplicateOnly) {
        throw error;
      }
    }
  }

  private getProviderSegment(
    capabilities: ProviderCapability[],
  ): AdminNotificationSegment | null {
    const hasPhotography = capabilities.includes(
      ProviderCapability.Photography,
    );
    const hasAoDai = capabilities.includes(ProviderCapability.AoDaiRental);
    if (hasPhotography && hasAoDai)
      return AdminNotificationSegment.ProviderBoth;
    if (hasPhotography) return AdminNotificationSegment.ProviderPhotography;
    if (hasAoDai) return AdminNotificationSegment.ProviderAoDai;
    return null;
  }

  async markAsRead(
    notificationId: string,
    userId: string,
  ): Promise<Notification | null> {
    return this.notificationModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(notificationId),
          userId: new Types.ObjectId(userId),
        },
        {
          $set: {
            isRead: true,
            readAt: new Date(),
          },
        },
        { new: true },
      )
      .exec();
  }

  async getDerivedReadState(userId: string): Promise<{ ids: string[] }> {
    const user = await this.userModel
      .findById(new Types.ObjectId(userId))
      .select('derivedNotificationReadIds')
      .lean()
      .exec();
    return { ids: user?.derivedNotificationReadIds ?? [] };
  }

  async markDerivedAsRead(
    userId: string,
    ids: string[],
  ): Promise<{ ids: string[] }> {
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length > 0) {
      await this.userModel
        .updateOne(
          { _id: new Types.ObjectId(userId) },
          { $addToSet: { derivedNotificationReadIds: { $each: uniqueIds } } },
        )
        .exec();
    }
    return { ids: uniqueIds };
  }

  async markAllAsRead(
    userId: string,
    derivedIds: string[] = [],
  ): Promise<{ modifiedCount: number }> {
    const result = await this.notificationModel
      .updateMany(
        {
          userId: new Types.ObjectId(userId),
          isRead: false,
        },
        {
          $set: {
            isRead: true,
            readAt: new Date(),
          },
        },
      )
      .exec();
    await this.markDerivedAsRead(userId, derivedIds);
    return { modifiedCount: result.modifiedCount };
  }

  async registerPushToken(
    userId: string,
    token: string,
    platform: 'android' | 'ios',
  ): Promise<void> {
    // A physical device can only belong to the currently authenticated account.
    await this.userModel
      .updateMany({}, { $pull: { pushTokens: { token } } })
      .exec();
    await this.userModel
      .updateOne(
        { _id: new Types.ObjectId(userId) },
        { $push: { pushTokens: { token, platform, updatedAt: new Date() } } },
      )
      .exec();
  }

  async unregisterPushToken(userId: string, token: string): Promise<void> {
    await this.userModel
      .updateOne(
        { _id: new Types.ObjectId(userId) },
        { $pull: { pushTokens: { token } } },
      )
      .exec();
  }

  private async sendExpoPush(
    recipient: Pick<User, 'pushTokens'> & { _id: Types.ObjectId },
    title: string,
    content: string,
    metadata: Record<string, any>,
  ): Promise<void> {
    const tokens = [
      ...new Set((recipient.pushTokens ?? []).map((item) => item.token)),
    ];
    if (tokens.length === 0) return;

    for (let offset = 0; offset < tokens.length; offset += 100) {
      const batch = tokens.slice(offset, offset + 100);
      const response = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(
          batch.map((to) => ({
            to,
            title,
            body: content,
            data: metadata,
            sound: 'default',
            priority: 'high',
            channelId: 'booking-updates',
          })),
        ),
      });
      if (!response.ok)
        throw new Error(`Expo Push responded with HTTP ${response.status}`);
      const payload = (await response.json()) as {
        data?: Array<{ status?: string; details?: { error?: string } }>;
      };
      const invalid = batch.filter(
        (_, index) =>
          payload.data?.[index]?.details?.error === 'DeviceNotRegistered',
      );
      if (invalid.length > 0) {
        await this.userModel
          .updateOne(
            { _id: recipient._id },
            { $pull: { pushTokens: { token: { $in: invalid } } } },
          )
          .exec();
      }
    }
  }

  async createNotification(
    userId: string,
    title: string,
    content: string,
    type: NotificationType,
    metadata: Record<string, any> = {},
  ): Promise<Notification> {
    const newNotification = new this.notificationModel({
      userId: new Types.ObjectId(userId),
      title,
      content,
      type,
      isRead: false,
      metadata,
    });
    const savedNotification = await newNotification.save();

    let recipient: UserDocument | null = null;
    try {
      recipient = await this.userModel.findById(new Types.ObjectId(userId));
    } catch (userError) {
      console.warn('Unable to load notification recipient:', userError);
    }

    // 1. Send Email Notification. Marketing opt-out never suppresses
    // transactional or critical account emails.
    try {
      const isMarketing = metadata.channel === 'MARKETING';
      const marketingEmailEnabled =
        recipient?.notificationPreferences?.marketingEmail !== false;
      if (recipient?.auth?.email && (!isMarketing || marketingEmailEnabled)) {
        const emailHtml = `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e8e2d5; border-radius: 8px;">
            <h2 style="color: #4a0e17; border-bottom: 2px solid #4a0e17; padding-bottom: 10px;">Thông báo từ TàGo</h2>
            <h3 style="color: #2a2a2a; margin-top: 20px;">${title}</h3>
            <p style="color: #4a4a4a; line-height: 1.6; font-size: 14px;">${content}</p>
            <hr style="border: 0; border-top: 1px solid #e8e2d5; margin: 20px 0;">
            <p style="color: #7a7a7a; font-size: 11px;">Đây là thông báo tự động từ hệ thống TàGo. Vui lòng không trả lời email này.</p>
          </div>
        `;
        await this.mailService.sendMail(
          recipient.auth.email,
          `[TàGo] Thông báo: ${title}`,
          emailHtml,
        );
      }
    } catch (mailError) {
      console.warn('Email notification delivery failed:', mailError);
    }

    // 2. Emit Realtime WebSocket Event
    try {
      const appPushEnabled =
        recipient?.notificationPreferences?.appPush !== false;
      if (appPushEnabled && this.chatGateway && this.chatGateway.server) {
        const userSockets =
          this.chatGateway.getActiveConnections().get(userId) || [];
        userSockets.forEach((socketId) => {
          this.chatGateway.server
            .to(socketId)
            .emit('new_notification', savedNotification);
        });
      }
    } catch (wsError) {
      console.warn('Realtime notification delivery failed:', wsError);
    }

    // 3. Deliver an OS-level push when the app is backgrounded or closed.
    try {
      const appPushEnabled =
        recipient?.notificationPreferences?.appPush !== false;
      if (recipient && appPushEnabled) {
        await this.sendExpoPush(recipient, title, content, metadata);
      }
    } catch (pushError) {
      console.warn('Push notification delivery failed:', pushError);
    }

    return savedNotification;
  }

  /** Persist and deliver a business notification at most once per user/key. */
  async createNotificationOnce(
    userId: string,
    dedupeKey: string,
    title: string,
    content: string,
    type: NotificationType,
    metadata: Record<string, any> = {},
  ): Promise<Notification> {
    const ownerId = new Types.ObjectId(userId);
    const lookup = {
      userId: ownerId,
      'metadata.dedupeKey': dedupeKey,
    };
    const existing = await this.notificationModel.findOne(lookup).exec();
    if (existing) return existing;

    try {
      return await this.createNotification(userId, title, content, type, {
        ...metadata,
        dedupeKey,
      });
    } catch (error: unknown) {
      if ((error as { code?: number })?.code !== 11000) throw error;
      const winner = await this.notificationModel.findOne(lookup).exec();
      if (!winner) throw error;
      return winner;
    }
  }

  /**
   * Emit a real-time `booking_updated` event to both the customer and all provider sockets.
   * This is used by updateBookingStatus so that the Provider Dashboard and customer Profile
   * page immediately reflect status/photo changes without requiring a manual page refresh.
   */
  emitBookingUpdate(
    payload: {
      bookingId: string;
      bookingCode?: string;
      status: string;
      deliveredPhotos?: string[];
      handoverPhotos?: string[];
      deliveryDriveUrl?: string | null;
    },
    recipientUserIds: string[],
  ): void {
    try {
      if (!this.chatGateway?.server) return;

      const uniqueUserIds = [...new Set(recipientUserIds.filter(Boolean))];

      // Emit strictly to the involved customer and provider user rooms (avoid double emit to socketId)
      for (const userId of uniqueUserIds) {
        this.chatGateway.server
          .to(`user:${userId}`)
          .emit('booking_updated', payload);
      }

      // Also emit strictly to connected Admins
      this.chatGateway.server.to('role:admin').emit('booking_updated', payload);
    } catch (e) {
      console.warn('emitBookingUpdate failed:', e);
    }
  }
}
