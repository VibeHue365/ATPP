import { BadRequestException, Injectable } from '@nestjs/common';

export const ALLOWED_SLOT_HOURS = [7, 9, 11, 13, 15, 17, 19, 21];

export interface TimeSlotDefinition {
  slotIndex: number; // 1 to 7
  startHour: number; // 7, 9, 11, 13, 15, 17, 19
  startMinute: number;
  endHour: number; // 9, 11, 13, 15, 17, 19, 21
  endMinute: number;
  timeSlotString: string; // e.g. "07:00-09:00"
}

export interface SlotAllocation {
  dateStr: string; // "YYYY-MM-DD" in Asia/Ho_Chi_Minh
  slotIndex: number; // 1 to 7
  start: Date;
  end: Date;
  timeSlotString: string;
}

export interface UpfrontBlockCalculation {
  rentalSlots: SlotAllocation[];
  turnaroundSlots: SlotAllocation[];
  rentalTo: Date;
  availableFrom: Date;
}

export interface ShopWorkingInterval {
  start: string;
  end: string;
}

export interface ShopScheduleConfig {
  offDays?: (Date | string)[]; // Specific dates e.g. "2026-11-22"
  weeklyOffDays?: number[]; // e.g. [0] for Sunday
  resolveDayWorkingHours?: (dateStr: string) => ShopWorkingInterval[];
}

export const FIXED_TIME_SLOTS: TimeSlotDefinition[] = [
  {
    slotIndex: 1,
    startHour: 7,
    startMinute: 0,
    endHour: 9,
    endMinute: 0,
    timeSlotString: '07:00-09:00',
  },
  {
    slotIndex: 2,
    startHour: 9,
    startMinute: 0,
    endHour: 11,
    endMinute: 0,
    timeSlotString: '09:00-11:00',
  },
  {
    slotIndex: 3,
    startHour: 11,
    startMinute: 0,
    endHour: 13,
    endMinute: 0,
    timeSlotString: '11:00-13:00',
  },
  {
    slotIndex: 4,
    startHour: 13,
    startMinute: 0,
    endHour: 15,
    endMinute: 0,
    timeSlotString: '13:00-15:00',
  },
  {
    slotIndex: 5,
    startHour: 15,
    startMinute: 0,
    endHour: 17,
    endMinute: 0,
    timeSlotString: '15:00-17:00',
  },
  {
    slotIndex: 6,
    startHour: 17,
    startMinute: 0,
    endHour: 19,
    endMinute: 0,
    timeSlotString: '17:00-19:00',
  },
  {
    slotIndex: 7,
    startHour: 19,
    startMinute: 0,
    endHour: 21,
    endMinute: 0,
    timeSlotString: '19:00-21:00',
  },
];

const SLOT_BOUNDARIES_MINUTES = [420, 540, 660, 780, 900, 1020, 1140, 1260]; // 07:00 to 21:00

@Injectable()
export class TimeSlotEngineService {
  /**
   * Convert any UTC Date to Vietnam time components (Asia/Ho_Chi_Minh, UTC+7).
   */
  getVnParts(date: Date): {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    dayOfWeek: number;
    dateStr: string;
    totalMinutes: number;
  } {
    const vnTime = new Date(date.getTime() + 7 * 3600 * 1000);
    const year = vnTime.getUTCFullYear();
    const month = vnTime.getUTCMonth() + 1;
    const day = vnTime.getUTCDate();
    const hour = vnTime.getUTCHours();
    const minute = vnTime.getUTCMinutes();
    const dayOfWeek = vnTime.getUTCDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
    const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const totalMinutes = hour * 60 + minute;
    return { year, month, day, hour, minute, dayOfWeek, dateStr, totalMinutes };
  }

  /**
   * Create a Date object from Vietnam local time components.
   */
  makeVnDate(
    year: number,
    month: number,
    day: number,
    hour: number,
    minute: number,
  ): Date {
    return new Date(Date.UTC(year, month - 1, day, hour - 7, minute, 0, 0));
  }

  /**
   * Parse a YYYY-MM-DD dateStr into year, month, day numbers.
   */
  parseDateStr(dateStr: string): { year: number; month: number; day: number } {
    const [y, m, d] = dateStr.split('-').map(Number);
    return { year: y, month: m, day: d };
  }

