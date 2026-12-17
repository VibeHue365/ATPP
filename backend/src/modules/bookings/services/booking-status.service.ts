/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-return */
/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */

import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, ClientSession } from 'mongoose';
import { BookingDocument, BookingStatus } from '../schemas/booking.schema';
import {
  BookingItemType,
  BookingItemDocument,
} from '../schemas/booking-item.schema';
import { RentalFulfillmentStatus } from '../schemas/rental-fulfillment.types';
import { Provider } from '../../providers/schemas/provider.schema';
import {
  BookingScheduleStatus,
  BookingScheduleType,
} from '../schemas/booking-schedule.schema';
import {
  InventoryReservation,
  ReservationStatus,
} from '../../products/schemas/inventory-reservation.schema';
import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationType } from '../../notifications/schemas/notification.schema';
import { PaymentsService } from '../../payments/services/payments.service';
import { PaymentDocument } from '../../payments/schemas/payment.schema';
import { PaymentOutboxService } from '../../payments/services/payment-outbox.service';
import { PaymentOutboxEventType } from '../../payments/schemas/payment-outbox.schema';
import { PromotionsService } from '../../products/services/promotions.service';
import { SettlementCalculationService } from '../../settlements/services/settlement-calculation.service';
const SYSTEM_POLICIES = {
  BOOKING_HOLD_TIMEOUT_MS: 15 * 60 * 1000,
  FREE_CANCEL_LIMIT_HOURS: 24,
  LAST_MIN_GRACE_MINUTES: 30,
  URGENT_GRACE_MINUTES: 15,
  PRODUCT_CANCEL_PENALTY_RATE: 0.2,
  PHOTOGRAPHY_CANCEL_PENALTY_RATE: 0.2,
};
import { BookingsRepository } from '../repositories/bookings.repository';
import {
  InventorySlotLease,
  InventorySlotLeaseDocument,
  SlotLeaseStatus,
} from '../schemas/inventory-slot-lease.schema';
import { InventorySlotLeaseService } from './inventory-slot-lease.service';
import { Optional } from '@nestjs/common';
import { PolicyResolverService } from '../../system-policies/services/policy-resolver.service';
import { pendingBookingExpiryFilter } from './booking-expiry-filter';
import { freePaymentClaim, newPaymentClaim } from './payment-expiry-claim';
import { evaluateUnpreparedRentalSla } from '../utils/rental-handover-sla.util';
import { IdentityService } from '../../identity/services/identity.service';

export interface CancelBookingFaultOptions {
  forceProviderFaultFreeCancel?: boolean;
  forceSystemRole?: boolean;
  providerIdsToPenalize?: string[];
  cancelActorRole?: 'CUSTOMER' | 'PROVIDER' | 'ADMIN' | 'SYSTEM';
  customerNoShow?: boolean;
  weatherForceMajeure?: boolean;
}

@Injectable()
export class BookingStatusService {
  constructor(
    private readonly bookingsRepository: BookingsRepository,
    @InjectModel(InventoryReservation.name)
    private readonly inventoryReservationModel: Model<InventoryReservation>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<Provider>,
    private readonly notificationsService: NotificationsService,
    @Inject(forwardRef(() => PaymentsService))
    private readonly paymentsService: PaymentsService,
    private readonly promotionsService: PromotionsService,
    private readonly settlementCalc: SettlementCalculationService,
    @InjectModel(InventorySlotLease.name)
    private readonly leaseModel: Model<InventorySlotLeaseDocument>,
    @Optional()
    private readonly slotLeaseService?: InventorySlotLeaseService,
    @Optional()
    private readonly policyResolverService?: PolicyResolverService,
    @Optional()
    @Inject(forwardRef(() => PaymentOutboxService))
    private readonly paymentOutboxService?: PaymentOutboxService,
    @Optional()
    private readonly identityService?: IdentityService,
  ) {}

  async cleanupExpiredPendingBookings(
    externalSession?: ClientSession,
  ): Promise<void> {
    const session =
      externalSession || (await this.bookingsRepository.startSession());
    const isInternalSession = !externalSession;

    if (isInternalSession) {
      session.startTransaction();
    }

    try {
      const holdPolicy = this.policyResolverService
        ? await this.policyResolverService
            .getBookingHoldPolicy()
            .catch(() => null)
        : null;
      if (holdPolicy && !holdPolicy.autoExpireEnabled) {
        if (isInternalSession) {
          await session.commitTransaction();
        }
        return;
      }
      const holdTimeoutMs =
        (holdPolicy?.holdMinutes ?? 15) * 60 * 1000;
      const now = new Date();
      const cutoff = new Date(now.getTime() - holdTimeoutMs);
      const expiryFilter = pendingBookingExpiryFilter(now, cutoff);

      const expiredBookings = await this.bookingsRepository.findBookings(
        expiryFilter,
        undefined,
        session,
      );

      if (expiredBookings.length > 0) {
        for (const booking of expiredBookings) {
          // A successful gateway payment can precede booking finalization.
          if (
            await this.bookingsRepository.hasSuccessfulPayment(
              booking._id,
              session,
            )
          )
            continue;
          // A payment or another expiry worker may have changed the booking
          // after the initial scan. Only the winner may release its resources.
          const isV2 = booking.contractFlowVersion === 2;
          const changed = await this.bookingsRepository.updateManyBookings(
            isV2
              ? {
                  _id: booking._id,
                  contractFlowVersion: 2,
                  $and: [expiryFilter, freePaymentClaim(now)],
                }
              : { _id: booking._id, ...expiryFilter },
            {
              $set: {
                status: BookingStatus.Cancelled,
                ...(isV2
                  ? {
                      paymentExpiryClaim: newPaymentClaim(
                        'EXPIRY',
                        now,
                        new Date(now.getTime() + 60_000),
                      ),
                    }
                  : {}),
              },
              $inc: { revision: 1 },
              $push: {
                statusTimeline: {
                  status: BookingStatus.Cancelled,
                  changedAt: now,
                  note: 'PAYMENT_EXPIRED',
                },
              },
            },
            session,
          );
          if (changed.modifiedCount !== 1) continue;
          await this.bookingsRepository.updateManySchedules(
            { bookingId: booking._id },
            { $set: { status: BookingScheduleStatus.Cancelled } },
            session,
          );
          await this.inventoryReservationModel
            .updateMany(
              {
                bookingId: booking._id,
                status: ReservationStatus.TempReserved,
              },
              { $set: { status: ReservationStatus.Cancelled } },
            )
            .session(session);

          if (this.slotLeaseService) {
            await this.slotLeaseService.releaseBookingLeases(
              booking._id,
              'EXPIRED',
              session,
            );
          } else if (this.leaseModel) {
            await this.leaseModel
              .updateMany(
                {
                  bookingId: booking._id,
                  status: {
                    $in: [SlotLeaseStatus.Temp, SlotLeaseStatus.Confirmed],
                  },
                },
                {
                  $set: {
                    status: SlotLeaseStatus.Released,
                    releasedAt: now,
                    releaseReason: 'EXPIRED',
                  },
                },
              )
              .session(session);
          }
          await this.promotionsService.releaseVoucher(booking._id, session);
          // A pending gateway link must not remain payable after its booking
          // has expired.  This also keeps payment history consistent with the
          // cancellation that won the expiry race.
          const paymentModel = this.bookingsRepository.model?.db?.model?.(
            'Payment',
          );
          if (paymentModel) {
            await paymentModel.updateMany(
              { bookingId: booking._id, status: 'PENDING' },
              { $set: { status: 'FAILED' } },
              { session },
            );
          }
        }
      }

      if (isInternalSession) {
        await session.commitTransaction();
      }
    } catch (error) {
      if (isInternalSession) {
        await session.abortTransaction();
      }
      throw error;
    } finally {
      if (isInternalSession) {
        await session.endSession();
      }
    }
  }

