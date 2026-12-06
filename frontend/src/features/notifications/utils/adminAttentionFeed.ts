import { adminDisputesApi } from '../../admin-disputes/api/adminDisputesApi';
import { adminReportedReviewsApi } from '../../admin-reviews/api/adminReportedReviewsApi';
import { adminVerificationApi } from '../../admin-verifications/api/adminVerificationApi';
import { httpClient } from '../../../services/httpClient';
import { getVerificationStatusMeta } from '../../../utils/bookingStatus';

export const ADMIN_NOTIFICATIONS_UPDATED_EVENT =
  'tago:admin-notifications-updated';

export type AdminNotificationsUpdateSource = 'bell' | 'page';

export function notifyAdminNotificationsUpdated(
  source: AdminNotificationsUpdateSource = 'page',
) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(ADMIN_NOTIFICATIONS_UPDATED_EVENT, {
        detail: { source },
      }),
    );
  }
}

export type AdminAttentionCategory =
  | 'verification'
  | 'dispute'
  | 'review'
  | 'overdue'
  | 'system';

export type AdminAttentionTab =
  | 'verifications'
  | 'disputes'
  | 'reported-reviews'
  | 'bookings'
  | 'notifications';

export interface AdminOverdueRentalRecord {
  id: string;
  bookingId?: string;
  bookingCode: string;
  productName: string;
  rentalTo: string;
  daysOverdue: number;
}

export interface AdminUnifiedNotification {
  _id: string;
  title: string;
  content: string;
  type:
    | 'BOOKING'
    | 'PAYMENT'
    | 'HANDOVER'
    | 'REFUND'
    | 'DISPUTE'
    | 'SYSTEM'
    | 'VERIFICATION'
    | 'OVERDUE'
    | string;
  isRead: boolean;
  readAt?: string | null;
  metadata?: Record<string, any>;
  createdAt: string;
}

export interface AdminBellAttentionItem {
  id: string;
  tab: AdminAttentionTab;
  title: string;
  description: string;
  occurredAt?: string;
  type: AdminAttentionCategory;
  isDerived: boolean;
}

export interface AdminAttentionFeedResult {
  notifications: AdminUnifiedNotification[];
  unreadBellItems: AdminBellAttentionItem[];
  totalUnreadCount: number;
  failedSourceCount: number;
  campaignCount: number;
}

const DERIVED_PREFIXES = ['verif-', 'dispute-', 'review-', 'overdue-'];

export const isAdminDerivedNotificationId = (id: string): boolean =>
  DERIVED_PREFIXES.some((prefix) => id.startsWith(prefix));

export const isActionableDispute = (item: any): boolean => {
  const status = String(item?.status ?? '').toUpperCase();
  return (
    !['RESOLVED', 'CANCELLED', 'ACCEPTED'].includes(status) &&
    !item?.resolvedAt &&
    !item?.adminDecision
  );
};

export const isActionableReportedReview = (item: any): boolean => {
  const status = String(item?.reportStatus ?? 'PENDING').toUpperCase();
  return status !== 'RESOLVED' && status !== 'DISMISSED';
};

export const unwrapVerificationItems = (payload: unknown): any[] => {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object' && Array.isArray((payload as any).items)) {
    return (payload as any).items;
  }
  return [];
};

export const unwrapReportedReviewItems = (payload: unknown): any[] => {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    const obj = payload as any;
    if (Array.isArray(obj.reviews)) return obj.reviews;
    if (Array.isArray(obj.items)) return obj.items;
  }
  return [];
};

const BELL_PRIORITY: Record<AdminAttentionCategory, number> = {
  verification: 0,
  dispute: 1,
  review: 2,
  system: 3,
  overdue: 4,
};

function toTimestamp(dateStr?: string): number {
  if (!dateStr) return 0;
  const ts = new Date(dateStr).getTime();
  return Number.isFinite(ts) ? ts : 0;
}

