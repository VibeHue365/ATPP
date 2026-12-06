import { httpClient } from '../../services/httpClient';

export interface StaffPortalProfileResponse {
  staff: {
    _id: string;
    name: string;
    phone: string;
    avatarUrl?: string | null;
    specialty?: string | null;
    bio?: string | null;
    experienceYears?: number | null;
    status: string;
    blockedSlots: Array<{
      _id: string;
      date: string;
      startTime?: string | null;
      endTime?: string | null;
      reason?: string | null;
    }>;
  };
  studio: {
    _id: string;
    ownerUserId?: string | null;
    businessName: string;
    phone?: string | null;
    address?: {
      addressLine?: string | null;
      ward?: string | null;
      district?: string | null;
      city?: string | null;
    } | null;
    logoUrl?: string | null;
  } | null;
  metrics: {
    todayShoots: number;
    upcomingShoots: number;
    completedThisMonth: number;
  };
}

export interface StaffScheduleItem {
  scheduleId: string;
  bookingId: string;
  bookingCode: string;
  bookingType?: string;
  bookingStatus: string;
  scheduleStatus: string;
  executionMode?: 'OWNER_SELF' | 'ASSIGNED_STAFF' | null;
  providerLocalDate: string | null;
  startsAt: string | null;
  endsAt: string | null;
  timeSlot: string | null;
  locationAddress: string | null;
  locationSnapshot?: {
    address?: string | null;
    geo?: { type?: string; coordinates?: [number, number] } | null;
  } | null;
  packageName: string;
  customer: {
    userId: string | null;
    fullName: string;
    avatarUrl?: string | null;
    phone?: string | null;
  } | null;
  customerNote?: string | null;
  scheduleNotes?: string | null;
  checkedInAt?: string | null;
  checkInPhotoUrl?: string | null;
  checkInGeo?: { type: 'Point'; coordinates: [number, number] } | null;
  checkInDistanceMeters?: number | null;
  checkInRejectedAt?: string | null;
  checkInRejectedReason?: string | null;
  shootStartedAt?: string | null;
  shootFinishedAt?: string | null;
  staffFieldNote?: string | null;
  canCheckIn: boolean;
  checkInBlockedReason?: string | null;
  canFinishShoot: boolean;
  awaitingProviderStart?: boolean;
  finishBlockedReason?: string | null;
}

export interface StaffMySchedulesResponse {
  staff: {
    _id: string;
    name: string;
    avatarUrl?: string | null;
  };
  studio: {
    _id: string;
    ownerUserId?: string | null;
    businessName: string;
  } | null;
  items: StaffScheduleItem[];
}

export interface StaffCheckInResponse {
  scheduleId: string;
  bookingId: string;
  bookingCode: string;
  bookingStatus: string;
  executionMode?: 'OWNER_SELF' | 'ASSIGNED_STAFF' | null;
  awaitingProviderStart?: boolean;
  checkInDistanceMeters?: number | null;
  checkedInAt: string;
  checkInPhotoUrl: string | null;
  staffFieldNote: string | null;
}

export interface StaffBlockedSlotItem {
  _id: string;
  date: string;
  startTime?: string | null;
  endTime?: string | null;
  reason?: string | null;
  createdAt?: string;
}

export interface StaffFinishShootResponse {
  scheduleId: string;
  bookingId: string;
  bookingCode: string;
  bookingStatus: string;
  checkedInAt: string | null;
  checkInPhotoUrl?: string | null;
  shootFinishedAt: string;
  staffFieldNote: string | null;
}

export const staffPortalApi = {
  getProfile() {
    return httpClient.get<StaffPortalProfileResponse>('/api/staff/profile');
  },
  getMySchedules(params: {
    scope?: 'today' | 'upcoming' | 'completed' | 'all';
    from?: string;
    to?: string;
  } = {}) {
    const search = new URLSearchParams();
    if (params.scope) search.set('scope', params.scope);
    if (params.from) search.set('from', params.from);
    if (params.to) search.set('to', params.to);
    const qs = search.toString();
    return httpClient.get<StaffMySchedulesResponse>(
      `/api/staff/my-schedules${qs ? `?${qs}` : ''}`,
    );
  },
  uploadCheckInPhoto(file: File) {
    const formData = new FormData();
    formData.append('file', file);
    return httpClient.post<{ url: string }>('/api/staff/check-in-photo', formData);
  },
  checkIn(
    scheduleId: string,
    dto: { photoUrl: string; note?: string; latitude?: number; longitude?: number },
  ) {
    return httpClient.post<StaffCheckInResponse>(
      `/api/staff/schedules/${encodeURIComponent(scheduleId)}/check-in`,
      dto,
    );
  },
  finishShoot(scheduleId: string, dto: { note?: string } = {}) {
    return httpClient.post<StaffFinishShootResponse>(
      `/api/staff/schedules/${encodeURIComponent(scheduleId)}/finish-shoot`,
      dto,
    );
  },
  addBlockedSlot(dto: {
    date: string;
    startTime?: string | null;
    endTime?: string | null;
    reason?: string | null;
  }) {
    return httpClient.post<StaffBlockedSlotItem>('/api/staff/blocked-slots', dto);
  },
  removeBlockedSlot(blockId: string) {
    return httpClient.delete<{ removed: boolean; blockId: string }>(
      `/api/staff/blocked-slots/${encodeURIComponent(blockId)}`,
    );
  },
};