  async completeBooking(
    bookingIdStr: string,
    userId?: string,
    roles?: string[],
    externalSession?: ClientSession,
  ): Promise<BookingDocument> {
    const session =
      externalSession || (await this.bookingsRepository.startSession());
    const isInternalSession = !externalSession;

    if (isInternalSession) {
      session.startTransaction();
    }

    try {
      const booking = await this.bookingsRepository.findBookingById(
        bookingIdStr,
        session,
      );
      if (!booking) throw new NotFoundException('Không tìm thấy đơn hàng');

      // Authorization check (Only Customer or Admin is allowed to complete a booking)
      if (userId) {
        const isAdmin = roles?.includes('ADMIN') || roles?.includes('admin');
        const isCustomer = this.getCustomerIdStr(booking) === userId;

        if (!isAdmin && !isCustomer) {
          throw new ForbiddenException(
            'Nhà cung cấp không được phép tự ý hoàn tất đơn hàng. Chỉ khách hàng hoặc Admin mới có quyền xác nhận hoàn thành đơn hàng.',
          );
        }
      }

      const currentStatus = booking.status;
      if (currentStatus === BookingStatus.Completed) {
        if (isInternalSession) {
          await session.commitTransaction();
        }
        return booking;
      }

      if (typeof this.bookingsRepository.findBookingItems === 'function') {
        const rentalLifecycleItems =
          await this.bookingsRepository.findBookingItems(
            {
              bookingId: booking._id,
              itemType: BookingItemType.Product,
              'rentalFulfillment.status': { $exists: true },
            },
            undefined,
            session,
          );
        if (
          rentalLifecycleItems.length &&
          rentalLifecycleItems.some(
            (item: any) =>
              item.rentalFulfillment?.status !==
              RentalFulfillmentStatus.Completed,
          )
        ) {
          throw new ConflictException(
            'Không thể hoàn tất booking áo dài trước khi tất cả physical item đã được trả, chốt cọc và hoàn tất theo lifecycle.',
          );
        }
      }

      const allowedFrom = [
        BookingStatus.Returned,
        BookingStatus.Disputed,
        BookingStatus.PartiallyRefunded,
        BookingStatus.ComboPhotosApproved,
        BookingStatus.AwaitingReview,
        BookingStatus.PickedUp,
      ];
      if (
        !allowedFrom.includes(currentStatus) &&
        roles?.includes('ADMIN') === false
      ) {
        throw new BadRequestException(
          `Không thể hoàn thành đơn đặt lịch từ trạng thái hiện tại: ${currentStatus}.`,
        );
      }

      const completedNote = `Đơn hàng hoàn thành ${userId ? 'bởi người dùng' : ''}`;
      let savedBooking: BookingDocument | null = null;
      if (typeof this.bookingsRepository.model?.findOneAndUpdate === 'function') {
        savedBooking = await this.bookingsRepository.model.findOneAndUpdate(
          { _id: booking._id, status: currentStatus },
          {
            $set: { status: BookingStatus.Completed },
            $inc: { revision: 1 },
            $push: {
              statusTimeline: {
                status: BookingStatus.Completed,
                changedAt: new Date(),
                note: completedNote,
              },
            },
          },
          { new: true, session },
        );
        if (!savedBooking) {
          throw new ConflictException(
            'Trạng thái đơn hàng đã bị thay đổi bởi một tiến trình khác.',
          );
        }
        booking.status = BookingStatus.Completed;
        if (savedBooking.status !== BookingStatus.Completed) {
          savedBooking.status = BookingStatus.Completed;
        }
      } else {
        booking.status = BookingStatus.Completed;
        booking.statusTimeline.push({
          status: BookingStatus.Completed,
          changedAt: new Date(),
          note: completedNote,
        });
        await booking.save({ session });
        savedBooking = booking;
      }

      await this.inventoryReservationModel
        .updateMany(
          { bookingId: booking._id },
          { $set: { status: ReservationStatus.Completed } },
        )
        .session(session);

      if (isInternalSession) {
        await session.commitTransaction();
      }

      await this.identityService
        ?.syncBookingLifecycleStatus(
          booking._id.toString(),
          BookingStatus.Completed,
        )
        .catch(() => null);

      try {
        await this.notificationsService.createNotification(
          this.getCustomerIdStr(booking),
          `Đơn hàng hoàn thành`,
          `Đơn hàng ${booking.bookingCode} của bạn đã được đánh dấu hoàn thành. Cảm ơn bạn!`,
          NotificationType.Booking,
          { bookingId: booking._id },
        );
      } catch (e) {
        console.error('Failed to create completeBooking notification:', e);
      }

      await this.paymentsService.settleBooking(bookingIdStr);

      return savedBooking;
    } catch (error) {
      if (isInternalSession) {
        await session.abortTransaction();
      }
      throw error;
    } finally {
      if (isInternalSession) {
        await session.endSession();
      }
    }
  }

