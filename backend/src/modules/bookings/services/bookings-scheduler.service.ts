/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/restrict-template-expressions */
import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InventorySlotLeaseService } from './inventory-slot-lease.service';
import {
  BookingSchedule,
  BookingScheduleDocument,
  BookingScheduleStatus,
  BookingScheduleType,
} from '../schemas/booking-schedule.schema';
import {
  BookingItem,
  BookingItemDocument,
  BookingItemType,
} from '../schemas/booking-item.schema';
import {
  Booking,
  BookingDocument,
  BookingStatus,
} from '../schemas/booking.schema';
import {
  Provider,
  ProviderDocument,
} from '../../providers/schemas/provider.schema';
import {
  Notification,
  NotificationDocument,
  NotificationType,
} from '../../notifications/schemas/notification.schema';
import { NotificationsService } from '../../notifications/notifications.service';
import { PhotographyHoldService } from './photography-hold.service';
import { BookingStatusService } from './booking-status.service';
import { RentalOverdueDominoService } from './rental-overdue-domino.service';
import { PrivateStorageService } from '../../storage/services/private-storage.service';
import { RentalFulfillmentStatus } from '../schemas/rental-fulfillment.types';
import {
  evaluateUnpreparedRentalSla,
  isRentalItemAwaitingHandover,
  resolveRentalItemPickupTime,
  resolveRentalItemReturnTime,
} from '../utils/rental-handover-sla.util';

@Injectable()
export class BookingsSchedulerService {
  private readonly logger = new Logger(BookingsSchedulerService.name);

