import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { NotificationsPage } from '../src/pages/notifications/NotificationsPage';
import {
  ADMIN_NOTIFICATIONS_UPDATED_EVENT,
  loadAdminAttentionFeed,
} from '../src/features/notifications/utils/adminAttentionFeed';

const {
  mockHttpGet,
  mockHttpRequest,
  mockVerificationList,
  mockDisputesList,
  mockReportedReviewsList,
  mockToast,
} = vi.hoisted(() => ({
  mockHttpGet: vi.fn(),
  mockHttpRequest: vi.fn(),
  mockVerificationList: vi.fn(),
  mockDisputesList: vi.fn(),
  mockReportedReviewsList: vi.fn(),
  mockToast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('../src/services/httpClient', () => ({
  httpClient: {
    get: mockHttpGet,
    request: mockHttpRequest,
  },
}));

vi.mock('../src/features/admin-verifications/api/adminVerificationApi', () => ({
  adminVerificationApi: {
    list: mockVerificationList,
  },
}));

vi.mock('../src/features/admin-disputes/api/adminDisputesApi', () => ({
  adminDisputesApi: {
    list: mockDisputesList,
  },
}));

vi.mock('../src/features/admin-reviews/api/adminReportedReviewsApi', () => ({
  adminReportedReviewsApi: {
    list: mockReportedReviewsList,
  },
}));

vi.mock('../src/features/auth/hooks/useAuth', () => ({
  useAuth: () => ({
    isAuthenticated: true,
    user: { id: 'admin-1', roles: ['ADMIN'] },
  }),
}));

vi.mock('../src/components/feedback/Toast', () => ({
  useToast: () => mockToast,
}));

vi.mock(
  '../src/features/notifications/components/AdminNotificationComposer',
  () => ({
    AdminNotificationComposer: () => <button type="button">Tạo thông báo</button>,
  }),
);

vi.mock(
  '../src/features/notifications/components/AdminSentNotificationsPanel',
  () => ({
    AdminSentNotificationsPanel: () => <div>Sent campaigns</div>,
  }),
);

describe('Admin notifications feed & NotificationsPage sync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('unwraps paginated verifications and reported reviews, filters resolved items, includes overdue rentals, and prioritizes non-overdue items in bell feed', async () => {
    mockHttpRequest.mockResolvedValue([]);
    mockVerificationList.mockImplementation(async (params?: { status?: string }) => {
      if (params?.status === 'SUBMITTED') {
        return {
          items: [
            {
              verificationId: 'v-1',
              status: 'SUBMITTED',
              businessProfile: { businessName: 'Áo Dài Cố Đô' },
              createdAt: '2026-12-06T08:00:00.000Z',
            },
          ],
          total: 1,
          page: 1,
          limit: 50,
          totalPages: 1,
          metrics: { total: 1, submitted: 1, underReview: 0, needsChanges: 0, approved: 0, rejected: 0 },
        };
      }
      return {
        items: [],
        total: 0,
        page: 1,
        limit: 50,
        totalPages: 1,
        metrics: { total: 0, submitted: 0, underReview: 0, needsChanges: 0, approved: 0, rejected: 0 },
      };
    });

    mockDisputesList.mockResolvedValue([
      {
        _id: 'd-open',
        status: 'DISPUTED',
        bookingId: { bookingCode: 'B-OPEN' },
        description: 'Áo bị rách gấu',
        createdAt: '2026-12-06T07:00:00.000Z',
      },
      {
        _id: 'd-resolved',
        status: 'RESOLVED',
        bookingId: { bookingCode: 'B-DONE' },
        description: 'Đã xong',
        createdAt: '2026-12-05T07:00:00.000Z',
      },
    ]);

    mockReportedReviewsList.mockResolvedValue({
      metrics: { total: 2, pending: 1, underReview: 0, resolved: 1, hidden: 0 },
      reviews: [
        {
          _id: 'r-pending',
          reportStatus: 'PENDING',
          reportReason: 'Spam quảng cáo',
          reportedAt: '2026-12-06T06:00:00.000Z',
        },
        {
          _id: 'r-dismissed',
          reportStatus: 'DISMISSED',
          reportReason: 'Không vi phạm',
          reportedAt: '2026-12-05T06:00:00.000Z',
        },
      ],
    });

    const overdueRows = Array.from({ length: 22 }, (_, i) => ({
      id: `ov-${i + 1}`,
      bookingId: `bk-${i + 1}`,
      bookingCode: `B-OV-${i + 1}`,
      productName: `Áo dài #${i + 1}`,
      rentalTo: `2026-07-${String((i % 20) + 1).padStart(2, '0')}T00:00:00.000Z`,
      daysOverdue: 130 + i,
    }));

    mockHttpGet.mockImplementation(async (url: string) => {
      if (url === '/admin/dashboard/overdue-rentals') return overdueRows;
      if (url === '/notifications/read-state') return { ids: ['overdue-ov-22'] };
      if (url === '/notifications/admin/campaigns') return [{ id: 'c1' }];
      return [];
    });

    const feed = await loadAdminAttentionFeed({ includeCampaigns: true });

    // 1 verification + 1 open dispute + 1 pending review + 22 overdue = 25 total
    expect(feed.notifications).toHaveLength(25);
    // 1 overdue item was already marked read -> 24 unread
    expect(feed.totalUnreadCount).toBe(24);
    expect(feed.campaignCount).toBe(1);

    // Non-overdue actionable items MUST appear before old overdue rentals in bell feed
    expect(feed.unreadBellItems[0].type).toBe('verification');
    expect(feed.unreadBellItems[0].id).toBe('verif-v-1');
    expect(feed.unreadBellItems[1].type).toBe('dispute');
    expect(feed.unreadBellItems[1].id).toBe('dispute-d-open');
    expect(feed.unreadBellItems[2].type).toBe('review');
    expect(feed.unreadBellItems[2].id).toBe('review-r-pending');
    expect(feed.unreadBellItems[3].type).toBe('overdue');
  });

  it('renders paginated verifications, overdue tab, mark-all read sync event, and centered empty state in NotificationsPage', async () => {
    mockHttpRequest.mockImplementation(async (url: string) => {
      if (url === '/notifications') return [];
      if (url === '/notifications/read-all') return { modifiedCount: 0 };
      return {};
    });

    mockVerificationList.mockImplementation(async (params?: { status?: string }) => ({
      items:
        params?.status === 'SUBMITTED'
          ? [
              {
                verificationId: 'v-99',
                status: 'SUBMITTED',
                businessProfile: { businessName: 'Studio Sông Hương' },
                createdAt: '2026-12-06T09:00:00.000Z',
              },
            ]
          : [],
      total: params?.status === 'SUBMITTED' ? 1 : 0,
      page: 1,
      limit: 50,
      totalPages: 1,
      metrics: { total: 1, submitted: 1, underReview: 0, needsChanges: 0, approved: 0, rejected: 0 },
    }));
    mockDisputesList.mockResolvedValue([]);
    mockReportedReviewsList.mockResolvedValue({ metrics: {}, reviews: [] });
    mockHttpGet.mockImplementation(async (url: string) => {
      if (url === '/admin/dashboard/overdue-rentals') {
        return [
          {
            id: 'ov-99',
            bookingId: 'bk-99',
            bookingCode: 'B1743561269',
            productName: 'Áo dài biểu diễn',
            rentalTo: '2026-07-23T00:00:00.000Z',
            daysOverdue: 137,
          },
        ];
      }
      if (url === '/notifications/read-state') return { ids: [] };
      if (url === '/notifications/admin/campaigns') return [];
      return [];
    });

    const syncSpy = vi.fn();
    window.addEventListener(ADMIN_NOTIFICATIONS_UPDATED_EVENT, syncSpy);

    render(
      <MemoryRouter>
        <NotificationsPage hideBreadcrumb variant="admin" />
      </MemoryRouter>,
    );

    // Wait for notifications to render
    await waitFor(() => {
      expect(screen.getByText(/Studio Sông Hương/)).toBeTruthy();
      expect(screen.getByText(/B1743561269 quá hạn trả áo/)).toBeTruthy();
    });

    // Switch to Phê duyệt hồ sơ tab -> shows the verification
    fireEvent.click(screen.getByRole('button', { name: /Phê duyệt hồ sơ/i }));
    expect(screen.getByText(/Studio Sông Hương/)).toBeTruthy();
    expect(screen.queryByText(/B1743561269 quá hạn trả áo/)).toBeNull();

    // Switch to Quá hạn tab -> shows the overdue rental
    fireEvent.click(screen.getByRole('button', { name: /Quá hạn/i }));
    expect(screen.getByText(/B1743561269 quá hạn trả áo/)).toBeTruthy();

    // Switch to Tranh chấp & Khiếu nại (empty) -> centered flex empty state
    fireEvent.click(screen.getByRole('button', { name: /Tranh chấp & Khiếu nại/i }));
    const emptyHeading = screen.getByText('Không có thông báo nào');
    const emptyContainer = emptyHeading.parentElement as HTMLElement;
    expect(emptyContainer.style.display).toBe('flex');
    expect(emptyContainer.style.alignItems).toBe('center');

    // Click Đọc tất cả -> sends both verif-v-99 and overdue-ov-99 and fires sync event
    fireEvent.click(screen.getByRole('button', { name: /Đọc tất cả/i }));
    await waitFor(() => {
      expect(mockHttpRequest).toHaveBeenCalledWith(
        '/notifications/read-all',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('overdue-ov-99'),
        }),
      );
      expect(syncSpy).toHaveBeenCalled();
    });

    window.removeEventListener(ADMIN_NOTIFICATIONS_UPDATED_EVENT, syncSpy);
  });
});
