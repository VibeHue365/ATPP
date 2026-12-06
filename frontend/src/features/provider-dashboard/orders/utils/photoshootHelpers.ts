import { formatLocationAddress } from '../../../../utils/addressFormat';

export type ScheduleExecutionMode = 'OWNER_SELF' | 'ASSIGNED_STAFF';

export const CHECKIN_SOFT_RADIUS_METERS = 500;

export function getActivePhotoshootSchedules(schedules?: any[] | null): any[] {
  if (!Array.isArray(schedules)) return [];
  return schedules
    .filter((s: any) => {
      if (!s) return false;
      const type = String(s.scheduleType || '').toUpperCase();
      if (type && type !== 'PHOTOSHOOT') return false;
      const status = String(s.status || '').toUpperCase();
      return !['CANCELLED', 'EXPIRED', 'RESCHEDULED'].includes(status);
    })
    .sort(
      (a: any, b: any) =>
        new Date(a?.startsAt || a?.scheduledDate || 0).getTime() -
        new Date(b?.startsAt || b?.scheduledDate || 0).getTime(),
    );
}

export function getPrimaryPhotoshootSchedule(schedules?: any[] | null): any | null {
  const active = getActivePhotoshootSchedules(schedules);
  return active[0] || null;
}

export function resolveScheduleExecutionMode(schedule?: any | null): ScheduleExecutionMode {
  if (
    schedule?.executionMode === 'OWNER_SELF' ||
    schedule?.executionMode === 'ASSIGNED_STAFF'
  ) {
    return schedule.executionMode;
  }
  return Boolean(
    schedule?.assignedStaffId && schedule?.assignedStaffSnapshot?.linkedUserId,
  )
    ? 'ASSIGNED_STAFF'
    : 'OWNER_SELF';
}

export function resolveOrderShootLocation(order?: any | null): string {
  if (!order) return '';
  const activeSchedules = getActivePhotoshootSchedules(order.schedules);
  for (const sch of activeSchedules) {
    const addr =
      formatLocationAddress(sch?.locationAddress) ||
      formatLocationAddress(sch?.locationSnapshot);
    if (addr) return addr;
  }

  const items = Array.isArray(order.items) ? order.items : [];
  for (const it of items) {
    if (
      it?.itemType !== 'PHOTOGRAPHY_PACKAGE' &&
      !it?.photographyPackageId &&
      !it?.shootLocation &&
      !it?.shootLocationSnapshot
    ) {
      continue;
    }
    const direct =
      typeof it?.shootLocation === 'string'
        ? formatLocationAddress(it.shootLocation)
        : formatLocationAddress(it?.shootLocation) ||
          (typeof it?.shootLocation?.name === 'string'
            ? it.shootLocation.name.trim()
            : '');
    if (direct) return direct;
    const snap = formatLocationAddress(it?.shootLocationSnapshot);
    if (snap) return snap;
  }

  return (
    formatLocationAddress(order.shootLocation) ||
    formatLocationAddress(order.shootLocationSnapshot) ||
    ''
  );
}

export function formatCheckInDistance(
  meters?: number | null,
): { text: string; isFar: boolean } | null {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) {
    return null;
  }
  const rounded = Math.round(meters);
  const label =
    rounded >= 1000
      ? `${(rounded / 1000).toFixed(1)}km`
      : `${rounded}m`;
  const isFar = rounded > CHECKIN_SOFT_RADIUS_METERS;
  return {
    text: isFar
      ? `Lệch điểm hẹn ${label}`
      : `Đúng điểm hẹn (${label})`,
    isFar,
  };
}

export function buildScheduleSyncSignature(schedules?: any[] | null): string {
  if (!Array.isArray(schedules) || schedules.length === 0) return '';
  return schedules
    .map((s: any) =>
      [
        s?._id || '',
        s?.status || '',
        s?.startsAt || s?.scheduledDate || '',
        s?.executionMode || '',
        s?.assignedStaffId || '',
        s?.assignedStaffSnapshot?.name || '',
        s?.assignedStaffSnapshot?.phone || '',
        s?.assignedStaffSnapshot?.linkedUserId || '',
        s?.checkedInAt || '',
        s?.checkInPhotoUrl || '',
        s?.checkInDistanceMeters ?? '',
        s?.checkInRejectedAt || '',
        s?.checkInRejectedReason || '',
        s?.shootStartedAt || '',
        s?.shootFinishedAt || '',
        s?.staffFieldNote || '',
        s?.locationAddress || '',
        s?.locationSnapshot?.address || '',
      ].join(':'),
    )
    .join('|');
}
