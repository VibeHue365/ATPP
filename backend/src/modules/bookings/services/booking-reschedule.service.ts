/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-return */

import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  StaffAvailabilityService,
  parseTimeRangeToMinutes,
} from './staff-availability.service';
import { bumpProviderAvailabilityVersion } from './provider-availability-version';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, ClientSession } from 'mongoose';
import { BookingStatus } from '../schemas/booking.schema';
import { BookingItemType } from '../schemas/booking-item.schema';
import {
  BookingScheduleType,
  BookingScheduleStatus,
} from '../schemas/booking-schedule.schema';
import {
  InventoryReservation,
  ReservationStatus,
} from '../../products/schemas/inventory-reservation.schema';
import {
  Provider,
  ProviderDocument,
} from '../../providers/schemas/provider.schema';
import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationType } from '../../notifications/schemas/notification.schema';
import { BookingsRepository } from '../repositories/bookings.repository';
import {
  AodaiScheduleResolverService,
  parseClockToMinutes,
  toScheduleDateKey,
  validateRentalAgainstSchedule,
} from '../../products/services/aodai-schedule-resolver.service';
import { TimeSlotEngineService } from './time-slot-engine.service';

@Injectable()
export class BookingRescheduleService {
  constructor(
    private readonly bookingsRepository: BookingsRepository,
    @InjectModel(InventoryReservation.name)
    private readonly inventoryReservationModel: Model<InventoryReservation>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
    private readonly notificationsService: NotificationsService,
    @Optional()
    private readonly staffAvailabilityService?: StaffAvailabilityService,
    @Optional()
    private readonly scheduleResolver?: AodaiScheduleResolverService,
    @Optional()
    private readonly timeSlotEngine?: TimeSlotEngineService,
  ) {}

  private parseTimeSlot(slot: string): { start: number; end: number } {
    const dashIdx = slot.indexOf('-');
    const startHour = parseInt(slot.substring(0, dashIdx).split(':')[0]);
    const endHour = parseInt(slot.substring(dashIdx + 1).split(':')[0]);
    return { start: startHour, end: endHour };
  }

  private isTimeSlotOverlap(slot1: string, slot2: string): boolean {
    try {
      const t1 = this.parseTimeSlot(slot1);
      const t2 = this.parseTimeSlot(slot2);
      return t1.start < t2.end && t2.start < t1.end;
    } catch {
      return false;
    }
  }

  private async getBusySchedulesForProduct(
    productId: string,
    session?: ClientSession,
  ): Promise<{
    bookedDates: string[];
    bookedSlots: { date: string; timeSlot: string; bookingItemId?: string }[];
  }> {
    const activeBookings = await this.bookingsRepository.findBookings(
      {
        status: {
          $nin: [
            BookingStatus.Cancelled,
            BookingStatus.Completed,
            BookingStatus.Returned,
            BookingStatus.Refunded,
          ],
        },
      },
      undefined,
      session,
    );
    const activeBookingIds = activeBookings.map((b) => b._id);

    const items = await this.bookingsRepository.findBookingItems(
      {
        bookingId: { $in: activeBookingIds },
        productId: new Types.ObjectId(productId),
      },
      undefined,
      session,
    );

    const bookedDates = new Set<string>();
    const bookedSlots: {
      date: string;
      timeSlot: string;
      bookingItemId?: string;
    }[] = [];

    items.forEach((item) => {
      if (item.rentalType === 'DAILY') {
        if (item.rentalFrom && item.rentalTo) {
          const start = new Date(item.rentalFrom);
          const end = new Date(item.rentalTo);
          const current = new Date(start);
          while (current <= end) {
            const dateStr = current.toLocaleDateString('en-CA', {
              timeZone: 'Asia/Ho_Chi_Minh',
            });
            bookedDates.add(dateStr);
            current.setDate(current.getDate() + 1);
          }
        }
      } else if (item.rentalType === 'HOURLY') {
        if (item.shootDate && item.shootTimeSlot) {
          const dateStr = new Date(item.shootDate).toLocaleDateString('en-CA', {
            timeZone: 'Asia/Ho_Chi_Minh',
          });
          bookedSlots.push({
            date: dateStr,
            timeSlot: item.shootTimeSlot,
            bookingItemId: item._id.toString(),
          });
        }
      }
    });

    return {
      bookedDates: Array.from(bookedDates),
      bookedSlots,
    };
  }

