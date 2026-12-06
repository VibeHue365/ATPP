import type {
  DayScheduleInfo,
  ProductSlot,
  ProviderScheduleInfo,
} from '../types';

export const parseClockMinutes = (t: string): number => {
  const [h, m] = String(t || '').trim().split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return NaN;
  return h * 60 + m;
};

export const isTimeSlotOverlap = (slot1: string, slot2: string): boolean => {
  const [start1Str, end1Str] = slot1.split('-').map((s) => s.trim());
  const [start2Str, end2Str] = slot2.split('-').map((s) => s.trim());
  if (!start1Str || !end1Str || !start2Str || !end2Str) return false;
  const s1 = parseClockMinutes(start1Str);
  const e1 = parseClockMinutes(end1Str);
  const s2 = parseClockMinutes(start2Str);
  const e2 = parseClockMinutes(end2Str);
  if ([s1, e1, s2, e2].some((v) => Number.isNaN(v))) return false;
  return s1 < e2 && s2 < e1;
};

export const formatSingleDate = (dateStr?: string | null): string => {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  if (dateStr.includes('/')) return dateStr;
  return dateStr;
};

export const getDayDuration = (startDate?: string, endDate?: string): number => {
  if (!startDate || !endDate) return 1;
  const start = new Date(startDate);
  const end = new Date(endDate);
  const diff = Math.abs(end.getTime() - start.getTime());
  return Math.ceil(diff / (1000 * 60 * 60 * 24)) + 1;
};

export const getHourDuration = (startTime: string, endTime: string): number => {
  const s = parseClockMinutes(startTime);
  const e = parseClockMinutes(endTime);
  if (Number.isNaN(s) || Number.isNaN(e) || e <= s) return 2;
  return (e - s) / 60;
};

export const areContiguousSlots = (
  slots: ProductSlot[],
  startIdx: number,
  endIdx: number,
): boolean => {
  if (startIdx < 0 || endIdx < startIdx || endIdx >= slots.length) return false;
  for (let idx = startIdx; idx < endIdx; idx++) {
    if (slots[idx].end !== slots[idx + 1].start) {
      return false;
    }
  }
  return true;
};

export const buildScheduleInfoFromBusyResponse = (
  busyData: {
    hasSchedule?: boolean;
    slotDurationHours?: number;
    workingDays?: number[];
    offDays?: string[];
    weeklySchedule?: ProviderScheduleInfo['weeklySchedule'];
    specificDateSchedules?: ProviderScheduleInfo['specificDateSchedules'];
    daySchedules?: ProviderScheduleInfo['daySchedules'];
  } | null | undefined,
  prev?: ProviderScheduleInfo | null,
): ProviderScheduleInfo | null => {
  if (!busyData || busyData.hasSchedule === undefined) return prev ?? null;
  return {
    hasSchedule: busyData.hasSchedule,
    slotDurationHours: busyData.slotDurationHours ?? prev?.slotDurationHours,
    workingDays: busyData.workingDays || [],
    offDays: busyData.offDays || [],
    weeklySchedule: busyData.weeklySchedule ?? prev?.weeklySchedule,
    specificDateSchedules: {
      ...(prev?.specificDateSchedules || {}),
      ...(busyData.specificDateSchedules || {}),
    },
    daySchedules: {
      ...(prev?.daySchedules || {}),
      ...(busyData.daySchedules || {}),
    },
  };
};

export const getDayScheduleFromApi = (
  scheduleInfo: ProviderScheduleInfo | null | undefined,
  dateStr: string,
): DayScheduleInfo => {
  if (!dateStr || !scheduleInfo || !scheduleInfo.hasSchedule) {
    return {
      date: dateStr,
      isOpen: false,
      isOffDay: false,
      workingHours: [],
      validSlots: [],
      pickupTime: null,
      returnTime: null,
    };
  }

  if (scheduleInfo.daySchedules?.[dateStr]) {
    return scheduleInfo.daySchedules[dateStr];
  }

  if (scheduleInfo.specificDateSchedules?.[dateStr]) {
    return scheduleInfo.specificDateSchedules[dateStr];
  }

  if (scheduleInfo.offDays?.includes(dateStr)) {
    return {
      date: dateStr,
      isOpen: false,
      isOffDay: true,
      workingHours: [],
      validSlots: [],
      pickupTime: null,
      returnTime: null,
    };
  }

  const [y, m, d] = dateStr.split('-').map(Number);
  const weekday = new Date(y, m - 1, d).getDay();
  const weekly = scheduleInfo.weeklySchedule?.[weekday];
  if (weekly) {
    return {
      date: dateStr,
      dayOfWeek: weekday,
      isOpen: weekly.isOpen,
      isOffDay: false,
      workingHours: weekly.workingHours || [],
      validSlots: weekly.validSlots || [],
      pickupTime: weekly.pickupTime ?? null,
      returnTime: weekly.returnTime ?? null,
    };
  }

  return {
    date: dateStr,
    dayOfWeek: weekday,
    isOpen: false,
    isOffDay: false,
    workingHours: [],
    validSlots: [],
    pickupTime: null,
    returnTime: null,
  };
};
