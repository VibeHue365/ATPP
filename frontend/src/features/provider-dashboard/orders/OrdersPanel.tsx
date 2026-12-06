import React, { useState } from 'react';
import { Download } from 'lucide-react';
import type { useToast } from '../../../components/feedback/Toast';
import type { useProviderSessionState } from '../hooks/useProviderSessionState';
import type { Order } from '../types';
import type { useProviderIncidentState } from './useProviderIncidentState';
import type { useProviderOrderState } from './useProviderOrderState';
import { OrdersMetricCards } from './components/OrdersMetricCards';
import { OrdersFilterBar } from './components/OrdersFilterBar';
import { OrdersTable } from './components/OrdersTable';
import { OrderDetailDrawer } from './components/OrderDetailDrawer';
import { OrderActionDropdown } from './components/OrderActionDropdown';
import { RentalOperationsSummary } from './components/RentalOperationsSummary';
import { parseRentalOrderTab } from './rentalOrderFilters';
import {
  getDefaultActionTypeForItem,
  getReportablePhotoItems,
  getReportableRentalItems,
} from './incidentEligibility';
import './ordersFigma.css';

type OrdersPanelProps = Pick<ReturnType<typeof useProviderOrderState>,
  'setOrderTab' | 'orderTab' | 'orders' | 'setBookingTypeFilter' | 'bookingTypeFilter' | 'orderMonthFilter' | 'setOrderMonthFilter' | 'loadingOrders' | 'setActionMenuId' | 'actionMenuId' | 'activePage' | 'setActivePage'
> &
  Pick<ReturnType<typeof useProviderSessionState>,
    'setSelectedBookingId' | 'setIsDetailModalOpen'
  > &
  Pick<ReturnType<typeof useProviderIncidentState>,
    'setReportingOrder' | 'setSelectedItemId' | 'setIncidentDesc' | 'setIncidentPhotos' | 'setIncidentAmount' | 'setIncidentActionType'
  > &
{
  toast: ReturnType<typeof useToast>;
  tabs: { label: string; count: number; }[];
  attentionTabs: { label: string; count: number; }[];
  filterBaseOrders: Order[];
  allTimeBaseOrders?: Order[];
  hasAodaiCapability: boolean | undefined;
  hasPhotographyCapability: boolean | undefined;
  monthlyRevenue: number;
  filteredOrders: Order[];
  setOrders?: React.Dispatch<React.SetStateAction<Order[]>>;
  resolveRescheduleRequest: (order: Order, item: any, approved: boolean) => Promise<void>;
  changeOrderStatus: (_id: string, apiStatus: string) => Promise<boolean | void>;
  onOpenChat: () => void;
  fetchOrders: (silent?: boolean, force?: boolean) => Promise<void>;
  initialBookingId?: string | null;
  onConsumeInitialBookingId?: () => void;
  currentProviderId?: string | null;
};