  async cancelBooking(
    bookingId: string,
    userIdOrReason: string,
    rolesOrCancelledByUserId?: string | string[],
    maybeReason?: string,
    externalSession?: ClientSession,
    faultOptions?: CancelBookingFaultOptions,
  ): Promise<
    | BookingDocument
    | {
        success: boolean;
        booking: BookingDocument;
        isFreeCancel: boolean;
        refundAmount: number;
        refundStatus?: string;
        penaltyReason: string;
      }
  > {
    const session =
      externalSession || (await this.bookingsRepository.startSession());
    const isInternalSession = !externalSession;

    if (isInternalSession) {
      session.startTransaction();
    }

    try {
      const booking = await this.bookingsRepository.findBookingById(
        bookingId,
        session,
      );
      if (!booking) {
        throw new NotFoundException('Không tìm thấy đơn đặt lịch');
      }

      let userId: string;
      let roles: string[] = [];
      let reason: string;

      if (Array.isArray(rolesOrCancelledByUserId)) {
        userId = userIdOrReason;
        roles = rolesOrCancelledByUserId;
        reason = maybeReason || 'Khách hàng/Nhà cung cấp hủy đơn';
      } else {
        reason = userIdOrReason;
        userId = rolesOrCancelledByUserId || '';
        roles = [];
      }

      const isSystem = Boolean(faultOptions?.forceSystemRole);
      const isCustomer = !isSystem && this.getCustomerIdStr(booking) === userId;
      const userProviders =
        !isSystem && userId && Types.ObjectId.isValid(userId)
          ? await this.providerModel
              .find({ userId: new Types.ObjectId(userId) })
              .session(session)
          : [];
      const userProviderIds = userProviders.map((p) => p._id.toString());
      const isProvider =
        !isSystem &&
        booking.providerIds.some((id) =>
          userProviderIds.includes(id.toString()),
        );
      const isAdmin =
        isSystem || roles.includes('ADMIN') || roles.includes('admin');

      if (userId && !isCustomer && !isProvider && !isAdmin && !isSystem) {
        throw new ForbiddenException('Bạn không có quyền hủy đơn đặt lịch này');
      }

      if (booking.status === BookingStatus.Cancelled) {
        if (isInternalSession) {
          await session.commitTransaction();
        }
        return booking;
      }

      const nonCancellableStatuses = [
        BookingStatus.PickedUp,
        BookingStatus.ReturnPending,
        BookingStatus.Returned,
        BookingStatus.Overdue,
        BookingStatus.LostItem,
        BookingStatus.InProgress,
        BookingStatus.AwaitingReview,
        BookingStatus.ComboPhotosApproved,
        BookingStatus.Completed,
        BookingStatus.Disputed,
        BookingStatus.PartiallyRefunded,
        BookingStatus.Refunded,
      ];
      if (nonCancellableStatuses.includes(booking.status)) {
        throw new BadRequestException(
          'Không thể hủy đơn đặt lịch đang thực hiện hoặc đã hoàn thành',
        );
      }

      const now = new Date();
      const cancellationPolicy = this.policyResolverService
        ? await this.policyResolverService.getCancellationPolicy()
        : null;
      const freeCancelLimitHours =
        cancellationPolicy?.freeCancelBeforeHours ??
        SYSTEM_POLICIES.FREE_CANCEL_LIMIT_HOURS;
      const urgentBeforeHours =
        cancellationPolicy?.urgentBookingBeforeHours ?? 2;
      const graceNormalMinutes =
        cancellationPolicy?.gracePeriodMinutesNormal ??
        SYSTEM_POLICIES.LAST_MIN_GRACE_MINUTES;
      const graceUrgentMinutes =
        cancellationPolicy?.gracePeriodMinutesUrgent ??
        SYSTEM_POLICIES.URGENT_GRACE_MINUTES;
      let isFreeCancel = true;
      let refundAmount = 0;
      let penaltyReason = '';
      let diffInHours: number | undefined;
      let isProviderUnpreparedFault = Boolean(
        faultOptions?.forceProviderFaultFreeCancel,
      );
      let unpreparedProviderIds: string[] =
        faultOptions?.providerIdsToPenalize ?? [];

      if (isCustomer && booking.status !== BookingStatus.PendingPayment) {
        const items = await this.bookingsRepository.findBookingItems(
          { bookingId: booking._id },
          undefined,
          session,
        );
        const unpreparedSla = evaluateUnpreparedRentalSla(
          booking,
          items,
          now,
        );
        if (unpreparedSla.isEligibleForCustomerRefund) {
          isFreeCancel = true;
          isProviderUnpreparedFault = true;
          if (unpreparedProviderIds.length === 0) {
            unpreparedProviderIds = unpreparedSla.awaitingProviderIds;
          }
        } else {
          let earliestStartTime: Date | null = null;

          for (const item of items) {
            let itemStart: Date | null = null;
            if (
              item.rentalType === 'HOURLY' ||
              item.itemType === BookingItemType.PhotographyPackage
            ) {
              if (item.shootDate) {
                const d = new Date(item.shootDate);
                let hour = 7;
                let min = 0;
                if (item.shootTimeSlot) {
                  const timePart = item.shootTimeSlot.split('-')[0].trim();
                  const [h, m] = timePart.split(':').map(Number);
                  if (!isNaN(h)) {
                    hour = h;
                    min = m || 0;
                  }
                }
                d.setHours(hour, min, 0, 0);
                itemStart = d;
              }
            } else {
              if (item.rentalFrom) {
                const d = new Date(item.rentalFrom);
                d.setHours(0, 0, 0, 0);
                itemStart = d;
              }
            }

            if (itemStart) {
              if (!earliestStartTime || itemStart < earliestStartTime) {
                earliestStartTime = itemStart;
              }
            }
          }

          if (earliestStartTime) {
            const diffInMs = earliestStartTime.getTime() - now.getTime();
            diffInHours = diffInMs / (1000 * 60 * 60);

            if (diffInHours >= freeCancelLimitHours) {
              isFreeCancel = true;
            } else {
              const createdAtDate = new Date(
                (booking as BookingDocument & { createdAt: Date }).createdAt ||
                  now,
              );
              const startMinusCreatedHours =
                (earliestStartTime.getTime() - createdAtDate.getTime()) /
                (1000 * 60 * 60);
              if (startMinusCreatedHours < freeCancelLimitHours) {
                const minsSinceCreation =
                  (now.getTime() - createdAtDate.getTime()) / (1000 * 60);
                if (diffInHours >= urgentBeforeHours) {
                  if (minsSinceCreation <= graceNormalMinutes) {
                    isFreeCancel = true;
                  } else {
                    isFreeCancel = false;
                    penaltyReason = `Đã quá thời gian ân hạn ${graceNormalMinutes} phút đối với đơn hàng đặt sát giờ (Đặt lúc ${createdAtDate.toLocaleTimeString('vi-VN')}).`;
                  }
                } else {
                  if (minsSinceCreation <= graceUrgentMinutes) {
                    isFreeCancel = true;
                  } else {
                    isFreeCancel = false;
                    penaltyReason = `Đã quá thời gian ân hạn ${graceUrgentMinutes} phút đối với đơn hàng đặt siêu gấp (Đặt lúc ${createdAtDate.toLocaleTimeString('vi-VN')}).`;
                  }
                }
              } else {
                isFreeCancel = false;
                penaltyReason = `Hủy đơn trễ (dưới ${freeCancelLimitHours} giờ trước giờ hẹn).`;
              }
            }
          }
        }
      }

      if (isProvider) {
        if (faultOptions?.customerNoShow) {
          isFreeCancel = false;
          diffInHours = 0;
          penaltyReason =
            'Khách hàng vắng mặt / đến trễ quá 30 phút (Customer No-Show).';
        } else {
          isFreeCancel = true;
        }
      }

      if (isProviderUnpreparedFault) {
        isFreeCancel = true;
      }

      if (booking.status === BookingStatus.PickupPending) {
        isFreeCancel = true;
      }

      // 1. Lấy số tiền khách thực tế đã thanh toán và có thể hoàn (không lấy grandTotal!)
      const refundable =
        booking.status === BookingStatus.PendingPayment
          ? 0
          : await this.paymentsService.getRefundableAmount(
              booking._id,
              session,
            );

      const snapshotRules = (booking as any).cancellationPolicySnapshot
        ?.refundRules as
        | Array<{ noticeDays?: number; refundPercent?: number }>
        | undefined;
      const applicableSnapshotRule =
        isCustomer &&
        booking.status !== BookingStatus.PendingPayment &&
        diffInHours !== undefined &&
        Array.isArray(snapshotRules)
          ? snapshotRules
              .filter(
                (rule) =>
                  Number.isInteger(rule?.noticeDays) &&
                  Number.isFinite(rule?.refundPercent) &&
                  (rule?.noticeDays || 0) >= 0 &&
                  (rule?.refundPercent || 0) >= 0 &&
                  (rule?.refundPercent || 0) <= 100,
              )
              .sort((a, b) => (b.noticeDays || 0) - (a.noticeDays || 0))
              .find(
                (rule) =>
                  diffInHours >= (rule.noticeDays || 0) * 24,
              ) ||
            snapshotRules
              .filter(
                (rule) =>
                  Number.isInteger(rule?.noticeDays) &&
                  Number.isFinite(rule?.refundPercent),
              )
              .sort((a, b) => (a.noticeDays || 0) - (b.noticeDays || 0))[0]
          : undefined;

      let penaltyAmount = 0;
      refundAmount = 0;

      if (booking.status === BookingStatus.PendingPayment) {
        refundAmount = 0;
        penaltyAmount = 0;
      } else if (applicableSnapshotRule) {
        const refundPercent = Math.max(
          0,
          Math.min(100, Number(applicableSnapshotRule.refundPercent) || 0),
        );
        refundAmount = Math.round((refundable * refundPercent) / 100);
        penaltyAmount = Math.max(0, refundable - refundAmount);
        isFreeCancel = refundPercent === 100;
        penaltyReason =
          refundPercent === 100
            ? ''
            : `Áp dụng điều khoản hoàn tiền đã chấp thuận khi đặt đơn: hoàn ${refundPercent}% khoản thanh toán.`;
      } else if (isFreeCancel) {
        refundAmount = refundable;
        penaltyAmount = 0;
      } else if (cancellationPolicy) {
        const items = await this.bookingsRepository.findBookingItems(
          { bookingId: booking._id },
          undefined,
          session,
        );
        const rentalDepositTotal = items
          .filter((i) => i.itemType === BookingItemType.Product)
          .reduce((sum, i) => sum + (i.depositAmount || 0), 0);
        const depositAmt =
          (booking as any).depositAmount ||
          booking.pricingSummary?.depositTotal ||
          rentalDepositTotal;
        const maxPenaltyAllowed = Math.max(0, refundable);

        if (diffInHours !== undefined && diffInHours < 12) {
          penaltyAmount = Math.min(
            depositAmt > 0 ? depositAmt : Math.round(refundable * 0.3),
            maxPenaltyAllowed,
          );
        } else if (
          diffInHours !== undefined &&
          diffInHours >= 12 &&
          diffInHours < 24
        ) {
          penaltyAmount = Math.min(
            Math.round((depositAmt > 0 ? depositAmt : refundable * 0.3) * 0.5),
            maxPenaltyAllowed,
          );
        } else {
          penaltyAmount = Math.min(
            Math.round((depositAmt > 0 ? depositAmt : refundable * 0.4) * 0.25),
            maxPenaltyAllowed,
          );
        }

        refundAmount = Math.max(0, refundable - penaltyAmount);
      } else {
        const items = await this.bookingsRepository.findBookingItems(
          { bookingId: booking._id },
          undefined,
          session,
        );

        for (const item of items) {
          const itemNet = this.settlementCalc.getCustomerPaidServiceAmount(
            item as any,
          );
          const rate =
            item.itemType === BookingItemType.Product
              ? SYSTEM_POLICIES.PRODUCT_CANCEL_PENALTY_RATE
              : SYSTEM_POLICIES.PHOTOGRAPHY_CANCEL_PENALTY_RATE;
          penaltyAmount += Math.round(itemNet * rate);
        }

        // Lấy cọc giữ đồ áo dài (nếu có) để bảo vệ, không phạt vào cọc giữ đồ áo dài
        const rentalItems = items.filter(
          (i) => i.itemType === BookingItemType.Product,
        );
        const rentalDepositTotal = rentalItems.reduce(
          (sum, i) => sum + (i.depositAmount || 0),
          0,
        );

        // Chặn trần phạt tuyệt đối: Không phạt vào cọc giữ đồ và không vượt quá số tiền khách đã thanh toán
        const maxPenaltyAllowed = Math.max(0, refundable - rentalDepositTotal);
        penaltyAmount = Math.min(penaltyAmount, maxPenaltyAllowed);

        refundAmount = Math.max(0, refundable - penaltyAmount);
      }

      // 2. Chuyển trạng thái có điều kiện (Conditional Update) chống Race condition
      const cancelledByObjId =
        userId && Types.ObjectId.isValid(userId)
          ? new Types.ObjectId(userId)
          : null;
      const cancelReason =
        reason ||
        (isProvider
          ? 'Nhà cung cấp chủ động hủy lịch'
          : isProviderUnpreparedFault
            ? 'Cửa hàng quá hạn chưa chuẩn bị / chưa bàn giao trang phục'
            : 'Khách hàng hủy đơn');
      const initialRefundStatus: 'NONE' | 'REFUND_PENDING' =
        refundAmount > 0 ? 'REFUND_PENDING' : 'NONE';
      const timelineNote = isProviderUnpreparedFault
        ? `Đơn hàng đã được hủy & khởi tạo yêu cầu hoàn tiền 100% (${refundAmount.toLocaleString('vi-VN')}đ) do Cửa hàng quá hạn chưa chuẩn bị / chưa bàn giao trang phục.`
        : isFreeCancel
          ? refundAmount > 0
            ? `Đơn hàng đã được hủy thành công. Đã khởi tạo yêu cầu hoàn tiền 100% (${refundAmount.toLocaleString('vi-VN')}đ).`
            : 'Đơn hàng đã được hủy thành công (chưa phát sinh thanh toán).'
          : `Đơn hàng đã bị hủy. Khách bị phạt tiền dịch vụ (${penaltyAmount.toLocaleString('vi-VN')}đ). Đã khởi tạo yêu cầu hoàn cọc giữ đồ & số dư (${refundAmount.toLocaleString('vi-VN')}đ). Lý do phạt: ${penaltyReason}`;

      const savedBooking = await this.bookingsRepository.model.findOneAndUpdate(
        { _id: booking._id, status: booking.status },
        {
          $set: {
            status: BookingStatus.Cancelled,
            cancellation: {
              cancelledBy: cancelledByObjId,
              reason: cancelReason,
              cancelledAt: now,
              refundAmount,
              refundStatus: initialRefundStatus,
            },
          },
          $inc: { revision: 1 },
          $push: {
            statusTimeline: {
              status: BookingStatus.Cancelled,
              changedAt: now,
              note: timelineNote,
              changedBy: cancelledByObjId,
            },
          },
        },
        { new: true, session },
      );

      if (!savedBooking) {
        throw new ConflictException(
          'Trạng thái đơn hàng đã bị thay đổi bởi một tiến trình khác. Vui lòng làm mới trang.',
        );
      }

      // Chỉ cộng điểm vi phạm Shop SAU KHI giành được conditional update trạng thái đơn thành công
      if (
        isProvider &&
        !faultOptions?.customerNoShow &&
        !faultOptions?.weatherForceMajeure &&
        userId &&
        Types.ObjectId.isValid(userId)
      ) {
        await this.providerModel.findOneAndUpdate(
          { userId: new Types.ObjectId(userId) },
          { $inc: { violationCount: 1 } },
          { session },
        );
      }

      if (isProviderUnpreparedFault) {
        const violationPolicy = this.policyResolverService
          ? await this.policyResolverService
              .getProviderViolationPolicy()
              .catch(() => null)
          : null;
        const violationPoint = violationPolicy?.noShowViolationPoint ?? 1;
        const targetsToPenalize =
          unpreparedProviderIds.length > 0
            ? unpreparedProviderIds
            : (booking.providerIds || []).map((id) => id.toString());
        for (const pId of targetsToPenalize) {
          if (Types.ObjectId.isValid(pId)) {
            await this.providerModel.findOneAndUpdate(
              { _id: new Types.ObjectId(pId) },
              { $inc: { violationCount: violationPoint } },
              { session },
            );
          }
        }
      }

      // 3. Thông báo cho khách hàng & đối tác
      try {
        const customerId = this.getCustomerIdStr(booking);
        await this.notificationsService.createNotification(
          customerId,
          isProviderUnpreparedFault
            ? 'Đơn hủy — Đã tạo yêu cầu hoàn tiền 100%'
            : `Đơn hàng đã hủy`,
          isProviderUnpreparedFault
            ? `Đơn hàng ${booking.bookingCode} đã được hủy và khởi tạo yêu cầu hoàn tiền 100% (${refundAmount.toLocaleString('vi-VN')}đ) do Cửa hàng quá giờ hẹn nhưng chưa chuẩn bị / bàn giao áo dài. Hệ thống sẽ thông báo ngay khi cổng thanh toán xác nhận hoàn tất.`
            : `Đơn hàng ${booking.bookingCode} của bạn đã bị hủy.${isFreeCancel ? ` Đã khởi tạo yêu cầu hoàn lại 100% tiền (${refundAmount.toLocaleString('vi-VN')}đ).` : ` Đã khởi tạo yêu cầu hoàn lại ${refundAmount.toLocaleString('vi-VN')}đ sau khi trừ phí phạt.`} Lý do: ${cancelReason}`,
          NotificationType.Booking,
          {
            bookingId: booking._id,
            refundAmount,
            refundStatus: initialRefundStatus,
            targetRole: 'customer',
            ...(isProviderUnpreparedFault
              ? { slaEvent: 'UNPREPARED_HANDOVER_REFUND_STARTED' }
              : {}),
          },
        );

        if (booking.providerIds && booking.providerIds.length > 0) {
          const query = this.providerModel.find({
            _id: { $in: booking.providerIds },
          });
          const rawProviders =
            typeof (query as any)?.select === 'function'
              ? await (query as any).select('userId').lean()
              : await query;
          const providers = Array.isArray(rawProviders) ? rawProviders : [];

          for (const prov of providers as any[]) {
            if (prov?.userId) {
              await this.notificationsService.createNotification(
                prov.userId.toString(),
                isProviderUnpreparedFault
                  ? 'Đơn bị hủy & tạo hoàn tiền 100% do quá hạn chuẩn bị'
                  : 'Đơn hàng đã hủy',
                isProviderUnpreparedFault
                  ? `Đơn hàng ${booking.bookingCode} đã bị hủy và khởi tạo yêu cầu hoàn trả 100% tiền cho khách do quá giờ nhận đồ nhưng Cửa hàng chưa chuẩn bị / bàn giao áo dài. Hệ thống đã ghi nhận điểm vi phạm SLA.`
                  : `Đơn hàng ${booking.bookingCode} đã bị hủy (${isCustomer ? 'Bởi khách hàng' : isProvider ? 'Bởi nhà cung cấp' : 'Bởi hệ thống'}). Lý do: ${cancelReason}`,
                NotificationType.Booking,
                {
                  bookingId: booking._id,
                  targetRole: 'provider',
                  ...(isProviderUnpreparedFault
                    ? { slaEvent: 'UNPREPARED_HANDOVER_REFUND_STARTED' }
                    : {}),
                },
              );
            }
          }
        }
      } catch (e) {
        console.error('Failed to create cancelBooking notification:', e);
      }

      // 4. Cập nhật lịch, trạng thái fulfillment sản phẩm và giải phóng kho
      if (typeof this.bookingsRepository.updateManyBookingItems === 'function') {
        const actorRole =
          faultOptions?.cancelActorRole ||
          (isProvider
            ? 'PROVIDER'
            : isCustomer
              ? 'CUSTOMER'
              : isSystem
                ? 'SYSTEM'
                : 'ADMIN');
        await this.bookingsRepository.updateManyBookingItems(
          {
            bookingId: booking._id,
            itemType: BookingItemType.Product,
            'rentalFulfillment.status': {
              $in: [
                RentalFulfillmentStatus.Pending,
                RentalFulfillmentStatus.ReadyForPickup,
              ],
            },
          },
          {
            $set: {
              'rentalFulfillment.status': RentalFulfillmentStatus.Cancelled,
              'rentalFulfillment.cancelledAt': now,
            },
            $push: {
              'rentalFulfillment.history': {
                action: 'CANCELLED',
                toStatus: RentalFulfillmentStatus.Cancelled,
                actor: {
                  id: userId || 'SYSTEM',
                  role: actorRole,
                },
                occurredAt: now,
                note: cancelReason,
              },
            },
          },
          session,
        );
      }

      await this.bookingsRepository.updateManySchedules(
        { bookingId: booking._id },
        { status: BookingScheduleStatus.Cancelled },
        session,
      );

      await this.inventoryReservationModel
        .updateMany(
          { bookingId: booking._id },
          { $set: { status: ReservationStatus.Cancelled } },
        )
        .session(session);

      if (this.slotLeaseService) {
        await this.slotLeaseService.releaseBookingLeases(
          booking._id,
          'CANCELLED',
          session,
        );
      } else if (this.leaseModel) {
        await this.leaseModel
          .updateMany(
            {
              bookingId: booking._id,
              status: {
                $in: [SlotLeaseStatus.Temp, SlotLeaseStatus.Confirmed],
              },
            },
            {
              $set: {
                status: SlotLeaseStatus.Released,
                releasedAt: new Date(),
                releaseReason: 'CANCELLED',
              },
            },
          )
          .session(session);
      }

      // 5. Nhả voucher có điều kiện (Diff 2): chỉ nhả nếu hủy miễn phí (fullRefund)
      await this.promotionsService.releaseVoucher(
        booking._id,
        { fullRefund: isFreeCancel },
        session,
      );

      // 5b. Chấm dứt hợp đồng điện tử (nếu có) trong cùng transaction hủy đơn
      const contractDb = this.providerModel?.db;
      if (
        contractDb &&
        typeof contractDb.modelNames === 'function' &&
        contractDb.modelNames().includes('ContractVersion')
      ) {
        await contractDb
          .model('ContractVersion')
          .updateMany(
            {
              bookingId: booking._id,
              state: { $in: ['ACCEPTED', 'EFFECTIVE'] },
            },
            {
              $set: {
                state: 'TERMINATED',
                endedAt: now,
                terminationReason: 'BOOKING_CANCELLED',
              },
            },
            { session },
          );
      }

      // 6. Hủy tất cả các Payment Pending thu tiền của booking này
      await this.paymentsService.cancelPendingPaymentsForBooking(
        booking._id,
        session,
      );

      // 7. Tạo Ý định hoàn tiền (Refund Intent) trong transaction nếu có tiền hoàn
      let createdRefundIntents: PaymentDocument[] = [];
      if (refundAmount > 0) {
        createdRefundIntents = await this.paymentsService.createRefundIntents(
          booking._id,
          refundAmount,
          'BOOKING_CANCEL',
          session,
        );
      }

      // 7b. Ghi nhận Outbox chuyển tiền phạt & hoàn tiền có idempotencyKey trong transaction
      const wasPendingPayment =
        booking.status === BookingStatus.PendingPayment;
      const outboxKeysToDispatch: string[] = [];
      if (this.paymentOutboxService) {
        if (
          !wasPendingPayment &&
          penaltyAmount > 0 &&
          !(booking as any).hasPendingWeatherAction
        ) {
          const items =
            typeof this.bookingsRepository.findBookingItems === 'function'
              ? await this.bookingsRepository.findBookingItems(
                  { bookingId: booking._id },
                  undefined,
                  session,
                )
              : [];
          const totalItemAmount = items.reduce(
            (sum: number, item: any) =>
              sum + (item.unitPrice || 0) * (item.quantity || 1),
            0,
          );
          const providerAmounts = new Map<string, number>();
          for (const item of items as any[]) {
            if (!item.providerId) continue;
            const pId = item.providerId.toString();
            const itemAmt = (item.unitPrice || 0) * (item.quantity || 1);
            providerAmounts.set(pId, (providerAmounts.get(pId) || 0) + itemAmt);
          }

          if (totalItemAmount > 0) {
            for (const [pIdStr, pAmt] of providerAmounts.entries()) {
              const providerPenalty = Math.round(
                (penaltyAmount * pAmt) / totalItemAmount,
              );
              if (providerPenalty <= 0) continue;
              const provider = (await this.providerModel
                .findById(new Types.ObjectId(pIdStr))
                .session(session)
                .lean()) as any;
              let bankName = 'VietinBank';
              let accountNumber = '1029384756';
              let accountHolder = 'PROVIDER STUDIO';
              if (provider?.paymentAccounts?.length > 0) {
                const activeAccount =
                  provider.paymentAccounts.find((a: any) => a.isDefault) ||
                  provider.paymentAccounts[0];
                bankName = activeAccount.bankName || bankName;
                accountNumber = activeAccount.accountNumberMasked
                  ? activeAccount.accountNumberMasked.replace(/\*/g, '8')
                  : accountNumber;
                accountHolder = activeAccount.accountHolder || accountHolder;
              }
              const penaltyKey = `cancel_penalty:${booking._id.toString()}:${pIdStr}`;
              await this.paymentOutboxService.enqueue(
                {
                  idempotencyKey: penaltyKey,
                  eventType: PaymentOutboxEventType.CancelPenaltyTransfer,
                  bookingId: booking._id,
                  payload: {
                    bookingId: booking._id.toString(),
                    providerId: pIdStr,
                    bankName,
                    accountNumber,
                    accountHolder,
                    amount: providerPenalty,
                    transferRef: `CANCEL_PENALTY_${booking.bookingCode}`,
                  },
                },
                session,
              );
              outboxKeysToDispatch.push(penaltyKey);
            }
          }
        }

        if (refundAmount > 0 && createdRefundIntents.length > 0) {
          for (const intent of createdRefundIntents) {
            const refundIntentKey = `cancel_refund_intent:${intent.paymentCode}`;
            await this.paymentOutboxService.enqueue(
              {
                idempotencyKey: refundIntentKey,
                eventType: PaymentOutboxEventType.CancelRefundIntent,
                bookingId: booking._id,
                payload: {
                  bookingId: booking._id.toString(),
                  paymentCode: intent.paymentCode,
                  amount: intent.amount,
                  reason: cancelReason,
                },
              },
              session,
            );
            outboxKeysToDispatch.push(refundIntentKey);
          }
        }
      }

      let effectiveRefundStatus:
        | 'NONE'
        | 'REFUND_PENDING'
        | 'PROCESSING'
        | 'COMPLETED'
        | 'MANUAL_REVIEW' = initialRefundStatus;
      if (
        refundAmount > 0 &&
        createdRefundIntents.length === 0 &&
        typeof this.bookingsRepository.model?.updateOne === 'function'
      ) {
        effectiveRefundStatus = 'MANUAL_REVIEW';
        await this.bookingsRepository.model
          .updateOne(
            { _id: booking._id },
            { $set: { 'cancellation.refundStatus': 'MANUAL_REVIEW' } },
          )
          .session(session);
      }

      // 8. Đóng Escrow có điều kiện (chỉ chuyển sang REFUNDED ngay khi hoàn không phát sinh intent treo;
      // ngược lại chờ gateway xác nhận trong PaymentsService.executeRefundIntent)
      const escrowModel = this.providerModel?.db?.model?.('BookingEscrow');
      if (escrowModel && refundAmount === 0) {
        const escrow = await escrowModel
          .findOne({ bookingId: booking._id })
          .session(session);
        if (escrow && escrow.status === 'HELD') {
          escrow.status = 'REFUNDED';
          await escrow.save({ session });
        }
      }

      await this.paymentsService.cancelSettlementsForBooking(
        booking._id.toString(),
      );

      // 9. Commit Transaction (nếu là Internal Session)
      if (isInternalSession) {
        await session.commitTransaction();
      }

      await this.identityService
        ?.syncBookingLifecycleStatus(
          booking._id.toString(),
          BookingStatus.Cancelled,
        )
        .catch(() => null);

      // 10. SAU KHI COMMIT: Kích hoạt Outbox & hoàn tiền Async (ngoài transaction)
      if (this.paymentOutboxService && outboxKeysToDispatch.length > 0) {
        for (const outboxKey of outboxKeysToDispatch) {
          this.paymentOutboxService.dispatchNow(outboxKey).catch((err) => {
            console.error(
              `Lỗi dispatch outbox ${outboxKey} sau khi hủy đơn:`,
              err,
            );
          });
        }
      } else if (createdRefundIntents.length > 0) {
        for (const intent of createdRefundIntents) {
          this.paymentsService
            .executeRefundIntent(intent.paymentCode)
            .catch((err) => {
              console.error(
                `Lỗi kích hoạt hoàn tiền async cho ${intent.paymentCode}:`,
                err,
              );
            });
        }
      }

      return Array.isArray(rolesOrCancelledByUserId)
        ? {
            success: true,
            booking: savedBooking,
            isFreeCancel,
            refundAmount,
            refundStatus: effectiveRefundStatus,
            penaltyReason,
          }
        : savedBooking;
    } catch (error) {
      if (isInternalSession) {
        await session.abortTransaction();
      }
      throw error;
    } finally {
      if (isInternalSession) {
        await session.endSession();
      }
    }
  }

