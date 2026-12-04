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
import { IdentityRetentionScheduler } from '../../identity/services/identity-retention.scheduler';
import { evaluateUnpreparedRentalSla } from '../utils/rental-handover-sla.util';

const RENTAL_PICKUP_GRACE_MS = 60 * 60 * 1000;
const RENTAL_PICKUP_AUTOMATION_WINDOW_MS = 48 * 60 * 60 * 1000;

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
    @Optional()
    private readonly identityRetention?: IdentityRetentionScheduler,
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
      this.logger.error(
        'Lỗi khi quét đơn quá hạn & Domino trong scheduler:',
        err,
      );
    }
  }

  /**
   * Tự động xóa file ảnh CCCD legacy (lưu trước khi có IdentityDocument) sau 1 ngày (24h)
   * kể từ lúc đơn chuyển COMPLETED / CANCELLED / REFUNDED / PARTIALLY_REFUNDED
   * (bản ghi IdentityDocument mới đã có cronjob riêng tại IdentityRetentionScheduler).
   */
  @Cron(CronExpression.EVERY_HOUR)
  async cleanupExpiredCustomerIdentityCards() {
    try {
      const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const candidates = await this.bookingModel
        .find({
          status: {
            $in: [
              BookingStatus.Completed,
              BookingStatus.Cancelled,
              BookingStatus.Refunded,
              BookingStatus.PartiallyRefunded,
            ],
          },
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
              'customerIdentityCard.hasIdentityCard': false,
              'customerIdentityCard.hasFrontImage': false,
              'customerIdentityCard.hasBackImage': false,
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
        .select('_id bookingCode customerId providerIds status pricingSummary')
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
      const provider =
        typeof query?.select === 'function'
          ? await query.select('userId').lean()
          : await query;
      return provider?.userId ? provider.userId.toString() : null;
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
    metadata: Record<string, unknown> = {},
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
        { bookingId, reminderKey, ...metadata },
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
      // Determine pickup time & return time
      let pickupTime: Date | null = null;
      let returnTime: Date | null = null;

      if (item.rentalType === 'HOURLY') {
        // Hourly rentals own their exact interval in rentalFrom/rentalTo.
        // shootDate/shootTimeSlot is only a legacy fallback for old records.
        if (item.rentalFrom || item.rentalTo) {
          pickupTime = item.rentalFrom ? new Date(item.rentalFrom) : null;
          returnTime = item.rentalTo ? new Date(item.rentalTo) : null;
        } else if (item.shootDate) {
          const d = new Date(item.shootDate);
          let startH = 8;
          let startM = 0;
          let endH = 12;
          let endM = 0;
          if (item.shootTimeSlot && item.shootTimeSlot.includes('-')) {
            const parts = item.shootTimeSlot.split('-');
            const [sh, sm] = parts[0].trim().split(':').map(Number);
            if (!isNaN(sh)) {
              startH = sh;
              startM = sm || 0;
            }
            const [eh, em] = parts[1].trim().split(':').map(Number);
            if (!isNaN(eh)) {
              endH = eh;
              endM = em || 0;
            }
          }
          pickupTime = new Date(d);
          pickupTime.setHours(startH, startM, 0, 0);
          returnTime = new Date(d);
          returnTime.setHours(endH, endM, 0, 0);
        }
      } else {
        // DAILY
        if (item.rentalFrom) {
          const fromObj = new Date(item.rentalFrom);
          pickupTime = new Date(item.rentalFrom);
          if (fromObj.getHours() === 0 && fromObj.getMinutes() === 0) {
            pickupTime.setHours(8, 0, 0, 0);
          }
        }
        if (item.rentalTo) {
          const toObj = new Date(item.rentalTo);
          returnTime = new Date(item.rentalTo);
          if (toObj.getHours() === 0 && toObj.getMinutes() === 0) {
            returnTime.setHours(20, 0, 0, 0);
          }
        }
      }

      const providerId = item.providerId || booking.providerIds?.[0];
      let providerUserId: string | null = null;
      if (providerId) {
        const provider = await this.providerModel
          .findById(providerId)
          .select('userId')
          .lean();
        providerUserId = provider?.userId?.toString() || null;
      }

      // --- A. Pickup Reminders (24h and 2h before pickupTime) ---
      if (
        pickupTime &&
        (booking.status === BookingStatus.Confirmed ||
          booking.status === BookingStatus.DepositPaid ||
          booking.status === BookingStatus.PickupPending)
      ) {
        const msUntilPickup = pickupTime.getTime() - now.getTime();
        const hoursUntilPickup = msUntilPickup / (1000 * 60 * 60);

        // 24h pickup reminder (18h to 36h window)
        if (hoursUntilPickup >= 18 && hoursUntilPickup <= 36) {
          const key = `pickup_24h_${item._id}`;
          const exists = await this.notificationModel.findOne({
            userId: new Types.ObjectId(customerId),
            'metadata.reminderKey': key,
          });
          if (!exists) {
            await this.notificationsService.createNotification(
              customerId,
              'Nhắc nhở: Lịch nhận áo dài ngày mai',
              `Bạn có lịch nhận áo dài cho đơn hàng ${booking.bookingCode} vào ngày ${pickupTime.toLocaleDateString('vi-VN')}. Vui lòng đến cửa hàng đúng hẹn để nhận trang phục!`,
              NotificationType.Booking,
              { bookingId: booking._id, reminderKey: key },
            );
          }

          if (
            providerUserId &&
            booking.status !== BookingStatus.PickupPending
          ) {
            await this.notificationsService.createNotificationOnce(
              providerUserId,
              `provider_pickup_prepare_24h_${item._id}`,
              'Nhắc chuẩn bị đơn thuê áo dài ngày mai',
              `Đơn hàng ${booking.bookingCode} sẽ đến giờ bàn giao vào ngày ${pickupTime.toLocaleDateString('vi-VN')}. Vui lòng chuẩn bị trang phục và xác nhận sẵn sàng đúng hạn.`,
              NotificationType.Booking,
              {
                bookingId: booking._id,
                reminderKey: `provider_pickup_prepare_24h_${item._id}`,
              },
            );
          }
        }

        // 2h pickup reminder (1h to 3h window)
        if (hoursUntilPickup >= 1.0 && hoursUntilPickup <= 3.0) {
          const key = `pickup_2h_${item._id}`;
          const exists = await this.notificationModel.findOne({
            userId: new Types.ObjectId(customerId),
            'metadata.reminderKey': key,
          });
          if (!exists) {
            await this.notificationsService.createNotification(
              customerId,
              'Nhắc nhở: Sắp đến giờ nhận áo dài (còn 2 tiếng)',
              `Chỉ còn 2 tiếng nữa là đến giờ nhận áo dài cho đơn hàng ${booking.bookingCode}. Vui lòng chuẩn bị đến cửa hàng nhận trang phục!`,
              NotificationType.Booking,
              { bookingId: booking._id, reminderKey: key },
            );
          }

          if (
            providerUserId &&
            booking.status !== BookingStatus.PickupPending
          ) {
            await this.notificationsService.createNotificationOnce(
              providerUserId,
              `provider_pickup_prepare_2h_${item._id}`,
              'Sắp đến giờ bàn giao đơn thuê áo dài',
              `Còn khoảng 2 giờ đến lịch bàn giao đơn ${booking.bookingCode}. Vui lòng kiểm tra trang phục và sẵn sàng đón khách.`,
              NotificationType.Booking,
              {
                bookingId: booking._id,
                reminderKey: `provider_pickup_prepare_2h_${item._id}`,
              },
            );
          }
        }
      }

      // --- A2. Pickup deadline passed ---
      const pickupOverdueMs = pickupTime
        ? now.getTime() - pickupTime.getTime()
        : 0;
      if (
        pickupTime &&
        pickupOverdueMs >= RENTAL_PICKUP_GRACE_MS &&
        pickupOverdueMs <= RENTAL_PICKUP_AUTOMATION_WINDOW_MS &&
        [
          BookingStatus.Confirmed,
          BookingStatus.DepositPaid,
          BookingStatus.PickupPending,
        ].includes(booking.status)
      ) {
        const missedPickupStatus = booking.status as BookingStatus;
        const locked = await this.bookingModel.findOneAndUpdate(
          {
            _id: booking._id,
            status: missedPickupStatus,
          },
          {
            $set: { status: BookingStatus.Disputed },
            $push: {
              statusTimeline: {
                status: BookingStatus.Disputed,
                changedAt: now,
                note:
                  missedPickupStatus === BookingStatus.PickupPending
                    ? 'Hệ thống chuyển sang tranh chấp vì khách chưa đến nhận áo sau thời gian ân hạn 60 phút.'
                    : 'Hệ thống chuyển sang tranh chấp vì Shop chưa xác nhận sẵn sàng bàn giao sau thời gian ân hạn 60 phút.',
              },
            },
          },
          { new: false },
        );

        if (!locked) return;

        this.notificationsService.emitBookingUpdate(
          {
            bookingId: booking._id.toString(),
            bookingCode: booking.bookingCode,
            status: BookingStatus.Disputed,
          },
          [customerId, providerUserId].filter(Boolean) as string[],
        );

        if (providerId) {
          try {
            const disputeModel = this.bookingModel.db.model('Dispute');
            const existing = await disputeModel.findOne({
              bookingId: booking._id,
            });
            if (!existing) {
              await disputeModel.create({
                bookingId: booking._id,
                bookingItemId: item._id,
                openedBy:
                  missedPickupStatus === BookingStatus.PickupPending &&
                  providerUserId
                    ? new Types.ObjectId(providerUserId)
                    : booking.customerId,
                againstProviderId: providerId,
                reason:
                  missedPickupStatus === BookingStatus.PickupPending
                    ? 'Hệ thống ghi nhận khách hàng chưa đến nhận áo sau thời gian ân hạn 60 phút.'
                    : 'Hệ thống ghi nhận Shop chưa chuẩn bị/bàn giao đơn thuê sau thời gian ân hạn 60 phút.',
                evidencePhotos: [],
                status: 'OPEN',
              });
            }
          } catch (error) {
            this.logger.warn(
              `Failed to create missed-pickup dispute for ${booking.bookingCode}`,
              error,
            );
          }
        }

        if (missedPickupStatus === BookingStatus.PickupPending) {
          await this.notificationsService.createNotificationOnce(
            customerId,
            `customer_pickup_overdue_${item._id}`,
            'Bạn đã quá giờ nhận áo dài',
            `Đơn hàng ${booking.bookingCode} đã quá giờ nhận. Vui lòng liên hệ Shop và đến nhận trang phục sớm nhất có thể.`,
            NotificationType.Booking,
            {
              bookingId: booking._id,
              reminderKey: `customer_pickup_overdue_${item._id}`,
            },
          );
          if (providerUserId) {
            await this.notificationsService.createNotificationOnce(
              providerUserId,
              `provider_customer_no_show_${item._id}`,
              'Khách hàng chưa đến nhận áo',
              `Đơn hàng ${booking.bookingCode} đã quá giờ nhận nhưng khách hàng chưa xác nhận nhận áo. Vui lòng liên hệ khách và lưu lại bằng chứng nếu cần hỗ trợ no-show.`,
              NotificationType.Booking,
              {
                bookingId: booking._id,
                reminderKey: `provider_customer_no_show_${item._id}`,
              },
            );
          }
        } else if (
          missedPickupStatus === BookingStatus.Confirmed ||
          missedPickupStatus === BookingStatus.DepositPaid
        ) {
          await this.notificationsService.createNotificationOnce(
            customerId,
            `customer_provider_pickup_delay_${item._id}`,
            'Đơn thuê chưa sẵn sàng bàn giao',
            `Đơn hàng ${booking.bookingCode} đã đến giờ nhận nhưng Shop chưa xác nhận sẵn sàng. Hệ thống đã nhắc Shop xử lý ngay.`,
            NotificationType.Booking,
            {
              bookingId: booking._id,
              reminderKey: `customer_provider_pickup_delay_${item._id}`,
            },
          );
          if (providerUserId) {
            await this.notificationsService.createNotificationOnce(
              providerUserId,
              `provider_pickup_handover_overdue_${item._id}`,
              'Cảnh báo: Đã quá giờ chuẩn bị đơn thuê',
              `Đơn hàng ${booking.bookingCode} đã đến giờ bàn giao nhưng vẫn chưa được xác nhận sẵn sàng. Vui lòng chuẩn bị và cập nhật trạng thái ngay.`,
              NotificationType.Booking,
              {
                bookingId: booking._id,
                reminderKey: `provider_pickup_handover_overdue_${item._id}`,
              },
            );
          }
        }
      }

      // --- B. Return Reminders (24h and 2h before returnTime) ---
      if (
        returnTime &&
        (booking.status === BookingStatus.PickedUp ||
          booking.status === BookingStatus.InProgress)
      ) {
        const msUntilReturn = returnTime.getTime() - now.getTime();
        const hoursUntilReturn = msUntilReturn / (1000 * 60 * 60);

        // 24h return reminder (18h to 36h window)
        if (hoursUntilReturn >= 18 && hoursUntilReturn <= 36) {
          const key = `return_24h_${item._id}`;
          const exists = await this.notificationModel.findOne({
            userId: new Types.ObjectId(customerId),
            'metadata.reminderKey': key,
          });
          if (!exists) {
            const depositStr = (
              booking.pricingSummary?.depositTotal || 0
            ).toLocaleString('vi-VN');
            await this.notificationsService.createNotification(
              customerId,
              'Nhắc nhở: Hạn trả áo dài ngày mai',
              `Đơn hàng ${booking.bookingCode} sẽ đến hạn trả áo dài vào ngày ${returnTime.toLocaleDateString('vi-VN')}. Vui lòng hoàn trả áo đúng hạn để nhận lại 100% tiền cọc (${depositStr}đ)!`,
              NotificationType.Booking,
              { bookingId: booking._id, reminderKey: key },
            );
          }
        }

        // 2h return reminder (1h to 3h window)
        if (hoursUntilReturn >= 1.0 && hoursUntilReturn <= 3.0) {
          const key = `return_2h_${item._id}`;
          const exists = await this.notificationModel.findOne({
            userId: new Types.ObjectId(customerId),
            'metadata.reminderKey': key,
          });
          if (!exists) {
            await this.notificationsService.createNotification(
              customerId,
              'Nhắc nhở: Sắp hết hạn thuê áo dài (còn 2 tiếng)',
              `Đơn hàng ${booking.bookingCode} chỉ còn 2 tiếng nữa là đến hạn hoàn trả áo dài. Vui lòng hoàn trả trước giờ hẹn để tránh phát sinh phụ phí trễ hạn!`,
              NotificationType.Booking,
              { bookingId: booking._id, reminderKey: key },
            );
          }
        }

        // --- C. Overdue Return Alert (Quá hạn trả áo) ---
        if (
          (booking.status === BookingStatus.PickedUp ||
            booking.status === BookingStatus.InProgress) &&
          now.getTime() > returnTime.getTime()
        ) {
          const todayKey = `overdue_return_${item._id}_${now.toISOString().split('T')[0]}`;
          const exists = await this.notificationModel.findOne({
            userId: new Types.ObjectId(customerId),
            'metadata.reminderKey': todayKey,
          });
          if (!exists) {
            await this.notificationsService.createNotification(
              customerId,
              'Cảnh báo: Đơn hàng quá hạn trả áo dài',
              `Đơn hàng ${booking.bookingCode} đã quá thời hạn trả áo dài. Vui lòng liên hệ cửa hàng hoặc hoàn trả ngay hôm nay để tránh bị trừ phí trễ hạn từ tiền cọc.`,
              NotificationType.Booking,
              { bookingId: booking._id, reminderKey: todayKey },
            );
          }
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
              await this.notificationsService.createNotificationOnce(
                booking.customerId.toString(),
                `auto_dispute_customer_${booking._id}`,
                'Tranh chấp tự động - Quá giờ chụp',
                `Đơn hàng ${booking.bookingCode} đã tự động chuyển sang Tranh Chấp do quá thời gian chụp 2 tiếng. Admin sẽ hỗ trợ kiểm tra & hoàn tiền nếu có sự cố.`,
                NotificationType.Booking,
                { bookingId: booking._id },
              );

              const providerId = booking.providerIds?.[0];
              if (providerId) {
                const provider = await this.providerModel
                  .findById(providerId)
                  .select('userId')
                  .lean();
                if (provider?.userId) {
                  await this.notificationsService.createNotificationOnce(
                    provider.userId.toString(),
                    `auto_dispute_provider_${booking._id}`,
                    'Đơn chụp ảnh đã chuyển sang tranh chấp',
                    `Đơn hàng ${booking.bookingCode} đã tự động chuyển sang Tranh chấp vì quá giờ chụp 2 tiếng nhưng buổi chụp chưa được bắt đầu. Vui lòng kiểm tra và cung cấp thông tin cho Admin.`,
                    NotificationType.Booking,
                    { bookingId: booking._id },
                  );
                }
              }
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
   * Handles the two shop-side failure cases: the shop has not prepared the
   * rental, or marked it ready without uploading handover evidence.
   * Existing rentals more than 48 hours past pickup remain untouched.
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

      const bookingIds = candidates.map((booking) => booking._id);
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
        const bookingItems = itemsByBooking.get(key) || [];
        bookingItems.push(item);
        itemsByBooking.set(key, bookingItems);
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

        // Preserve the current branch's migration guard for test/legacy data.
        if (
          !sla.earliestPickupTime ||
          now.getTime() - sla.earliestPickupTime.getTime() >
            RENTAL_PICKUP_AUTOMATION_WINDOW_MS
        ) {
          continue;
        }

        if (sla.isHardOverdueForAutoRefund) {
          try {
            await this.bookingStatusService.autoRefundUnpreparedOverdueRental(
              booking._id.toString(),
            );
            this.logger.log(
              `Auto-refunded unprepared overdue rental booking ${booking.bookingCode}.`,
            );
          } catch (refundError) {
            this.logger.error(
              `Failed auto-refund for unprepared overdue booking ${booking.bookingCode}:`,
              refundError,
            );
          }
          continue;
        }

        if (!sla.isProviderWarningDue) continue;

        const customerId = (
          (booking.customerId as any)?._id || booking.customerId
        )?.toString();
        if (customerId) {
          try {
            await this.notifyOnce(
              customerId,
              `unprepared_warn_customer_${booking._id}`,
              'Cảnh báo: Shop chưa chuẩn bị áo dài đúng hẹn',
              `Đơn hàng ${booking.bookingCode} đã quá giờ nhận đồ nhưng Cửa hàng chưa xác nhận chuẩn bị / bàn giao. Bạn có thể bấm "Yêu cầu hoàn tiền 100%" trong trang chi tiết đơn hàng nếu không muốn chờ thêm.`,
              booking._id,
              {
                targetRole: 'customer',
                slaEvent: 'UNPREPARED_HANDOVER_WARNING',
              },
            );
          } catch (error) {
            this.logger.warn(
              `Failed unprepared warning notification to customer for ${booking.bookingCode}:`,
              error,
            );
          }
        }

        for (const providerId of sla.awaitingProviderIds) {
          const shopUserId = await this.resolveProviderUserId(providerId);
          if (!shopUserId) continue;
          try {
            await this.notifyOnce(
              shopUserId,
              `unprepared_warn_provider_${booking._id}_${providerId}`,
              'Khẩn: Đơn hàng quá giờ nhận nhưng chưa chuẩn bị áo dài',
              `Đơn hàng ${booking.bookingCode} đã quá giờ hẹn nhận đồ nhưng bạn chưa xác nhận chuẩn bị / gửi ảnh bàn giao. Khách hàng hiện có quyền tự yêu cầu hoàn tiền 100%.`,
              booking._id,
              {
                targetRole: 'provider',
                slaEvent: 'UNPREPARED_HANDOVER_WARNING',
              },
            );
          } catch (error) {
            this.logger.warn(
              `Failed unprepared warning notification to provider for ${booking.bookingCode}:`,
              error,
            );
          }
        }
      }
    } catch (error) {
      this.logger.error(
        'processUnpreparedOverdueRentals cron job failed:',
        error,
      );
    }
  }
}
