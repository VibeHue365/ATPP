import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calendar, Camera, Clock, Eye, Image as ImageIcon, MapPin, Star, Store } from 'lucide-react';
import { ROUTES } from '../../../../config/routes';
import { getBookingStatusMeta } from '../../../../utils/bookingStatus';
import { getFirstMediaUrl } from '../../../../shared/media/mediaUrl';
import { ListingEmptyState } from '../../../../components/common/ListingEmptyState';
import {
  isPhotoshootBookingRecord,
  type ProfileBookingItemRecord,
  type ProfileBookingRecord,
} from '../../types/profile.types';

interface PhotoshootHistoryProps {
  bookings: ProfileBookingRecord[];
  reviewedBookingItemIds?: Set<string>;
  onViewBookingDetails: (booking: ProfileBookingRecord) => void;
  onOpenReview: (item: ProfileBookingItemRecord) => void;
  onOpenScheduleTab: () => void;
}

type HistoryFilter = 'ALL' | 'UPCOMING' | 'COMPLETED' | 'CANCELLED';

const UPCOMING_STATUSES = new Set([
  'PENDING_PAYMENT',
  'WAITING_PAYMENT',
  'DEPOSIT_PAID',
  'CONFIRMED',
  'IN_PROGRESS',
  'PICKED_UP',
  'PICKUP_PENDING',
  'AWAITING_REVIEW',
]);

const COMPLETED_STATUSES = new Set(['COMPLETED', 'RETURNED']);

