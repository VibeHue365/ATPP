import { httpClient } from '../../../services/httpClient';

export type ProviderStaffStatus = 'ACTIVE' | 'INACTIVE';

export interface ProviderStaffBlock {
  _id: string;
  date: string;
  startTime?: string | null;
  endTime?: string | null;
  reason?: string | null;
  createdAt?: string;
}

export interface ProviderStaffMetrics {
  completedShoots: number;
  completedThisMonth: number;
  upcomingShoots: number;
  todayShoots: number;
  inProgressNow: boolean;
  disputeCount: number;
  averageRating: number | null;
  reviewCount: number;
}

export interface ProviderStaffAccountInfo {
  email: string;
  status: string;
}

export interface ProviderStaffItem {
  _id: string;
  providerId: string;
  name: string;
  phone: string;
  avatarUrl?: string | null;
  specialty?: string | null;
  bio?: string | null;
  experienceYears?: number | null;
  internalNote?: string | null;
  status: ProviderStaffStatus;
  sortOrder: number;
  linkedUserId?: string | null;
  staffAccount?: ProviderStaffAccountInfo | null;
  blockedSlots: ProviderStaffBlock[];
  metrics: ProviderStaffMetrics;
  temporaryPassword?: string | null;
}

export interface ProviderStaffSummary {
  totalStaff: number;
  activeStaff: number;
  inactiveStaff: number;
  maxConcurrentSessions: number | null;
  maxDailySessions: number | null;
  effectiveCapacity: number;
  activeTodayCount: number;
  pendingAssignmentCount: number;
}

export interface ProviderStaffListResponse {
  summary: ProviderStaffSummary;
  items: ProviderStaffItem[];
}

export interface PublicProviderStaffMember {
  _id: string;
  name: string;
  avatarUrl?: string | null;
  specialty?: string | null;
  bio?: string | null;
  experienceYears?: number | null;
}

export interface PublicProviderStaffResponse {
  providerId: string;
  activeStaffCount: number;
  maxConcurrentSessions: number | null;
  maxDailySessions: number | null;
  effectiveCapacity: number;
  staff: PublicProviderStaffMember[];
}

export interface ScheduleAvailableStaffItem {
  staffId: string;
  name: string;
  phone: string;
  avatarUrl?: string | null;
  specialty?: string | null;
  linkedUserId?: string | null;
  hasLinkedAccount?: boolean;
  available: boolean;
  conflictReason?: string | null;
  isCurrentAssigned: boolean;
}

export interface ScheduleAvailableStaffResponse {
  scheduleId: string | null;
  dateKey?: string | null;
  timeSlot?: string | null;
  currentAssignedStaffId?: string | null;
  currentExecutionMode?: 'OWNER_SELF' | 'ASSIGNED_STAFF';
  ownerSelfAvailable?: boolean;
  ownerSelfConflictReason?: string | null;
  activeStaffCount?: number;
  staff: ScheduleAvailableStaffItem[];
}

export interface StaffChatSupervisionResponse {
  bookingId: string;
  bookingCode: string;
  readOnly: boolean;
  roomId: string | null;
  staff: {
    staffId: string;
    name: string;
    avatarUrl?: string | null;
    phone?: string | null;
    linkedUserId?: string | null;
  } | null;
  customer: {
    userId: string;
    fullName: string;
    avatarUrl?: string | null;
    phone?: string | null;
  } | null;
  messages: Array<{
    _id: string;
    senderId: string;
    messageText?: string;
    attachments?: string[];
    createdAt: string;
  }>;
  note?: string;
}