  private parseClockMinutes(time: string): number | null {
    const [h, m] = String(time || '').trim().split(':').map(Number);
    if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
      return null;
    }
    return h * 60 + m;
  }

  private getDayIntervalsMinutes(
    dateStr: string,
    schedule?: ShopScheduleConfig,
  ): Array<{ startMin: number; endMin: number }> {
    if (!schedule?.resolveDayWorkingHours) {
      return [{ startMin: 420, endMin: 1260 }];
    }
    const raw = schedule.resolveDayWorkingHours(dateStr) || [];
    return raw
      .map((r) => {
        const startMin = this.parseClockMinutes(r.start);
        const endMin = this.parseClockMinutes(r.end);
        return startMin !== null && endMin !== null && endMin > startMin
          ? { startMin, endMin }
          : null;
      })
      .filter((x): x is { startMin: number; endMin: number } => Boolean(x))
      .sort((a, b) => a.startMin - b.startMin);
  }

  isSlotValidForDate(
    dateStr: string,
    slotIndex: number,
    schedule?: ShopScheduleConfig,
  ): boolean {
    const slotDef = FIXED_TIME_SLOTS.find((s) => s.slotIndex === slotIndex);
    if (!slotDef) return false;
    const { year, month, day } = this.parseDateStr(dateStr);
    const dateObj = this.makeVnDate(year, month, day, 12, 0);
    if (this.isOffDay(dateObj, schedule)) return false;

    const intervals = this.getDayIntervalsMinutes(dateStr, schedule);
    const slotStart = slotDef.startHour * 60 + slotDef.startMinute;
    const slotEnd = slotDef.endHour * 60 + slotDef.endMinute;
    return intervals.some(
      (it) => it.startMin <= slotStart && slotEnd <= it.endMin,
    );
  }

  private getFirstOpenMinuteForDate(
    dateStr: string,
    schedule?: ShopScheduleConfig,
  ): number {
    const intervals = this.getDayIntervalsMinutes(dateStr, schedule);
    return intervals.length > 0 ? intervals[0].startMin : 420;
  }

  private getValidBoundariesForDate(
    dateStr: string,
    schedule?: ShopScheduleConfig,
  ): number[] {
    if (!schedule?.resolveDayWorkingHours) {
      return SLOT_BOUNDARIES_MINUTES;
    }
    const intervals = this.getDayIntervalsMinutes(dateStr, schedule);
    if (intervals.length === 0) return [];
    return SLOT_BOUNDARIES_MINUTES.filter((b) =>
      intervals.some((it) => it.startMin <= b && b <= it.endMin),
    );
  }

  /**
   * Check if a specific date in VN time is a shop off-day.
   */
  isOffDay(date: Date, schedule?: ShopScheduleConfig): boolean {
    if (!schedule) return false;
    const parts = this.getVnParts(date);

    if (
      schedule.weeklyOffDays &&
      schedule.weeklyOffDays.includes(parts.dayOfWeek)
    ) {
      return true;
    }

    if (schedule.offDays && schedule.offDays.length > 0) {
      const match = schedule.offDays.some((off) => {
        if (typeof off === 'string') {
          return off.startsWith(parts.dateStr);
        }
        if (off instanceof Date) {
          return this.getVnParts(off).dateStr === parts.dateStr;
        }
        return false;
      });
      if (match) return true;
    }

    if (schedule.resolveDayWorkingHours) {
      const intervals = this.getDayIntervalsMinutes(parts.dateStr, schedule);
      if (intervals.length === 0) return true;
    }

    return false;
  }

  /**
   * Advance to the next working day's opening time if the current day is an off day.
   */
  advanceToNextWorkingDayStart(
    fromDate: Date,
    schedule?: ShopScheduleConfig,
  ): Date {
    let current = new Date(fromDate);
    let guard = 0;
    while (this.isOffDay(current, schedule) && guard < 180) {
      // Add 24 hours to go to the next day
      current = new Date(current.getTime() + 24 * 3600 * 1000);
      const parts = this.getVnParts(current);
      const openMin = this.getFirstOpenMinuteForDate(parts.dateStr, schedule);
      current = this.makeVnDate(
        parts.year,
        parts.month,
        parts.day,
        Math.floor(openMin / 60),
        openMin % 60,
      );
      guard++;
    }
    return current;
  }

  /**
   * Round up time T to the smallest slot boundary B >= T.
   * If T falls outside working hours, rollovers to opening of the next working day.
   */
  roundUpToSlotBoundary(time: Date, schedule?: ShopScheduleConfig): Date {
    const parts = this.getVnParts(time);

    // If time falls on an off day, advance immediately to next working day opening
    if (this.isOffDay(time, schedule)) {
      const nextDay = new Date(time.getTime() + 24 * 3600 * 1000);
      const nextParts = this.getVnParts(nextDay);
      const openMin = this.getFirstOpenMinuteForDate(nextParts.dateStr, schedule);
      const startOfNext = this.makeVnDate(
        nextParts.year,
        nextParts.month,
        nextParts.day,
        Math.floor(openMin / 60),
        openMin % 60,
      );
      return this.advanceToNextWorkingDayStart(startOfNext, schedule);
    }

    const m = parts.totalMinutes;
    const openMin = this.getFirstOpenMinuteForDate(parts.dateStr, schedule);
    const validBoundaries = this.getValidBoundariesForDate(parts.dateStr, schedule);

    // Before or at opening
    if (m <= openMin) {
      const firstBoundary = validBoundaries[0] ?? openMin;
      return this.makeVnDate(
        parts.year,
        parts.month,
        parts.day,
        Math.floor(firstBoundary / 60),
        firstBoundary % 60,
      );
    }

    // Between opening and closing
    for (const b of validBoundaries) {
      if (b >= m) {
        const bHour = Math.floor(b / 60);
        const bMin = b % 60;
        return this.makeVnDate(parts.year, parts.month, parts.day, bHour, bMin);
      }
    }

    // After closing -> Rollover to next working day opening
    const nextDay = new Date(time.getTime() + 24 * 3600 * 1000);
    const nextParts = this.getVnParts(nextDay);
    const nextOpenMin = this.getFirstOpenMinuteForDate(nextParts.dateStr, schedule);
    const startOfNext = this.makeVnDate(
      nextParts.year,
      nextParts.month,
      nextParts.day,
      Math.floor(nextOpenMin / 60),
      nextOpenMin % 60,
    );
    return this.advanceToNextWorkingDayStart(startOfNext, schedule);
  }

  /**
   * Helper to get a slot allocation for a given dateStr and slotIndex (1 to 7).
   */
  getSlotAllocation(dateStr: string, slotIndex: number): SlotAllocation {
    const slotDef = FIXED_TIME_SLOTS.find((s) => s.slotIndex === slotIndex);
    if (!slotDef) {
      throw new Error(`Invalid slotIndex: ${slotIndex}. Must be 1 to 7.`);
    }
    const { year, month, day } = this.parseDateStr(dateStr);
    const start = this.makeVnDate(
      year,
      month,
      day,
      slotDef.startHour,
      slotDef.startMinute,
    );
    const end = this.makeVnDate(
      year,
      month,
      day,
      slotDef.endHour,
      slotDef.endMinute,
    );
    return {
      dateStr,
      slotIndex,
      start,
      end,
      timeSlotString: slotDef.timeSlotString,
    };
  }

  /**
   * Validate and parse a timeSlot string like "07:00 - 11:00" or "07:00-09:00".
   * Accepts half-hour boundaries. Actual permitted windows are subsequently
   * checked against the provider's resolved schedule.
   */
  parseAndValidateTimeSlot(timeSlot: string): {
    startSlotIndex: number;
    rentalSlotCount: number;
  } {
    if (!timeSlot || !timeSlot.includes('-')) {
      throw new BadRequestException(
        `Khung giờ thuê không hợp lệ: "${timeSlot}". Vui lòng chọn khung giờ dạng "07:00 - 11:00".`,
      );
    }
    const parts = timeSlot.split('-');
    const startStr = parts[0]?.trim();
    const endStr = parts[1]?.trim();
    const [sh, sm] = (startStr || '').split(':').map(Number);
    const [eh, em] = (endStr || '').split(':').map(Number);

    if (
      !Number.isInteger(sh) ||
      !Number.isInteger(eh) ||
      ![0, 30].includes(sm) ||
      ![0, 30].includes(em) ||
      sh < 0 || sh > 23 || eh < 0 || eh > 23 ||
      eh <= sh ||
      (eh * 60 + em) <= (sh * 60 + sm)
    ) {
      throw new BadRequestException(
        `Khung giờ thuê theo giờ không hợp lệ: "${timeSlot}". Giờ phải theo mốc 30 phút và giờ kết thúc phải sau giờ bắt đầu.`,
      );
    }

    const startSlotIndex = Math.floor(((sh * 60 + sm) - 420) / 120) + 1;
    const rentalSlotCount = Math.ceil(((eh * 60 + em) - (sh * 60 + sm)) / 120);
    return { startSlotIndex, rentalSlotCount };
  }

  /**
   * Parse a timeSlotString like "07:00-09:00" into slotIndex.
   */
  getSlotIndexFromString(timeSlot: string): number {
    const trimmed = timeSlot.trim();
    const found = FIXED_TIME_SLOTS.find((s) => s.timeSlotString === trimmed);
    if (!found) {
      try {
        return this.parseAndValidateTimeSlot(timeSlot).startSlotIndex;
      } catch {
        const startPart = trimmed.split('-')[0]?.trim();
        const matchByStart = FIXED_TIME_SLOTS.find((s) =>
          s.timeSlotString.startsWith(startPart),
        );
        if (matchByStart) return matchByStart.slotIndex;
        throw new BadRequestException(
          `Invalid time slot string: "${timeSlot}". Allowed: 07:00-09:00, 09:00-11:00, etc.`,
        );
      }
    }
    return found.slotIndex;
  }

  /**
   * Calculate consecutive slots for rental and subsequent turnaround slots.
   * Total turnaround = turnaroundSlots * 2h (no extra boundary slot).
   */
  calculateUpfrontBlock(
    startDateStr: string,
    startSlotIndex: number,
    rentalSlotCount: number,
    turnaroundSlotsCount: number,
    schedule?: ShopScheduleConfig,
  ): UpfrontBlockCalculation {
    const rentalSlots: SlotAllocation[] = [];
    let curDateStr = startDateStr;
    let curSlotIdx = startSlotIndex;

    const advanceToNextWorkingSlot = (
      fromDateStr: string,
      fromSlotIdx: number,
    ): { dateStr: string; slotIndex: number } => {
      let dStr = fromDateStr;
      let sIdx = fromSlotIdx;
      let daysChecked = 0;

      while (daysChecked < 180) {
        if (sIdx > 7) {
          const { year, month, day } = this.parseDateStr(dStr);
          let nextDay = new Date(
            this.makeVnDate(year, month, day, 7, 0).getTime() + 24 * 3600 * 1000,
          );
          nextDay = this.advanceToNextWorkingDayStart(nextDay, schedule);
          dStr = this.getVnParts(nextDay).dateStr;
          sIdx = 1;
          daysChecked++;
          continue;
        }
        if (
          !schedule?.resolveDayWorkingHours ||
          this.isSlotValidForDate(dStr, sIdx, schedule)
        ) {
          return { dateStr: dStr, slotIndex: sIdx };
        }
        sIdx++;
      }

      throw new BadRequestException(
        'Không tìm thấy khung giờ làm việc hợp lệ tiếp theo của cửa hàng.',
      );
    };

    // 1. Allocate rental slots
    for (let i = 0; i < rentalSlotCount; i++) {
      if (schedule?.resolveDayWorkingHours) {
        if (
          curSlotIdx > 7 ||
          !this.isSlotValidForDate(curDateStr, curSlotIdx, schedule)
        ) {
          throw new BadRequestException(
            'Khung giờ thuê không nằm trọn trong giờ làm việc hợp lệ của cửa hàng.',
          );
        }
      } else if (curSlotIdx > 7) {
        // Legacy fallback when no resolveDayWorkingHours is configured
        const { year, month, day } = this.parseDateStr(curDateStr);
        let nextDay = new Date(
          this.makeVnDate(year, month, day, 7, 0).getTime() + 24 * 3600 * 1000,
        );
        nextDay = this.advanceToNextWorkingDayStart(nextDay, schedule);
        curDateStr = this.getVnParts(nextDay).dateStr;
        curSlotIdx = 1;
      }
      rentalSlots.push(this.getSlotAllocation(curDateStr, curSlotIdx));
      curSlotIdx++;
    }

    const lastRentalSlot = rentalSlots[rentalSlots.length - 1];
    const rentalTo = lastRentalSlot.end;

    // 2. Allocate turnaround slots
    const turnaroundSlots: SlotAllocation[] = [];
    if (turnaroundSlotsCount > 0) {
      for (let j = 0; j < turnaroundSlotsCount; j++) {
        const nextSlot = advanceToNextWorkingSlot(curDateStr, curSlotIdx);
        curDateStr = nextSlot.dateStr;
        curSlotIdx = nextSlot.slotIndex;
        turnaroundSlots.push(this.getSlotAllocation(curDateStr, curSlotIdx));
        curSlotIdx++;
      }
    }

    const availableFrom =
      turnaroundSlots.length > 0
        ? turnaroundSlots[turnaroundSlots.length - 1].end
        : rentalTo;

    return {
      rentalSlots,
      turnaroundSlots,
      rentalTo,
      availableFrom,
    };
  }

  /**
   * Calculate availableFrom upon actual return (supports early return, on-time return, late return).
   * Formula:
   *   availableFrom = max(contractualRentalTo, roundUpToSlotBoundary(actualReturnedAt + turnaroundDuration))
   */
  calculateReturnAvailableFrom(
    contractualRentalTo: Date,
    actualReturnedAt: Date,
    turnaroundSlotsCount: number,
    schedule?: ShopScheduleConfig,
  ): Date {
    if (turnaroundSlotsCount === 0) {
      const rounded = this.roundUpToSlotBoundary(actualReturnedAt, schedule);
      return contractualRentalTo.getTime() > rounded.getTime()
        ? contractualRentalTo
        : rounded;
    }

    // Advance actualReturnedAt by turnaroundSlotsCount * 2 hours in working hours
    let remainingMinutes = turnaroundSlotsCount * 120;
    let current = new Date(actualReturnedAt);
    let guard = 0;

    while (remainingMinutes > 0 && guard < 500) {
      guard++;
      // If current is off-day, advance to next working day opening
      if (this.isOffDay(current, schedule)) {
        current = this.advanceToNextWorkingDayStart(current, schedule);
      }

      const parts = this.getVnParts(current);
      const m = parts.totalMinutes;
      const intervals = this.getDayIntervalsMinutes(parts.dateStr, schedule);

      const nextInterval = intervals.find((it) => it.endMin > m);
      if (!nextInterval) {
        // At or after closing -> Rollover to next working day opening
        const nextDay = new Date(current.getTime() + 24 * 3600 * 1000);
        const nextParts = this.getVnParts(nextDay);
        const nextOpenMin = this.getFirstOpenMinuteForDate(
          nextParts.dateStr,
          schedule,
        );
        current = this.makeVnDate(
          nextParts.year,
          nextParts.month,
          nextParts.day,
          Math.floor(nextOpenMin / 60),
          nextOpenMin % 60,
        );
        current = this.advanceToNextWorkingDayStart(current, schedule);
        continue;
      }

      if (m < nextInterval.startMin) {
        // Before shift start (or during break) -> Jump to shift start
        current = this.makeVnDate(
          parts.year,
          parts.month,
          parts.day,
          Math.floor(nextInterval.startMin / 60),
          nextInterval.startMin % 60,
        );
        continue;
      }

      // Inside nextInterval: available minutes until nextInterval.endMin
      const availableInShift = nextInterval.endMin - m;
      if (remainingMinutes <= availableInShift) {
        current = new Date(current.getTime() + remainingMinutes * 60 * 1000);
        remainingMinutes = 0;
      } else {
        remainingMinutes -= availableInShift;
        current = this.makeVnDate(
          parts.year,
          parts.month,
          parts.day,
          Math.floor(nextInterval.endMin / 60),
          nextInterval.endMin % 60,
        );
      }
    }

    const roundedCleanEnd = this.roundUpToSlotBoundary(current, schedule);
    return contractualRentalTo.getTime() > roundedCleanEnd.getTime()
      ? contractualRentalTo
      : roundedCleanEnd;
  }

  /**
   * Computes the end of cleaning/preparation in actual working minutes.
   * Unlike the legacy lease helper it deliberately does not round to a fixed
   * 2-hour boundary: dynamic rental slots may start at 08:00, 10:00 or end
   * at a one-hour remainder.  Callers use this value as reservation end.
   */
  calculateTurnaroundAvailableFromExact(
    returnedAt: Date,
    turnaroundSlotsCount: number,
    schedule?: ShopScheduleConfig,
  ): Date {
    let remainingMinutes = Math.max(0, turnaroundSlotsCount) * 120;
    let current = new Date(returnedAt);
    let guard = 0;
    while (remainingMinutes > 0 && guard++ < 500) {
      if (this.isOffDay(current, schedule)) {
        current = this.advanceToNextWorkingDayStart(current, schedule);
        continue;
      }
      const parts = this.getVnParts(current);
      const intervals = this.getDayIntervalsMinutes(parts.dateStr, schedule);
      const next = intervals.find((it) => it.endMin > parts.totalMinutes);
      if (!next) {
        const nextDay = new Date(current.getTime() + 24 * 3600 * 1000);
        const p = this.getVnParts(nextDay);
        current = this.advanceToNextWorkingDayStart(
          this.makeVnDate(p.year, p.month, p.day, 0, 0),
          schedule,
        );
        continue;
      }
      if (parts.totalMinutes < next.startMin) {
        current = this.makeVnDate(parts.year, parts.month, parts.day, Math.floor(next.startMin / 60), next.startMin % 60);
        continue;
      }
      const usable = next.endMin - parts.totalMinutes;
      const consumed = Math.min(usable, remainingMinutes);
      current = new Date(current.getTime() + consumed * 60 * 1000);
      remainingMinutes -= consumed;
    }
    if (remainingMinutes > 0) throw new BadRequestException('Không thể tính xong thời gian giặt ủi trong lịch làm việc của cửa hàng.');
    return current;
  }
}
