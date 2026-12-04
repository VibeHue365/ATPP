import {
  BadRequestException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { StaffAvailabilityService } from '../../bookings/services/staff-availability.service';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { BookingsService } from '../../bookings/services/bookings.service';
import {
  BookingSchedule,
  BookingScheduleStatus,
  BookingScheduleType,
} from '../../bookings/schemas/booking-schedule.schema';
import {
  PackageStatus,
  PhotographyPackage,
} from '../../products/schemas/photography-package.schema';
import { ProductModerationStatus } from '../../products/schemas/product.schema';
import {
  ProviderSchedule,
  ScheduleType,
} from '../../products/schemas/provider-schedule.schema';
import {
  Provider,
  ProviderCapability,
  ProviderStatus,
} from '../../providers/schemas/provider.schema';
import {
  CreatePhotographyQuoteDto,
  PhotographyQuoteSessionDto,
} from '../dto/photography-quote.dto';
import {
  calculatePhotographyQuote,
  PhotographyPricingPolicyError,
} from './photography-quote.pricing';

const BUSINESS_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const MINIMUM_SESSION_MINUTES = 30;

type TimeRange = { start: number; end: number };
type ParsedSession = {
  clientId: string;
  startsAt: Date;
  endsAt: Date;
  providerLocalDate: string;
  startMinutes: number;
  endMinutes: number;
  durationMinutes: number;
  locationAddress?: string;
  locationLatitude?: number;
  locationLongitude?: number;
};

export type PhotographyQuoteSessionError = {
  clientId: string;
  code:
    | 'INVALID_TIME'
    | 'PAST_TIME'
    | 'CROSSES_MIDNIGHT'
    | 'INVALID_DURATION'
    | 'DUPLICATE_CLIENT_ID'
    | 'OVERLAPS_REQUEST'
    | 'OUTSIDE_WORKING_HOURS'
    | 'SLOT_UNAVAILABLE'
    | 'OUTSIDE_SERVICE_RADIUS';
  message: string;
};

@Injectable()
export class PhotographyQuoteService {
  constructor(
    @InjectModel(Provider.name) private readonly providerModel: Model<Provider>,
    @InjectModel(PhotographyPackage.name)
    private readonly packageModel: Model<PhotographyPackage>,
    @InjectModel(ProviderSchedule.name)
    private readonly providerScheduleModel: Model<ProviderSchedule>,
    @InjectModel(BookingSchedule.name)
    private readonly bookingScheduleModel: Model<BookingSchedule>,
    @Inject(forwardRef(() => BookingsService))
    private readonly bookingsService: BookingsService,
    @Optional()
    private readonly staffAvailabilityService?: StaffAvailabilityService,
  ) {}

  /**
   * Read-only quote endpoint. It must never create a booking, hold, payment or
   * inventory reservation; Phase 3 owns those side effects.
   */
  async quote(providerIdValue: string, dto: CreatePhotographyQuoteDto) {
    if (!Types.ObjectId.isValid(providerIdValue)) {
      throw new NotFoundException('Nhiếp ảnh gia không hợp lệ.');
    }

    const providerId = new Types.ObjectId(providerIdValue);
    const [providerDoc, photographyPackage] = await Promise.all([
      this.providerModel
        .findOne({
          _id: providerId,
          capabilities: ProviderCapability.Photography,
          status: ProviderStatus.Active,
        })
        .select('address.geo photographySettings.serviceRadiusKm')
        .lean()
        .exec(),
      this.packageModel.findOne({
        _id: new Types.ObjectId(dto.packageId),
        providerId,
        status: PackageStatus.Active,
        moderationStatus: ProductModerationStatus.Approved,
      }),
    ]);
    if (!providerDoc) {
      throw new NotFoundException(
        'Không tìm thấy nhiếp ảnh gia đang hoạt động.',
      );
    }
    if (!photographyPackage) {
      throw new NotFoundException(
        'Không tìm thấy gói chụp đang hoạt động của nhiếp ảnh gia này.',
      );
    }

    const { sessions, errors } = this.parseAndValidatePayload(dto.sessions);
    if (errors.length) return this.invalidQuote(photographyPackage, errors);

    this.validateSessionTimeStep(photographyPackage, sessions, errors);
    if (errors.length) return this.invalidQuote(photographyPackage, errors);

    const dateKeys = [
      ...new Set(sessions.map((session) => session.providerLocalDate)),
    ];
    const workingRangesByDate = await this.getWorkingRanges(
      providerId,
      dateKeys,
    );

    const workingValidSessions: ParsedSession[] = [];
    for (const session of sessions) {
      const workingRanges =
        workingRangesByDate.get(session.providerLocalDate) ?? [];
      if (!workingRanges.some((range) => this.contains(range, session))) {
        errors.push({
          clientId: session.clientId,
          code: 'OUTSIDE_WORKING_HOURS',
          message:
            'Khung giờ chụp phải nằm trọn trong một ca làm việc của nhiếp ảnh gia.',
        });
        continue;
      }
      workingValidSessions.push(session);
    }

    let staffEvaluation: Awaited<
      ReturnType<StaffAvailabilityService['evaluateSessions']>
    > | null = null;
    if (this.staffAvailabilityService && workingValidSessions.length > 0) {
      staffEvaluation = await this.staffAvailabilityService.evaluateSessions(
        providerId,
        workingValidSessions.map((session) => ({
          clientId: session.clientId,
          dateKey: session.providerLocalDate,
          startMin: session.startMinutes,
          endMin: session.endMinutes,
        })),
        { preferredStaffId: null, deferStaffAssignment: true },
      );
      if (!staffEvaluation.valid) {
        for (const err of staffEvaluation.errors) {
          errors.push({
            clientId: err.clientId,
            code: 'SLOT_UNAVAILABLE',
            message: err.message,
          });
        }
      }
    } else if (workingValidSessions.length > 0) {
      const busyRangesByDate = await this.getBusyRanges(providerId, dateKeys);
      for (const session of workingValidSessions) {
        const busyRanges = busyRangesByDate.get(session.providerLocalDate) ?? [];
        if (busyRanges.some((range) => this.overlaps(range, session))) {
          errors.push({
            clientId: session.clientId,
            code: 'SLOT_UNAVAILABLE',
            message:
              'Khung giờ này vừa có người khác đặt hoặc đang được giữ chỗ.',
          });
        }
      }
    }

    for (const session of sessions) {

      const radiusKm = (providerDoc as any)?.photographySettings
        ?.serviceRadiusKm;
      const coordinates = (providerDoc as any)?.address?.geo?.coordinates;
      if (
        radiusKm !== null &&
        radiusKm !== undefined &&
        radiusKm > 0 &&
        coordinates &&
        coordinates.length === 2 &&
        Number.isFinite(session.locationLatitude) &&
        Number.isFinite(session.locationLongitude)
      ) {
        const [providerLongitude, providerLatitude] = coordinates;
        const distanceKm = this.distanceKm(
          providerLatitude,
          providerLongitude,
          session.locationLatitude!,
          session.locationLongitude!,
        );
        if (distanceKm > radiusKm) {
          errors.push({
            clientId: session.clientId,
            code: 'OUTSIDE_SERVICE_RADIUS',
            message: `Địa điểm chụp (cách ${distanceKm.toFixed(1)} km) vượt quá bán kính phục vụ (${radiusKm} km) của nhiếp ảnh gia.`,
          });
        }
      }
    }

    if (errors.length) return this.invalidQuote(photographyPackage, errors);

    try {
      const quote = calculatePhotographyQuote(
        {
          name: photographyPackage.name,
          price: photographyPackage.price,
          pricingUnit: photographyPackage.pricingUnit,
          includedDurationMinutes:
            photographyPackage.includedDurationMinutes ??
            Math.round(photographyPackage.durationHours * 60),
          includedSessionCount: photographyPackage.includedSessionCount,
          includedDayCount: photographyPackage.includedDayCount,
          additionalSessionFee: photographyPackage.additionalSessionFee,
          overtimeFeePerHour: photographyPackage.overtimeFeePerHour,
          overtimeIncrementMinutes: photographyPackage.overtimeIncrementMinutes,
          maxOvertimeMinutes: photographyPackage.maxOvertimeMinutes,
        },
        sessions,
      );

      return {
        valid: true,
        quotedAt: new Date().toISOString(),
        currency: 'VND',
        package: {
          id: photographyPackage._id.toString(),
          name: photographyPackage.name,
          pricingUnit: quote.pricingUnit,
          includedDurationMinutes:
            photographyPackage.includedDurationMinutes ??
            Math.round(photographyPackage.durationHours * 60),
          overtimeIncrementMinutes:
            photographyPackage.overtimeIncrementMinutes ?? 30,
          maxOvertimeMinutes: photographyPackage.maxOvertimeMinutes ?? 240,
        },
        sessions: sessions.map((session) => ({
          clientId: session.clientId,
          startsAt: session.startsAt.toISOString(),
          endsAt: session.endsAt.toISOString(),
          providerLocalDate: session.providerLocalDate,
          durationMinutes: session.durationMinutes,
          overtimeMinutes:
            quote.overtimeMinutesByClientId[session.clientId] ?? 0,
          locationAddress: session.locationAddress ?? null,
          remainingStaffCount:
            staffEvaluation?.remainingByClientId.get(session.clientId) ?? null,
        })),
        staffCapacity: staffEvaluation
          ? {
              activeStaffCount: staffEvaluation.activeStaffCount,
              effectiveCapacity: staffEvaluation.configuredCapacity,
            }
          : null,
        errors: [],
        breakdown: quote.breakdown,
        totals: {
          baseAmount: quote.baseAmount,
          overtimeAmount: quote.overtimeAmount,
          surchargeAmount: quote.surchargeAmount,
          totalAmount: quote.totalAmount,
        },
      };
    } catch (error) {
      if (error instanceof PhotographyPricingPolicyError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  private invalidQuote(
    photographyPackage: Pick<PhotographyPackage, 'name'> & {
      _id: Types.ObjectId;
    },
    errors: PhotographyQuoteSessionError[],
  ) {
    return {
      valid: false,
      quotedAt: new Date().toISOString(),
      currency: 'VND',
      package: {
        id: photographyPackage._id.toString(),
        name: photographyPackage.name,
      },
      sessions: [],
      errors,
      breakdown: [],
      totals: null,
    };
  }

  private parseAndValidatePayload(input: PhotographyQuoteSessionDto[]): {
    sessions: ParsedSession[];
    errors: PhotographyQuoteSessionError[];
  } {
    const sessions: ParsedSession[] = [];
    const errors: PhotographyQuoteSessionError[] = [];
    const clientIds = new Set<string>();
    const now = Date.now();

    for (const item of input) {
      if (clientIds.has(item.clientId)) {
        errors.push({
          clientId: item.clientId,
          code: 'DUPLICATE_CLIENT_ID',
          message: 'Mỗi buổi chụp cần có mã tạm thời riêng.',
        });
        continue;
      }
      clientIds.add(item.clientId);

      if (
        !this.hasExplicitTimeZone(item.startsAt) ||
        !this.hasExplicitTimeZone(item.endsAt)
      ) {
        errors.push({
          clientId: item.clientId,
          code: 'INVALID_TIME',
          message: 'Thời gian phải dùng ISO-8601 có timezone rõ ràng.',
        });
        continue;
      }

      const startsAt = new Date(item.startsAt);
      const endsAt = new Date(item.endsAt);
      if (
        Number.isNaN(startsAt.getTime()) ||
        Number.isNaN(endsAt.getTime()) ||
        startsAt >= endsAt
      ) {
        errors.push({
          clientId: item.clientId,
          code: 'INVALID_TIME',
          message: 'Giờ kết thúc phải sau giờ bắt đầu.',
        });
        continue;
      }
      if (startsAt.getTime() <= now) {
        errors.push({
          clientId: item.clientId,
          code: 'PAST_TIME',
          message: 'Chỉ có thể đặt lịch trong tương lai.',
        });
        continue;
      }

      const startParts = this.getBusinessTimeParts(startsAt);
      const endParts = this.getBusinessTimeParts(endsAt);
      if (startParts.date !== endParts.date) {
        errors.push({
          clientId: item.clientId,
          code: 'CROSSES_MIDNIGHT',
          message:
            'Mỗi buổi chụp hiện chỉ được phép trong một ngày theo giờ Việt Nam.',
        });
        continue;
      }

      const durationMinutes = Math.round(
        (endsAt.getTime() - startsAt.getTime()) / 60000,
      );
      if (durationMinutes < MINIMUM_SESSION_MINUTES) {
        errors.push({
          clientId: item.clientId,
          code: 'INVALID_DURATION',
          message: `Mỗi buổi chụp cần tối thiểu ${MINIMUM_SESSION_MINUTES} phút.`,
        });
        continue;
      }

      sessions.push({
        clientId: item.clientId,
        startsAt,
        endsAt,
        providerLocalDate: startParts.date,
        startMinutes: startParts.minutes,
        endMinutes: endParts.minutes,
        durationMinutes,
        locationAddress: item.locationAddress,
        locationLatitude: item.locationLatitude,
        locationLongitude: item.locationLongitude,
      });
    }

    const sorted = [...sessions].sort(
      (left, right) => left.startsAt.getTime() - right.startsAt.getTime(),
    );
    let latestEnd: ParsedSession | null = null;
    for (const session of sorted) {
      if (latestEnd && session.startsAt < latestEnd.endsAt) {
        errors.push({
          clientId: session.clientId,
          code: 'OVERLAPS_REQUEST',
          message:
            'Buổi chụp này đang chồng thời gian với một buổi khác trong cùng yêu cầu.',
        });
      }
      if (!latestEnd || session.endsAt > latestEnd.endsAt) latestEnd = session;
    }

    return { sessions, errors };
  }

  private validateSessionTimeStep(
    photographyPackage: PhotographyPackage,
    sessions: ParsedSession[],
    errors: PhotographyQuoteSessionError[],
  ): void {
    const increment = photographyPackage.overtimeIncrementMinutes ?? 30;
    const includedDurationMinutes =
      photographyPackage.includedDurationMinutes ??
      Math.round(photographyPackage.durationHours * 60);
    const pricingUnit = photographyPackage.pricingUnit ?? 'PER_SESSION';

    for (const session of sessions) {
      if (session.startMinutes % increment !== 0) {
        errors.push({
          clientId: session.clientId,
          code: 'INVALID_TIME',
          message: `Giờ bắt đầu phải theo bước ${increment} phút của gói chụp.`,
        });
      }
      if (session.durationMinutes % increment !== 0) {
        errors.push({
          clientId: session.clientId,
          code: 'INVALID_DURATION',
          message: `Thời lượng chụp phải theo bước ${increment} phút của gói chụp.`,
        });
      }
      if (
        pricingUnit === 'PER_SESSION' &&
        session.durationMinutes < includedDurationMinutes
      ) {
        errors.push({
          clientId: session.clientId,
          code: 'INVALID_DURATION',
          message: `Mỗi buổi chụp cần tối thiểu ${includedDurationMinutes} phút theo gói.`,
        });
      }
    }
  }

  private async getWorkingRanges(
    providerId: Types.ObjectId,
    dateKeys: string[],
  ): Promise<Map<string, TimeRange[]>> {
    const rangesByDate = new Map<string, TimeRange[]>();
    if (!dateKeys || dateKeys.length === 0) {
      return rangesByDate;
    }

    const sortedKeys = [...dateKeys].sort();
    const minDate = new Date(`${sortedKeys[0]}T00:00:00.000Z`);
    const maxDate = new Date(
      new Date(`${sortedKeys[sortedKeys.length - 1]}T00:00:00.000Z`).getTime() +
        24 * 60 * 60 * 1000,
    );

    // 2 queries duy nhất: 1 cho toàn bộ ngày cụ thể trong dải, 1 cho toàn bộ lịch lặp
    const [specificSchedules, recurringSchedules] = await Promise.all([
      this.providerScheduleModel
        .find({
          providerId,
          scheduleType: ScheduleType.SpecificDate,
          specificDate: { $gte: minDate, $lt: maxDate },
        })
        .sort({ _id: 1 })
        .lean()
        .exec(),
      this.providerScheduleModel
        .find({
          providerId,
          scheduleType: ScheduleType.Recurring,
        })
        .sort({ _id: 1 })
        .lean()
        .exec(),
    ]);

    // Giữ document đầu tiên khớp với hành vi của findOne ở code cũ
    const specificMap = new Map<string, any>();
    for (const s of specificSchedules) {
      if (!s.specificDate) continue;
      const sKey = new Date(s.specificDate).toISOString().slice(0, 10);
      if (!specificMap.has(sKey)) {
        specificMap.set(sKey, s);
      }
    }

    const recurringMap = new Map<number, any>();
    for (const r of recurringSchedules) {
      if (typeof r.dayOfWeek === 'number' && !recurringMap.has(r.dayOfWeek)) {
        recurringMap.set(r.dayOfWeek, r);
      }
    }

    for (const dateKey of dateKeys) {
      const specificSchedule = specificMap.get(dateKey);

      if (
        specificSchedule?.offDays?.some(
          (offDay: any) =>
            this.getBusinessTimeParts(new Date(offDay)).date === dateKey,
        )
      ) {
        rangesByDate.set(dateKey, []);
        continue;
      }

      if (specificSchedule?.customSlots?.length) {
        const slots = specificSchedule.customSlots
          .filter((slot: any) => slot.status === 'AVAILABLE')
          .map((slot: any) => this.parseRange(slot.timeSlot))
          .filter((range: any): range is TimeRange => Boolean(range));
        rangesByDate.set(dateKey, slots);
        continue;
      }

      const weekday = new Date(`${dateKey}T12:00:00+07:00`).getUTCDay();
      const recurringSchedule = recurringMap.get(weekday);
      const ranges = (recurringSchedule?.workingHours ?? [])
        .map((range: any) => this.parseRange(`${range.start}-${range.end}`))
        .filter((range: any): range is TimeRange => Boolean(range));
      rangesByDate.set(dateKey, ranges);
    }

    return rangesByDate;
  }

  private async getBusyRanges(
    providerId: Types.ObjectId,
    dateKeys: string[],
  ): Promise<Map<string, TimeRange[]>> {
    const now = new Date();
    const [v2Schedules, legacyBusySchedules] = await Promise.all([
      this.bookingScheduleModel
        .find({
          providerId,
          providerLocalDate: { $in: dateKeys },
          scheduleType: BookingScheduleType.Photoshoot,
          $or: [
            { status: BookingScheduleStatus.Confirmed },
            { status: BookingScheduleStatus.Held, holdExpiresAt: { $gt: now } },
          ],
        })
        .select('startsAt endsAt providerLocalDate')
        .lean()
        .exec(),
      this.bookingsService.getBusySchedulesForProvider(providerId.toString()),
    ]);

    const rangesByDate = new Map<string, TimeRange[]>();
    const addRange = (dateKey: string, range: TimeRange | null) => {
      if (!range || !dateKeys.includes(dateKey)) return;
      const current = rangesByDate.get(dateKey) ?? [];
      current.push(range);
      rangesByDate.set(dateKey, current);
    };

    for (const schedule of v2Schedules) {
      if (!schedule.startsAt || !schedule.endsAt || !schedule.providerLocalDate)
        continue;
      const start = this.getBusinessTimeParts(new Date(schedule.startsAt));
      const end = this.getBusinessTimeParts(new Date(schedule.endsAt));
      if (start.date !== schedule.providerLocalDate || start.date !== end.date)
        continue;
      addRange(start.date, { start: start.minutes, end: end.minutes });
    }
    for (const slot of legacyBusySchedules.bookedSlots) {
      addRange(slot.date, this.parseRange(slot.timeSlot));
    }
    return rangesByDate;
  }

  private contains(range: TimeRange, session: ParsedSession): boolean {
    return (
      range.start <= session.startMinutes && session.endMinutes <= range.end
    );
  }

  private overlaps(range: TimeRange, session: ParsedSession): boolean {
    return range.start < session.endMinutes && session.startMinutes < range.end;
  }

  private parseRange(value: string): TimeRange | null {
    const [startValue, endValue] = value.split('-').map((part) => part.trim());
    const start = this.toMinutes(startValue);
    const end = this.toMinutes(endValue);
    return start !== null && end !== null && start < end
      ? { start, end }
      : null;
  }

  private toMinutes(value: string): number | null {
    if (!/^\d{2}:\d{2}$/.test(value)) return null;
    const [hour, minute] = value.split(':').map(Number);
    if (hour > 23 || minute > 59) return null;
    return hour * 60 + minute;
  }

  private hasExplicitTimeZone(value: string): boolean {
    return /(Z|[+-]\d{2}:\d{2})$/i.test(value);
  }

  private getBusinessTimeParts(value: Date): { date: string; minutes: number } {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: BUSINESS_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(value);
    const part = (type: string) =>
      parts.find((item) => item.type === type)?.value;
    const hour = Number(part('hour'));
    const minute = Number(part('minute'));
    return {
      date: `${part('year')}-${part('month')}-${part('day')}`,
      minutes: hour * 60 + minute,
    };
  }

  private distanceKm(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number,
  ): number {
    const toRad = (v: number) => (v * Math.PI) / 180;
    const r = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) *
        Math.cos(toRad(lat2)) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return r * c;
  }
}
