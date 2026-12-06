import { BadRequestException } from '@nestjs/common';

export enum BookingScheduleExecutionMode {
  OwnerSelf = 'OWNER_SELF',
  AssignedStaff = 'ASSIGNED_STAFF',
}

export const CHECKIN_SOFT_RADIUS_METERS = 500;

export function resolveScheduleExecutionMode(schedule?: {
  executionMode?: string | null;
  assignedStaffId?: unknown;
  assignedStaffSnapshot?: { linkedUserId?: string | null } | null;
} | null): BookingScheduleExecutionMode {
  if (
    schedule?.executionMode === BookingScheduleExecutionMode.OwnerSelf ||
    schedule?.executionMode === BookingScheduleExecutionMode.AssignedStaff
  ) {
    return schedule.executionMode;
  }
  return Boolean(
    schedule?.assignedStaffId && schedule?.assignedStaffSnapshot?.linkedUserId,
  )
    ? BookingScheduleExecutionMode.AssignedStaff
    : BookingScheduleExecutionMode.OwnerSelf;
}

export function isValidCheckInPhotoUrl(raw?: string | null): boolean {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (!val || /\s/.test(val)) return false;
  if (/^(javascript|data|vbscript):/i.test(val)) return false;
  if (/^\/(uploads|api|media)\//i.test(val)) return true;
  try {
    const parsed = new URL(val);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

export function isValidDeliveryUrl(raw?: string | null): boolean {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (!val || /\s/.test(val)) return false;
  try {
    const parsed = new URL(val);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

export function computeHaversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusMeters = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(earthRadiusMeters * c);
}

export function isPhotoWindowEnforced(): boolean {
  return process.env.PHOTO_CHECKIN_WINDOW_ENFORCED === 'true';
}

export function getPhotoStartEarlyMinutes(): number {
  const parsed = Number(process.env.PHOTO_START_EARLY_MINUTES);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 30;
}

export function assertWithinStartWindowIfEnforced(
  startsAt?: Date | string | null,
  now: Date = new Date(),
): void {
  if (!isPhotoWindowEnforced() || !startsAt) return;
  const startMs = new Date(startsAt).getTime();
  if (Number.isNaN(startMs)) return;

  const earlyMin = getPhotoStartEarlyMinutes();
  const allowedFromMs = startMs - earlyMin * 60 * 1000;
  if (now.getTime() < allowedFromMs) {
    const formatted = new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(allowedFromMs));
    throw new BadRequestException(
      `Chưa đến khung giờ check-in/bắt đầu buổi chụp. Chỉ được phép sớm tối đa ${earlyMin} phút (từ ${formatted}).`,
    );
  }
}