export function OrdersPanel({
  toast,
  tabs,
  attentionTabs,
  filterBaseOrders,
  allTimeBaseOrders,
  setOrderTab,
  orderTab,
  hasAodaiCapability,
  hasPhotographyCapability,
  orders,
  setOrders,
  setBookingTypeFilter,
  bookingTypeFilter,
  orderMonthFilter,
  setOrderMonthFilter,
  monthlyRevenue,
  loadingOrders,
  filteredOrders,
  setSelectedBookingId,
  setIsDetailModalOpen,
  setActionMenuId,
  actionMenuId,
  resolveRescheduleRequest,
  changeOrderStatus,
  setReportingOrder,
  setSelectedItemId,
  setIncidentDesc,
  setIncidentPhotos,
  setIncidentAmount,
  setIncidentActionType,
  activePage,
  setActivePage,
  onOpenChat,
  fetchOrders,
  initialBookingId,
  onConsumeInitialBookingId,
  currentProviderId,
}: OrdersPanelProps) {
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [settledDeepLinkId, setSettledDeepLinkId] = useState<string | null>(null);
  const attemptedDeepLinkRef = React.useRef<string | null>(null);
  const isMountedRef = React.useRef(true);
  const [menuAnchor, setMenuAnchor] = useState<{ top: number; right: number; bottom: number; left: number } | null>(null);
  const activeRentalFilter = parseRentalOrderTab(orderTab);

  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Synchronize selected order with updated data when an order is selected
  const activeSelectedOrder = React.useMemo(() => {
    if (!selectedOrder) return null;
    return orders.find((o) => o._id === selectedOrder._id) || selectedOrder;
  }, [orders, selectedOrder]);

  const activeActionOrder = React.useMemo(() => {
    if (!actionMenuId) return null;
    return orders.find((o) => o._id === actionMenuId) || null;
  }, [orders, actionMenuId]);

  const handleSelectOrder = React.useCallback((order: Order) => {
    setSelectedOrder(order);
    setSelectedBookingId(order._id);
    if (order?._id && setOrders) {
      setOrders((prev) => {
        const idx = prev.findIndex((o) => o._id === order._id);
        if (idx === -1 || prev[idx] === order) return prev;
        const next = [...prev];
        next[idx] = { ...prev[idx], ...order };
        return next;
      });
    }
  }, [setSelectedBookingId, setOrders]);

  React.useEffect(() => {
    if (!initialBookingId) {
      attemptedDeepLinkRef.current = null;
      return;
    }
    const targetId = String(initialBookingId).trim();
    const match = orders.find((o) => String(o._id) === targetId);
    if (match) {
      handleSelectOrder(match);
      attemptedDeepLinkRef.current = null;
      setSettledDeepLinkId(null);
      onConsumeInitialBookingId?.();
      return;
    }
    if (loadingOrders) return;
    if (attemptedDeepLinkRef.current !== targetId) {
      attemptedDeepLinkRef.current = targetId;
      void Promise.resolve(fetchOrders(true, true)).finally(() => {
        if (isMountedRef.current && attemptedDeepLinkRef.current === targetId) {
          setSettledDeepLinkId(targetId);
        }
      });
      return;
    }
    if (settledDeepLinkId === targetId) {
      attemptedDeepLinkRef.current = null;
      setSettledDeepLinkId(null);
      onConsumeInitialBookingId?.();
    }
  }, [
    initialBookingId,
    orders,
    loadingOrders,
    settledDeepLinkId,
    handleSelectOrder,
    fetchOrders,
    onConsumeInitialBookingId,
  ]);

  const handleOpenActionMenu = (e: React.MouseEvent, order: Order) => {
    e.stopPropagation();
    if (actionMenuId === order._id) {
      setActionMenuId(null);
      setMenuAnchor(null);
    } else {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setMenuAnchor({
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        left: rect.left,
      });
      setActionMenuId(order._id);
    }
  };

  const handleOpenIncidentReport = (order: Order, preferredItem?: any) => {
    const isPhotoOnly =
      order.bookingType === 'PHOTOGRAPHY' ||
      (order.items?.some((i: any) => i.itemType === 'PHOTOGRAPHY_PACKAGE') &&
        !order.items?.some((i: any) => i.itemType === 'PRODUCT'));
    const targetItem =
      preferredItem ||
      getReportableRentalItems(order)[0] ||
      getReportablePhotoItems(order)[0] ||
      (isPhotoOnly
        ? order.items?.find((i: any) => i.itemType === 'PHOTOGRAPHY_PACKAGE') || order.items?.[0]
        : order.items?.find((i: any) => i.itemType === 'PRODUCT') || order.items?.[0]);
    setReportingOrder(order);
    setSelectedItemId(targetItem?._id || '');
    setIncidentDesc('');
    setIncidentPhotos([]);
    setIncidentAmount(order.depositTotal || 0);
    setIncidentActionType(getDefaultActionTypeForItem(targetItem, order));
  };

  const handleExportOrdersCsv = React.useCallback(() => {
    if (filteredOrders.length === 0) {
      toast.info('Không có đơn hàng nào trong danh sách hiện tại để xuất CSV.');
      return;
    }

    const escapeCsvCell = (raw: unknown): string => {
      const text = String(raw ?? '').replace(/\r?\n/g, ' ').trim();
      const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
      return `"${safe.replace(/"/g, '""')}"`;
    };

    const headers = [
      'Mã đơn',
      'Khách hàng',
      'Email',
      'Số điện thoại',
      'Sản phẩm / Dịch vụ',
      'Loại dịch vụ',
      'Ngày đặt',
      'Tổng tiền (VNĐ)',
      'Trạng thái',
    ];

    const rows = filteredOrders.map((order) => [
      order.bookingCode || order.id || order._id,
      order.customerName || '',
      order.customerEmail || '',
      order.customerPhone || '',
      order.productName || order.serviceName || '',
      order.bookingType || '',
      order.orderDate || '',
      order.totalAmount ?? 0,
      order.status || order.rawStatus || '',
    ]);

    const csvContent =
      '\uFEFF' +
      [headers, ...rows]
        .map((row) => row.map(escapeCsvCell).join(','))
        .join('\r\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `tago-don-dat-lich-${dateStamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success(`Đã xuất ${filteredOrders.length} đơn hàng ra tệp CSV.`);
  }, [filteredOrders, toast]);

  return (
    <main className="p-orders-container">
      {/* 1. Page Header */}
      <div className="p-orders-header">
        <div>
          <h2 className="p-orders-title">Đơn đặt lịch</h2>
          <p className="p-orders-subtitle">
            Quản lý tất cả đơn thuê áo dài, chụp ảnh và combo. Theo dõi trạng thái và xử lý nhanh chóng.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportOrdersCsv}
          className="p-orders-export-btn"
        >
          <Download size={15} />
          <span>Xuất tệp CSV</span>
        </button>
      </div>

      {/* 2. Top 4 KPI Metric Cards */}
      <OrdersMetricCards
        orders={orders}
        monthlyRevenue={monthlyRevenue}
        onSelectTab={(tab) => setOrderTab(tab)}
      />

      {hasAodaiCapability && <RentalOperationsSummary />}

      {/* 3. Filter Controls: Tabs & Service Chips */}
      <OrdersFilterBar
        orderTab={orderTab}
        setOrderTab={setOrderTab}
        bookingTypeFilter={bookingTypeFilter}
        setBookingTypeFilter={setBookingTypeFilter}
        setActivePage={setActivePage}
        hasAodaiCapability={hasAodaiCapability}
        hasPhotographyCapability={hasPhotographyCapability}
        tabs={tabs}
        attentionTabs={attentionTabs}
        orders={filterBaseOrders}
        allTimeOrders={allTimeBaseOrders}
        orderMonthFilter={orderMonthFilter}
        setOrderMonthFilter={setOrderMonthFilter}
      />

      {/* 4. Split-Panel Layout: Orders Table (Left) + Detail Drawer (Right) */}
      <div className="p-orders-split-layout">
        <div className="p-orders-main-col">
          <OrdersTable
            orders={filteredOrders}
            loadingOrders={loadingOrders}
            selectedOrder={activeSelectedOrder}
            onSelectOrder={handleSelectOrder}
            onOpenActionMenu={handleOpenActionMenu}
            activePage={activePage}
            setActivePage={setActivePage}
            activeRentalFilter={activeRentalFilter}
          />
        </div>

        {/* Side Detail Drawer (Figma Node 345:267) */}
        {activeSelectedOrder && (
          <OrderDetailDrawer
            order={activeSelectedOrder}
            orders={filteredOrders}
            onClose={() => {
              setSelectedOrder(null);
            }}
            onSelectOrder={handleSelectOrder}
            resolveRescheduleRequest={resolveRescheduleRequest}
            changeOrderStatus={changeOrderStatus}
            onOpenIncidentReport={handleOpenIncidentReport}
            onOpenChat={onOpenChat}
            onOpenFulfillmentModal={(bookingId) => {
              setSelectedBookingId(bookingId);
              setIsDetailModalOpen(true);
            }}
            toast={toast}
            fetchOrders={fetchOrders}
            currentProviderId={currentProviderId}
            hasAodaiCapability={hasAodaiCapability}
          />
        )}
      </div>

      {/* 5. Row-level Action Dropdown Menu */}
      {activeActionOrder && (
        <OrderActionDropdown
          order={activeActionOrder}
          menuAnchor={menuAnchor}
          onSelectOrder={handleSelectOrder}
          onClose={() => {
            setActionMenuId(null);
            setMenuAnchor(null);
          }}
          setSelectedBookingId={setSelectedBookingId}
          setIsDetailModalOpen={setIsDetailModalOpen}
          resolveRescheduleRequest={resolveRescheduleRequest}
          changeOrderStatus={changeOrderStatus}
          setReportingOrder={setReportingOrder}
          setSelectedItemId={setSelectedItemId}
          setIncidentDesc={setIncidentDesc}
          setIncidentPhotos={setIncidentPhotos}
          setIncidentAmount={setIncidentAmount}
          setIncidentActionType={setIncidentActionType}
        />
      )}
    </main>
  );
}

export default OrdersPanel;
