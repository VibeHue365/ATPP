import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  buildCustomerBookingUrl,
  buildProviderOrderUrl,
  getNotificationTargetRole,
  isProviderNotification,
  isUserBookingCustomer,
  isUserBookingProvider,
  resolveNotificationDestination,
} from '../src/utils/notificationRouting';
import { ProfileNotificationsTab } from '../src/features/profile/components/tabs/ProfileNotificationsTab';
import { OrdersPanel } from '../src/features/provider-dashboard/orders/OrdersPanel';

const mockMarkAsRead = vi.fn();
let mockNotifications: any[] = [];

vi.mock('../src/features/notifications/hooks/useNotifications', () => ({
  useNotifications: () => ({
    notifications: mockNotifications,
    loading: false,
    markAsRead: mockMarkAsRead,
    markAllAsRead: vi.fn(),
    unreadCount: mockNotifications.filter((n) => !n.isRead).length,
  }),
  getTimeAgo: () => '23 phút trước',
}));

vi.mock('../src/features/provider-dashboard/orders/components/OrderDetailDrawer', () => ({
  OrderDetailDrawer: ({ order, onClose }: any) => (
    <div data-testid="provider-order-drawer">
      <span>Drawer: {order._id}</span>
      <button type="button" onClick={onClose}>
        Đóng drawer
      </button>
    </div>
  ),
}));

vi.mock('../src/features/provider-dashboard/orders/components/OrdersMetricCards', () => ({
  OrdersMetricCards: () => null,
}));
vi.mock('../src/features/provider-dashboard/orders/components/OrdersFilterBar', () => ({
  OrdersFilterBar: () => null,
}));
vi.mock('../src/features/provider-dashboard/orders/components/OrdersTable', () => ({
  OrdersTable: () => <div data-testid="orders-table" />,
}));
vi.mock('../src/features/provider-dashboard/orders/components/RentalOperationsSummary', () => ({
  RentalOperationsSummary: () => null,
}));
vi.mock('../src/features/provider-dashboard/orders/components/OrderActionDropdown', () => ({
  OrderActionDropdown: () => null,
}));

describe('notificationRouting helper', () => {
  it('routes explicit targetRole="provider" and legacy provider handover actions to Provider Dashboard', () => {
    const bookingId = '6b11713e2583f8d170c9c050';
    const expected = buildProviderOrderUrl(bookingId);
    expect(expected).toBe(`/provider/dashboard?view=orders&bookingId=${bookingId}`);

    expect(
      resolveNotificationDestination({
        type: 'HANDOVER',
        metadata: { bookingId, targetRole: 'provider' },
      }),
    ).toBe(expected);

    for (const action of [
      'PROXY_PICKUP_APPROVE',
      'PROXY_PICKUP_REJECT',
      'PROXY_PICKUP_RESET_SELF',
      'PROXY_PICKUP_DECLARE_PROXY',
      'CUSTOMER_IDENTITY_UPDATED',
    ]) {
      const noti = { type: 'HANDOVER', metadata: { bookingId, action } };
      expect(isProviderNotification(noti), action).toBe(true);
      expect(resolveNotificationDestination(noti), action).toBe(expected);
    }

    expect(
      resolveNotificationDestination({
        type: 'BOOKING',
        metadata: { bookingId, reminderKey: 'provider_customer_no_show_123' },
      }),
    ).toBe(expected);
  });

  it('routes customer handover notifications and dual-role personal orders to Profile', () => {
    const bookingId = '6b11713e2583f8d170c9c050';
    const expected = buildCustomerBookingUrl(bookingId);

    for (const action of [
      'PROXY_PICKUP_REQUESTED',
      'IDENTITY_COUNTER_VERIFIED',
      'IDENTITY_REUPLOAD_REQUESTED',
    ]) {
      const noti = { type: 'HANDOVER', metadata: { bookingId, action } };
      expect(getNotificationTargetRole(noti), action).toBe('customer');
      expect(resolveNotificationDestination(noti), action).toBe(expected);
    }

    expect(
      resolveNotificationDestination({
        type: 'BOOKING',
        metadata: { bookingId, targetRole: 'customer' },
      }),
    ).toBe(expected);
  });

  it('routes REVIEW_RENTAL_PRICE to provider collections and ignores external/unsafe urls', () => {
    expect(
      resolveNotificationDestination({
        type: 'SYSTEM',
        metadata: { action: 'REVIEW_RENTAL_PRICE', productId: 'prod-99' },
      }),
    ).toBe('/provider/dashboard?view=collections&productId=prod-99');

    expect(
      resolveNotificationDestination({
        type: 'SYSTEM',
        metadata: { url: 'javascript:alert(1)' },
      }),
    ).toBeNull();

    expect(
      resolveNotificationDestination({
        type: 'SYSTEM',
        metadata: { url: 'https://evil.example.com' },
      }),
    ).toBeNull();
  });

  it('distinguishes booking customer, booking provider, dual-role customer, and admin correctly', () => {
    const booking = {
      _id: 'bk-1',
      customerId: { _id: 'cust-1', profile: { fullName: 'Ding Le' } },
      providerIds: [{ _id: 'prov-doc-1', userId: 'prov-user-1' }],
      items: [{ _id: 'item-1', providerId: { _id: 'prov-doc-1', userId: 'prov-user-1' } }],
    };

    expect(isUserBookingCustomer(booking, 'cust-1')).toBe(true);
    expect(isUserBookingCustomer(booking, 'prov-user-1')).toBe(false);
    expect(isUserBookingProvider(booking, 'prov-user-1', ['USER', 'PROVIDER'])).toBe(true);

    // Admin is neither customer nor provider of this booking
    expect(isUserBookingCustomer(booking, 'admin-1')).toBe(false);
    expect(isUserBookingProvider(booking, 'admin-1', ['ADMIN'])).toBe(false);

    // Dual-role provider renting from another shop -> customer = true
    const ownRentalAtOtherShop = {
      _id: 'bk-2',
      customerId: 'prov-user-1',
      providerIds: [{ _id: 'other-prov', userId: 'other-user' }],
    };
    expect(isUserBookingCustomer(ownRentalAtOtherShop, 'prov-user-1')).toBe(true);
    expect(isUserBookingProvider(ownRentalAtOtherShop, 'prov-user-1', ['USER', 'PROVIDER'])).toBe(false);

    // Unpopulated providerIds fallback for provider user
    const unpopulated = { _id: 'bk-3', customerId: 'cust-1', providerIds: ['prov-doc-1'] };
    expect(isUserBookingProvider(unpopulated, 'prov-user-1', ['USER', 'PROVIDER'])).toBe(true);
    expect(isUserBookingProvider(unpopulated, 'admin-1', ['ADMIN', 'PROVIDER'])).toBe(false);
  });
});

