import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import {
  ProviderSchedule,
  ScheduleCapability,
  ScheduleType,
  TimeSlotRange,
} from '../schemas/provider-schedule.schema';
import { ShopScheduleConfig } from '../../bookings/services/time-slot-engine.service';
import { toVnDayKey } from '../utils/campaign-pricing.util';

export interface ValidTimeSlot {
  slotIndex: number;
  start: string;
  end: string;
  label: string;
}

export interface ResolvedDaySchedule {
  date: string;
  dayOfWeek: number;
  isOpen: boolean;
  isOffDay: boolean;
  workingHours: TimeSlotRange[];
  slotDurationMinutes: number;
  validSlots: ValidTimeSlot[];
  pickupTime: string | null;
  returnTime: string | null;
}

export interface ResolvedProviderSchedule {
  hasSchedule: boolean;
  workingDays: number[];
  offDays: string[];
  weeklyWorkingHours: Record<number, TimeSlotRange[]>;
  weeklyValidSlots: Record<number, ValidTimeSlot[]>;
  specificDateSchedules: Record<string, ResolvedDaySchedule>;
  getDaySchedule(dateStr: string): ResolvedDaySchedule;
  toShopScheduleConfig(): ShopScheduleConfig;
}

export type ScheduleValidationErrorCode =
  | 'NO_SCHEDULE'
  | 'OFF_DAY'
  | 'NON_WORKING_DAY'
  | 'OUTSIDE_WORKING_HOURS';

export type ScheduleValidationResult =
  | {
      valid: true;
      startDay: ResolvedDaySchedule;
      endDay: ResolvedDaySchedule;
    }
  | {
      valid: false;
      code: ScheduleValidationErrorCode;
      message: string;
      daySchedule?: ResolvedDaySchedule;
    };

const DEFAULT_LEGACY_HOURS: TimeSlotRange[] = [{ start: '07:00', end: '21:00' }];

export function parseClockToMinutes(time: string): number | null {
  if (typeof time !== 'string') return null;
  const trimmed = time.trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export function minutesToClock(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function toScheduleDateKey(value: Date | string): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
  }
  return toVnDayKey(value);
}

export function getVnDayOfWeek(dateStr: string): number {
  return new Date(`${dateStr}T12:00:00+07:00`).getUTCDay();
}

export function enumerateVnDateKeys(fromDateKey: string, toDateKey: string): string[] {
  const keys: string[] = [];
  const [fy, fm, fd] = fromDateKey.split('-').map(Number);
  const [ty, tm, td] = toDateKey.split('-').map(Number);
  if (!fy || !fm || !fd || !ty || !tm || !td) return keys;
  const cur = new Date(Date.UTC(fy, fm - 1, fd));
  const end = new Date(Date.UTC(ty, tm - 1, td));
  let guard = 0;
  while (cur <= end && guard < 400) {
    keys.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard += 1;
  }
  return keys;
}

function parseTimeRangeString(rangeStr: string): { startMin: number; endMin: number } | null {
  if (!rangeStr || !rangeStr.includes('-')) return null;
  const [sStr, eStr] = rangeStr.split('-').map((s) => s.trim());
  const startMin = parseClockToMinutes(sStr);
  const endMin = parseClockToMinutes(eStr);
  if (startMin === null || endMin === null || endMin <= startMin) return null;
  return { startMin, endMin };
}