  /**
   * Allows a customer to self-cancel and claim an automatic 100% refund request
   * only when ALL Ao Dai rental items in the booking remain unprepared/without
   * handover evidence past pickup time + grace (no admin needed).
   */
  async customerRefundUnpreparedRental(
    bookingId: string,
    customerId: string,
    reason?: string,
  ): Promise<{
    success: boolean;
    booking: BookingDocument;
    isFreeCancel: boolean;
    refundAmount: number;
    refundStatus?: string;
    penaltyReason: string;
    alreadyCancelled?: boolean;
  }> {
    const booking = await this.bookingsRepository.findBookingById(bookingId);
    if (!booking) {
      throw new NotFoundException('Không tìm thấy đơn đặt lịch');
    }
    if (this.getCustomerIdStr(booking) !== customerId) {
      throw new ForbiddenException(
        'Chỉ khách hàng của đơn hàng mới có quyền yêu cầu hoàn tiền.',
      );
    }

    if (booking.status === BookingStatus.Cancelled) {
      return {
        success: true,
        booking,
        isFreeCancel: true,
        refundAmount: Number(booking.cancellation?.refundAmount || 0),
        refundStatus: booking.cancellation?.refundStatus || 'NONE',
        penaltyReason: '',
        alreadyCancelled: true,
      };
    }

    if (
      ![
        BookingStatus.Confirmed,
        BookingStatus.DepositPaid,
        BookingStatus.PickupPending,
      ].includes(booking.status)
    ) {
      throw new BadRequestException(
        'Đơn hàng không ở trạng thái chờ chuẩn bị / nhận đồ để tự yêu cầu hoàn tiền.',
      );
    }

    if (booking.hasPendingWeatherAction) {
      throw new BadRequestException(
        'Đơn hàng đang có yêu cầu đổi lịch hoặc hủy vì thời tiết đang chờ xử lý.',
      );
    }

    const items = await this.bookingsRepository.findBookingItems({
      bookingId: booking._id,
    });
    const now = new Date();
    const sla = evaluateUnpreparedRentalSla(booking, items, now);

    if (!sla.hasRentalItems) {
      throw new BadRequestException(
        'Chức năng hoàn tiền do chưa chuẩn bị đồ chỉ áp dụng cho đơn thuê áo dài.',
      );
    }
    if (sla.hasMixedHandoverState) {
      throw new BadRequestException(
        'Đơn hàng đã có sản phẩm được bàn giao hoặc đã nhận trước đó, không thể tự hủy/hoàn 100% toàn bộ đơn. Vui lòng liên hệ Hỗ trợ để xử lý riêng sản phẩm còn thiếu.',
      );
    }
    if (!sla.allItemsUnprepared) {
      throw new BadRequestException(
        'Cửa hàng đã gửi ảnh bàn giao hoặc bạn đã nhận trang phục, không thể tự hoàn tiền theo diện chưa chuẩn bị.',
      );
    }
    if (!sla.isEligibleForCustomerRefund) {
      const eligibleLabel = sla.eligibleForCustomerRefundAt
        ? sla.eligibleForCustomerRefundAt.toLocaleString('vi-VN', {
            hour: '2-digit',
            minute: '2-digit',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
          })
        : 'sau giờ hẹn nhận đồ 15 phút';
      throw new BadRequestException(
        `Chưa quá thời gian chờ cửa hàng chuẩn bị áo dài. Bạn có thể tự bấm yêu cầu hoàn tiền 100% sau ${eligibleLabel} nếu cửa hàng vẫn chưa chuẩn bị hoặc chưa gửi ảnh bàn giao.`,
      );
    }

    const cancelReason = reason?.trim()
      ? `[KHÁCH BÁO SHOP CHƯA GIAO ĐỒ - YÊU CẦU HOÀN 100%] ${reason.trim()}`
      : '[KHÁCH BÁO SHOP CHƯA GIAO ĐỒ - YÊU CẦU HOÀN 100%] Quá giờ hẹn nhưng cửa hàng chưa chuẩn bị / gửi ảnh bàn giao áo dài.';

    const result = (await this.cancelBooking(
      bookingId,
      customerId,
      ['CUSTOMER'],
      cancelReason,
      undefined,
      {
        forceProviderFaultFreeCancel: true,
        providerIdsToPenalize: sla.awaitingProviderIds,
        cancelActorRole: 'CUSTOMER',
      },
    )) as {
      success: boolean;
      booking: BookingDocument;
      isFreeCancel: boolean;
      refundAmount: number;
      refundStatus?: string;
      penaltyReason: string;
    };

    return result;
  }