  constructor(
    @InjectModel(BookingSchedule.name)
    private readonly bookingScheduleModel: Model<BookingScheduleDocument>,
    @InjectModel(Booking.name)
    private readonly bookingModel: Model<BookingDocument>,
    @InjectModel(BookingItem.name)
    private readonly bookingItemModel: Model<BookingItemDocument>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    private readonly notificationsService: NotificationsService,
    private readonly photographyHoldService: PhotographyHoldService,
    private readonly bookingStatusService: BookingStatusService,
    @Optional()
    private readonly slotLeaseService?: InventorySlotLeaseService,
    @Optional()
    private readonly overdueDominoService?: RentalOverdueDominoService,
    @Optional()
    private readonly privateStorage?: PrivateStorageService,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async processOverdueAndDomino() {
    try {
      if (this.overdueDominoService) {
        const count =
          await this.overdueDominoService.scanAndProcessOverdueBookings();
        if (count > 0) {
          this.logger.log(`Đã xử lý ${count} đơn thuê quá hạn.`);
        }
        await this.overdueDominoService.processDominoAutoRefunds();
      }
    } catch (err) {
      this.logger.error('Lỗi khi quét đơn quá hạn & Domino trong scheduler:', err);
    }
  }

  /**
   * Tự động xóa file ảnh CCCD sau 1 ngày (24h) kể từ lúc đơn chuyển COMPLETED / CANCELLED
   * và không có tranh chấp (giữ lại vĩnh viễn cho DISPUTED hoặc LOST_ITEM).
   */
  @Cron(CronExpression.EVERY_HOUR)
  async cleanupExpiredCustomerIdentityCards() {
    try {
      const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const candidates = await this.bookingModel
        .find({
          status: { $in: [BookingStatus.Completed, BookingStatus.Cancelled] },
          updatedAt: { $lte: cutoff },
          $or: [
            { 'customerIdentityCard.frontImage': { $exists: true, $ne: null } },
            { 'customerIdentityCard.backImage': { $exists: true, $ne: null } },
          ],
        })
        .select('_id bookingCode status customerIdentityCard')
        .lean()
        .exec();

      if (!candidates.length) return;

      const bucket = 'rental-fulfillment-private';
      let purgedCount = 0;

      for (const booking of candidates) {
        const statusUpper = String(booking.status || '').toUpperCase();
        if (statusUpper === 'DISPUTED' || statusUpper === 'LOST_ITEM') continue;

        const card = (booking as any).customerIdentityCard;
        if (!card) continue;

        const keys = [card.frontImage, card.backImage].filter(
          (k): k is string => typeof k === 'string' && k.trim().length > 0,
        );

        for (const key of keys) {
          try {
            await this.privateStorage?.deletePrivateFile(bucket, key);
          } catch (delErr) {
            this.logger.warn(
              `Không thể xóa file CCCD ${key} của đơn ${booking.bookingCode}:`,
              delErr,
            );
          }
        }

        await this.bookingModel.updateOne(
          { _id: booking._id },
          {
            $set: {
              'customerIdentityCard.frontImage': null,
              'customerIdentityCard.backImage': null,
              'customerIdentityCard.idNumber': null,
              'customerIdentityCard.purgedAt': new Date(),
              'customerIdentityCard.purgeReason':
                'AUTO_PURGE_1_DAY_AFTER_COMPLETION',
            },
          },
        );
        purgedCount++;
      }

      if (purgedCount > 0) {
        this.logger.log(
          `Đã tự động xóa ảnh CCCD cho ${purgedCount} đơn đã hoàn tất/hủy quá 1 ngày.`,
        );
      }
    } catch (err) {
      this.logger.error('Lỗi khi chạy cronjob xóa ảnh CCCD tự động:', err);
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async expireHoldLeases() {
    try {
      if (this.slotLeaseService) {
        const expiredCount = await this.slotLeaseService.expireHoldLeases();
        if (expiredCount > 0) {
          this.logger.log(`Expired ${expiredCount} slot lease hold(s).`);
        }
      }
    } catch (error) {
      this.logger.error('Unable to expire slot lease holds.', error);
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async expirePhotographyHolds() {
    try {
      const expiredCount =
        await this.photographyHoldService.expireExpiredHolds();
      if (expiredCount > 0) {
        this.logger.log(
          `Expired ${expiredCount} photography schedule hold(s).`,
        );
      }
    } catch (error) {
      this.logger.error('Unable to expire photography schedule holds.', error);
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async cleanupExpiredPendingBookings() {
    try {
      await this.bookingStatusService.cleanupExpiredPendingBookings();
    } catch (error) {
      this.logger.error('Unable to cleanup expired pending bookings.', error);
    }
  }

  /**
   * Auto-complete photography bookings that have been in AWAITING_REVIEW for > 48 hours.
   * Runs every hour. Uses atomic findOneAndUpdate to prevent double-processing
   * (idempotency: if two cron instances run simultaneously, only one wins the status lock).
   * TODO: Use Promise.all or batch processing for scalability at high volume.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async autoCompleteAwaitingReviewBookings() {
    this.logger.log('Running auto-complete for AWAITING_REVIEW bookings...');
    const deadline = new Date(Date.now() - 48 * 60 * 60 * 1000);

    try {
      // Find all bookings past deadline (just IDs — don't lock yet)
      const candidates = await this.bookingModel
        .find({
          status: BookingStatus.AwaitingReview,
          awaitingReviewSince: { $lte: deadline },
        })
        .select('_id bookingCode')
        .lean();

      if (candidates.length === 0) return;
      this.logger.log(
        `Found ${candidates.length} AWAITING_REVIEW booking(s) to auto-complete.`,
      );

      for (const candidate of candidates) {
        try {
          // Run the full completion logic (settlement, wallet update, notifications)
          await this.bookingStatusService.completeBooking(
            candidate._id.toString(),
          );
          this.logger.log(
            `Auto-completed booking ${candidate.bookingCode} after 48h review window.`,
          );
        } catch (err) {
          this.logger.error(
            `Failed to auto-complete booking ${candidate.bookingCode}:`,
            err,
          );
        }
      }
    } catch (err) {
      this.logger.error('Auto-complete cron job failed:', err);
    }
  }

  /**
   * Auto-complete rental bookings in RETURNED status after 24 hours.
   * NOTE: Disabled for rentals: Rental bookings require explicit inspection & deposit settlement
   * by Provider/Customer/Admin and cannot be auto-completed by cron timer.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async autoCompleteReturnedRentals() {
    this.logger.log(
      'Skipping auto-complete for rental bookings (requires manual handover & deposit settlement inspection).',
    );
  }

  /**
   * Auto-confirm bookings in PICKUP_PENDING status if they have been initiated for more than 30 minutes.
   * Runs every 5 minutes.
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async autoCompleteHandoverTimeout() {
    this.logger.log('Running auto-confirm for PICKUP_PENDING bookings...');
    const deadline = new Date(Date.now() - 30 * 60 * 1000);

    try {
      const candidates = await this.bookingModel
        .find({
          status: BookingStatus.PickupPending,
          handoverInitiatedAt: { $lte: deadline },
        })
        .select('_id bookingCode')
        .lean();

      if (candidates.length === 0) return;
      this.logger.log(
        `Found ${candidates.length} PICKUP_PENDING booking(s) past 30m window.`,
      );

      for (const candidate of candidates) {
        try {
          const locked = await this.bookingModel.findOneAndUpdate(
            { _id: candidate._id, status: BookingStatus.PickupPending },
            {
              $set: { status: BookingStatus.PickedUp },
              $push: {
                statusTimeline: {
                  status: BookingStatus.PickedUp,
                  changedAt: new Date(),
                  note: 'Hệ thống tự động xác nhận đã nhận đồ sau 30 phút bàn giao tại quầy.',
                },
              },
            },
            { new: false },
          );

          if (!locked) continue;

          // Notify customer
          try {
            await this.notificationsService.createNotification(
              (locked.customerId?._id || locked.customerId).toString(),
              'Đơn hàng tự động nhận đồ',
              `Đơn hàng ${locked.bookingCode} đã tự động kích hoạt trạng thái Đang thuê do hết thời gian 30 phút xác nhận tại quầy.`,
              NotificationType.Booking,
              { bookingId: locked._id },
            );
          } catch (e) {
            this.logger.error('Failed to notify auto-confirm pickup:', e);
          }

          this.logger.log(
            `Auto-confirmed pickup for booking ${candidate.bookingCode} after 30m.`,
          );
        } catch (err) {
          this.logger.error(
            `Failed to auto-confirm pickup for booking ${candidate.bookingCode}:`,
            err,
          );
        }
      }
    } catch (err) {
      this.logger.error('Auto-confirm handover timeout cron failed:', err);
    }
  }

  /**
   * Auto-unlock maintenance items (LOCKED status) after 48 hours.
   * NOTE: Disabled: LOCKED maintenance items must only be unlocked via manual action with audit note,
   * not automatically by cron timer.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async autoUnlockMaintenanceItems() {
    this.logger.log(
      'Skipping auto-unlock for LOCKED items: unlocking requires provider/admin action with audit note.',
    );
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async handleScheduleReminders() {
    this.logger.log('Running automatic schedule reminders cron-job...');
    const now = new Date();

    // 1. Remind from BookingSchedule model (24h & 2h)
    await this.processBookingScheduleReminders(now);

    // 2. Direct check on active BookingItems for Rental Pickup, Return, Overdue Return, and Photoshoots
    await this.processBookingItemReminders(now);
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async handleReviewReminders() {
    this.logger.log('Running post-service review reminders cron-job...');
    const now = new Date();
    const reminderCutoff = new Date(now.getTime() - 2 * 60 * 60 * 1000);
    const oldestEligible = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    try {
      const bookings = await this.bookingModel
        .find({
          status: { $in: [BookingStatus.Completed, BookingStatus.Returned] },
          statusTimeline: {
            $elemMatch: {
              status: {
                $in: [BookingStatus.Completed, BookingStatus.Returned],
              },
              changedAt: { $gte: oldestEligible, $lte: reminderCutoff },
            },
          },
        })
        .select('_id bookingCode customerId status statusTimeline')
        .lean();

      for (const booking of bookings) {
        const hasUnreviewedItem = await this.bookingItemModel.exists({
          bookingId: booking._id,
          isReviewed: { $ne: true },
        });
        if (!hasUnreviewedItem) continue;

        const customerId = (
          (booking.customerId as any)?._id || booking.customerId
        ).toString();
        const reminderKey = `review_reminder_${booking._id}`;
        const alreadySent = await this.notificationModel.findOne({
          userId: new Types.ObjectId(customerId),
          'metadata.reminderKey': reminderKey,
        });
        if (alreadySent) continue;

        await this.notificationsService.createNotification(
          customerId,
          'Chia sẻ trải nghiệm của bạn',
          `Đơn hàng ${booking.bookingCode} đã hoàn thành. Hãy dành ít phút đánh giá sản phẩm và dịch vụ để giúp TàGo phục vụ bạn tốt hơn!`,
          NotificationType.Booking,
          {
            bookingId: booking._id,
            reminderKey,
            action: 'REVIEW_BOOKING',
          },
        );
      }
    } catch (error) {
      this.logger.error('Error in handleReviewReminders:', error);
    }
  }

  private async processBookingScheduleReminders(now: Date) {
    const start24h = new Date(now.getTime() + 23.5 * 60 * 60 * 1000);
    const end24h = new Date(now.getTime() + 24.5 * 60 * 60 * 1000);

    const upcomingSchedules24h = await this.bookingScheduleModel.find({
      status: {
        $in: [BookingScheduleStatus.Scheduled, BookingScheduleStatus.Confirmed],
      },
      $or: [
        { startsAt: { $gte: start24h, $lte: end24h } },
        { startsAt: null, scheduledDate: { $gte: start24h, $lte: end24h } },
      ],
    });

    await this.processRemindersBatch(upcomingSchedules24h, '24h', '24 giờ');

    const start2h = new Date(now.getTime() + 1.5 * 60 * 60 * 1000);
    const end2h = new Date(now.getTime() + 2.5 * 60 * 60 * 1000);

    const upcomingSchedules2h = await this.bookingScheduleModel.find({
      status: {
        $in: [BookingScheduleStatus.Scheduled, BookingScheduleStatus.Confirmed],
      },
      $or: [
        { startsAt: { $gte: start2h, $lte: end2h } },
        { startsAt: null, scheduledDate: { $gte: start2h, $lte: end2h } },
      ],
    });

    await this.processRemindersBatch(upcomingSchedules2h, '2h', '2 giờ');
  }

  private async processRemindersBatch(
    schedules: BookingScheduleDocument[],
    reminderType: '24h' | '2h',
    timeLabel: string,
  ) {
    if (!schedules.length) return;

    try {
      const scheduleIds = schedules.map((s) => s._id);
      const bookingIds = [
        ...new Set(schedules.map((s) => s.bookingId.toString())),
      ];

      // Batch query 1: Fetch all bookings for these schedules in 1 query
      const bookings = await this.bookingModel
        .find({ _id: { $in: bookingIds } })
        .select('_id bookingCode customerId')
        .lean();
      const bookingMap = new Map(bookings.map((b) => [b._id.toString(), b]));

      // Batch query 2: Check all existing notifications in 1 query
      const existingNotifications = await this.notificationModel
        .find({
          type: NotificationType.Booking,
          'metadata.bookingScheduleId': { $in: scheduleIds },
          'metadata.reminderType': reminderType,
        })
        .select('metadata.bookingScheduleId')
        .lean();

      const sentScheduleIds = new Set(
        existingNotifications
          .map((n) => n.metadata?.bookingScheduleId?.toString())
          .filter(Boolean),
      );

      for (const schedule of schedules) {
        if (sentScheduleIds.has(schedule._id.toString())) {
          continue;
        }

        const booking = bookingMap.get(schedule.bookingId.toString());
        if (!booking) continue;

        const customerId = (
          (booking.customerId as any)?._id || booking.customerId
        )?.toString();
        if (!customerId) continue;

        try {
          let eventTypeLabel = '';
          switch (schedule.scheduleType) {
            case BookingScheduleType.Pickup:
              eventTypeLabel = 'nhận áo dài';
              break;
            case BookingScheduleType.Return:
              eventTypeLabel = 'trả áo dài';
              break;
            case BookingScheduleType.Photoshoot:
              eventTypeLabel = 'chụp ảnh';
              break;
            case BookingScheduleType.RentalPeriod:
              eventTypeLabel = 'kỳ hạn thuê áo dài';
              break;
            default:
              eventTypeLabel = 'lịch trình';
          }

          const scheduledAt = schedule.startsAt ?? schedule.scheduledDate;
          if (!scheduledAt) {
            this.logger.warn(
              `Skipping reminder for schedule ${schedule._id}: missing start time.`,
            );
            continue;
          }

          const dateObj = new Date(scheduledAt);
          const title = `Nhắc nhở: Lịch ${eventTypeLabel} – Còn ${timeLabel}`;
          const content = `Bạn có lịch ${eventTypeLabel} cho đơn hàng ${booking.bookingCode} vào lúc ${dateObj.toLocaleTimeString('vi-VN')} ngày ${dateObj.toLocaleDateString('vi-VN')}. Vui lòng chuẩn bị đúng giờ!`;

          await this.notificationsService.createNotification(
            customerId,
            title,
            content,
            NotificationType.Booking,
            {
              bookingId: booking._id,
              bookingScheduleId: schedule._id,
              reminderType,
            },
          );

          this.logger.log(
            `Sent ${reminderType} schedule reminder for booking ${booking.bookingCode}, schedule ID: ${schedule._id}`,
          );
        } catch (err) {
          this.logger.error(
            `Error sending schedule reminder for schedule ${schedule._id}:`,
            err,
          );
        }
      }
    } catch (batchErr) {
      this.logger.error(
        `Error in batch reminder processing (${reminderType}):`,
        batchErr,
      );
    }
  }

  private async processBookingItemReminders(now: Date) {
    try {
      const activeBookings = await this.bookingModel
        .find({
          status: {
            $in: [
              BookingStatus.Confirmed,
              BookingStatus.DepositPaid,
              BookingStatus.PickupPending,
              BookingStatus.PickedUp,
              BookingStatus.InProgress,
            ],
          },
        })
        .select(
          '_id bookingCode customerId providerIds status pricingSummary createdAt handoverPhotos',
        )
        .lean();

      if (!activeBookings || activeBookings.length === 0) return;

      const bookingIds = activeBookings.map((b) => b._id);
      const items = await this.bookingItemModel
        .find({ bookingId: { $in: bookingIds } })
        .lean();

      const bookingMap = new Map(
        activeBookings.map((b) => [b._id.toString(), b]),
      );

      for (const item of items) {
        const booking = bookingMap.get(item.bookingId.toString());
        if (!booking) continue;
        const customerId = (
          (booking.customerId as any)?._id || booking.customerId
        ).toString();

        // 1. RENTAL ITEM REMINDERS (Nhắc nhận áo & Nhắc trả áo & Cảnh báo quá hạn)
        if (item.itemType === BookingItemType.Product) {
          await this.handleRentalItemReminders(item, booking, customerId, now);
        }

        // 2. PHOTOGRAPHY ITEM REMINDERS (Nhắc lịch chụp ảnh cho Customer & Photographer)
        if (item.itemType === BookingItemType.PhotographyPackage) {
          await this.handlePhotographyItemReminders(
            item,
            booking,
            customerId,
            now,
          );
        }
      }
    } catch (err) {
      this.logger.error('Error in processBookingItemReminders:', err);
    }
  }

  private async resolveProviderUserId(
    providerId: any,
  ): Promise<string | null> {
    if (!providerId) return null;
    try {
      const query: any = this.providerModel.findById(providerId);
      const prov =
        typeof query?.select === 'function'
          ? await query.select('userId').lean()
          : await query;
      return prov?.userId ? prov.userId.toString() : null;
    } catch {
      return null;
    }
  }

  private async notifyOnce(
    userId: string,
    reminderKey: string,
    title: string,
    message: string,
    bookingId: any,
  ): Promise<void> {
    if (!userId || !Types.ObjectId.isValid(userId)) return;
    const exists = await this.notificationModel.findOne({
      userId: new Types.ObjectId(userId),
      'metadata.reminderKey': reminderKey,
    });
    if (!exists) {
      await this.notificationsService.createNotification(
        userId,
        title,
        message,
        NotificationType.Booking,
        { bookingId, reminderKey },
      );
    }
  }

  private async handleRentalItemReminders(
    item: any,
    booking: any,
    customerId: string,
    now: Date,
  ) {
    try {
      const pickupTime = resolveRentalItemPickupTime(item);
      const returnTime = resolveRentalItemReturnTime(item);

      // --- A. Pickup & Shop Preparation Reminders (24h and 2h before pickupTime) ---
      if (
        pickupTime &&
        (booking.status === BookingStatus.Confirmed ||
          booking.status === BookingStatus.DepositPaid ||
          booking.status === BookingStatus.PickupPending)
      ) {
        const msUntilPickup = pickupTime.getTime() - now.getTime();
        const hoursUntilPickup = msUntilPickup / (1000 * 60 * 60);
        const isCustomerPrePickupStatus =
          booking.status === BookingStatus.Confirmed ||
          booking.status === BookingStatus.DepositPaid;
        const needsShopPrepReminder =
          Boolean(item.providerId) &&
          isRentalItemAwaitingHandover(item, booking) &&
          item.rentalFulfillment?.status === RentalFulfillmentStatus.Pending;

        // 24h pickup reminder (18h to 36h window)
        if (hoursUntilPickup >= 18 && hoursUntilPickup <= 36) {
          if (isCustomerPrePickupStatus) {
            await this.notifyOnce(
              customerId,
              `pickup_24h_${item._id}`,
              'Nhắc nhở: Lịch nhận áo dài ngày mai',
              `Bạn có lịch nhận áo dài cho đơn hàng ${booking.bookingCode} vào ngày ${pickupTime.toLocaleDateString('vi-VN')}. Vui lòng đến cửa hàng đúng hẹn để nhận trang phục!`,
              booking._id,
            );
          }
          if (needsShopPrepReminder) {
            const shopUserId = await this.resolveProviderUserId(
              item.providerId,
            );
            if (shopUserId) {
              await this.notifyOnce(
                shopUserId,
                `provider_prep_24h_${item._id}`,
                'Nhắc nhở: Chuẩn bị áo dài cho khách ngày mai',
                `Đơn hàng ${booking.bookingCode} có lịch khách nhận áo vào ngày ${pickupTime.toLocaleDateString('vi-VN')}. Vui lòng kiểm tra trang phục và bấm "Áo đã chuẩn bị xong" trước giờ hẹn.`,
                booking._id,
              );
            }
          }
        }

        // 2h pickup reminder (1h to 3h window)
        if (hoursUntilPickup >= 1.0 && hoursUntilPickup <= 3.0) {
          if (isCustomerPrePickupStatus) {
            await this.notifyOnce(
              customerId,
              `pickup_2h_${item._id}`,
              'Nhắc nhở: Sắp đến giờ nhận áo dài (còn 2 tiếng)',
              `Chỉ còn 2 tiếng nữa là đến giờ nhận áo dài cho đơn hàng ${booking.bookingCode}. Vui lòng chuẩn bị đến cửa hàng nhận trang phục!`,
              booking._id,
            );
          }
          if (needsShopPrepReminder) {
            const shopUserId = await this.resolveProviderUserId(
              item.providerId,
            );
            if (shopUserId) {
              await this.notifyOnce(
                shopUserId,
                `provider_prep_2h_${item._id}`,
                'Khẩn: Sắp đến giờ khách nhận áo dài (còn 2 tiếng)',
                `Chỉ còn 2 tiếng nữa là đến giờ khách đến nhận áo dài cho đơn hàng ${booking.bookingCode}. Vui lòng hoàn tất chuẩn bị và bấm xác nhận sẵn sàng bàn giao ngay!`,
                booking._id,
              );
            }
          }
        }
      }

      // --- B. Return Reminders (24h and 2h before returnTime, ONLY when actually picked up/in progress) ---
      if (
        returnTime &&
        (booking.status === BookingStatus.PickedUp ||
          booking.status === BookingStatus.InProgress)
      ) {
        const msUntilReturn = returnTime.getTime() - now.getTime();
        const hoursUntilReturn = msUntilReturn / (1000 * 60 * 60);

        // 24h return reminder (18h to 36h window)
        if (hoursUntilReturn >= 18 && hoursUntilReturn <= 36) {
          const depositStr = (
            booking.pricingSummary?.depositTotal || 0
          ).toLocaleString('vi-VN');
          await this.notifyOnce(
            customerId,
            `return_24h_${item._id}`,
            'Nhắc nhở: Hạn trả áo dài ngày mai',
            `Đơn hàng ${booking.bookingCode} sẽ đến hạn trả áo dài vào ngày ${returnTime.toLocaleDateString('vi-VN')}. Vui lòng hoàn trả áo đúng hạn để nhận lại 100% tiền cọc (${depositStr}đ)!`,
            booking._id,
          );
        }

        // 2h return reminder (1h to 3h window)
        if (hoursUntilReturn >= 1.0 && hoursUntilReturn <= 3.0) {
          await this.notifyOnce(
            customerId,
            `return_2h_${item._id}`,
            'Nhắc nhở: Sắp hết hạn thuê áo dài (còn 2 tiếng)',
            `Đơn hàng ${booking.bookingCode} chỉ còn 2 tiếng nữa là đến hạn hoàn trả áo dài. Vui lòng hoàn trả trước giờ hẹn để tránh phát sinh phụ phí trễ hạn!`,
            booking._id,
          );
        }

        // --- C. Overdue Return Alert (Quá hạn trả áo) ---
        if (now.getTime() > returnTime.getTime()) {
          const todayKey = `overdue_return_${item._id}_${now.toISOString().split('T')[0]}`;
          await this.notifyOnce(
            customerId,
            todayKey,
            'Cảnh báo: Đơn hàng quá hạn trả áo dài',
            `Đơn hàng ${booking.bookingCode} đã quá thời hạn trả áo dài. Vui lòng liên hệ cửa hàng hoặc hoàn trả ngay hôm nay để tránh bị trừ phí trễ hạn từ tiền cọc.`,
            booking._id,
          );
        }
      }
    } catch (e) {
      this.logger.error('Error handling rental item reminders:', e);
    }
  }

  private async handlePhotographyItemReminders(
    item: any,
    booking: any,
    customerId: string,
    now: Date,
  ) {
    try {
      if (!item.shootDate) return;
      const d = new Date(item.shootDate);
      let startH = 8;
      let startM = 0;
      if (item.shootTimeSlot && item.shootTimeSlot.includes('-')) {
        const [sh, sm] = item.shootTimeSlot
          .split('-')[0]
          .trim()
          .split(':')
          .map(Number);
        if (!isNaN(sh)) {
          startH = sh;
          startM = sm || 0;
        }
      }
      const shootStartTime = new Date(d);
      shootStartTime.setHours(startH, startM, 0, 0);

      const msUntilShoot = shootStartTime.getTime() - now.getTime();
      const hoursUntilShoot = msUntilShoot / (1000 * 60 * 60);

      // Resolve photographer User ID
      let photographerUserId: string | null = null;
      if (item.providerId) {
        const prov = await this.providerModel
          .findById(item.providerId)
          .select('userId')
          .lean();
        if (prov?.userId) {
          photographerUserId = prov.userId.toString();
        }
      }

      // 24h Photoshoot reminder (18h to 30h window)
      if (hoursUntilShoot >= 18 && hoursUntilShoot <= 30) {
        const key = `photo_24h_${item._id}`;
        const customerReminderExists = await this.notificationModel.findOne({
          userId: new Types.ObjectId(customerId),
          'metadata.reminderKey': key,
        });
        const slotStr = item.shootTimeSlot || '';
        if (!customerReminderExists) {
          await this.notificationsService.createNotification(
            customerId,
            'Nhắc nhở: Lịch chụp ảnh ngày mai',
            `Bạn có lịch chụp ảnh cho đơn hàng ${booking.bookingCode} vào lúc ${slotStr} ngày ${shootStartTime.toLocaleDateString('vi-VN')}. Vui lòng chuẩn bị trang phục và đến đúng hẹn!`,
            NotificationType.Booking,
            { bookingId: booking._id, reminderKey: key },
          );
        }

        if (photographerUserId) {
          const providerKey = `prov_${key}`;
          const providerReminderExists = await this.notificationModel.findOne({
            userId: new Types.ObjectId(photographerUserId),
            'metadata.reminderKey': providerKey,
          });
          if (!providerReminderExists) {
            await this.notificationsService.createNotification(
              photographerUserId,
              'Nhắc nhở: Lịch chụp ảnh với khách hàng ngày mai',
              `Bạn có lịch chụp ảnh cho đơn hàng ${booking.bookingCode} vào lúc ${slotStr} ngày ${shootStartTime.toLocaleDateString('vi-VN')}. Vui lòng chuẩn bị thiết bị đúng giờ!`,
              NotificationType.Booking,
              { bookingId: booking._id, reminderKey: providerKey },
            );
          }
        }
      }

      // 2h Photoshoot reminder (1h to 3h window)
      if (hoursUntilShoot >= 1.0 && hoursUntilShoot <= 3.0) {
        const key = `photo_2h_${item._id}`;
        const customerReminderExists = await this.notificationModel.findOne({
          userId: new Types.ObjectId(customerId),
          'metadata.reminderKey': key,
        });
        const slotStr = item.shootTimeSlot || '';
        if (!customerReminderExists) {
          await this.notificationsService.createNotification(
            customerId,
            'Nhắc nhở: Sắp đến giờ chụp ảnh (còn 2 tiếng)',
            `Chỉ còn 2 tiếng nữa là đến buổi chụp ảnh đơn ${booking.bookingCode} (${slotStr}). Vui lòng chuẩn bị sẵn sàng!`,
            NotificationType.Booking,
            { bookingId: booking._id, reminderKey: key },
          );
        }

        if (photographerUserId) {
          const providerKey = `prov_${key}`;
          const providerReminderExists = await this.notificationModel.findOne({
            userId: new Types.ObjectId(photographerUserId),
            'metadata.reminderKey': providerKey,
          });
          if (!providerReminderExists) {
            await this.notificationsService.createNotification(
              photographerUserId,
              'Nhắc nhở: Sắp đến giờ chụp ảnh với khách hàng (còn 2 tiếng)',
              `Chỉ còn 2 tiếng nữa là đến buổi chụp ảnh đơn ${booking.bookingCode} (${slotStr}). Vui lòng kiểm tra địa điểm và thiết bị!`,
              NotificationType.Booking,
              { bookingId: booking._id, reminderKey: providerKey },
            );
          }
        }
      }
    } catch (e) {
      this.logger.error('Error handling photography item reminders:', e);
    }
  }

  /**
   * Auto-flag photography bookings that are overdue by > 2 hours in CONFIRMED or DEPOSIT_PAID
   * where the photographer has NOT clicked "Bắt đầu buổi chụp".
   * Transitions status to DISPUTED to prevent bookings from being stuck in CONFIRMED indefinitely.
   */
  @Cron('0 */15 * * * *')
  async autoDisputeUnstartedPastBookings() {
    this.logger.log(
      'Running auto-dispute sweeper for unstarted past photography bookings...',
    );
    const now = new Date();

    try {
      const pendingBookings = await this.bookingModel
        .find({
          status: { $in: [BookingStatus.Confirmed, BookingStatus.DepositPaid] },
        })
        .select(
          '_id bookingCode customerId providerIds status statusTimeline hasPendingWeatherAction disputeDeferredUntil',
        )
        .lean();

      for (const booking of pendingBookings) {
        // PR 3 Financial Guard: Hoãn auto-dispute nếu đơn có cờ thời tiết hoặc đang trong thời gian hoãn
        if (
          booking.hasPendingWeatherAction ||
          (booking.disputeDeferredUntil &&
            now < new Date(booking.disputeDeferredUntil))
        ) {
          this.logger.log(
            `Skipping auto-dispute for booking ${booking.bookingCode} due to active weather action or dispute deferral.`,
          );
          continue;
        }
        const photoItem = await this.bookingItemModel.findOne({
          bookingId: booking._id,
          itemType: BookingItemType.PhotographyPackage,
        });

        if (!photoItem) continue;

        let shootEnd: Date | null = null;

        // 1. Look up schedule in BookingSchedule first
        const schedule = await this.bookingScheduleModel
          .findOne({
            bookingId: booking._id,
            scheduleType: BookingScheduleType.Photoshoot,
            status: { $ne: BookingScheduleStatus.Cancelled },
          })
          .lean();

        if (schedule && schedule.endsAt) {
          shootEnd = new Date(schedule.endsAt);
        } else if (schedule && schedule.startsAt) {
          shootEnd = new Date(
            new Date(schedule.startsAt).getTime() + 2 * 60 * 60 * 1000,
          );
        } else if (photoItem.shootDate) {
          let endHour = 23;
          let endMin = 59;
          if (
            photoItem.shootTimeSlot &&
            photoItem.shootTimeSlot.includes('-')
          ) {
            const parts = photoItem.shootTimeSlot.split('-');
            if (parts.length >= 2) {
              const [h, m] = parts[1].trim().split(':').map(Number);
              if (!isNaN(h)) {
                endHour = h;
                endMin = m || 0;
              }
            }
          }

          shootEnd = new Date(photoItem.shootDate);
          shootEnd.setHours(endHour, endMin, 0, 0);
        }

        if (!shootEnd || isNaN(shootEnd.getTime())) continue;

        // 2 hours past shootEnd time
        const overdueDeadline = new Date(
          shootEnd.getTime() + 2 * 60 * 60 * 1000,
        );

        if (now > overdueDeadline) {
          const locked = await this.bookingModel.findOneAndUpdate(
            { _id: booking._id, status: booking.status },
            {
              $set: {
                status: BookingStatus.Disputed,
              },
              $push: {
                statusTimeline: {
                  status: BookingStatus.Disputed,
                  changedAt: now,
                  note: 'Hệ thống tự động chuyển đơn sang Tranh Chấp do Quá giờ chụp 2 tiếng mà Thợ ảnh chưa kích hoạt "Bắt đầu buổi chụp"',
                },
              },
            },
            { new: true },
          );

          if (locked) {
            this.logger.log(
              `Auto-flagged booking ${booking.bookingCode} as DISPUTED (2h overdue unstarted).`,
            );

            try {
              const disputeModel = this.bookingModel.db.model('Dispute');
              const existing = await disputeModel.findOne({
                bookingId: booking._id,
              });
              if (!existing) {
                await disputeModel.create({
                  bookingId: booking._id,
                  bookingItemId: photoItem._id,
                  openedBy: booking.customerId,
                  againstProviderId: booking.providerIds?.[0] || null,
                  reason:
                    'Hệ thống tự động ghi nhận khiếu nại do quá giờ chụp 2 tiếng mà Thợ ảnh chưa bắt đầu buổi chụp',
                  evidencePhotos: [],
                  status: 'OPEN',
                });
              }
            } catch (disputeErr) {
              this.logger.warn(
                'Failed to create Dispute record for overdue booking:',
                disputeErr,
              );
            }

            try {
              await this.notificationsService.createNotification(
                booking.customerId.toString(),
                'Tranh chấp tự động - Quá giờ chụp',
                `Đơn hàng ${booking.bookingCode} đã tự động chuyển sang Tranh Chấp do quá thời gian chụp 2 tiếng. Admin sẽ hỗ trợ kiểm tra & hoàn tiền nếu có sự cố.`,
                NotificationType.Booking,
                { bookingId: booking._id },
              );
            } catch (e) {
              this.logger.warn(
                'Failed to send auto-dispute notification to customer',
                e,
              );
            }
          }
        }
      }
    } catch (err) {
      this.logger.error(
        'autoDisputeUnstartedPastBookings cron job failed:',
        err,
      );
    }
  }

  /**
   * Monitors Ao Dai rentals past their pickup SLA where the shop still has not
   * prepared (`PENDING`) or uploaded handover photos:
   * - After warning grace (+30m): alerts both customer (with self-refund option) and provider.
   * - After hard pickup SLA expires: auto-cancels and triggers 100% refund without admin intervention.
   */
  @Cron('0 */15 * * * *')
  async processUnpreparedOverdueRentals() {
    this.logger.log(
      'Running SLA sweeper for unprepared / unhanded-over Ao Dai rental bookings...',
    );
    const now = new Date();

    try {
      const candidates = await this.bookingModel
        .find({
          status: {
            $in: [
              BookingStatus.Confirmed,
              BookingStatus.DepositPaid,
              BookingStatus.PickupPending,
            ],
          },
        })
        .select(
          '_id bookingCode customerId providerIds status createdAt handoverPhotos hasPendingWeatherAction disputeDeferredUntil',
        )
        .lean();

      if (!candidates || candidates.length === 0) return;

      const bookingIds = candidates.map((b) => b._id);
      const items = await this.bookingItemModel
        .find({
          bookingId: { $in: bookingIds },
          itemType: BookingItemType.Product,
        })
        .lean();

      const itemsByBooking = new Map<string, any[]>();
      for (const item of items || []) {
        const key = item.bookingId?.toString();
        if (!key) continue;
        const arr = itemsByBooking.get(key) || [];
        arr.push(item);
        itemsByBooking.set(key, arr);
      }

      for (const booking of candidates) {
        if (
          booking.hasPendingWeatherAction ||
          (booking.disputeDeferredUntil &&
            now < new Date(booking.disputeDeferredUntil))
        ) {
          continue;
        }

        const bookingItems = itemsByBooking.get(booking._id.toString()) || [];
        if (bookingItems.length === 0) continue;

        const sla = evaluateUnpreparedRentalSla(booking, bookingItems, now);
        if (!sla.hasRentalItems || !sla.allItemsUnprepared) continue;

        if (sla.isHardOverdueForAutoRefund) {
          try {
            await this.bookingStatusService.autoRefundUnpreparedOverdueRental(
              booking._id.toString(),
            );
            this.logger.log(
              `Auto-refunded unprepared overdue rental booking ${booking.bookingCode}.`,
            );
          } catch (refundErr) {
            this.logger.error(
              `Failed auto-refund for unprepared overdue booking ${booking.bookingCode}:`,
              refundErr,
            );
          }
          continue;
        }

        if (sla.isProviderWarningDue) {
          const customerId = (
            (booking.customerId as any)?._id || booking.customerId
          )?.toString();
          if (customerId) {
            try {
              await this.notifyOnce(
                customerId,
                `unprepared_warn_customer_${booking._id}`,
                'Cảnh báo: Shop chưa chuẩn bị áo dài đúng hẹn',
                `Đơn hàng ${booking.bookingCode} đã quá giờ nhận đồ nhưng Cửa hàng chưa xác nhận chuẩn bị / bàn giao. Bạn có thể bấm "Yêu cầu hoàn tiền 100%" ngay trong trang chi tiết đơn hàng nếu không muốn chờ thêm.`,
                booking._id,
              );
            } catch (e) {
              this.logger.warn(
                `Failed unprepared warning notification to customer for ${booking.bookingCode}:`,
                e,
              );
            }
          }

          for (const pId of sla.awaitingProviderIds) {
            const shopUserId = await this.resolveProviderUserId(pId);
            if (shopUserId) {
              try {
                await this.notifyOnce(
                  shopUserId,
                  `unprepared_warn_provider_${booking._id}_${pId}`,
                  'Khẩn: Đơn hàng quá giờ nhận nhưng chưa chuẩn bị áo dài',
                  `Đơn hàng ${booking.bookingCode} đã quá giờ hẹn nhận đồ nhưng bạn chưa xác nhận chuẩn bị / gửi ảnh bàn giao. Khách hàng hiện có quyền bấm tự hoàn tiền 100% bất cứ lúc nào.`,
                  booking._id,
                );
              } catch (e) {
                this.logger.warn(
                  `Failed unprepared warning notification to provider for ${booking.bookingCode}:`,
                  e,
                );
              }
            }
          }
        }
      }
    } catch (err) {
      this.logger.error('processUnpreparedOverdueRentals cron job failed:', err);
    }
  }
}
