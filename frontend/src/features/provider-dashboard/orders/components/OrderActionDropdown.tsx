import React, { useEffect } from 'react';
import {
  Camera,
  CheckCircle,
  Clock,
  Eye,
  FileText,
  Flag,
  PackageCheck,
  Play,
  X,
} from 'lucide-react';
import type { Order } from '../types';
import { PHOTO_START_EARLY_MINUTES } from '../../constants';
import { formatPhotoStartTime, getPhotoScheduleStartsAt } from '../orderHelpers';
import {
  canReportPhotoIncident,
  canReportRentalIncident,
  getReportablePhotoItems,
  getReportableRentalItems,
  type IncidentActionType,
} from '../incidentEligibility';
import {
  getActivePhotoshootSchedules,
  resolveScheduleExecutionMode,
} from '../utils/photoshootHelpers';

interface OrderActionDropdownProps {
  order: Order;
  menuAnchor?: { top: number; right: number; bottom: number; left: number } | null;
  onSelectOrder?: (order: Order) => void;
  onClose: () => void;
  setSelectedBookingId: (id: string) => void;
  setIsDetailModalOpen: (open: boolean) => void;
  resolveRescheduleRequest: (order: Order, item: any, approved: boolean) => Promise<void>;
  changeOrderStatus: (_id: string, apiStatus: string) => Promise<boolean | void>;
  setReportingOrder: (order: Order | null) => void;
  setSelectedItemId: (id: string) => void;
  setIncidentDesc: (desc: string) => void;
  setIncidentPhotos: (photos: string[]) => void;
  setIncidentAmount: (amount: number) => void;
  setIncidentActionType: (type: IncidentActionType) => void;
}

type OrderAction = {
  label: string;
  apiStatus: string;
  icon: React.ReactNode;
  color: string;
  disabled?: boolean;
  title?: string;
  onClick?: () => void;
};