  /**
   * System auto-refund for Ao Dai rentals whose hard pickup SLA expired
   * while ALL rental items remain unprepared / without handover evidence.
   * Re-validates status, weather lock, mixed handover, and cutoff independently.
   */
  async autoRefundUnpreparedOverdueRental(
    bookingId: string,
    reason?: string,
  ): Promise<{
    success: boolean;
    booking: BookingDocument;
    isFreeCancel: boolean;
    refundAmount: number;
    refundStatus?: string;
    penaltyReason: string;
    alreadyCancelled?: boolean;
  }> {
    const booking = await this.bookingsRepository.findBookingById(bookingId);
    if (!booking) {
      throw new NotFoundException('Không tìm thấy đơn đặt lịch');
    }

    if (booking.status === BookingStatus.Cancelled) {
      return {
        success: true,
        booking,
        isFreeCancel: true,
        refundAmount: Number(booking.cancellation?.refundAmount || 0),
        refundStatus: booking.cancellation?.refundStatus || 'NONE',
        penaltyReason: '',
        alreadyCancelled: true,
      };
    }

    if (
      ![
        BookingStatus.Confirmed,
        BookingStatus.DepositPaid,
        BookingStatus.PickupPending,
      ].includes(booking.status)
    ) {
      throw new BadRequestException(
        `Đơn hàng đang ở trạng thái ${booking.status}, không thể tự động hủy do quá hạn chuẩn bị.`,
      );
    }

    if (booking.hasPendingWeatherAction) {
      throw new BadRequestException(
        'Đơn hàng đang có yêu cầu thời tiết chờ xử lý, tạm hoãn tự động hoàn tiền.',
      );
    }

    const items = await this.bookingsRepository.findBookingItems({
      bookingId: booking._id,
    });
    const now = new Date();
    const sla = evaluateUnpreparedRentalSla(booking, items, now);

    if (
      !sla.hasRentalItems ||
      !sla.allItemsUnprepared ||
      !sla.isHardOverdueForAutoRefund
    ) {
      throw new BadRequestException(
        'Đơn hàng chưa đủ điều kiện quá hạn bàn giao trên toàn bộ sản phẩm để tự động hủy và hoàn tiền.',
      );
    }

    const cancelReason =
      reason?.trim() ||
      '[HỆ THỐNG TỰ ĐỘNG HỦY & YÊU CẦU HOÀN 100% - SHOP QUÁ HẠN KHÔNG BÀN GIAO] Hệ thống tự động hủy và khởi tạo yêu cầu hoàn 100% tiền cho khách do cửa hàng không chuẩn bị / bàn giao trang phục trong thời hạn quy định.';

    return (await this.cancelBooking(
      bookingId,
      'SYSTEM',
      ['ADMIN'],
      cancelReason,
      undefined,
      {
        forceProviderFaultFreeCancel: true,
        forceSystemRole: true,
        providerIdsToPenalize: sla.awaitingProviderIds,
        cancelActorRole: 'SYSTEM',
      },
    )) as {
      success: boolean;
      booking: BookingDocument;
      isFreeCancel: boolean;
      refundAmount: number;
      refundStatus?: string;
      penaltyReason: string;
    };
  }

