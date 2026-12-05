import React, { useMemo, useState } from 'react';
import { Bell, CheckCheck, Clock, Calendar, CreditCard, Truck, RefreshCw, AlertTriangle, ShieldCheck, Sparkles, CloudRain, ChevronLeft, ChevronRight } from 'lucide-react';
import { useNotifications, getTimeAgo } from '../../../notifications/hooks/useNotifications';
import { getNotificationTypeMeta } from '../../../../utils/bookingStatus';
import {
  isProviderNotification,
  resolveNotificationDestination,
} from '../../../../utils/notificationRouting';

interface ProfileNotificationsTabProps {
  onOpenBooking?: (bookingId: string) => void;
  onNavigateUrl?: (url: string) => void;
}

const NOTIFICATIONS_PER_PAGE = 10;

export const ProfileNotificationsTab: React.FC<ProfileNotificationsTabProps> = ({
  onOpenBooking,
  onNavigateUrl,
}) => {
  const { notifications, loading, markAsRead, markAllAsRead, unreadCount } = useNotifications();
  const [requestedPage, setCurrentPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(notifications.length / NOTIFICATIONS_PER_PAGE));
  const currentPage = Math.min(requestedPage, totalPages);

  const paginatedNotifications = useMemo(() => {
    const startIndex = (currentPage - 1) * NOTIFICATIONS_PER_PAGE;
    return notifications.slice(startIndex, startIndex + NOTIFICATIONS_PER_PAGE);
  }, [currentPage, notifications]);

  const visiblePages = useMemo(() => {
    if (totalPages <= 5) {
      return Array.from({ length: totalPages }, (_, index) => index + 1);
    }

    const startPage = Math.min(Math.max(currentPage - 2, 1), totalPages - 4);
    return Array.from({ length: 5 }, (_, index) => startPage + index);
  }, [currentPage, totalPages]);

  const getVisual = (type: string) => {
    const t = (type || '').toUpperCase();
    const meta = getNotificationTypeMeta(t);
    if (t === 'BOOKING') return { label: meta.label, icon: <Calendar size={14} color="#8E1B2E" />, bg: '#FDF2F4', color: '#8E1B2E' };
    if (t === 'PAYMENT') return { label: meta.label, icon: <CreditCard size={14} color="#059669" />, bg: '#ECFDF5', color: '#059669' };
    if (t === 'HANDOVER') return { label: meta.label, icon: <Truck size={14} color="#2563EB" />, bg: '#EFF6FF', color: '#2563EB' };
    if (t === 'REFUND') return { label: meta.label, icon: <RefreshCw size={14} color="#0284C7" />, bg: '#E0F2FE', color: '#0284C7' };
    if (t === 'DISPUTE') return { label: meta.label, icon: <AlertTriangle size={14} color="#D97706" />, bg: '#FEF3C7', color: '#D97706' };
    if (t === 'WEATHER') return { label: meta.label, icon: <CloudRain size={14} color="#0284C7" />, bg: '#EFF6FF', color: '#0284C7' };
    if (t === 'VERIFICATION') return { label: 'Xác thực hồ sơ', icon: <ShieldCheck size={14} color="#7C3AED" />, bg: '#F3E8FF', color: '#7C3AED' };
    return { label: meta.label, icon: <Sparkles size={14} color="#8E1B2E" />, bg: '#FDF2F4', color: '#8E1B2E' };
  };

  return (
    <div className="lume-dashboard-card" style={{ gap: '20px' }}>
      <div className="lume-dashboard-card-header" style={{ marginBottom: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <h3 className="lume-dashboard-card-title">Trung tâm thông báo</h3>
          {unreadCount > 0 && (
            <span
              style={{
                backgroundColor: '#8E1B2E',
                color: '#FFFFFF',
                fontSize: '11px',
                fontWeight: 750,
                padding: '2px 8px',
                borderRadius: '999px'
              }}
            >
              {unreadCount} mới
            </span>
          )}
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            className="lume-dashboard-card-action"
            onClick={markAllAsRead}
            style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
          >
            <CheckCheck size={14} /> Đánh dấu đã đọc tất cả
          </button>
        )}
      </div>

      {loading ? (
        <div style={{ padding: '32px', textAlign: 'center', color: '#8C827A', fontSize: '13px' }}>
          Đang tải thông báo...
        </div>
      ) : notifications.length === 0 ? (
        <div
          style={{
            padding: '40px 20px',
            textAlign: 'center',
            backgroundColor: '#FCFAF7',
            borderRadius: '12px',
            border: '1px dashed #E2DACF',
            color: '#8C827A',
            fontSize: '13px'
          }}
        >
          <Bell size={32} color="#C4B7A6" style={{ marginBottom: '8px' }} />
          <p style={{ margin: 0, fontWeight: 600, color: '#574D4F' }}>Bạn không có thông báo nào mới.</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {paginatedNotifications.map((n) => {
            const visual = getVisual(n.type);
            return (
              <div
                key={n._id}
                onClick={() => {
                  if (!n.isRead) markAsRead(n._id);
                  const bookingId = n.metadata?.bookingId ? String(n.metadata.bookingId) : '';
                  const rawUrl = typeof n.metadata?.url === 'string' ? n.metadata.url : '';
                  if (isProviderNotification(n)) {
                    const providerDest = resolveNotificationDestination(n, {
                      defaultRole: 'provider',
                    });
                    if (providerDest && onNavigateUrl) {
                      onNavigateUrl(providerDest);
                    }
                    return;
                  }
                  if (bookingId && onOpenBooking && (!rawUrl || rawUrl.includes('tab=rentals'))) {
                    onOpenBooking(bookingId);
                  } else if (onNavigateUrl) {
                    const dest = resolveNotificationDestination(n, {
                      defaultRole: 'customer',
                    });
                    if (dest) onNavigateUrl(dest);
                  }
                }}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '14px',
                  padding: '14px',
                  borderRadius: '12px',
                  backgroundColor: n.isRead ? '#FFFFFF' : '#FCFAF7',
                  border: n.isRead ? '1px solid #EFEAE2' : '1px solid #F2DCDD',
                  cursor: 'pointer',
                  transition: 'all 0.15s'
                }}
              >
                <div
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '10px',
                    backgroundColor: visual.bg,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0
                  }}
                >
                  {visual.icon}
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 800,
                        textTransform: 'uppercase',
                        color: visual.color
                      }}
                    >
                      {visual.label}
                    </span>
                    <span style={{ fontSize: '11px', color: '#8C827A', display: 'flex', alignItems: 'center', gap: '3px' }}>
                      <Clock size={11} /> {getTimeAgo(n.createdAt)}
                    </span>
                  </div>

                  <h4 style={{ margin: '0 0 3px 0', fontSize: '13.5px', fontWeight: n.isRead ? 600 : 750, color: '#231F20' }}>
                    {n.title}
                  </h4>
                  <p style={{ margin: 0, fontSize: '12px', color: '#574D4F', lineHeight: 1.4 }}>
                    {n.content}
                  </p>
                </div>
              </div>
            );
          })}

          {totalPages > 1 && (
            <div
              style={{
                marginTop: '6px',
                paddingTop: '16px',
                borderTop: '1px solid #ECE5DB',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '12px',
                color: '#7D736B',
                fontSize: '12.5px',
              }}
            >
              <span>
                Hiển thị {(currentPage - 1) * NOTIFICATIONS_PER_PAGE + 1}–
                {Math.min(currentPage * NOTIFICATIONS_PER_PAGE, notifications.length)} trong{' '}
                {notifications.length} thông báo
              </span>

              <nav
                aria-label="Phân trang thông báo"
                style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
              >
                <button
                  type="button"
                  aria-label="Trang thông báo trước"
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
                  style={{
                    width: '30px',
                    height: '30px',
                    borderRadius: '7px',
                    border: '1px solid #DED7CB',
                    backgroundColor: '#FFFFFF',
                    color: '#4A3F35',
                    cursor: currentPage === 1 ? 'not-allowed' : 'pointer',
                    opacity: currentPage === 1 ? 0.45 : 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <ChevronLeft size={15} />
                </button>

                {visiblePages.map((page) => (
                  <button
                    key={page}
                    type="button"
                    aria-label={`Trang ${page}`}
                    aria-current={page === currentPage ? 'page' : undefined}
                    onClick={() => setCurrentPage(page)}
                    style={{
                      minWidth: '30px',
                      height: '30px',
                      padding: '0 7px',
                      borderRadius: '7px',
                      border: page === currentPage ? '1px solid #8E1B2E' : '1px solid #DED7CB',
                      backgroundColor: page === currentPage ? '#8E1B2E' : '#FFFFFF',
                      color: page === currentPage ? '#FFFFFF' : '#4A3F35',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {page}
                  </button>
                ))}

                <button
                  type="button"
                  aria-label="Trang thông báo sau"
                  disabled={currentPage === totalPages}
                  onClick={() => setCurrentPage(Math.min(totalPages, currentPage + 1))}
                  style={{
                    width: '30px',
                    height: '30px',
                    borderRadius: '7px',
                    border: '1px solid #DED7CB',
                    backgroundColor: '#FFFFFF',
                    color: '#4A3F35',
                    cursor: currentPage === totalPages ? 'not-allowed' : 'pointer',
                    opacity: currentPage === totalPages ? 0.45 : 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <ChevronRight size={15} />
                </button>
              </nav>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