describe('ProfileNotificationsTab provider notification routing', () => {
  it('routes legacy PROXY_PICKUP_APPROVE via onNavigateUrl instead of opening customer booking view', () => {
    mockNotifications = [
      {
        _id: 'n-1',
        type: 'HANDOVER',
        title: 'Chính chủ đã duyệt người nhận hộ đơn #B0521365714',
        content: 'Khách hàng đã xác nhận ủy quyền...',
        isRead: false,
        createdAt: new Date().toISOString(),
        metadata: {
          bookingId: '6b11713e2583f8d170c9c050',
          action: 'PROXY_PICKUP_APPROVE',
        },
      },
    ];
    const onOpenBooking = vi.fn();
    const onNavigateUrl = vi.fn();

    render(
      <ProfileNotificationsTab
        onOpenBooking={onOpenBooking}
        onNavigateUrl={onNavigateUrl}
      />,
    );

    fireEvent.click(screen.getByText(/Chính chủ đã duyệt người nhận hộ/i));
    expect(onOpenBooking).not.toHaveBeenCalled();
    expect(onNavigateUrl).toHaveBeenCalledWith(
      '/provider/dashboard?view=orders&bookingId=6b11713e2583f8d170c9c050',
    );
  });
});

describe('OrdersPanel deep-link drawer', () => {
  it('opens matching order from full orders list even when filtered out, consumes param, and stays closed on dismiss', async () => {
    const targetOrder: any = {
      _id: '6b11713e2583f8d170c9c050',
      id: '#B0521365714',
      bookingType: 'AODAI_RENTAL',
      rawStatus: 'PICKUP_PENDING',
      status: 'PICKUP_PENDING',
      items: [],
    };
    const fetchOrders = vi.fn().mockResolvedValue(undefined);

    function Harness() {
      const [initialBookingId, setInitialBookingId] = React.useState<string | null>(
        '6b11713e2583f8d170c9c050',
      );
      return (
        <OrdersPanel
          toast={{ success: vi.fn(), error: vi.fn(), info: vi.fn() } as any}
          tabs={[]}
          attentionTabs={[]}
          setOrderTab={vi.fn()}
          orderTab="Tất cả"
          hasAodaiCapability
          hasPhotographyCapability={false}
          orders={[targetOrder]}
          filterBaseOrders={[]}
          allTimeBaseOrders={[targetOrder]}
          setBookingTypeFilter={vi.fn()}
          bookingTypeFilter="Tất cả"
          orderMonthFilter="2026-11"
          setOrderMonthFilter={vi.fn()}
          monthlyRevenue={0}
          loadingOrders={false}
          filteredOrders={[]}
          setSelectedBookingId={vi.fn()}
          setIsDetailModalOpen={vi.fn()}
          setActionMenuId={vi.fn()}
          actionMenuId={null}
          resolveRescheduleRequest={vi.fn()}
          changeOrderStatus={vi.fn()}
          setReportingOrder={vi.fn()}
          setSelectedItemId={vi.fn()}
          setIncidentDesc={vi.fn()}
          setIncidentPhotos={vi.fn()}
          setIncidentAmount={vi.fn()}
          setIncidentActionType={vi.fn()}
          activePage={1}
          setActivePage={vi.fn()}
          onOpenChat={vi.fn()}
          fetchOrders={fetchOrders}
          initialBookingId={initialBookingId}
          onConsumeInitialBookingId={() => setInitialBookingId(null)}
        />
      );
    }

    render(<Harness />);

    await waitFor(() => {
      expect(screen.getByTestId('provider-order-drawer')).toBeTruthy();
    });
    expect(screen.getByText('Drawer: 6b11713e2583f8d170c9c050')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Đóng drawer' }));
    expect(screen.queryByTestId('provider-order-drawer')).toBeNull();
  });
});