function normalizeAndMergeIntervals(
  intervals: Array<{ startMin: number; endMin: number }>,
): TimeSlotRange[] {
  const valid = intervals
    .filter((i) => Number.isFinite(i.startMin) && Number.isFinite(i.endMin) && i.endMin > i.startMin)
    .sort((a, b) => a.startMin - b.startMin);
  if (valid.length === 0) return [];
  const merged: Array<{ startMin: number; endMin: number }> = [{ ...valid[0] }];
  for (let i = 1; i < valid.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = valid[i];
    if (curr.startMin <= prev.endMin) {
      prev.endMin = Math.max(prev.endMin, curr.endMin);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged.map((m) => ({
    start: minutesToClock(m.startMin),
    end: minutesToClock(m.endMin),
  }));
}

function subtractIntervals(
  baseRanges: TimeSlotRange[],
  blockedRanges: Array<{ startMin: number; endMin: number }>,
): TimeSlotRange[] {
  let segments = baseRanges
    .map((r) => {
      const s = parseClockToMinutes(r.start);
      const e = parseClockToMinutes(r.end);
      return s !== null && e !== null && e > s ? { startMin: s, endMin: e } : null;
    })
    .filter((x): x is { startMin: number; endMin: number } => Boolean(x));

  for (const blk of blockedRanges) {
    const nextSegments: Array<{ startMin: number; endMin: number }> = [];
    for (const seg of segments) {
      if (blk.endMin <= seg.startMin || blk.startMin >= seg.endMin) {
        nextSegments.push(seg);
      } else {
        if (blk.startMin > seg.startMin) {
          nextSegments.push({ startMin: seg.startMin, endMin: blk.startMin });
        }
        if (blk.endMin < seg.endMin) {
          nextSegments.push({ startMin: blk.endMin, endMin: seg.endMin });
        }
      }
    }
    segments = nextSegments;
  }

  return normalizeAndMergeIntervals(segments);
}

export function computeValidSlotsForRanges(workingHours: TimeSlotRange[], slotDurationMinutes = 120): ValidTimeSlot[] {
  if (!workingHours || workingHours.length === 0) return [];
  const intervals = workingHours
    .map((w) => {
      const startMin = parseClockToMinutes(w.start);
      const endMin = parseClockToMinutes(w.end);
      return startMin !== null && endMin !== null && endMin > startMin
        ? { startMin, endMin }
        : null;
    })
    .filter((x): x is { startMin: number; endMin: number } => Boolean(x));

  if (intervals.length === 0) return [];

  const duration = Number.isInteger(slotDurationMinutes) && slotDurationMinutes >= 30 && slotDurationMinutes <= 360
    ? slotDurationMinutes : 120;
  const validSlots: ValidTimeSlot[] = [];
  for (const interval of intervals) {
    let startMin = interval.startMin;
    while (startMin < interval.endMin) {
      const endMin = Math.min(startMin + duration, interval.endMin);
      const start = minutesToClock(startMin);
      const end = minutesToClock(endMin);
      validSlots.push({
        // Stable half-hour key; legacy lease code must not assume it is 1..7.
        slotIndex: Math.floor(startMin / 30) + 1,
        start,
        end,
        label: `${start} - ${end}`,
      });
      startMin = endMin;
    }
  }
  return validSlots;
}

export function isIntervalWithinWorkingHours(
  workingHours: TimeSlotRange[],
  startTime: string,
  endTime: string,
): boolean {
  const reqStart = parseClockToMinutes(startTime);
  const reqEnd = parseClockToMinutes(endTime);
  if (reqStart === null || reqEnd === null || reqEnd <= reqStart) return false;
  return workingHours.some((range) => {
    const rStart = parseClockToMinutes(range.start);
    const rEnd = parseClockToMinutes(range.end);
    return rStart !== null && rEnd !== null && rStart <= reqStart && reqEnd <= rEnd;
  });
}

/**
 * Pure schedule resolver from raw ProviderSchedule documents.
 * Filters exclusively to capability === 'AODAI_RENTAL' or null/undefined
 * (never Photography), giving 'AODAI_RENTAL' precedence over null when both exist.
 */
export function resolveAodaiScheduleFromRecords(
  rawSchedules: any[],
): ResolvedProviderSchedule {
  const aodaiSchedules = (rawSchedules || []).filter(
    (s) =>
      s &&
      (s.capability === ScheduleCapability.AodaiRental ||
        s.capability === null ||
        s.capability === undefined),
  );

  const hasSchedule = aodaiSchedules.length > 0;

  // Prefer AODAI_RENTAL over null for the same dayOfWeek
  const recurringByDay = new Map<number, any>();
  const sortedForPriority = [...aodaiSchedules].sort((a, b) => {
    const pa = a.capability === ScheduleCapability.AodaiRental ? 0 : 1;
    const pb = b.capability === ScheduleCapability.AodaiRental ? 0 : 1;
    return pa - pb;
  });

  for (const sched of sortedForPriority) {
    if (
      sched.scheduleType === ScheduleType.Recurring &&
      typeof sched.dayOfWeek === 'number' &&
      sched.dayOfWeek >= 0 &&
      sched.dayOfWeek <= 6
    ) {
      if (!recurringByDay.has(sched.dayOfWeek)) {
        recurringByDay.set(sched.dayOfWeek, sched);
      }
    }
  }

  // Prefer AODAI_RENTAL over null for the same specificDate
  const specificByDate = new Map<string, any>();
  const allOffDaysSet = new Set<string>();

  for (const sched of sortedForPriority) {
    if (sched.scheduleType !== ScheduleType.SpecificDate) continue;

    if (Array.isArray(sched.offDays)) {
      for (const d of sched.offDays) {
        const key = toScheduleDateKey(d);
        allOffDaysSet.add(key);
        if (!sched.specificDate && !specificByDate.has(key)) {
          specificByDate.set(key, { ...sched, specificDate: d });
        }
      }
    }

    if (sched.specificDate) {
      const key = toScheduleDateKey(sched.specificDate);
      if (!specificByDate.has(key)) {
        specificByDate.set(key, sched);
      }
    }
  }

  const getRecurringHoursForWeekday = (dayOfWeek: number): TimeSlotRange[] => {
    if (recurringByDay.size === 0) {
      return hasSchedule ? DEFAULT_LEGACY_HOURS : [];
    }
    const rec = recurringByDay.get(dayOfWeek);
    if (!rec) return [];
    if (rec.workingHours === undefined || rec.workingHours === null) {
      return DEFAULT_LEGACY_HOURS;
    }
    if (!Array.isArray(rec.workingHours) || rec.workingHours.length === 0) {
      return [];
    }
    const intervals: Array<{ startMin: number; endMin: number }> = rec.workingHours
      .map((w: any): { startMin: number; endMin: number } | null => {
        const s = parseClockToMinutes(w?.start);
        const e = parseClockToMinutes(w?.end);
        return s !== null && e !== null && e > s ? { startMin: s, endMin: e } : null;
      })
      .filter((x: { startMin: number; endMin: number } | null): x is { startMin: number; endMin: number } => Boolean(x));
    return normalizeAndMergeIntervals(intervals);
  };

  const getSlotDurationForWeekday = (dayOfWeek: number): number => {
    const raw = Number(recurringByDay.get(dayOfWeek)?.hourlySlotDurationMinutes);
    return Number.isInteger(raw) && raw >= 30 && raw <= 360 && raw % 30 === 0 ? raw : 120;
  };

  const weeklyWorkingHours: Record<number, TimeSlotRange[]> = {};
  const weeklyValidSlots: Record<number, ValidTimeSlot[]> = {};
  const workingDays: number[] = [];

  for (let dow = 0; dow <= 6; dow++) {
    const hours = getRecurringHoursForWeekday(dow);
    weeklyWorkingHours[dow] = hours;
    weeklyValidSlots[dow] = computeValidSlotsForRanges(hours, getSlotDurationForWeekday(dow));
    if (hours.length > 0) {
      workingDays.push(dow);
    }
  }

  const getDaySchedule = (dateStr: string): ResolvedDaySchedule => {
    const dayOfWeek = getVnDayOfWeek(dateStr);

    if (!hasSchedule) {
      return {
        date: dateStr,
        dayOfWeek,
        isOpen: false,
        isOffDay: false,
        workingHours: [],
        slotDurationMinutes: 120,
        validSlots: [],
        pickupTime: null,
        returnTime: null,
      };
    }

    const specific = specificByDate.get(dateStr);
    const isSpecificOffDay =
      allOffDaysSet.has(dateStr) ||
      Boolean(
        specific?.offDays?.some((d: Date | string) => toScheduleDateKey(d) === dateStr),
      );

    if (isSpecificOffDay) {
      return {
        date: dateStr,
        dayOfWeek,
        isOpen: false,
        isOffDay: true,
        workingHours: [],
        slotDurationMinutes: 120,
        validSlots: [],
        pickupTime: null,
        returnTime: null,
      };
    }

    let workingHours = getRecurringHoursForWeekday(dayOfWeek);

    if (specific) {
      const availableCustom: Array<{ startMin: number; endMin: number }> = [];
      const blockedCustom: Array<{ startMin: number; endMin: number }> = [];

      if (Array.isArray(specific.customSlots)) {
        for (const cs of specific.customSlots) {
          const parsed = parseTimeRangeString(cs?.timeSlot);
          if (!parsed) continue;
          const status = String(cs?.status || '').toUpperCase();
          if (status === 'AVAILABLE') {
            availableCustom.push(parsed);
          } else if (status === 'BLOCKED' || status === 'BOOKED') {
            blockedCustom.push(parsed);
          }
        }
      }

      if (availableCustom.length > 0) {
        workingHours = normalizeAndMergeIntervals(availableCustom);
      } else if (Array.isArray(specific.workingHours) && specific.workingHours.length > 0) {
        const specIntervals: Array<{ startMin: number; endMin: number }> = specific.workingHours
          .map((w: any): { startMin: number; endMin: number } | null => {
            const s = parseClockToMinutes(w?.start);
            const e = parseClockToMinutes(w?.end);
            return s !== null && e !== null && e > s ? { startMin: s, endMin: e } : null;
          })
          .filter((x: { startMin: number; endMin: number } | null): x is { startMin: number; endMin: number } => Boolean(x));
        workingHours = normalizeAndMergeIntervals(specIntervals);
      }

      if (blockedCustom.length > 0 && workingHours.length > 0) {
        workingHours = subtractIntervals(workingHours, blockedCustom);
      }
    }

    const slotDurationMinutes = getSlotDurationForWeekday(dayOfWeek);
    const validSlots = computeValidSlotsForRanges(workingHours, slotDurationMinutes);
    const isOpen = workingHours.length > 0;
    const pickupTime = isOpen ? workingHours[0].start : null;
    const returnTime = isOpen ? workingHours[workingHours.length - 1].end : null;

    return {
      date: dateStr,
      dayOfWeek,
      isOpen,
      isOffDay: false,
      workingHours,
      slotDurationMinutes,
      validSlots,
      pickupTime,
      returnTime,
    };
  };

  const specificDateSchedules: Record<string, ResolvedDaySchedule> = {};
  const specificKeys = new Set<string>([
    ...Array.from(specificByDate.keys()),
    ...Array.from(allOffDaysSet),
  ]);
  for (const dateKey of specificKeys) {
    specificDateSchedules[dateKey] = getDaySchedule(dateKey);
  }

  const offDays = Array.from(allOffDaysSet).sort();

  const toShopScheduleConfig = (): ShopScheduleConfig => {
    const weeklyOffDays =
      recurringByDay.size > 0
        ? [0, 1, 2, 3, 4, 5, 6].filter((d) => (weeklyWorkingHours[d]?.length || 0) === 0)
        : undefined;
    return {
      weeklyOffDays,
      offDays: offDays.length > 0 ? offDays : undefined,
      resolveDayWorkingHours: (dateStr: string) => getDaySchedule(dateStr).workingHours,
    };
  };

  return {
    hasSchedule,
    workingDays,
    offDays,
    weeklyWorkingHours,
    weeklyValidSlots,
    specificDateSchedules,
    getDaySchedule,
    toShopScheduleConfig,
  };
}

export function validateRentalAgainstSchedule(
  resolved: ResolvedProviderSchedule,
  params: {
    rentalType: 'DAILY' | 'HOURLY';
    fromDateKey: string;
    toDateKey: string;
    startTime?: string;
    endTime?: string;
  },
): ScheduleValidationResult {
  if (!resolved.hasSchedule) {
    return {
      valid: false,
      code: 'NO_SCHEDULE',
      message: 'Nhà cung cấp chưa thiết lập lịch làm việc. Vui lòng quay lại sau.',
    };
  }

  if (params.rentalType === 'HOURLY') {
    const day = resolved.getDaySchedule(params.fromDateKey);
    if (day.isOffDay) {
      return {
        valid: false,
        code: 'OFF_DAY',
        message: 'Cửa hàng nghỉ làm việc vào ngày đã chọn.',
        daySchedule: day,
      };
    }
    if (!day.isOpen || day.workingHours.length === 0) {
      return {
        valid: false,
        code: 'NON_WORKING_DAY',
        message: 'Cửa hàng không mở cửa vào ngày tuần đã chọn.',
        daySchedule: day,
      };
    }
    const requestedStart = params.startTime;
    const requestedEnd = params.endTime;
    const isSelectableSlotRange = (() => {
      if (!requestedStart || !requestedEnd) return false;
      const first = day.validSlots.findIndex((slot) => slot.start === requestedStart);
      if (first < 0) return false;
      let cursor = day.validSlots[first].end;
      if (cursor === requestedEnd) return true;
      for (let i = first + 1; i < day.validSlots.length; i++) {
        if (day.validSlots[i].start !== cursor) return false;
        cursor = day.validSlots[i].end;
        if (cursor === requestedEnd) return true;
      }
      return false;
    })();
    if (!requestedStart || !requestedEnd || !isSelectableSlotRange || !isIntervalWithinWorkingHours(day.workingHours, requestedStart, requestedEnd)) {
      const hoursLabel = day.workingHours.map((w) => `${w.start}-${w.end}`).join(', ');
      return {
        valid: false,
        code: 'OUTSIDE_WORKING_HOURS',
        message: `Khung giờ ${params.startTime || ''}-${params.endTime || ''} nằm ngoài giờ làm việc của cửa hàng ngày ${params.fromDateKey} (${hoursLabel}).`,
        daySchedule: day,
      };
    }
    return { valid: true, startDay: day, endDay: day };
  }

  // DAILY
  const dateKeys = enumerateVnDateKeys(params.fromDateKey, params.toDateKey);
  if (dateKeys.length === 0) {
    return {
      valid: false,
      code: 'NON_WORKING_DAY',
      message: 'Khoảng ngày thuê không hợp lệ.',
    };
  }

  for (const key of dateKeys) {
    const day = resolved.getDaySchedule(key);
    if (day.isOffDay) {
      return {
        valid: false,
        code: 'OFF_DAY',
        message: 'Cửa hàng nghỉ làm việc vào ngày đã chọn.',
        daySchedule: day,
      };
    }
    if (!day.isOpen) {
      return {
        valid: false,
        code: 'NON_WORKING_DAY',
        message: 'Cửa hàng không mở cửa vào ngày tuần đã chọn.',
        daySchedule: day,
      };
    }
  }

  return {
    valid: true,
    startDay: resolved.getDaySchedule(params.fromDateKey),
    endDay: resolved.getDaySchedule(params.toDateKey),
  };
}

@Injectable()
export class AodaiScheduleResolverService {
  constructor(
    @InjectModel(ProviderSchedule.name)
    private readonly providerScheduleModel: Model<ProviderSchedule>,
  ) {}

  async resolveForProvider(
    providerId: Types.ObjectId | string,
    session?: ClientSession | null,
  ): Promise<ResolvedProviderSchedule> {
    const providerObjId =
      typeof providerId === 'string' ? new Types.ObjectId(providerId) : providerId;

    const query = this.providerScheduleModel.find({
      providerId: providerObjId,
      $or: [
        { capability: ScheduleCapability.AodaiRental },
        { capability: null },
      ],
    });
    if (session && typeof query.session === 'function') {
      query.session(session);
    }
    const records = await (typeof query.lean === 'function'
      ? query.lean().exec()
      : query.exec());

    return resolveAodaiScheduleFromRecords(records || []);
  }
}