export const staffApi = {
  listMine() {
    return httpClient.get<ProviderStaffListResponse>('/api/providers/me/staff');
  },
  listPublic(providerId: string) {
    return httpClient.get<PublicProviderStaffResponse>(
      `/api/providers/${encodeURIComponent(providerId)}/staff`,
    );
  },
  create(dto: {
    name: string;
    phone: string;
    avatarUrl?: string | null;
    specialty?: string | null;
    bio?: string | null;
    experienceYears?: number | null;
    internalNote?: string | null;
    sortOrder?: number;
    createAccount?: boolean;
    email?: string;
    password?: string;
  }) {
    return httpClient.post<ProviderStaffItem>('/api/providers/me/staff', dto);
  },
  update(
    staffId: string,
    dto: {
      name?: string;
      phone?: string;
      avatarUrl?: string | null;
      specialty?: string | null;
      bio?: string | null;
      experienceYears?: number | null;
      internalNote?: string | null;
      sortOrder?: number;
    },
  ) {
    return httpClient.patch<ProviderStaffItem>(
      `/api/providers/me/staff/${encodeURIComponent(staffId)}`,
      dto,
    );
  },
  updateStatus(staffId: string, status: ProviderStaffStatus) {
    return httpClient.patch<ProviderStaffItem>(
      `/api/providers/me/staff/${encodeURIComponent(staffId)}/status`,
      { status },
    );
  },
  updateCapacity(dto: {
    maxConcurrentSessions?: number | null;
    maxDailySessions?: number | null;
  }) {
    return httpClient.patch<{
      activeStaffCount: number;
      maxConcurrentSessions: number | null;
      maxDailySessions: number | null;
      effectiveCapacity: number;
    }>('/api/providers/me/staff/capacity', dto);
  },
  addBlock(
    staffId: string,
    dto: {
      date: string;
      startTime?: string | null;
      endTime?: string | null;
      reason?: string | null;
    },
  ) {
    return httpClient.post<ProviderStaffBlock>(
      `/api/providers/me/staff/${encodeURIComponent(staffId)}/blocks`,
      dto,
    );
  },
  removeBlock(staffId: string, blockId: string) {
    return httpClient.delete<{ removed: boolean; blockId: string }>(
      `/api/providers/me/staff/${encodeURIComponent(staffId)}/blocks/${encodeURIComponent(blockId)}`,
    );
  },
  provisionAccount(
    staffId: string,
    dto: { email: string; password?: string },
  ) {
    return httpClient.post<{
      staffId: string;
      linkedUserId: string;
      email: string;
      accountStatus: string;
      temporaryPassword: string | null;
    }>(`/api/providers/me/staff/${encodeURIComponent(staffId)}/account`, dto);
  },
  resetPassword(staffId: string, dto: { newPassword?: string } = {}) {
    return httpClient.post<{
      staffId: string;
      linkedUserId: string;
      passwordReset: boolean;
      temporaryPassword: string | null;
    }>(
      `/api/providers/me/staff/${encodeURIComponent(staffId)}/account/reset-password`,
      dto,
    );
  },
  toggleAccountLock(
    staffId: string,
    dto: { locked: boolean; reason?: string },
  ) {
    return httpClient.patch<{
      staffId: string;
      linkedUserId: string;
      accountStatus: string;
    }>(
      `/api/providers/me/staff/${encodeURIComponent(staffId)}/account/lock`,
      dto,
    );
  },
  getAvailableStaffForBooking(bookingId: string) {
    return httpClient.get<ScheduleAvailableStaffResponse>(
      `/api/bookings/${encodeURIComponent(bookingId)}/available-staff`,
    );
  },
  getAvailableStaffForSchedule(bookingId: string, scheduleId: string) {
    return httpClient.get<ScheduleAvailableStaffResponse>(
      `/api/bookings/${encodeURIComponent(bookingId)}/schedules/${encodeURIComponent(scheduleId)}/available-staff`,
    );
  },
  assignStaffToSchedule(
    bookingId: string,
    scheduleId: string,
    body: { staffId: string; reason?: string },
  ) {
    return httpClient.patch<any>(
      `/api/bookings/${encodeURIComponent(bookingId)}/schedules/${encodeURIComponent(scheduleId)}/assign-staff`,
      body,
    );
  },
  assignOwnerSelfToSchedule(
    bookingId: string,
    scheduleId: string,
    body?: { reason?: string },
  ) {
    return httpClient.patch<any>(
      `/api/bookings/${encodeURIComponent(bookingId)}/schedules/${encodeURIComponent(scheduleId)}/assign-owner-self`,
      body || {},
    );
  },
  rejectScheduleCheckIn(
    bookingId: string,
    scheduleId: string,
    body: { reason: string },
  ) {
    return httpClient.post<any>(
      `/api/bookings/${encodeURIComponent(bookingId)}/schedules/${encodeURIComponent(scheduleId)}/reject-check-in`,
      body,
    );
  },
  finishScheduleShootAsProvider(
    bookingId: string,
    scheduleId: string,
    body?: { note?: string; overrideReason?: string },
  ) {
    return httpClient.post<any>(
      `/api/bookings/${encodeURIComponent(bookingId)}/schedules/${encodeURIComponent(scheduleId)}/finish-shoot`,
      body || {},
    );
  },
  getStaffChatSupervision(bookingId: string, staffId?: string) {
    return httpClient.get<StaffChatSupervisionResponse>(
      `/chat/bookings/${encodeURIComponent(bookingId)}/staff-messages${
        staffId ? `?staffId=${encodeURIComponent(staffId)}` : ''
      }`,
    );
  },
};
