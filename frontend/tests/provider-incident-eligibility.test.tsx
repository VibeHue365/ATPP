import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  canReportPhotoIncident,
  canReportRentalIncident,
  getDefaultActionTypeForItem,
  getItemIncidentEligibility,
  getReportableRentalItems,
  type IncidentActionType,
} from '../src/features/provider-dashboard/orders/incidentEligibility';
import { OrderActionDropdown } from '../src/features/provider-dashboard/orders/components/OrderActionDropdown';
import { IncidentReportModal } from '../src/features/provider-dashboard/orders/IncidentReportModal';
import { OrderDetailDrawer } from '../src/features/provider-dashboard/orders/components/OrderDetailDrawer';
import { identityService } from '../src/services/identityService';

vi.mock('../src/context/SocketContext', () => ({
  useSocket: () => ({ socket: null }),
}));

vi.mock('../src/services/httpClient', () => ({
  httpClient: {
    get: vi.fn().mockResolvedValue({}),
    post: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../src/services/identityService', () => ({
  identityService: {
    getByContext: vi.fn().mockResolvedValue(null),
  },
}));

vi.mock('../src/components/contracts/BookingContractsSection', () => ({
  BookingContractsSection: () => <div data-testid="contracts-section" />,
}));

vi.mock('../src/components/identity/IdentityCardSecureViewer', () => ({
  IdentityCardSecureViewer: () => null,
}));

vi.mock('../src/components/identity/ProviderIdentityHandoverCard', () => ({
  ProviderIdentityHandoverCard: () => <div data-testid="identity-card" />,
}));

function makeRentalOrder(
  rawStatus: string,
  rfStatus: string,
  extraRf: Record<string, any> = {},
  extraOrder: Record<string, any> = {},
): any {
  return {
    _id: 'booking-1',
    id: '#B0521365714',
    bookingType: 'AODAI_RENTAL',
    serviceType: 'Cho thuê Áo dài',
    rawStatus,
    status: rawStatus,
    customerName: 'Ding Le',
    customerPhone: '',
    customerEmail: '',
    orderDate: '20:40 03/12/2026',
    updatedDate: '20:14 05/12/2026',
    productName: 'Áo dài biểu diễn sân khấu nổi bật',
    depositTotal: 70000,
    totalAmount: 200000,
    items: [
      {
        _id: 'item-1',
        itemType: 'PRODUCT',
        name: 'Áo dài biểu diễn sân khấu nổi bật',
        quantity: 1,
        unitPrice: 200000,
        depositAmount: 70000,
        rentalFulfillment: {
          status: rfStatus,
          inventoryStatus: rfStatus === 'RETURNED' ? 'RETURNED_PENDING_INSPECTION' : 'RESERVED',
          issueStatus: 'NONE',
          depositSettlementStatus: 'HELD',
          ...extraRf,
        },
      },
    ],
    ...extraOrder,
  };
}

describe('Provider incident eligibility', () => {
  it('blocks rental incident reporting for all pre-return, overdue, settled, cleaning, and closed states', () => {
    const blockedCases: Array<[string, string, Record<string, any>?, Record<string, any>?]> = [
      ['PENDING_PAYMENT', 'PENDING'],
      ['DEPOSIT_PAID', 'PENDING'],
      ['CONFIRMED', 'PENDING'],
      ['PICKUP_PENDING', 'READY_FOR_PICKUP'],
      ['READY_FOR_PICKUP', 'READY_FOR_PICKUP'],
      ['PICKED_UP', 'PICKED_UP'],
      ['RETURN_PENDING', 'CUSTOMER_RETURN_REQUESTED'],
      ['OVERDUE', 'PICKED_UP'],
      ['LOST_ITEM', 'PICKED_UP'],
      ['RETURNED', 'RETURNED', { depositSettlementStatus: 'FULLY_RELEASED' }],
      ['RETURNED', 'RETURNED', { inventoryStatus: 'CLEANING' }],
      ['RETURNED', 'RETURNED', { issueStatus: 'REPORTED' }],
      ['RETURNED', 'RETURNED', {}, { incident: { status: 'PENDING_CUSTOMER' } }],
      ['DISPUTED', 'RETURNED'],
      ['CANCELLED', 'CANCELLED'],
      ['COMPLETED', 'COMPLETED'],
    ];

    for (const [bookingStatus, rfStatus, extraRf, extraOrder] of blockedCases) {
      const order = makeRentalOrder(bookingStatus, rfStatus, extraRf, extraOrder);
      expect(canReportRentalIncident(order), `${bookingStatus}/${rfStatus}`).toBe(false);
      expect(canReportPhotoIncident(order), `photo ${bookingStatus}`).toBe(false);
    }
  });

  it('allows rental incident reporting only when returned, unsettled, not cleaning, and without open issue', () => {
    const returned = makeRentalOrder('RETURNED', 'RETURNED');
    expect(canReportRentalIncident(returned)).toBe(true);
    expect(getReportableRentalItems(returned).map((i) => i._id)).toEqual(['item-1']);

    const locallyReturned = makeRentalOrder('RETURN_PENDING', 'CUSTOMER_RETURN_REQUESTED');
    expect(
      canReportRentalIncident(locallyReturned, { locallyReturnedIds: new Set(['item-1']) }),
    ).toBe(true);
  });

  it('tracks multi-item eligibility independently per bookingItem', () => {
    const order: any = {
      _id: 'b-multi',
      bookingType: 'AODAI_RENTAL',
      rawStatus: 'RETURNED',
      incident: { status: 'PENDING_CUSTOMER', bookingItemId: 'item-1' },
      items: [
        {
          _id: 'item-1',
          itemType: 'PRODUCT',
          rentalFulfillment: { status: 'RETURNED', issueStatus: 'REPORTED', depositSettlementStatus: 'HELD' },
        },
        {
          _id: 'item-2',
          itemType: 'PRODUCT',
          rentalFulfillment: { status: 'RETURNED', issueStatus: 'NONE', depositSettlementStatus: 'HELD' },
        },
      ],
    };

    expect(getItemIncidentEligibility(order, order.items[0]).eligible).toBe(false);
    expect(getItemIncidentEligibility(order, order.items[1]).eligible).toBe(true);
    expect(getReportableRentalItems(order).map((i) => i._id)).toEqual(['item-2']);
  });

  it('allows photography incident reporting only on CONFIRMED / IN_PROGRESS / AWAITING_REVIEW before approval', () => {
    const makePhoto = (rawStatus: string, extra: Record<string, any> = {}): any => ({
      _id: 'b-photo',
      bookingType: 'PHOTOGRAPHY',
      rawStatus,
      items: [{ _id: 'p-1', itemType: 'PHOTOGRAPHY_PACKAGE', name: 'Gói chụp ngoại cảnh' }],
      ...extra,
    });

    expect(canReportPhotoIncident(makePhoto('DEPOSIT_PAID'))).toBe(false);
    expect(canReportPhotoIncident(makePhoto('CONFIRMED'))).toBe(true);
    expect(canReportPhotoIncident(makePhoto('IN_PROGRESS'))).toBe(true);
    expect(canReportPhotoIncident(makePhoto('AWAITING_REVIEW'))).toBe(true);
    expect(canReportPhotoIncident(makePhoto('AWAITING_REVIEW', { photosApproved: true }))).toBe(false);
    expect(canReportPhotoIncident(makePhoto('COMPLETED'))).toBe(false);
    expect(canReportPhotoIncident(makePhoto('DISPUTED'))).toBe(false);
    expect(getDefaultActionTypeForItem({ itemType: 'PHOTOGRAPHY_PACKAGE' })).toBe('NO_SHOW');
  });
});

describe('OrderDetailDrawer incident buttons', () => {
  it('hides footer "Báo sự cố" and tab 5 "Tạo báo cáo sự cố" for PICKUP_PENDING rental order', () => {
    const order = makeRentalOrder('PICKUP_PENDING', 'READY_FOR_PICKUP');
    render(
      <OrderDetailDrawer
        order={order}
        orders={[order]}
        onClose={vi.fn()}
        onSelectOrder={vi.fn()}
        resolveRescheduleRequest={vi.fn()}
        changeOrderStatus={vi.fn()}
        onOpenIncidentReport={vi.fn()}
        onOpenChat={vi.fn()}
        toast={{ success: vi.fn(), error: vi.fn(), info: vi.fn() }}
      />,
    );

    expect(screen.queryByRole('button', { name: /Báo sự cố/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Yêu cầu đền bù/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Sự cố & Bằng chứng/i }));
    expect(screen.queryByRole('button', { name: /Tạo báo cáo sự cố/i })).toBeNull();
  });

  it('shows "Yêu cầu đền bù" (without duplicate "Báo sự cố") and tab 5 button when RETURNED and unsettled', () => {
    const order = makeRentalOrder('RETURNED', 'RETURNED');
    const onOpenIncidentReport = vi.fn();
    render(
      <OrderDetailDrawer
        order={order}
        orders={[order]}
        onClose={vi.fn()}
        onSelectOrder={vi.fn()}
        resolveRescheduleRequest={vi.fn()}
        changeOrderStatus={vi.fn()}
        onOpenIncidentReport={onOpenIncidentReport}
        onOpenChat={vi.fn()}
        toast={{ success: vi.fn(), error: vi.fn(), info: vi.fn() }}
      />,
    );

    expect(screen.queryByRole('button', { name: /^Báo sự cố$/i })).toBeNull();
    const compensationBtn = screen.getByRole('button', { name: /Yêu cầu đền bù/i });
    fireEvent.click(compensationBtn);
    expect(onOpenIncidentReport).toHaveBeenCalledWith(order, order.items[0]);

    fireEvent.click(screen.getByRole('button', { name: /Sự cố & Bằng chứng/i }));
    expect(screen.getByRole('button', { name: /Tạo báo cáo sự cố/i })).toBeTruthy();
  });

  it('hides CCCD handover card, skips identity API call, and formats shootDate for PHOTOGRAPHY-only orders', () => {
    vi.mocked(identityService.getByContext).mockClear();
    const photoOrder: any = {
      _id: 'booking-photo-1',
      id: '#P001',
      bookingType: 'PHOTOGRAPHY',
      serviceType: 'Chụp ảnh',
      rawStatus: 'CONFIRMED',
      status: 'CONFIRMED',
      customerName: 'Ding Le',
      orderDate: '03/12/2026',
      productName: 'Gói chụp ngoại cảnh',
      items: [
        {
          _id: 'photo-item-1',
          itemType: 'PHOTOGRAPHY_PACKAGE',
          name: 'Gói chụp ngoại cảnh',
          shootDate: '2026-12-04T00:00:00.000Z',
          quantity: 1,
          unitPrice: 225000,
          providerId: 'studio-1',
        },
      ],
    };

    render(
      <OrderDetailDrawer
        order={photoOrder}
        orders={[photoOrder]}
        onClose={vi.fn()}
        onSelectOrder={vi.fn()}
        resolveRescheduleRequest={vi.fn()}
        changeOrderStatus={vi.fn()}
        onOpenIncidentReport={vi.fn()}
        onOpenChat={vi.fn()}
        toast={{ success: vi.fn(), error: vi.fn(), info: vi.fn() }}
        currentProviderId="studio-1"
        hasAodaiCapability={false}
      />,
    );

    expect(screen.queryByTestId('identity-card')).toBeNull();
    expect(screen.queryByText(/CCCD \/ Giấy tờ tùy thân/i)).toBeNull();
    expect(identityService.getByContext).not.toHaveBeenCalled();
    expect(screen.getByText(/04\/12\/2026 \(Theo lịch\)/)).toBeTruthy();
    expect(screen.queryByText(/2026-12-04T00:00:00\.000Z/)).toBeNull();
  });

  it('shows CCCD handover card only to the rental provider (not the photo studio) on a 2-shop COMBO order', () => {
    const comboOrder: any = {
      _id: 'booking-combo-2shop',
      id: '#C002',
      bookingType: 'COMBO',
      serviceType: 'Combo',
      rawStatus: 'PICKUP_PENDING',
      status: 'PICKUP_PENDING',
      customerName: 'Ding Le',
      orderDate: '03/12/2026',
      productName: 'Combo Huế',
      items: [
        {
          _id: 'dress-item-1',
          itemType: 'PRODUCT',
          name: 'Áo dài Nhật Bình',
          quantity: 1,
          unitPrice: 300000,
          providerId: { _id: 'aodai-shop-1' },
          rentalFulfillment: { status: 'READY_FOR_PICKUP' },
        },
        {
          _id: 'photo-item-2',
          itemType: 'PHOTOGRAPHY_PACKAGE',
          name: 'Gói chụp Đại Nội',
          shootDate: '2026-12-04T00:00:00.000Z',
          quantity: 1,
          unitPrice: 500000,
          providerId: { _id: 'studio-2' },
        },
      ],
    };

    vi.mocked(identityService.getByContext).mockClear();
    const { unmount } = render(
      <OrderDetailDrawer
        order={comboOrder}
        orders={[comboOrder]}
        onClose={vi.fn()}
        onSelectOrder={vi.fn()}
        resolveRescheduleRequest={vi.fn()}
        changeOrderStatus={vi.fn()}
        onOpenIncidentReport={vi.fn()}
        onOpenChat={vi.fn()}
        toast={{ success: vi.fn(), error: vi.fn(), info: vi.fn() }}
        currentProviderId="studio-2"
        hasAodaiCapability
      />,
    );
    expect(screen.queryByTestId('identity-card')).toBeNull();
    expect(identityService.getByContext).not.toHaveBeenCalled();
    unmount();

    vi.mocked(identityService.getByContext).mockClear();
    render(
      <OrderDetailDrawer
        order={comboOrder}
        orders={[comboOrder]}
        onClose={vi.fn()}
        onSelectOrder={vi.fn()}
        resolveRescheduleRequest={vi.fn()}
        changeOrderStatus={vi.fn()}
        onOpenIncidentReport={vi.fn()}
        onOpenChat={vi.fn()}
        toast={{ success: vi.fn(), error: vi.fn(), info: vi.fn() }}
        currentProviderId="aodai-shop-1"
        hasAodaiCapability
      />,
    );
    expect(screen.getByTestId('identity-card')).toBeTruthy();
    expect(identityService.getByContext).toHaveBeenCalledWith('BOOKING_HANDOVER', 'booking-combo-2shop');
  });
});

describe('OrderActionDropdown incident items', () => {
  const baseProps = {
    onClose: vi.fn(),
    setSelectedBookingId: vi.fn(),
    setIsDetailModalOpen: vi.fn(),
    resolveRescheduleRequest: vi.fn(),
    changeOrderStatus: vi.fn(),
    setReportingOrder: vi.fn(),
    setSelectedItemId: vi.fn(),
    setIncidentDesc: vi.fn(),
    setIncidentPhotos: vi.fn(),
    setIncidentAmount: vi.fn(),
    setIncidentActionType: vi.fn(),
  };

  it('hides "Báo cáo hỏng đồ (Áo dài)" when rental order is CONFIRMED or PICKUP_PENDING or PICKED_UP', () => {
    for (const [status, rf] of [
      ['CONFIRMED', 'PENDING'],
      ['PICKUP_PENDING', 'READY_FOR_PICKUP'],
      ['PICKED_UP', 'PICKED_UP'],
      ['RETURN_PENDING', 'CUSTOMER_RETURN_REQUESTED'],
    ]) {
      const { unmount } = render(
        <OrderActionDropdown {...baseProps} order={makeRentalOrder(status, rf)} />,
      );
      expect(screen.queryByText(/Báo cáo hỏng đồ/i), status).toBeNull();
      unmount();
    }
  });

  it('shows "Báo cáo hỏng đồ (Áo dài)" when rental order is RETURNED and unsettled', () => {
    render(
      <OrderActionDropdown {...baseProps} order={makeRentalOrder('RETURNED', 'RETURNED')} />,
    );
    expect(screen.getByText(/Báo cáo hỏng đồ/i)).toBeTruthy();
  });
});

describe('IncidentReportModal combo & actionType handling', () => {
  function ModalHarness({ order, initialItemId, initialAction }: {
    order: any;
    initialItemId: string;
    initialAction: IncidentActionType;
  }) {
    const [selectedItemId, setSelectedItemId] = React.useState(initialItemId);
    const [incidentActionType, setIncidentActionType] = React.useState<IncidentActionType>(initialAction);
    const [incidentDesc, setIncidentDesc] = React.useState('');
    const [incidentPhotos, setIncidentPhotos] = React.useState<string[]>([]);
    const [incidentAmount, setIncidentAmount] = React.useState(70000);
    return (
      <IncidentReportModal
        reportingOrder={order}
        selectedItemId={selectedItemId}
        setSelectedItemId={setSelectedItemId}
        incidentActionType={incidentActionType}
        setIncidentActionType={setIncidentActionType}
        incidentDesc={incidentDesc}
        setIncidentDesc={setIncidentDesc}
        incidentPhotos={incidentPhotos}
        setIncidentPhotos={setIncidentPhotos}
        incidentAmount={incidentAmount}
        setIncidentAmount={setIncidentAmount}
        setReportingOrder={vi.fn()}
        handleSendIncidentReport={vi.fn().mockResolvedValue(undefined)}
        handleIncidentPhotoUpload={vi.fn().mockResolvedValue(undefined)}
      />
    );
  }

  it('renders rental CLEANING/MAINTENANCE form for a returned product inside a COMBO order and uses OTHER instead of VIOLATION for photo items', () => {
    const comboOrder: any = {
      _id: 'combo-1',
      bookingType: 'COMBO',
      rawStatus: 'RETURNED',
      depositTotal: 150000,
      items: [
        {
          _id: 'dress-1',
          itemType: 'PRODUCT',
          name: 'Áo dài Nhật Bình',
          quantity: 1,
          unitPrice: 300000,
          rentalFulfillment: { status: 'RETURNED', issueStatus: 'NONE', depositSettlementStatus: 'HELD' },
        },
        {
          _id: 'photo-1',
          itemType: 'PHOTOGRAPHY_PACKAGE',
          name: 'Gói chụp Đại Nội',
          quantity: 1,
          unitPrice: 500000,
        },
      ],
    };

    const { rerender } = render(
      <ModalHarness order={comboOrder} initialItemId="dress-1" initialAction="CLEANING" />,
    );

    expect(screen.getByText('BÁO CÁO SỰ CỐ / HỎNG ĐỒ')).toBeTruthy();
    expect(screen.getByLabelText(/Giặt là vết bẩn \(CLEANING\)/i)).toBeTruthy();
    expect(screen.getByLabelText(/Sửa chữa \/ Đền bù rách, hỏng \(MAINTENANCE\)/i)).toBeTruthy();

    const photoOption = screen.getByRole('option', { name: /Gói chụp Đại Nội/i }) as HTMLOptionElement;
    expect(photoOption.disabled).toBe(true);

    const activePhotoCombo = {
      ...comboOrder,
      rawStatus: 'IN_PROGRESS',
      items: [
        {
          ...comboOrder.items[0],
          rentalFulfillment: { status: 'PICKED_UP', issueStatus: 'NONE', depositSettlementStatus: 'HELD' },
        },
        comboOrder.items[1],
      ],
    };

    rerender(
      <ModalHarness
        key="photo"
        order={activePhotoCombo}
        initialItemId="photo-1"
        initialAction="NO_SHOW"
      />,
    );

    expect(screen.getByText('BÁO CÁO KHÁCH HÀNG')).toBeTruthy();
    expect(screen.getByDisplayValue('OTHER')).toBeTruthy();
    expect(screen.queryByDisplayValue('VIOLATION')).toBeNull();
    const dressOption = screen.getByRole('option', { name: /Áo dài Nhật Bình/i }) as HTMLOptionElement;
    expect(dressOption.disabled).toBe(true);
    expect(dressOption.textContent).toContain('Chưa nhận lại áo');

    // When both dress (RETURNED) and photo (IN_PROGRESS) are eligible, switching item updates actionType automatically
    const bothEligibleCombo = {
      ...comboOrder,
      rawStatus: 'IN_PROGRESS',
      items: comboOrder.items,
    };
    rerender(
      <ModalHarness
        key="both"
        order={bothEligibleCombo}
        initialItemId="dress-1"
        initialAction="CLEANING"
      />,
    );
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'photo-1' } });
    expect((screen.getByDisplayValue('NO_SHOW') as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'dress-1' } });
    expect((screen.getByDisplayValue('CLEANING') as HTMLInputElement).checked).toBe(true);
  });
});