export function OrderActionDropdown({
  order,
  menuAnchor,
  onSelectOrder,
  onClose,
  setSelectedBookingId,
  setIsDetailModalOpen,
  resolveRescheduleRequest,
  changeOrderStatus,
  setReportingOrder,
  setSelectedItemId,
  setIncidentDesc,
  setIncidentPhotos,
  setIncidentAmount,
  setIncidentActionType,
}: OrderActionDropdownProps) {
  const isComboOrder =
    order.bookingType === 'COMBO' ||
    (order.items?.some((i: any) => i.itemType === 'PRODUCT') &&
      order.items?.some((i: any) => i.itemType === 'PHOTOGRAPHY_PACKAGE'));
  const isPhotoOrder = order.bookingType === 'PHOTOGRAPHY';

  const photoSchedules: any[] = getActivePhotoshootSchedules(order.schedules);
  const nextPhotoSchedule = photoSchedules.find((s: any) => s.status === 'CONFIRMED');
  const nextPhotoStartsAt = getPhotoScheduleStartsAt(nextPhotoSchedule);
  const nextPhotoDateKey = nextPhotoStartsAt
    ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(nextPhotoStartsAt)
    : null;
  const photoDayStartsAt = nextPhotoDateKey
    ? new Date(`${nextPhotoDateKey}T00:00:00+07:00`)
    : null;
  const photoCanStartAt =
    nextPhotoStartsAt && photoDayStartsAt
      ? new Date(
          Math.max(
            photoDayStartsAt.getTime(),
            nextPhotoStartsAt.getTime() - PHOTO_START_EARLY_MINUTES * 60 * 1000
          )
        )
      : null;
  const isPhotoStartWindowEnforced =
    import.meta.env.VITE_PHOTO_CHECKIN_WINDOW_ENFORCED === 'true';
  const isPhotoStartLocked = Boolean(
    isPhotoStartWindowEnforced &&
      photoCanStartAt &&
      Date.now() < photoCanStartAt.getTime()
  );

  const primaryPhotoSchedule = photoSchedules[0] || null;
  const primaryPhotoMode = resolveScheduleExecutionMode(primaryPhotoSchedule);
  const allPhotosCheckedIn =
    photoSchedules.length === 0 ||
    photoSchedules.every((s: any) => Boolean(s?.checkedInAt && s?.checkInPhotoUrl));
  const allPhotosFinished =
    photoSchedules.length === 0 ||
    photoSchedules.every((s: any) => Boolean(s?.shootFinishedAt));

  const photoStartActions: OrderAction[] =
    isPhotoOrder && nextPhotoSchedule && (!nextPhotoStartsAt || !photoCanStartAt)
      ? [
          {
            label: 'Lịch chụp thiếu giờ bắt đầu',
            apiStatus: '',
            icon: <Clock size={14} />,
            color: '#D97706',
            disabled: true,
            title: 'Hãy cập nhật ngày và khung giờ chụp trước.',
          },
        ]
      : nextPhotoSchedule && isPhotoStartLocked
      ? [
          {
            label: `Có thể bắt đầu từ ${formatPhotoStartTime(photoCanStartAt!)}`,
            apiStatus: 'SESSION_START',
            icon: <Clock size={14} />,
            color: '#D97706',
            disabled: true,
            title: `Lịch chụp bắt đầu lúc ${formatPhotoStartTime(
              nextPhotoStartsAt!
            )}. Chỉ được bắt đầu sớm tối đa ${PHOTO_START_EARLY_MINUTES} phút.`,
          },
        ]
      : isPhotoOrder
      ? primaryPhotoMode === 'OWNER_SELF'
        ? [
            {
              label: 'Check-in & Bắt đầu buổi chụp',
              apiStatus: 'SESSION_START',
              icon: <Camera size={14} />,
              color: '#2e7d32',
            },
          ]
        : allPhotosCheckedIn
        ? [
            {
              label: 'Xác nhận & Bắt đầu buổi chụp',
              apiStatus: 'SESSION_START',
              icon: <Play size={14} />,
              color: '#2e7d32',
            },
          ]
        : [
            {
              label: 'Chờ thợ check-in ảnh...',
              apiStatus: '',
              icon: <Clock size={14} />,
              color: '#D97706',
              disabled: true,
              title: 'Thợ chụp phụ trách cần chụp ảnh check-in tại điểm hẹn trước.',
            },
            {
              label: 'Bắt đầu thay (Khẩn cấp)',
              apiStatus: 'SESSION_START_OVERRIDE',
              icon: <Play size={14} />,
              color: '#B45309',
            },
          ]
      : [{ label: 'Bắt đầu buổi chụp', apiStatus: 'SESSION_START', icon: <Play size={14} />, color: '#2e7d32' }];

  const photoStartAction = photoStartActions[0];
  const hasUnconfirmedPhotoSchedule = photoSchedules.some((s: any) =>
    ['HELD', 'SCHEDULED'].includes(String(s.status))
  );

  const photoSessionSteps: OrderAction[] = isPhotoOrder
    ? !allPhotosFinished
      ? primaryPhotoMode === 'OWNER_SELF'
        ? [
            {
              label: 'Kết thúc buổi chụp',
              apiStatus: 'FINISH_SHOOT',
              icon: <CheckCircle size={14} />,
              color: '#047857',
            },
          ]
        : [
            {
              label: 'Chờ thợ Check-out xong chụp...',
              apiStatus: '',
              icon: <Clock size={14} />,
              color: '#D97706',
              disabled: true,
            },
            {
              label: 'Báo xong thay (Khẩn cấp)',
              apiStatus: 'FINISH_SHOOT_OVERRIDE',
              icon: <CheckCircle size={14} />,
              color: '#B45309',
            },
          ]
      : [{ label: 'Bàn giao ảnh chụp', apiStatus: 'AWAITING_REVIEW', icon: <Camera size={14} />, color: '#1565C0' }]
    : hasUnconfirmedPhotoSchedule
    ? [{ label: 'Lịch chụp chưa được xác nhận', apiStatus: '', icon: <Clock size={14} />, color: '#D97706', disabled: true }]
    : [{ label: 'Bàn giao ảnh chụp', apiStatus: 'AWAITING_REVIEW', icon: <Camera size={14} />, color: '#1565C0' }];

  const openRentalFulfillmentAction: OrderAction = {
    label: 'Vận hành bàn giao áo dài',
    apiStatus: '',
    icon: <PackageCheck size={14} />,
    color: '#8E1B2E',
    onClick: () => {
      setSelectedBookingId(order._id);
      setIsDetailModalOpen(true);
      onClose();
    },
  };

  const nextStepsMap: Record<string, OrderAction[]> = isComboOrder
    ? {
        PENDING_PAYMENT: [{ label: 'Hủy đơn', apiStatus: 'CANCELLED', icon: <X size={14} />, color: '#d32f2f' }],
        DEPOSIT_PAID: [
          openRentalFulfillmentAction,
          { label: 'Hủy đơn', apiStatus: 'CANCELLED', icon: <X size={14} />, color: '#d32f2f' },
        ],
        CONFIRMED: [
          openRentalFulfillmentAction,
          { label: 'Hủy đơn', apiStatus: 'CANCELLED', icon: <X size={14} />, color: '#d32f2f' },
        ],
        PICKUP_PENDING: [
          openRentalFulfillmentAction,
          { label: 'Hủy đơn', apiStatus: 'CANCELLED', icon: <X size={14} />, color: '#d32f2f' },
        ],
        PICKED_UP: order.photosApproved
          ? [openRentalFulfillmentAction]
          : [photoStartAction, openRentalFulfillmentAction, { label: 'Hủy đơn', apiStatus: 'CANCELLED', icon: <X size={14} />, color: '#d32f2f' }],
        IN_PROGRESS: order.photosApproved
          ? [openRentalFulfillmentAction]
          : [...photoSessionSteps, openRentalFulfillmentAction],
        AWAITING_REVIEW: order.photosApproved
          ? [openRentalFulfillmentAction]
          : [{ label: '⏳ Chờ khách duyệt nhận ảnh...', apiStatus: '', icon: <Clock size={14} />, color: '#D97706', disabled: true }, openRentalFulfillmentAction],
        COMBO_PHOTOS_APPROVED: [
          openRentalFulfillmentAction,
        ],
        RETURN_PENDING: [
          openRentalFulfillmentAction,
        ],
        RETURNED: [
          openRentalFulfillmentAction,
          { label: '⏳ Chờ Admin tất toán cọc...', apiStatus: '', icon: <Clock size={14} />, color: '#059669', disabled: true },
        ],
        DISPUTED: [{ label: '⚖️ Đang tranh chấp (Chờ Admin)', apiStatus: '', icon: <Clock size={14} />, color: '#DC2626', disabled: true }],
        REFUNDED: [{ label: 'Đã hoàn tiền', apiStatus: '', icon: <CheckCircle size={14} />, color: '#6B7280', disabled: true }],
      }
    : isPhotoOrder
    ? {
        PENDING_PAYMENT: [{ label: 'Hủy đơn', apiStatus: 'CANCELLED', icon: <X size={14} />, color: '#d32f2f' }],
        DEPOSIT_PAID: [
          { label: 'Chấp nhận lịch chụp', apiStatus: 'CONFIRMED', icon: <CheckCircle size={14} />, color: '#1565C0' },
          { label: 'Từ chối lịch chụp', apiStatus: 'CANCELLED', icon: <X size={14} />, color: '#d32f2f' },
        ],
        CONFIRMED: [...photoStartActions, { label: 'Hủy toàn bộ booking', apiStatus: 'CANCELLED', icon: <X size={14} />, color: '#d32f2f' }],
        IN_PROGRESS: [...photoSessionSteps],
        AWAITING_REVIEW: [{ label: '⏳ Chờ khách duyệt nhận ảnh...', apiStatus: '', icon: <Clock size={14} />, color: '#D97706', disabled: true }],
        DISPUTED: [{ label: '⚖️ Đang tranh chấp (Chờ Admin)', apiStatus: '', icon: <Clock size={14} />, color: '#DC2626', disabled: true }],
        REFUNDED: [{ label: 'Đã hoàn tiền', apiStatus: '', icon: <CheckCircle size={14} />, color: '#6B7280', disabled: true }],
      }
    : {
        PENDING_PAYMENT: [
          { label: 'Hủy đơn', apiStatus: 'CANCELLED', icon: <X size={14} />, color: '#d32f2f' },
        ],
        DEPOSIT_PAID: [
          openRentalFulfillmentAction,
          { label: 'Hủy đơn', apiStatus: 'CANCELLED', icon: <X size={14} />, color: '#d32f2f' },
        ],
        CONFIRMED: [
          openRentalFulfillmentAction,
          { label: 'Hủy đơn', apiStatus: 'CANCELLED', icon: <X size={14} />, color: '#d32f2f' },
        ],
        PICKUP_PENDING: [
          openRentalFulfillmentAction,
          { label: 'Hủy đơn', apiStatus: 'CANCELLED', icon: <X size={14} />, color: '#d32f2f' },
        ],
        PICKED_UP: [
          openRentalFulfillmentAction,
        ],
        RETURN_PENDING: [
          openRentalFulfillmentAction,
        ],
        RETURNED: [
          openRentalFulfillmentAction,
          { label: '⏳ Chờ Admin tất toán cọc...', apiStatus: '', icon: <Clock size={14} />, color: '#059669', disabled: true },
        ],
        DISPUTED: [{ label: '⚖️ Đang tranh chấp (Chờ Admin)', apiStatus: '', icon: <Clock size={14} />, color: '#DC2626', disabled: true }],
        REFUNDED: [{ label: 'Đã hoàn tiền', apiStatus: '', icon: <CheckCircle size={14} />, color: '#6B7280', disabled: true }],
      };

  const rawStat = (order.rawStatus || '') as string;
  const steps: OrderAction[] = nextStepsMap[rawStat] || [];
  const reportableRentalItems = getReportableRentalItems(order, { rawStatus: rawStat });
  const reportablePhotoItems = getReportablePhotoItems(order, { rawStatus: rawStat });
  const canReportRental =
    (isComboOrder || !isPhotoOrder) && canReportRentalIncident(order, { rawStatus: rawStat });
  const canReportPhoto =
    (isComboOrder || isPhotoOrder) && canReportPhotoIncident(order, { rawStatus: rawStat });
  const pendingReschedule = order.items?.find((item: any) => item?.rescheduleRequest?.status === 'PENDING');

  // Auto-close menu if user scrolls or resizes window
  useEffect(() => {
    const handleScrollOrResize = () => {
      onClose();
    };
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [onClose]);

  // Precise positioning relative to clicked 3-dot button
  const menuWidth = 230;
  let topStyle: string | number = 40;
  let bottomStyle: string | number = 'auto';
  let rightPos = 20;
  let maxHeightStyle: string | number = 320;

  if (menuAnchor) {
    const spaceBelow = window.innerHeight - menuAnchor.bottom;
    const spaceAbove = menuAnchor.top;

    // Only flip upwards if space below is really restricted (< 170px) AND space above is greater
    const shouldOpenUpward = spaceBelow < 170 && spaceAbove > spaceBelow;

    if (shouldOpenUpward) {
      topStyle = 'auto';
      bottomStyle = `${Math.max(8, window.innerHeight - menuAnchor.top + 4)}px`;
      maxHeightStyle = `${Math.max(160, spaceAbove - 16)}px`;
    } else {
      topStyle = `${menuAnchor.bottom + 4}px`;
      bottomStyle = 'auto';
      maxHeightStyle = `${Math.max(160, spaceBelow - 16)}px`;
    }

    rightPos = Math.max(12, window.innerWidth - menuAnchor.right);
  }

  return (
    <>
      <div
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 1049, cursor: 'default' }}
      />
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          right: `${rightPos}px`,
          top: topStyle,
          bottom: bottomStyle,
          width: `${menuWidth}px`,
          maxHeight: maxHeightStyle,
          overflowY: 'auto',
          backgroundColor: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '12px',
          boxShadow: '0 10px 25px -5px rgba(0,0,0,0.14), 0 8px 10px -6px rgba(0,0,0,0.06)',
          padding: '4px 0',
          zIndex: 1050,
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '8px 14px',
            borderBottom: '1px solid #F1F5F9',
            fontSize: '11px',
            fontWeight: 700,
            color: '#64748B',
          }}
        >
          <span>CHỌN THAO TÁC</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#94A3B8', padding: '2px' }}
            title="Đóng menu"
          >
            <X size={14} />
          </button>
        </div>

        {/* View Details button (Unified to open full OrderDetailDrawer) */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
            if (onSelectOrder) {
              onSelectOrder(order);
            } else {
              setSelectedBookingId(order._id);
              setIsDetailModalOpen(true);
            }
          }}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '9px 14px',
            fontSize: '12.5px',
            fontWeight: 600,
            color: '#1E293B',
            border: 'none',
            background: 'none',
            cursor: 'pointer',
            textAlign: 'left',
            borderBottom: '1px solid #F1F5F9',
          }}
        >
          <Eye size={15} color="#2563EB" />
          <span>Xem chi tiết đơn hàng</span>
        </button>

        {/* View Invoice button */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
            setSelectedBookingId(order._id);
            setIsDetailModalOpen(true);
          }}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '8px 14px',
            fontSize: '12px',
            fontWeight: 500,
            color: '#475569',
            border: 'none',
            background: 'none',
            cursor: 'pointer',
            textAlign: 'left',
            borderBottom: '1px solid #F1F5F9',
          }}
        >
          <FileText size={14} color="#64748B" />
          <span>Xem hóa đơn đặt lịch</span>
        </button>

        {/* Reschedule section if any */}
        {pendingReschedule && (
          <div style={{ padding: '8px 14px', borderBottom: '1px solid #F1F5F9' }}>
            <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#B45309', marginBottom: '4px' }}>
              YÊU CẦU ĐỔI LỊCH
            </div>
            <div style={{ fontSize: '11px', color: '#64748B', marginBottom: '6px' }}>
              {pendingReschedule.rescheduleRequest.newShootDate
                ? `${pendingReschedule.rescheduleRequest.newShootDate} • ${pendingReschedule.rescheduleRequest.newShootTimeSlot}`
                : `${new Date(pendingReschedule.rescheduleRequest.newRentalFrom).toLocaleDateString('vi-VN')} - ${new Date(pendingReschedule.rescheduleRequest.newRentalTo).toLocaleDateString('vi-VN')}`}
            </div>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClose();
                  void resolveRescheduleRequest(order, pendingReschedule, true);
                }}
                style={{ flex: 1, border: 'none', borderRadius: '6px', padding: '5px', background: '#ECFDF5', color: '#047857', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
              >
                Duyệt
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClose();
                  void resolveRescheduleRequest(order, pendingReschedule, false);
                }}
                style={{ flex: 1, border: 'none', borderRadius: '6px', padding: '5px', background: '#FEF2F2', color: '#B91C1C', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
              >
                Từ chối
              </button>
            </div>
          </div>
        )}

        {/* Next step buttons */}
        {steps.length > 0 && (
          <div style={{ padding: '6px 14px 2px', fontSize: '10px', fontWeight: 700, color: '#94A3B8' }}>
            CẬP NHẬT TRẠNG THÁI
          </div>
        )}

        {steps.map((a: OrderAction) => {
          const isDisabled = !!a.disabled;
          return (
            <button
              key={a.apiStatus || a.label}
              disabled={isDisabled}
              onClick={() => {
                if (!isDisabled && a.apiStatus) {
                  onClose();
                  void changeOrderStatus(order._id, a.apiStatus);
                }
              }}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '8px 14px',
                fontSize: '12px',
                border: 'none',
                background: 'none',
                cursor: isDisabled ? 'not-allowed' : 'pointer',
                color: isDisabled ? (a.disabled ? a.color : '#94A3B8') : a.color,
                opacity: isDisabled ? 0.8 : 1,
                fontWeight: 600,
                textAlign: 'left',
              }}
              title={isDisabled ? a.title || a.label : ''}
            >
              {a.icon} {a.label}
            </button>
          );
        })}

        {/* Incident Reports */}
        {(canReportRental || canReportPhoto) && (
          <>
            {canReportRental && (
              <button
                type="button"
                onClick={() => {
                  setReportingOrder(order);
                  const productItem =
                    reportableRentalItems[0] ||
                    order.items?.find((i: any) => i.itemType === 'PRODUCT') ||
                    order.items?.[0];
                  setSelectedItemId(productItem?._id || '');
                  setIncidentDesc('');
                  setIncidentPhotos([]);
                  setIncidentAmount(order.depositTotal || 0);
                  setIncidentActionType('CLEANING');
                  onClose();
                }}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '8px 14px',
                  fontSize: '12px',
                  border: 'none',
                  background: 'none',
                  cursor: 'pointer',
                  color: '#BE123C',
                  fontWeight: 700,
                  textAlign: 'left',
                  borderTop: steps.length > 0 ? '1px solid #F1F5F9' : 'none',
                }}
              >
                <Flag size={14} /> Báo cáo hỏng đồ (Áo dài)
              </button>
            )}
            {canReportPhoto && (
              <button
                type="button"
                onClick={() => {
                  setReportingOrder(order);
                  const photoItem =
                    reportablePhotoItems[0] ||
                    order.items?.find((i: any) => i.itemType === 'PHOTOGRAPHY_PACKAGE') ||
                    order.items?.[0];
                  setSelectedItemId(photoItem?._id || '');
                  setIncidentDesc('');
                  setIncidentPhotos([]);
                  setIncidentAmount(order.depositTotal || 0);
                  setIncidentActionType('NO_SHOW');
                  onClose();
                }}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '8px 14px',
                  fontSize: '12px',
                  border: 'none',
                  background: 'none',
                  cursor: 'pointer',
                  color: '#D97706',
                  fontWeight: 700,
                  textAlign: 'left',
                  borderTop: steps.length > 0 || canReportRental ? '1px solid #F1F5F9' : 'none',
                }}
              >
                <Flag size={14} /> Báo khách vắng mặt / sự cố
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}

export default OrderActionDropdown;