  private async getBusySchedulesForProvider(
    providerId: string,
    session?: ClientSession,
  ): Promise<{
    bookedDates: string[];
    bookedSlots: { date: string; timeSlot: string; bookingItemId?: string }[];
  }> {
    const activeBookings = await this.bookingsRepository.findBookings(
      {
        status: {
          $nin: [
            BookingStatus.Cancelled,
            BookingStatus.Completed,
            BookingStatus.Returned,
            BookingStatus.Refunded,
          ],
        },
      },
      undefined,
      session,
    );
    const activeBookingIds = activeBookings.map((b) => b._id);

    const items = await this.bookingsRepository.findBookingItems(
      {
        bookingId: { $in: activeBookingIds },
        providerId: new Types.ObjectId(providerId),
        itemType: BookingItemType.PhotographyPackage,
      },
      undefined,
      session,
    );

    const bookedDates = new Set<string>();
    const bookedSlots: {
      date: string;
      timeSlot: string;
      bookingItemId?: string;
    }[] = [];

    items.forEach((item) => {
      if (item.shootDate && item.shootTimeSlot) {
        const dateStr = new Date(item.shootDate).toLocaleDateString('en-CA', {
          timeZone: 'Asia/Ho_Chi_Minh',
        });
        bookedSlots.push({
          date: dateStr,
          timeSlot: item.shootTimeSlot,
          bookingItemId: item._id.toString(),
        });
      }
    });

    return {
      bookedDates: Array.from(bookedDates),
      bookedSlots,
    };
  }