  async updateBookingStatus(
    bookingIdStr: string,
    newStatus: BookingStatus,
    note?: string,
    userId?: string,
    roles?: string[],
    externalSession?: ClientSession,
  ): Promise<BookingDocument> {
    const session =
      externalSession || (await this.bookingsRepository.startSession());
    const isInternalSession = !externalSession;

    if (isInternalSession) {
      session.startTransaction();
    }

    try {
      const booking = await this.bookingsRepository.findBookingById(
        bookingIdStr,
        session,
      );
      if (!booking) throw new NotFoundException('Không tìm thấy đơn hàng');

      if (userId) {
        const isAdmin = roles?.includes('ADMIN') || roles?.includes('admin');
        const userProviders = await this.providerModel
          .find({ userId: new Types.ObjectId(userId) })
          .session(session);
        const userProviderIds = userProviders.map((p) => p._id.toString());
        const isProvider = booking.providerIds.some((id) =>
          userProviderIds.includes(id.toString()),
        );

        if (!isAdmin && !isProvider) {
          throw new ForbiddenException(
            'Chỉ nhà cung cấp hoặc Admin mới có quyền cập nhật trạng thái đơn hàng này.',
          );
        }
      }

      if (newStatus === BookingStatus.Completed) {
        const isAdmin = roles?.includes('ADMIN') || roles?.includes('admin');
        const isCustomer = userId && this.getCustomerIdStr(booking) === userId;
        if (!isAdmin && !isCustomer) {
          throw new ForbiddenException(
            'Nhà cung cấp không được phép tự ý hoàn tất đơn hàng. Chỉ khách hàng xác nhận hoặc hệ thống tự động nghiệm thu sau 24h mới có quyền hoàn tất đơn này.',
          );
        }
        const result = await this.completeBooking(
          bookingIdStr,
          userId,
          roles,
          session,
        );
        if (isInternalSession) {
          await session.commitTransaction();
        }
        return result;
      }

      if (newStatus === BookingStatus.Cancelled) {
        const result = await this.cancelBooking(
          bookingIdStr,
          userId || 'provider',
          roles || [],
          note || 'Provider hủy đơn',
          session,
        );
        if (isInternalSession) {
          await session.commitTransaction();
        }
        return 'booking' in result ? result.booking : result;
      }

      const currentStatus = booking.status;
      const nextStatus = newStatus as BookingStatus;

      if (currentStatus === nextStatus) {
        if (isInternalSession) {
          await session.commitTransaction();
        }
        return booking;
      }

      const finalStatuses = [
        BookingStatus.Completed,
        BookingStatus.Cancelled,
        BookingStatus.Refunded,
      ];
      if (finalStatuses.includes(currentStatus)) {
        throw new BadRequestException(
          `Không thể thay đổi trạng thái đơn hàng khi đã ở trạng thái cuối: ${currentStatus}`,
        );
      }

      const allowedTransitions: Record<BookingStatus, BookingStatus[]> = {
        [BookingStatus.Draft]: [
          BookingStatus.PendingPayment,
          BookingStatus.Cancelled,
        ],
        [BookingStatus.PendingPayment]: [
          BookingStatus.Confirmed,
          BookingStatus.DepositPaid,
          BookingStatus.Cancelled,
        ],
        [BookingStatus.DepositPaid]: [
          BookingStatus.Confirmed,
          BookingStatus.PickupPending,
          BookingStatus.Cancelled,
          BookingStatus.Disputed,
        ],
        [BookingStatus.Confirmed]: [
          // Ao Dai rental path
          BookingStatus.PickupPending,
          // Photography path
          BookingStatus.InProgress,
          BookingStatus.Cancelled,
          BookingStatus.Disputed,
        ],
        [BookingStatus.PickupPending]: [
          BookingStatus.PickedUp,
          BookingStatus.Cancelled,
          BookingStatus.InProgress,
          BookingStatus.Disputed,
        ],
        [BookingStatus.PickedUp]: [
          BookingStatus.Returned,
          BookingStatus.ReturnPending,
          BookingStatus.Overdue,
          BookingStatus.LostItem,
          BookingStatus.Disputed,
          BookingStatus.InProgress,
        ],
        [BookingStatus.ReturnPending]: [
          BookingStatus.Returned,
          BookingStatus.Overdue,
          BookingStatus.LostItem,
          BookingStatus.Disputed,
        ],
        [BookingStatus.Overdue]: [
          BookingStatus.Returned,
          BookingStatus.LostItem,
          BookingStatus.Disputed,
          BookingStatus.Completed,
        ],
        [BookingStatus.LostItem]: [
          BookingStatus.Returned,
          BookingStatus.Completed,
          BookingStatus.Disputed,
        ],
        [BookingStatus.Returned]: [
          BookingStatus.Completed,
          BookingStatus.Disputed,
        ],
        // Photography only
        [BookingStatus.InProgress]: [
          BookingStatus.AwaitingReview,
          BookingStatus.Cancelled,
          BookingStatus.Returned,
          BookingStatus.ReturnPending,
          BookingStatus.Disputed,
        ],
        // Photography only: customer confirms or 48h auto-complete
        [BookingStatus.AwaitingReview]: [
          BookingStatus.Completed,
          BookingStatus.ComboPhotosApproved,
          BookingStatus.Disputed,
          BookingStatus.Returned,
          BookingStatus.ReturnPending,
        ],
        [BookingStatus.ComboPhotosApproved]: [
          BookingStatus.PickupPending,
          BookingStatus.PickedUp,
          BookingStatus.ReturnPending,
          BookingStatus.Returned,
          BookingStatus.Completed,
          BookingStatus.Disputed,
          BookingStatus.Cancelled,
        ],
        [BookingStatus.Disputed]: [
          BookingStatus.Completed,
          BookingStatus.Refunded,
          BookingStatus.PartiallyRefunded,
        ],
        [BookingStatus.Completed]: [],
        [BookingStatus.Cancelled]: [],
        [BookingStatus.Refunded]: [],
        [BookingStatus.PartiallyRefunded]: [BookingStatus.Completed],
      };

      const allowed = allowedTransitions[currentStatus] || [];
      if (!allowed.includes(nextStatus)) {
        throw new BadRequestException(
          `Không được phép chuyển trạng thái đơn hàng từ ${currentStatus} sang ${nextStatus}`,
        );
      }

      booking.status = nextStatus;
      booking.statusTimeline.push({
        status: newStatus,
        changedAt: new Date(),
        note: note || `Cập nhật trạng thái bởi nhà cung cấp`,
      });

      // Side effect: notify assigned STAFF when Studio Owner approves DEPOSIT_PAID -> CONFIRMED
      if (
        currentStatus === BookingStatus.DepositPaid &&
        nextStatus === BookingStatus.Confirmed &&
        typeof this.bookingsRepository.findSchedules === 'function'
      ) {
        try {
          const shootSchedules = await this.bookingsRepository.findSchedules(
            {
              bookingId: booking._id,
              scheduleType: BookingScheduleType.Photoshoot,
              status: { $ne: BookingScheduleStatus.Cancelled },
            },
            session,
          );
          const notifiedStaffUsers = new Set<string>();
          for (const sch of shootSchedules ?? []) {
            const linkedUserId = (sch as any)?.assignedStaffSnapshot?.linkedUserId;
            if (linkedUserId && !notifiedStaffUsers.has(String(linkedUserId))) {
              notifiedStaffUsers.add(String(linkedUserId));
              await this.notificationsService.createNotification(
                String(linkedUserId),
                'Lịch chụp đã được Chủ Studio xác nhận',
                `Đơn ${booking.bookingCode} đã được Chủ Studio duyệt. Bạn đã có thể Check-in bắt đầu chụp khi đến giờ hẹn.`,
                NotificationType.Booking,
                { bookingId: booking._id, scheduleId: (sch as any)._id },
              );
            }
          }
        } catch (e) {
          console.error('Failed to notify assigned staff on CONFIRMED:', e);
        }
      }

      // Side effect: set awaitingReviewSince timestamp for 48h auto-complete window
      if (nextStatus === BookingStatus.AwaitingReview) {
        booking.awaitingReviewSince = new Date();
        try {
          await this.notificationsService.createNotification(
            this.getCustomerIdStr(booking),
            'Buổi chụp đã hoàn thành – Vui lòng xác nhận',
            `Thợ ảnh đã hoàn thành buổi chụp cho đơn ${booking.bookingCode}. Vui lòng xác nhận trong vòng 48 giờ. Nếu không phản hồi, đơn sẽ tự động hoàn thành.`,
            NotificationType.Booking,
            { bookingId: booking._id },
          );
        } catch (e) {
          console.error('Failed to send AWAITING_REVIEW notification:', e);
        }
      }

      // Side effect: set handoverInitiatedAt for 30m auto-confirm window
      if (nextStatus === BookingStatus.PickupPending) {
        booking.handoverInitiatedAt = new Date();
        try {
          await this.notificationsService.createNotification(
            this.getCustomerIdStr(booking),
            'Đơn hàng bắt đầu bàn giao',
            `Đơn hàng ${booking.bookingCode} của bạn đang được bàn giao tại quầy. Vui lòng kiểm tra và xác nhận nhận đồ trong vòng 30 phút.`,
            NotificationType.Booking,
            { bookingId: booking._id },
          );
        } catch (e) {
          console.error('Failed to send PICKUP_PENDING notification:', e);
        }
      }

      if (nextStatus === BookingStatus.Returned) {
        booking.returnedAt = new Date();
      }

      await booking.save({ session });

      if (
        nextStatus === BookingStatus.Returned ||
        nextStatus === BookingStatus.Completed ||
        nextStatus === BookingStatus.Refunded
      ) {
        await this.inventoryReservationModel
          .updateMany(
            { bookingId: booking._id },
            { $set: { status: ReservationStatus.Completed } },
          )
          .session(session);
      }

      const getStatusLabel = (s: BookingStatus): string => {
        switch (s) {
          case BookingStatus.Draft:
            return 'Bản nháp';
          case BookingStatus.PendingPayment:
            return 'Chờ thanh toán';
          case BookingStatus.Confirmed:
            return 'Đã xác nhận';
          case BookingStatus.DepositPaid:
            return 'Đã đặt cọc · Chờ duyệt';
          case BookingStatus.PickupPending:
            return 'Chờ bàn giao / nhận áo';
          case BookingStatus.PickedUp:
            return 'Đang thuê';
          case BookingStatus.InProgress:
            return 'Đang thực hiện buổi chụp';
          case BookingStatus.ReturnPending:
            return 'Chờ nhận trả đồ';
          case BookingStatus.Returned:
            return 'Đã trả đồ · Chờ hoàn cọc';
          case BookingStatus.AwaitingReview:
            return 'Đã giao ảnh · Chờ duyệt';
          case BookingStatus.ComboPhotosApproved:
            return 'Đã duyệt ảnh · Chờ trả đồ';
          case BookingStatus.Completed:
            return 'Hoàn tất';
          case BookingStatus.Cancelled:
            return 'Đã hủy';
          case BookingStatus.Disputed:
            return 'Đang tranh chấp';
          case BookingStatus.PartiallyRefunded:
            return 'Hoàn tiền một phần';
          case BookingStatus.Refunded:
            return 'Đã hoàn tiền';
          default:
            return s;
        }
      };

      try {
        const customerId = this.getCustomerIdStr(booking);
        const statusLabel = getStatusLabel(nextStatus);

        let customerMsg = `Đơn hàng ${booking.bookingCode} của bạn đã chuyển sang trạng thái: ${statusLabel}.`;
        if (nextStatus === BookingStatus.Confirmed) {
          customerMsg = `Nhà cung cấp đã tiếp nhận và xác nhận đơn hàng ${booking.bookingCode}. Vui lòng theo dõi lịch hẹn!`;
        } else if (nextStatus === BookingStatus.Returned) {
          customerMsg = `Đơn hàng ${booking.bookingCode} đã hoàn tất trả đồ. Tiền cọc giữ đồ sẽ được hoàn lại vào tài khoản của bạn.`;
        }

        await this.notificationsService.createNotification(
          customerId,
          `Cập nhật đơn hàng: ${statusLabel}`,
          customerMsg,
          NotificationType.Booking,
          { bookingId: booking._id, newStatus: nextStatus },
        );

        if (booking.providerIds && booking.providerIds.length > 0) {
          const query = this.providerModel.find({
            _id: { $in: booking.providerIds },
          });
          const rawProviders =
            typeof (query as any)?.select === 'function'
              ? await (query as any).select('userId').lean()
              : await query;
          const providers = Array.isArray(rawProviders) ? rawProviders : [];

          for (const prov of providers as any[]) {
            if (prov?.userId) {
              await this.notificationsService.createNotification(
                prov.userId.toString(),
                `Cập nhật đơn hàng: ${statusLabel}`,
                `Đơn hàng ${booking.bookingCode} đã chuyển sang trạng thái: ${statusLabel}.`,
                NotificationType.Booking,
                { bookingId: booking._id, newStatus: nextStatus },
              );
            }
          }
        }
      } catch (e) {
        console.error('Failed to create updateBookingStatus notification:', e);
      }

      if (isInternalSession) {
        await session.commitTransaction();
      }

      await this.identityService
        ?.syncBookingLifecycleStatus(booking._id.toString(), nextStatus)
        .catch(() => null);

      return booking;
    } catch (error) {
      if (isInternalSession) {
        await session.abortTransaction();
      }
      throw error;
    } finally {
      if (isInternalSession) {
        await session.endSession();
      }
    }
  }

  private getCustomerIdStr(booking: any): string {
    if (!booking?.customerId) return '';
    return (booking.customerId._id || booking.customerId).toString();
  }
}
