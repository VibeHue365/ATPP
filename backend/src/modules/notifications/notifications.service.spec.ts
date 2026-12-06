/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Types } from 'mongoose';
import { NotificationType } from './schemas/notification.schema';
import { NotificationsService } from './notifications.service';
import {
  AdminNotificationAudience,
  AdminNotificationSegment,
} from './dto/admin-send-notification.dto';
import {
  DerivedNotificationReadStateDto,
  MarkAllNotificationsReadDto,
} from './dto/notification-read-state.dto';

describe('NotificationsService', () => {
  const userId = new Types.ObjectId();
  const notificationId = new Types.ObjectId();

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function executable<T>(result: T) {
    return {
      sort: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(result),
    };
  }

  function selectable<T>(result: T) {
    return {
      select: jest.fn().mockReturnThis(),
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(result),
    };
  }

  function create(
    options: { email?: string; sockets?: string[]; pushToken?: string } = {},
  ) {
    const saved = { _id: notificationId, title: 'Booking confirmed' };
    const notificationModel = Object.assign(
      jest.fn().mockImplementation(() => ({
        save: jest.fn().mockResolvedValue(saved),
      })),
      {
        find: jest.fn(),
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
        updateMany: jest.fn(),
        deleteMany: jest.fn().mockReturnValue(executable({ deletedCount: 1 })),
        insertMany: jest.fn(),
        aggregate: jest.fn().mockReturnValue(executable([])),
      },
    );
    const providerModel = { find: jest.fn() };
    const campaignModel = {
      create: jest.fn().mockResolvedValue({ _id: new Types.ObjectId() }),
      find: jest.fn().mockReturnValue(selectable([])),
      findById: jest.fn(),
      insertMany: jest.fn().mockResolvedValue([]),
      deleteOne: jest.fn().mockReturnValue(executable({ deletedCount: 1 })),
    };
    const userModel = {
      find: jest.fn().mockReturnValue(selectable([])),
      findById: jest.fn().mockResolvedValue(
        options.email || options.pushToken
          ? {
              _id: userId,
              auth: { email: options.email },
              pushTokens: options.pushToken
                ? [{ token: options.pushToken, platform: 'android' }]
                : [],
            }
          : null,
      ),
      updateMany: jest.fn().mockReturnValue(executable({ modifiedCount: 1 })),
      updateOne: jest.fn().mockReturnValue(executable({ modifiedCount: 1 })),
    };
    const mailService = { sendMail: jest.fn().mockResolvedValue(undefined) };
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const chatGateway = {
      server: { to },
      getActiveConnections: jest
        .fn()
        .mockReturnValue(new Map([[userId.toString(), options.sockets ?? []]])),
    };
    return {
      service: new NotificationsService(
        notificationModel as never,
        campaignModel as never,
        userModel as never,
        providerModel as never,
        mailService as never,
        chatGateway as never,
      ),
      notificationModel,
      campaignModel,
      userModel,
      providerModel,
      mailService,
      chatGateway,
      emit,
      to,
      saved,
    };
  }

  it('queries notifications newest first', async () => {
    const { service, notificationModel } = create();
    notificationModel.find.mockReturnValue(
      executable([{ _id: notificationId }]),
    );
    await expect(service.findAll(userId.toString())).resolves.toHaveLength(1);
    expect(notificationModel.find).toHaveBeenCalledWith({ userId });
  });

  it('marks one notification as read only for its owner', async () => {
    const { service, notificationModel } = create();
    notificationModel.findOneAndUpdate.mockReturnValue(
      executable({ _id: notificationId }),
    );
    await service.markAsRead(notificationId.toString(), userId.toString());
    expect(notificationModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: notificationId, userId },
      { $set: { isRead: true, readAt: expect.any(Date) } },
      { new: true },
    );
  });

  it('loads persisted read receipts for derived admin notifications', async () => {
    const { service, userModel } = create();
    userModel.findById.mockReturnValueOnce(
      selectable({
        derivedNotificationReadIds: ['verif-profile-1', 'dispute-case-1'],
      }),
    );

    await expect(
      service.getDerivedReadState(userId.toString()),
    ).resolves.toEqual({
      ids: ['verif-profile-1', 'dispute-case-1'],
    });
  });

  it('persists a derived admin notification read receipt once', async () => {
    const { service, userModel } = create();

    await expect(
      service.markDerivedAsRead(userId.toString(), [
        'review-report-1',
        'review-report-1',
      ]),
    ).resolves.toEqual({ ids: ['review-report-1'] });
    expect(userModel.updateOne).toHaveBeenCalledWith(
      { _id: userId },
      {
        $addToSet: {
          derivedNotificationReadIds: { $each: ['review-report-1'] },
        },
      },
    );
  });

  it('validates derived admin notification IDs including overdue rentals', async () => {
    const validReadState = plainToInstance(DerivedNotificationReadStateDto, {
      ids: [
        'verif-abc_1',
        'dispute-abc-2',
        'review-abc3',
        'overdue-67890abcdef',
      ],
    });
    expect(await validate(validReadState)).toHaveLength(0);

    const validMarkAll = plainToInstance(MarkAllNotificationsReadDto, {
      derivedIds: ['overdue-67890abcdef'],
    });
    expect(await validate(validMarkAll)).toHaveLength(0);

    const invalidReadState = plainToInstance(DerivedNotificationReadStateDto, {
      ids: ['unknown-123'],
    });
    expect(await validate(invalidReadState)).not.toHaveLength(0);
  });

  it('returns the number of notifications marked as read', async () => {
    const { service, notificationModel } = create();
    notificationModel.updateMany.mockReturnValue(
      executable({ modifiedCount: 3 }),
    );
    await expect(service.markAllAsRead(userId.toString())).resolves.toEqual({
      modifiedCount: 3,
    });
  });

  it('moves a device token to the currently authenticated user', async () => {
    const { service, userModel } = create();
    await service.registerPushToken(
      userId.toString(),
      'ExpoPushToken[token-1]',
      'android',
    );
    expect(userModel.updateMany).toHaveBeenCalledWith(
      {},
      { $pull: { pushTokens: { token: 'ExpoPushToken[token-1]' } } },
    );
    expect(userModel.updateOne).toHaveBeenCalledWith(
      { _id: userId },
      {
        $push: {
          pushTokens: expect.objectContaining({
            token: 'ExpoPushToken[token-1]',
            platform: 'android',
          }),
        },
      },
    );
  });

  it('sends an Expo push notification with navigation metadata', async () => {
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        new Response(
          JSON.stringify({ data: [{ status: 'ok', id: 'ticket-1' }] }),
          { status: 200 },
        ),
      );
    const { service, saved } = create({ pushToken: 'ExpoPushToken[token-1]' });
    await expect(
      service.createNotification(
        userId.toString(),
        'Booking confirmed',
        'Your booking is ready.',
        NotificationType.Booking,
        { bookingId: 'booking-1' },
      ),
    ).resolves.toBe(saved);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://exp.host/--/api/v2/push/send',
      expect.objectContaining({ body: expect.stringContaining('booking-1') }),
    );
    fetchMock.mockRestore();
  });

  it('persists, emails and emits a new notification to every active socket', async () => {
    const { service, mailService, to, emit, saved } = create({
      email: 'customer@example.com',
      sockets: ['socket-a', 'socket-b'],
    });
    await expect(
      service.createNotification(
        userId.toString(),
        'Booking confirmed',
        'Your booking is ready.',
        NotificationType.Booking,
        { bookingId: 'booking-1' },
      ),
    ).resolves.toBe(saved);
    expect(mailService.sendMail).toHaveBeenCalledWith(
      'customer@example.com',
      expect.stringContaining('Booking confirmed'),
      expect.stringContaining('Your booking is ready.'),
    );
    expect(to).toHaveBeenCalledTimes(2);
    expect(emit).toHaveBeenCalledWith('new_notification', saved);
  });

  it('does not create a duplicate business notification for the same key', async () => {
    const { service, notificationModel } = create();
    const existing = {
      _id: notificationId,
      metadata: { dedupeKey: 'price:1:5' },
    };
    notificationModel.findOne.mockReturnValue(executable(existing));

    await expect(
      service.createNotificationOnce(
        userId.toString(),
        'price:1:5',
        'Review price',
        'Product reached five rentals.',
        NotificationType.System,
      ),
    ).resolves.toBe(existing);
    expect(notificationModel).not.toHaveBeenCalled();
  });

  it('sends an admin notification to every matching both-capability provider', async () => {
    const {
      service,
      notificationModel,
      campaignModel,
      userModel,
      providerModel,
      to,
      emit,
    } = create();
    const recipients = [
      {
        _id: new Types.ObjectId(),
        notificationPreferences: { appPush: true },
      },
      {
        _id: new Types.ObjectId(),
        notificationPreferences: { appPush: false },
      },
    ];
    providerModel.find.mockReturnValue(
      selectable(recipients.map((recipient) => ({ userId: recipient._id }))),
    );
    userModel.find.mockReturnValue(selectable(recipients));
    const saved = recipients.map((recipient, index) => ({
      _id: new Types.ObjectId(),
      userId: recipient._id,
      title: `Notice ${index}`,
    }));
    notificationModel.insertMany.mockResolvedValue(saved);

    await expect(
      service.sendAdminNotification(userId.toString(), {
        title: 'System maintenance',
        content: 'The service will be unavailable for ten minutes.',
        audience: AdminNotificationAudience.Segments,
        segments: [AdminNotificationSegment.ProviderBoth],
      }),
    ).resolves.toEqual({ id: expect.any(String), sentCount: 2 });

    expect(userModel.find).toHaveBeenCalledWith(
      expect.objectContaining({
        accountStatus: 'ACTIVE',
        $or: [
          expect.objectContaining({
            roles: { $in: ['PROVIDER'], $nin: ['ADMIN'] },
          }),
        ],
      }),
    );
    expect(providerModel.find).toHaveBeenCalledWith({
      $or: [
        {
          capabilities: {
            $all: ['PHOTOGRAPHY', 'AODAI_RENTAL'],
          },
        },
      ],
    });
    expect(notificationModel.insertMany).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          title: 'System maintenance',
          type: NotificationType.System,
          isRead: false,
        }),
      ]),
    );
    expect(campaignModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: expect.any(Types.ObjectId),
        title: 'System maintenance',
        audience: AdminNotificationAudience.Segments,
        segments: [AdminNotificationSegment.ProviderBoth],
        recipientCount: 2,
      }),
    );
    expect(to).toHaveBeenCalledWith(`user:${recipients[0]._id.toString()}`);
    expect(to).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith('new_notification', saved[0]);
  });

  it('sends Expo push to eligible admin broadcast recipients and tolerates delivery failures', async () => {
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ data: [{ status: 'ok', id: 'ticket-1' }] }),
          { status: 200 },
        ),
      )
      .mockRejectedValueOnce(new Error('Expo push unreachable'));
    const warn = jest.spyOn(console, 'warn').mockImplementation();

    const { service, notificationModel, userModel, chatGateway } = create();
    const recipients = [
      {
        _id: new Types.ObjectId(),
        notificationPreferences: { appPush: true },
        pushTokens: [{ token: 'ExpoPushToken[user-1]', platform: 'android' }],
      },
      {
        _id: new Types.ObjectId(),
        notificationPreferences: { appPush: false },
        pushTokens: [{ token: 'ExpoPushToken[user-2]', platform: 'ios' }],
      },
      {
        _id: new Types.ObjectId(),
        notificationPreferences: { appPush: true },
        pushTokens: [{ token: 'ExpoPushToken[user-3]', platform: 'android' }],
      },
    ];
    userModel.find.mockReturnValue(selectable(recipients));
    notificationModel.insertMany.mockResolvedValue(
      recipients.map((recipient) => ({
        _id: new Types.ObjectId(),
        userId: recipient._id,
        title: 'Promo',
      })),
    );
    chatGateway.server.to.mockImplementation(() => {
      throw new Error('socket down');
    });

    await expect(
      service.sendAdminNotification(userId.toString(), {
        title: 'Promo',
        content: 'Big weekend event.',
        audience: AdminNotificationAudience.All,
      }),
    ).resolves.toEqual({ id: expect.any(String), sentCount: 3 });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://exp.host/--/api/v2/push/send',
      expect.objectContaining({
        body: expect.stringContaining('ExpoPushToken[user-1]'),
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://exp.host/--/api/v2/push/send',
      expect.objectContaining({
        body: expect.stringContaining('ExpoPushToken[user-3]'),
      }),
    );
    expect(warn).toHaveBeenCalled();
  });

  it('rejects segment broadcasts when no segment is selected', async () => {
    const { service, notificationModel } = create();

    await expect(
      service.sendAdminNotification(userId.toString(), {
        title: 'Notice',
        content: 'Content',
        audience: AdminNotificationAudience.Segments,
        segments: [],
      }),
    ).rejects.toThrow(BadRequestException);
    expect(notificationModel.insertMany).not.toHaveBeenCalled();
  });

  it('cleans up inserted notifications when campaign creation fails', async () => {
    const { service, notificationModel, campaignModel, userModel } = create();
    const recipient = {
      _id: new Types.ObjectId(),
      notificationPreferences: { appPush: true },
    };
    userModel.find.mockReturnValue(selectable([recipient]));
    notificationModel.insertMany.mockResolvedValue([
      { _id: new Types.ObjectId(), userId: recipient._id },
    ]);
    campaignModel.create.mockRejectedValue(new Error('DB write error'));

    await expect(
      service.sendAdminNotification(userId.toString(), {
        title: 'Notice',
        content: 'Content',
        audience: AdminNotificationAudience.All,
      }),
    ).rejects.toThrow('DB write error');

    expect(notificationModel.deleteMany).toHaveBeenCalledWith({
      'metadata.campaignId': expect.any(String),
    });
  });

  it('runs legacy campaign backfill once across repeated calls and ignores E11000 duplicates', async () => {
    const { service, notificationModel, campaignModel } = create();
    const legacyId = new Types.ObjectId().toString();
    notificationModel.aggregate.mockReturnValue(
      executable([
        {
          _id: legacyId,
          title: 'Legacy Notice',
          content: 'Legacy body',
          audience: AdminNotificationAudience.All,
          segments: [],
          roles: [],
          createdBy: userId.toString(),
          recipientCount: 4,
          recipientIds: [new Types.ObjectId()],
          sentAt: new Date('2026-11-20T00:00:00.000Z'),
        },
      ]),
    );
    campaignModel.insertMany.mockRejectedValueOnce({ code: 11000 });

    await expect(service.findAdminCampaigns()).resolves.toEqual([]);
    await expect(service.findAdminCampaigns()).resolves.toEqual([]);

    expect(notificationModel.aggregate).toHaveBeenCalledTimes(1);
    expect(campaignModel.insertMany).toHaveBeenCalledTimes(1);
  });

  it('updates and deletes an existing admin campaign and throws NotFoundException when missing', async () => {
    const { service, notificationModel, campaignModel, userModel } = create();
    const existingId = new Types.ObjectId();
    const recipient = {
      _id: new Types.ObjectId(),
      notificationPreferences: { appPush: false },
    };

    campaignModel.findById.mockReturnValueOnce(
      selectable({ _id: existingId, title: 'Old' }),
    );
    userModel.find.mockReturnValueOnce(selectable([recipient]));
    notificationModel.insertMany.mockResolvedValueOnce([
      { _id: new Types.ObjectId(), userId: recipient._id },
    ]);

    await expect(
      service.updateAdminCampaign(existingId.toString(), userId.toString(), {
        title: 'Updated',
        content: 'Updated content',
        audience: AdminNotificationAudience.All,
      }),
    ).resolves.toEqual({ id: expect.any(String), sentCount: 1 });
    expect(notificationModel.deleteMany).toHaveBeenCalledWith({
      'metadata.campaignId': existingId.toString(),
    });
    expect(campaignModel.deleteOne).toHaveBeenCalledWith({ _id: existingId });

    campaignModel.findById.mockReturnValueOnce(selectable({ _id: existingId }));
    await expect(
      service.deleteAdminCampaign(existingId.toString()),
    ).resolves.toEqual({ deleted: true });

    await expect(service.deleteAdminCampaign('invalid-id')).rejects.toThrow(
      NotFoundException,
    );
    campaignModel.findById.mockReturnValueOnce(selectable(null));
    await expect(
      service.deleteAdminCampaign(new Types.ObjectId().toString()),
    ).rejects.toThrow(NotFoundException);
  });

  it('rejects an admin notification when no active recipient matches', async () => {
    const { service, notificationModel, userModel } = create();
    userModel.find.mockReturnValue(selectable([]));

    await expect(
      service.sendAdminNotification(userId.toString(), {
        title: 'Notice',
        content: 'Content',
        audience: AdminNotificationAudience.Users,
        userIds: [new Types.ObjectId().toString()],
      }),
    ).rejects.toThrow('Không tìm thấy người nhận phù hợp');
    expect(notificationModel.insertMany).not.toHaveBeenCalled();
  });

  it('does not fail persistence when email and websocket delivery fail', async () => {
    const { service, mailService, chatGateway, saved } = create({
      email: 'customer@example.com',
      sockets: ['socket-a'],
    });
    mailService.sendMail.mockRejectedValue(new Error('SMTP unavailable'));
    chatGateway.server.to.mockImplementation(() => {
      throw new Error('socket unavailable');
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation();
    await expect(
      service.createNotification(
        userId.toString(),
        'Title',
        'Content',
        NotificationType.System,
      ),
    ).resolves.toBe(saved);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('emits booking updates to all recipients and tolerates a missing server', () => {
    const { service, chatGateway, emit } = create({ sockets: ['socket-a'] });
    const payload = { bookingId: 'booking-1', status: 'CONFIRMED' };
    service.emitBookingUpdate(payload, [userId.toString()]);
    expect(emit).toHaveBeenCalledWith('booking_updated', payload);
    chatGateway.server = undefined;
    expect(() =>
      service.emitBookingUpdate(payload, [userId.toString()]),
    ).not.toThrow();
  });
});