export const PersonalPhotoshootHistorySubTab: React.FC<PhotoshootHistoryProps> = ({
  bookings,
  reviewedBookingItemIds,
  onViewBookingDetails,
  onOpenReview,
  onOpenScheduleTab,
}) => {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<HistoryFilter>('ALL');

  const photoshootBookings = useMemo(
    () => bookings.filter(isPhotoshootBookingRecord),
    [bookings],
  );

  const counts = useMemo(() => {
    let upcoming = 0;
    let completed = 0;
    let cancelled = 0;
    photoshootBookings.forEach((b) => {
      if (b.status === 'CANCELLED') cancelled += 1;
      else if (COMPLETED_STATUSES.has(b.status)) completed += 1;
      else if (UPCOMING_STATUSES.has(b.status)) upcoming += 1;
    });
    return {
      all: photoshootBookings.length,
      upcoming,
      completed,
      cancelled,
    };
  }, [photoshootBookings]);

  const filtered = useMemo(() => {
    return photoshootBookings.filter((b) => {
      if (filter === 'UPCOMING') return UPCOMING_STATUSES.has(b.status);
      if (filter === 'COMPLETED') return COMPLETED_STATUSES.has(b.status);
      if (filter === 'CANCELLED') return b.status === 'CANCELLED';
      return true;
    });
  }, [photoshootBookings, filter]);

  return (
    <div className="lume-subtab-card">
      <div className="lume-subtab-header">
        <div>
          <h3 className="lume-subtab-title">Lịch sử đặt chụp</h3>
          <p className="lume-subtab-subtitle">
            Theo dõi toàn bộ các buổi chụp ảnh và combo chụp ảnh đã đặt trên TàGo.
          </p>
        </div>

        <button
          type="button"
          className="lume-dashboard-card-action"
          onClick={onOpenScheduleTab}
        >
          Mở quản lý lịch chi tiết →
        </button>
      </div>

      {/* Filter pills */}
      <div className="lume-subtab-pills" role="tablist" aria-label="Lọc lịch sử đặt chụp">
        {(
          [
            { key: 'ALL', label: `Tất cả (${counts.all})` },
            { key: 'UPCOMING', label: `Sắp tới / Đang chụp (${counts.upcoming})` },
            { key: 'COMPLETED', label: `Đã hoàn tất (${counts.completed})` },
            { key: 'CANCELLED', label: `Đã hủy (${counts.cancelled})` },
          ] as Array<{ key: HistoryFilter; label: string }>
        ).map((pill) => (
          <button
            key={pill.key}
            type="button"
            role="tab"
            aria-selected={filter === pill.key}
            className={`lume-subtab-pill ${filter === pill.key ? 'active' : ''}`}
            onClick={() => setFilter(pill.key)}
          >
            {pill.label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <ListingEmptyState
          icon={<Camera size={26} />}
          eyebrow={photoshootBookings.length === 0 ? 'CHƯA CÓ BUỔI CHỤP' : 'KHÔNG CÓ ĐƠN PHÙ HỢP'}
          title={
            photoshootBookings.length === 0
              ? 'Bạn chưa có lịch sử đặt chụp nào'
              : 'Không có buổi chụp nào ở trạng thái này'
          }
          description={
            photoshootBookings.length === 0
              ? 'Khám phá các nhiếp ảnh gia, studio và concept chụp áo dài cổ phong phù hợp cho dịp sắp tới.'
              : 'Thử chuyển sang trạng thái khác hoặc xem tất cả các buổi chụp của bạn.'
          }
          primaryAction={
            photoshootBookings.length === 0
              ? {
                  label: 'Khám phá gói chụp ảnh',
                  onClick: () => navigate(ROUTES.PHOTOGRAPHERS),
                  icon: <Camera size={14} />,
                }
              : {
                  label: 'Xem tất cả buổi chụp',
                  onClick: () => setFilter('ALL'),
                }
          }
        />
      ) : (
        <div className="lume-photo-history-list">
          {filtered.map((booking) => {
            const items = Array.isArray(booking.items) ? booking.items : [];
            const photoItem =
              items.find(
                (i) => i.itemType === 'PHOTOGRAPHY_PACKAGE' || Boolean(i.photographyPackageId),
              ) || items[0] || {};
            const pkgObj =
              photoItem.photographyPackageId && typeof photoItem.photographyPackageId === 'object'
                ? photoItem.photographyPackageId
                : null;
            const providerObj =
              (photoItem.providerId && typeof photoItem.providerId === 'object'
                ? photoItem.providerId
                : null) ||
              (booking.providerId && typeof booking.providerId === 'object' ? booking.providerId : null);

            const isCombo = booking.bookingType === 'COMBO';
            const title = isCombo
              ? booking.comboName || booking.comboSnapshot?.name || pkgObj?.name || 'Combo Áo dài & Chụp ảnh'
              : photoItem.name || pkgObj?.name || photoItem.packageSnapshot?.name || 'Gói chụp ảnh nghệ thuật';

            const coverUrl = getFirstMediaUrl(
              pkgObj?.coverImage,
              pkgObj?.images?.[0],
              photoItem.images?.[0],
              photoItem.image,
              providerObj?.media?.coverUrl,
            );

            const rawShootDate = photoItem.shootDate || booking.startDate || booking.createdAt;
            const dateLabel = rawShootDate
              ? new Date(rawShootDate).toLocaleDateString('vi-VN')
              : 'Đang cập nhật';
            const timeSlot = photoItem.shootTimeSlot || '';
            const location =
              photoItem.shootLocationSnapshot?.address ||
              photoItem.shootLocation ||
              providerObj?.address?.city ||
              '';
            const studioName = providerObj?.businessName || providerObj?.brandName || '';
            const deliveredCount = Array.isArray(booking.deliveredPhotos)
              ? booking.deliveredPhotos.length
              : 0;
            const statusMeta = getBookingStatusMeta(booking.status);
            const totalPrice = Number(booking.pricingSummary?.grandTotal || booking.totalAmount || 0);
            const bookingCode =
              booking.bookingCode || `PS-${String(booking._id || '').slice(-6).toUpperCase()}`;

            const itemIdStr = String(photoItem._id || '');
            const canReview =
              COMPLETED_STATUSES.has(booking.status) &&
              Boolean(itemIdStr) &&
              !(reviewedBookingItemIds?.has(itemIdStr) || photoItem.isReviewed);

            return (
              <article key={booking._id} className="lume-photo-history-item">
                <div className="lume-photo-history-thumb">
                  {coverUrl ? (
                    <img src={coverUrl} alt={title} loading="lazy" />
                  ) : (
                    <Camera size={24} />
                  )}
                </div>

                <div className="lume-photo-history-info">
                  <div className="lume-photo-history-top">
                    <span className="lume-photo-history-code">#{bookingCode}</span>
                    {isCombo && (
                      <span
                        className="lume-schedule-type-badge"
                        style={{ backgroundColor: '#FDF2F4', color: '#8E1B2E' }}
                      >
                        COMBO
                      </span>
                    )}
                    <span
                      className="lume-order-status-badge"
                      style={{ backgroundColor: statusMeta.bg, color: statusMeta.color }}
                    >
                      {statusMeta.label}
                    </span>
                  </div>

                  <h4 className="lume-photo-history-name">{title}</h4>

                  <div className="lume-photo-history-meta">
                    <span>
                      <Calendar size={13} color="#8E1B2E" />
                      {dateLabel}
                    </span>
                    {timeSlot && (
                      <span>
                        <Clock size={13} color="#8C827A" />
                        {timeSlot}
                      </span>
                    )}
                    {studioName && (
                      <span>
                        <Store size={13} color="#8C827A" />
                        {studioName}
                      </span>
                    )}
                    {location && (
                      <span>
                        <MapPin size={13} color="#8C827A" />
                        {location}
                      </span>
                    )}
                    {deliveredCount > 0 && (
                      <span style={{ color: '#047857', fontWeight: 700 }}>
                        <ImageIcon size={13} />
                        Đã giao {deliveredCount} ảnh
                      </span>
                    )}
                  </div>
                </div>

                <div className="lume-photo-history-right">
                  <span className="lume-photo-history-price">
                    {totalPrice.toLocaleString('vi-VN')}đ
                  </span>
                  <div className="lume-photo-history-actions">
                    {canReview && (
                      <button
                        type="button"
                        className="lume-schedule-action-btn primary"
                        onClick={() =>
                          onOpenReview({
                            ...photoItem,
                            bookingId: booking._id,
                            bookingItemId: photoItem._id,
                          })
                        }
                      >
                        <Star size={13} />
                        <span>Đánh giá</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="lume-schedule-action-btn secondary"
                      onClick={() => onViewBookingDetails(booking)}
                    >
                      <Eye size={13} />
                      <span>Chi tiết</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