function mapNotificationToBellCategory(
  noti: AdminUnifiedNotification,
): { type: AdminAttentionCategory; tab: AdminAttentionTab } {
  if (noti.type === 'VERIFICATION' || noti.metadata?.tab === 'verifications') {
    return { type: 'verification', tab: 'verifications' };
  }
  if (noti.type === 'DISPUTE' || noti.metadata?.tab === 'disputes') {
    return { type: 'dispute', tab: 'disputes' };
  }
  if (noti.metadata?.tab === 'reported-reviews') {
    return { type: 'review', tab: 'reported-reviews' };
  }
  if (noti.type === 'OVERDUE' || noti.metadata?.category === 'overdue') {
    return { type: 'overdue', tab: 'bookings' };
  }
  const metaTab = noti.metadata?.tab;
  const validTab: AdminAttentionTab =
    metaTab === 'verifications' ||
    metaTab === 'disputes' ||
    metaTab === 'reported-reviews' ||
    metaTab === 'bookings' ||
    metaTab === 'notifications'
      ? metaTab
      : 'notifications';
  return { type: 'system', tab: validTab };
}

export async function loadAdminAttentionFeed(options?: {
  includeCampaigns?: boolean;
}): Promise<AdminAttentionFeedResult> {
  const includeCampaigns = options?.includeCampaigns ?? false;

  const [
    userNotisResult,
    submittedVerifResult,
    underReviewVerifResult,
    disputeResult,
    reviewResult,
    overdueResult,
    readStateResult,
    campaignResult,
  ] = await Promise.allSettled([
    httpClient.request<AdminUnifiedNotification[]>('/notifications'),
    adminVerificationApi.list({ status: 'SUBMITTED', limit: 50 }),
    adminVerificationApi.list({ status: 'UNDER_REVIEW', limit: 50 }),
    adminDisputesApi.list(),
    adminReportedReviewsApi.list(),
    httpClient.get<AdminOverdueRentalRecord[]>('/admin/dashboard/overdue-rentals'),
    httpClient.get<{ ids?: string[] }>('/notifications/read-state'),
    includeCampaigns
      ? httpClient.get<unknown[]>('/notifications/admin/campaigns')
      : Promise.resolve([]),
  ]);

  const derivedReadIds = new Set(
    readStateResult.status === 'fulfilled' &&
      Array.isArray(readStateResult.value?.ids)
      ? readStateResult.value.ids
      : [],
  );

  const allNotis: AdminUnifiedNotification[] = [];

  if (
    userNotisResult.status === 'fulfilled' &&
    Array.isArray(userNotisResult.value)
  ) {
    allNotis.push(...userNotisResult.value);
  }

  // 1. Pending partner verifications (SUBMITTED + UNDER_REVIEW)
  const rawVerifications = [
    ...(submittedVerifResult.status === 'fulfilled'
      ? unwrapVerificationItems(submittedVerifResult.value)
      : []),
    ...(underReviewVerifResult.status === 'fulfilled'
      ? unwrapVerificationItems(underReviewVerifResult.value)
      : []),
  ];

  const seenVerificationIds = new Set<string>();
  rawVerifications
    .filter(
      (item: any) =>
        item?.status === 'SUBMITTED' || item?.status === 'UNDER_REVIEW',
    )
    .forEach((item: any) => {
      const verificationId = String(item.verificationId || item._id || '').trim();
      if (!verificationId || seenVerificationIds.has(verificationId)) return;
      seenVerificationIds.add(verificationId);
      const id = `verif-${verificationId}`;
      allNotis.push({
        _id: id,
        title: `Phê duyệt hồ sơ: ${item.businessProfile?.businessName || 'Đối tác mới'}`,
        content: `Hồ sơ đăng ký nhà cung cấp đang ở trạng thái ${getVerificationStatusMeta(item.status).label}. Cần Admin thẩm định & phê duyệt.`,
        type: 'VERIFICATION',
        isRead: derivedReadIds.has(id),
        createdAt: item.createdAt || new Date().toISOString(),
        metadata: { tab: 'verifications', verificationId },
      });
    });

  // 2. Actionable disputes only (exclude RESOLVED / CANCELLED / ACCEPTED)
  if (disputeResult.status === 'fulfilled') {
    const rawDisputes = Array.isArray(disputeResult.value)
      ? disputeResult.value
      : Array.isArray((disputeResult.value as any)?.items)
        ? (disputeResult.value as any).items
        : [];
    rawDisputes.filter(isActionableDispute).forEach((item: any) => {
      const id = `dispute-${item._id}`;
      allNotis.push({
        _id: id,
        title: `Tranh chấp đơn ${item.bookingId?.bookingCode || 'cần xử lý'}`,
        content:
          item.description ||
          'Hệ thống ghi nhận sự cố / khiếu nại từ người dùng. Cần Admin đưa ra quyết định.',
        type: 'DISPUTE',
        isRead: derivedReadIds.has(id),
        createdAt: item.createdAt || new Date().toISOString(),
        metadata: { tab: 'disputes' },
      });
    });
  }

  // 3. Actionable reported reviews only (unwrap { reviews } or array)
  if (reviewResult.status === 'fulfilled') {
    unwrapReportedReviewItems(reviewResult.value)
      .filter(isActionableReportedReview)
      .forEach((item: any) => {
        const id = `review-${item._id}`;
        allNotis.push({
          _id: id,
          title: 'Báo cáo vi phạm đánh giá (Spam)',
          content:
            item.reportReason ||
            'Đánh giá bị người dùng báo cáo vi phạm nội dung. Cần Admin kiểm duyệt.',
          type: 'SYSTEM',
          isRead: derivedReadIds.has(id),
          createdAt: item.reportedAt || item.createdAt || new Date().toISOString(),
          metadata: { tab: 'reported-reviews' },
        });
      });
  }

  // 4. Overdue rental items
  if (
    overdueResult.status === 'fulfilled' &&
    Array.isArray(overdueResult.value)
  ) {
    overdueResult.value.forEach((item) => {
      const id = `overdue-${item.id}`;
      allNotis.push({
        _id: id,
        title: `${item.bookingCode} quá hạn trả áo`,
        content: `${item.productName} đã quá hạn ${item.daysOverdue} ngày.`,
        type: 'OVERDUE',
        isRead: derivedReadIds.has(id),
        createdAt: item.rentalTo || new Date().toISOString(),
        metadata: {
          tab: 'bookings',
          bookingId: item.bookingId,
          category: 'overdue',
          daysOverdue: item.daysOverdue,
        },
      });
    });
  }

  // Deduplicate by _id and sort newest first for NotificationsPage
  const uniqueNotis = Array.from(
    new Map(allNotis.map((n) => [n._id, n])).values(),
  ).sort((a, b) => toTimestamp(b.createdAt) - toTimestamp(a.createdAt));

  // Build bell items from unread items, prioritized so verifications/disputes/reviews
  // are never crowded out by old overdue rentals
  const unreadBellItems: AdminBellAttentionItem[] = uniqueNotis
    .filter((noti) => !noti.isRead)
    .map((noti) => {
      const { type, tab } = mapNotificationToBellCategory(noti);
      return {
        id: noti._id,
        tab,
        type,
        title: noti.title,
        description: noti.content,
        occurredAt: noti.createdAt,
        isDerived: isAdminDerivedNotificationId(noti._id),
      };
    })
    .sort((a, b) => {
      const priorityDiff = BELL_PRIORITY[a.type] - BELL_PRIORITY[b.type];
      if (priorityDiff !== 0) return priorityDiff;
      return toTimestamp(b.occurredAt) - toTimestamp(a.occurredAt);
    });

  const verificationFailed =
    submittedVerifResult.status === 'rejected' &&
    underReviewVerifResult.status === 'rejected';
  const failedSourceCount = [
    verificationFailed,
    disputeResult.status === 'rejected',
    reviewResult.status === 'rejected',
    overdueResult.status === 'rejected',
  ].filter(Boolean).length;

  const campaignCount =
    campaignResult.status === 'fulfilled' && Array.isArray(campaignResult.value)
      ? campaignResult.value.length
      : 0;

  return {
    notifications: uniqueNotis,
    unreadBellItems,
    totalUnreadCount: unreadBellItems.length,
    failedSourceCount,
    campaignCount,
  };
}
