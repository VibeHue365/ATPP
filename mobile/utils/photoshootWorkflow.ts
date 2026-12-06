export type PhotoshootExecutionMode = 'OWNER_SELF' | 'ASSIGNED_STAFF';

export function getActivePhotoshootSchedules(schedules?: any[] | null): any[] {
  if (!Array.isArray(schedules)) return [];
  return schedules.filter(
    (sch) =>
      sch &&
      (!sch.scheduleType || sch.scheduleType === 'PHOTOSHOOT') &&
      !['CANCELLED', 'EXPIRED'].includes(String(sch.status || '').toUpperCase()),
  );
}

export function resolveScheduleExecutionMode(
  schedule?: {
    executionMode?: string | null;
    assignedStaffId?: unknown;
    assignedStaffSnapshot?: { linkedUserId?: string | null } | null;
  } | null,
): PhotoshootExecutionMode {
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

export function getOrderPhotoWorkflowState(order?: any | null) {
  const bookingType = String(order?.bookingType || '').toUpperCase();
  const items: any[] = Array.isArray(order?.items) ? order.items : [];
  const hasPhotoItem = items.some(
    (it) => it?.itemType === 'PHOTOGRAPHY_PACKAGE' || Boolean(it?.photographyPackageId),
  );
  const hasRentalItem = items.some(
    (it) => it?.itemType === 'PRODUCT' || Boolean(it?.productId),
  );
  const isPhotoOnly =
    bookingType === 'PHOTOGRAPHY' || (hasPhotoItem && !hasRentalItem && bookingType !== 'COMBO');

  const activeSchedules = getActivePhotoshootSchedules(order?.schedules);
  const primarySchedule = activeSchedules[0] || order?.photoshootSchedule || null;
  const executionMode = resolveScheduleExecutionMode(primarySchedule);
  const allCheckedIn =
    activeSchedules.length > 0 &&
    activeSchedules.every((s) => Boolean(s?.checkedInAt && s?.checkInPhotoUrl));
  const allFinished =
    activeSchedules.length > 0 &&
    activeSchedules.every((s) => Boolean(s?.shootFinishedAt));
  const unfinishedSchedules = activeSchedules.filter((s) => !s?.shootFinishedAt);

  return {
    isPhotoOnly,
    activeSchedules,
    primarySchedule,
    executionMode,
    allCheckedIn,
    allFinished,
    unfinishedSchedules,
    needsOwnerCheckIn: isPhotoOnly && executionMode === 'OWNER_SELF' && !allCheckedIn,
    needsStaffCheckIn: isPhotoOnly && executionMode === 'ASSIGNED_STAFF' && !allCheckedIn,
    needsFinishShoot: isPhotoOnly && activeSchedules.length > 0 && !allFinished,
  };
}