  async rescheduleBooking(
    bookingId: string,
    userId: string,
    dto: {
      itemId: string;
      newRentalFrom?: string;
      newRentalTo?: string;
      newShootDate?: string;
      newShootTimeSlot?: string;
      reason?: string;
    },
    externalSession?: ClientSession,
  ): Promise<Record<string, any>> {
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
      if (!booking) throw new NotFoundException('Không tìm thấy đơn hàng');

      if (this.getCustomerIdStr(booking) !== userId) {
        throw new BadRequestException(
          'Bạn không có quyền đổi lịch đơn hàng này',
        );
      }

      const allowedStatuses = [
        BookingStatus.Confirmed,
        BookingStatus.DepositPaid,
      ];
      if (!allowedStatuses.includes(booking.status)) {
        throw new BadRequestException(
          `Chỉ có thể đổi lịch khi đơn ở trạng thái Đã xác nhận hoặc Đã cọc. Trạng thái hiện tại: ${booking.status}`,
        );
      }

      const bookingItem = await this.bookingsRepository.findOneBookingItem(
        {
          _id: new Types.ObjectId(dto.itemId),
          bookingId: new Types.ObjectId(bookingId),
        },
        session,
      );
      if (!bookingItem)
        throw new NotFoundException('Không tìm thấy mục đặt lịch');

      const itemType = bookingItem.itemType;
      let currentStart: Date | null = null;
      if (itemType === BookingItemType.Product) {
        currentStart = bookingItem.rentalFrom || null;
      } else {
        currentStart = bookingItem.shootDate || null;
      }

      if (currentStart) {
        const hoursDiff =
          (currentStart.getTime() - Date.now()) / (1000 * 60 * 60);
        if (hoursDiff < 24) {
          throw new BadRequestException(
            'Chỉ có thể đổi lịch trước giờ bắt đầu ít nhất 24 tiếng',
          );
        }
      }

      const todayStr = new Date().toISOString().split('T')[0];

      if (itemType === BookingItemType.Product) {
        const isHourly = bookingItem.rentalType === 'HOURLY';
        const resolvedSchedule =
          this.scheduleResolver && bookingItem.providerId
            ? await this.scheduleResolver.resolveForProvider(
                bookingItem.providerId,
                session,
              )
            : null;

        if (isHourly) {
          const newShootDate = dto.newShootDate || dto.newRentalFrom;
          const newShootTimeSlot = dto.newShootTimeSlot;
          if (!newShootDate || !newShootTimeSlot) {
            throw new BadRequestException('Yêu cầu ngày thuê và khung giờ mới');
          }
          if (newShootDate < todayStr) {
            throw new BadRequestException(
              'Ngày thuê mới không thể nằm trong quá khứ',
            );
          }

          if (this.timeSlotEngine) {
            this.timeSlotEngine.parseAndValidateTimeSlot(newShootTimeSlot);
          }
          const [startStr, endStr] = newShootTimeSlot
            .split('-')
            .map((s) => s.trim());
          const dateKey = toScheduleDateKey(newShootDate);
          if (resolvedSchedule) {
            const check = validateRentalAgainstSchedule(resolvedSchedule, {
              rentalType: 'HOURLY',
              fromDateKey: dateKey,
              toDateKey: dateKey,
              startTime: startStr,
              endTime: endStr,
            });
            if (!check.valid) {
              throw new BadRequestException(check.message);
            }
          }

          const busySchedules = await this.getBusySchedulesForProduct(
            bookingItem.productId!.toString(),
            session,
          );
          const isSlotConflict = busySchedules.bookedSlots.some(
            (slot) =>
              slot.date === dateKey &&
              slot.timeSlot &&
              this.isTimeSlotOverlap(slot.timeSlot, newShootTimeSlot) &&
              slot.bookingItemId?.toString() !== dto.itemId,
          );

          if (isSlotConflict) {
            throw new BadRequestException(
              `Sản phẩm đã được đặt thuê vào ngày ${dateKey} khung giờ ${newShootTimeSlot}. Vui lòng chọn khung giờ khác.`,
            );
          }

          const [sh, sm] = startStr.split(':').map(Number);
          const [eh, em] = endStr.split(':').map(Number);
          const [y, m, d] = dateKey.split('-').map(Number);
          const newFrom = new Date(Date.UTC(y, m - 1, d, sh - 7, sm, 0, 0));
          const newTo = new Date(Date.UTC(y, m - 1, d, eh - 7, em, 0, 0));

          const existingReservation = await this.inventoryReservationModel
            .findOne({
              bookingId: new Types.ObjectId(bookingId),
              bookingItemId: new Types.ObjectId(dto.itemId),
              status: {
                $in: [
                  ReservationStatus.Confirmed,
                  ReservationStatus.TempReserved,
                ],
              },
            })
            .session(session);

          if (existingReservation) {
            const conflict = await this.inventoryReservationModel
              .findOne({
                inventoryItemId: existingReservation.inventoryItemId,
                _id: { $ne: existingReservation._id },
                status: {
                  $in: [
                    ReservationStatus.Confirmed,
                    ReservationStatus.TempReserved,
                  ],
                },
                reservedFrom: { $lt: newTo },
                reservedTo: { $gt: newFrom },
              })
              .session(session);

            if (conflict) {
              throw new BadRequestException(
                `Sản phẩm đã hết hàng trong khung giờ này. Vui lòng chọn khung giờ khác.`,
              );
            }

            await this.inventoryReservationModel
              .updateOne(
                { _id: existingReservation._id },
                { reservedFrom: newFrom, reservedTo: newTo },
              )
              .session(session);
          }

          await this.bookingsRepository.updateBookingItem(
            dto.itemId,
            {
              rentalFrom: newFrom,
              rentalTo: newTo,
              startDate: dateKey,
              endDate: dateKey,
              shootDate: newFrom,
              shootTimeSlot: `${startStr}-${endStr}`,
              'rentalFulfillment.pickupDueAt': newFrom,
              'rentalFulfillment.returnDueAt': newTo,
              scheduleSnapshot: {
                capability: 'AODAI_RENTAL',
                rentalType: 'HOURLY',
                startDateKey: dateKey,
                endDateKey: dateKey,
                pickupTime: startStr,
                returnTime: endStr,
                pickupAt: newFrom,
                returnAt: newTo,
                timeSlot: `${startStr}-${endStr}`,
                capturedAt: new Date(),
              },
            } as any,
            session,
          );

          await this.bookingsRepository.updateManySchedules(
            {
              bookingId: new Types.ObjectId(bookingId),
              bookingItemId: new Types.ObjectId(dto.itemId),
            },
            {
              status: BookingScheduleStatus.Scheduled,
              scheduledDate: newFrom,
              timeSlot: `${startStr}-${endStr}`,
            },
            session,
          );
        } else {
          // DAILY RENTAL
          if (!dto.newRentalFrom || !dto.newRentalTo) {
            throw new BadRequestException('Yêu cầu ngày nhận và ngày trả mới');
          }
          if (dto.newRentalFrom < todayStr) {
            throw new BadRequestException(
              'Ngày nhận mới không thể nằm trong quá khứ',
            );
          }
          if (dto.newRentalTo < dto.newRentalFrom) {
            throw new BadRequestException(
              'Ngày trả phải sau hoặc bằng ngày nhận',
            );
          }

          const fromDateKey = toScheduleDateKey(dto.newRentalFrom);
          const toDateKey = toScheduleDateKey(dto.newRentalTo);
          let dailyPickupTime = '07:00';
          let dailyReturnTime = '21:00';
          if (resolvedSchedule) {
            const check = validateRentalAgainstSchedule(resolvedSchedule, {
              rentalType: 'DAILY',
              fromDateKey,
              toDateKey,
            });
            if (!check.valid) {
              throw new BadRequestException(check.message);
            }
            dailyPickupTime = check.startDay.pickupTime || '07:00';
            dailyReturnTime = check.endDay.returnTime || '21:00';
          }

          const openMin = parseClockToMinutes(dailyPickupTime) ?? 420;
          const closeMin = parseClockToMinutes(dailyReturnTime) ?? 1260;
          const [fy, fm, fd] = fromDateKey.split('-').map(Number);
          const [ty, tm, td] = toDateKey.split('-').map(Number);
          const newFrom = new Date(
            Date.UTC(fy, fm - 1, fd, Math.floor(openMin / 60) - 7, openMin % 60, 0, 0),
          );
          const newTo = new Date(
            Date.UTC(ty, tm - 1, td, Math.floor(closeMin / 60) - 7, closeMin % 60, 0, 0),
          );
          const turnaroundDayUtc = new Date(Date.UTC(ty, tm - 1, td + 1));
          const turnaroundTo = new Date(
            `${turnaroundDayUtc.toISOString().slice(0, 10)}T23:59:59.999+07:00`,
          );

          const existingReservation = await this.inventoryReservationModel
            .findOne({
              bookingId: new Types.ObjectId(bookingId),
              bookingItemId: new Types.ObjectId(dto.itemId),
              status: {
                $in: [
                  ReservationStatus.Confirmed,
                  ReservationStatus.TempReserved,
                ],
              },
            })
            .session(session);

          if (existingReservation) {
            const conflict = await this.inventoryReservationModel
              .findOne({
                inventoryItemId: existingReservation.inventoryItemId,
                _id: { $ne: existingReservation._id },
                status: {
                  $in: [
                    ReservationStatus.Confirmed,
                    ReservationStatus.TempReserved,
                  ],
                },
                $or: [
                  {
                    reservedFrom: { $lte: turnaroundTo },
                    reservedTo: { $gte: newFrom },
                  },
                ],
              })
              .session(session);

            if (conflict) {
              throw new BadRequestException(
                `Sản phẩm đã được đặt lịch trong khoảng thời gian này. Vui lòng chọn ngày khác.`,
              );
            }

            await this.inventoryReservationModel
              .updateOne(
                { _id: existingReservation._id },
                { reservedFrom: newFrom, reservedTo: turnaroundTo },
              )
              .session(session);
          }

          await this.bookingsRepository.updateBookingItem(
            dto.itemId,
            {
              rentalFrom: newFrom,
              rentalTo: newTo,
              startDate: fromDateKey,
              endDate: toDateKey,
              'rentalFulfillment.pickupDueAt': newFrom,
              'rentalFulfillment.returnDueAt': newTo,
              scheduleSnapshot: {
                capability: 'AODAI_RENTAL',
                rentalType: 'DAILY',
                startDateKey: fromDateKey,
                endDateKey: toDateKey,
                pickupTime: dailyPickupTime,
                returnTime: dailyReturnTime,
                pickupAt: newFrom,
                returnAt: newTo,
                timeSlot: null,
                capturedAt: new Date(),
              },
            } as any,
            session,
          );

          await this.bookingsRepository.deleteManySchedules(
            {
              bookingId: new Types.ObjectId(bookingId),
              bookingItemId: new Types.ObjectId(dto.itemId),
            },
            session,
          );

          const start = new Date(dto.newRentalFrom);
          const end = new Date(dto.newRentalTo);
          const current = new Date(start);
          while (current <= end) {
            await this.bookingsRepository.createSchedule(
              {
                bookingId: new Types.ObjectId(bookingId),
                bookingItemId: new Types.ObjectId(dto.itemId),
                scheduleType: BookingScheduleType.RentalPeriod,
                scheduledDate: new Date(current),
                timeSlot: null,
                status: BookingScheduleStatus.Scheduled,
              },
              session,
            );
            current.setDate(current.getDate() + 1);
          }
        }
      } else if (itemType === BookingItemType.PhotographyPackage) {
        if (!dto.newShootDate) {
          throw new BadRequestException('Yêu cầu ngày chụp mới');
        }
        if (dto.newShootDate < todayStr) {
          throw new BadRequestException(
            'Ngày chụp mới không thể nằm trong quá khứ',
          );
        }

        const photographerId = bookingItem.providerId.toString();
        let reassignedDecision: {
          assignedStaffId: Types.ObjectId | null;
          assignedStaffSnapshot: any;
        } | null = null;

        if (photographerId && dto.newShootTimeSlot) {
          const parsedRange = parseTimeRangeToMinutes(dto.newShootTimeSlot);
          if (this.staffAvailabilityService && parsedRange) {
            const evaluation =
              await this.staffAvailabilityService.evaluateSessions(
                new Types.ObjectId(photographerId),
                [
                  {
                    clientId: 'reschedule',
                    dateKey: dto.newShootDate,
                    startMin: parsedRange.startMin,
                    endMin: parsedRange.endMin,
                  },
                ],
                {
                  excludeBookingItemId: bookingItem._id,
                  session,
                },
              );
            if (!evaluation.valid) {
              throw new BadRequestException(
                evaluation.errors[0]?.message ||
                  `Thợ ảnh đã có lịch vào ngày ${dto.newShootDate} khung giờ ${dto.newShootTimeSlot}`,
              );
            }
            const dec = evaluation.assignmentsByClientId.get('reschedule');
            if (dec) {
              reassignedDecision = {
                assignedStaffId: dec.assignedStaffId,
                assignedStaffSnapshot: dec.assignedStaffSnapshot,
              };
            }
          } else {
            const busySchedules = await this.getBusySchedulesForProvider(
              photographerId,
              session,
            );
            const isSlotConflict = busySchedules.bookedSlots.some(
              (slot) =>
                slot.date === dto.newShootDate &&
                slot.timeSlot &&
                this.isTimeSlotOverlap(slot.timeSlot, dto.newShootTimeSlot!) &&
                slot.bookingItemId !== dto.itemId,
            );

            if (isSlotConflict) {
              throw new BadRequestException(
                `Thợ ảnh đã có lịch vào ngày ${dto.newShootDate} khung giờ ${dto.newShootTimeSlot}`,
              );
            }
          }
        }

        await this.bookingsRepository.updateBookingItem(
          dto.itemId,
          {
            shootDate: dto.newShootDate,
            ...(dto.newShootTimeSlot
              ? { shootTimeSlot: dto.newShootTimeSlot }
              : {}),
          },
          session,
        );

        const parsedSlot = dto.newShootTimeSlot
          ? parseTimeRangeToMinutes(dto.newShootTimeSlot)
          : null;
        const nextStartsAt = parsedSlot
          ? new Date(
              `${dto.newShootDate}T${String(Math.floor(parsedSlot.startMin / 60)).padStart(2, '0')}:${String(parsedSlot.startMin % 60).padStart(2, '0')}:00+07:00`,
            )
          : undefined;
        const nextEndsAt = parsedSlot
          ? new Date(
              `${dto.newShootDate}T${String(Math.floor(parsedSlot.endMin / 60)).padStart(2, '0')}:${String(parsedSlot.endMin % 60).padStart(2, '0')}:00+07:00`,
            )
          : undefined;

        await this.bookingsRepository.updateManySchedules(
          {
            bookingId: new Types.ObjectId(bookingId),
            bookingItemId: new Types.ObjectId(dto.itemId),
          },
          {
            scheduledDate: new Date(dto.newShootDate),
            timeSlot: dto.newShootTimeSlot || null,
            providerLocalDate: dto.newShootDate,
            ...(nextStartsAt ? { startsAt: nextStartsAt } : {}),
            ...(nextEndsAt ? { endsAt: nextEndsAt } : {}),
            ...(reassignedDecision
              ? {
                  assignedStaffId: reassignedDecision.assignedStaffId,
                  assignedStaffSnapshot:
                    reassignedDecision.assignedStaffSnapshot,
                }
              : {}),
            status: BookingScheduleStatus.Confirmed,
          },
          session,
        );
        if (photographerId) {
          bumpProviderAvailabilityVersion(photographerId);
        }
      }

      await this.bookingsRepository.updateBooking(
        bookingId,
        { $inc: { revision: 1 } },
        session,
      );
      let newScheduleDetails = '';
      if (itemType === BookingItemType.Product) {
        if (bookingItem.rentalType === 'HOURLY') {
          newScheduleDetails = `ngày ${dto.newShootDate || dto.newRentalFrom} (khung giờ ${dto.newShootTimeSlot})`;
        } else {
          newScheduleDetails = `từ ngày ${dto.newRentalFrom} đến ngày ${dto.newRentalTo}`;
        }
      } else {
        newScheduleDetails = `ngày ${dto.newShootDate}${dto.newShootTimeSlot ? ` (khung giờ ${dto.newShootTimeSlot})` : ''}`;
      }

      try {
        const customerId = this.getCustomerIdStr(booking);
        await this.notificationsService.createNotification(
          customerId,
          'Đổi lịch thành công',
          `Đơn hàng ${booking.bookingCode} đã được đổi lịch thành công sang ${newScheduleDetails}.`,
          NotificationType.Booking,
          { bookingId: booking._id },
        );

        // Notify provider(s)
        if (booking.providerIds && booking.providerIds.length > 0) {
          const providers = await this.providerModel
            .find({ _id: { $in: booking.providerIds } })
            .select('userId')
            .lean();

          for (const prov of providers) {
            if (prov.userId) {
              await this.notificationsService.createNotification(
                prov.userId.toString(),
                'Khách hàng đã đổi lịch đơn hàng',
                `Khách hàng đã thay đổi lịch cho đơn hàng ${booking.bookingCode} sang ${newScheduleDetails}. Vui lòng kiểm tra và chuẩn bị theo lịch mới!`,
                NotificationType.Booking,
                { bookingId: booking._id },
              );
            }
          }
        }
      } catch {
        /* ignore notification error */
      }

      if (isInternalSession) {
        await session.commitTransaction();
      }

      return { message: 'Đổi lịch thành công', bookingId };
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
