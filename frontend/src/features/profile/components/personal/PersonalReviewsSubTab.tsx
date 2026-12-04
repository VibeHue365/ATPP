import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Camera, MessageSquareText, RotateCcw, Scissors, Star, Store } from 'lucide-react';
import { ROUTES } from '../../../../config/routes';
import { getFirstMediaUrl } from '../../../../shared/media/mediaUrl';
import { ListingEmptyState } from '../../../../components/common/ListingEmptyState';
import { ListingSkeletonGrid } from '../../../../components/common/ListingSkeletonGrid';
import type { ProfileBookingItemRecord, ProfileBookingRecord } from '../../types/profile.types';

export interface CustomerWrittenReview {
  _id: string;
  bookingId: string;
  bookingCode: string;
  bookingItemId: string;
  providerId: string;
  providerName: string;
  itemType: string;
  itemName: string;
  itemImage: string | null;
  targetId: string | null;
  rating: number;
  comment: string;
  images: string[];
  reply: string | null;
  repliedAt: string | null;
  isHidden: boolean;
  createdAt: string | null;
}

interface PendingReviewItem {
  id: string;
  bookingId: string;
  bookingCode: string;
  bookingItemId: string;
  itemName: string;
  itemType: string;
  itemImage: string;
  providerName: string;
  completedDate: string;
  rawItem: ProfileBookingItemRecord;
}

interface PersonalReviewsSubTabProps {
  reviews: CustomerWrittenReview[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  bookings: ProfileBookingRecord[];
  onOpenReview: (item: ProfileBookingItemRecord) => void;
}

const REVIEWABLE_BOOKING_STATUSES = new Set(['COMPLETED', 'RETURNED']);

export const PersonalReviewsSubTab: React.FC<PersonalReviewsSubTabProps> = ({
  reviews,
  loading,
  error,
  onRetry,
  bookings,
  onOpenReview,
}) => {
  const navigate = useNavigate();

  const reviewedItemIds = useMemo(
    () => new Set(reviews.map((r) => String(r.bookingItemId))),
    [reviews],
  );

  const pendingItems: PendingReviewItem[] = useMemo(() => {
    const list: PendingReviewItem[] = [];
    bookings.forEach((booking) => {
      if (!REVIEWABLE_BOOKING_STATUSES.has(booking?.status)) return;
      const items = Array.isArray(booking.items) ? booking.items : [];
      const bookingCode =
        booking.bookingCode || `DH-${String(booking._id || '').slice(-6).toUpperCase()}`;
      const completedDate = booking.updatedAt || booking.createdAt;
      const dateLabel = completedDate
        ? new Date(completedDate).toLocaleDateString('vi-VN')
        : 'Gần đây';

      items.forEach((item) => {
        const itemId = String(item?._id || '');
        if (!itemId || reviewedItemIds.has(itemId) || item?.isReviewed) return;

        const prodObj = item.productId && typeof item.productId === 'object' ? item.productId : null;
        const pkgObj =
          item.photographyPackageId && typeof item.photographyPackageId === 'object'
            ? item.photographyPackageId
            : null;
        const provObj =
          (item.providerId && typeof item.providerId === 'object' ? item.providerId : null) ||
          (booking.providerId && typeof booking.providerId === 'object' ? booking.providerId : null);

        const isPhoto =
          item.itemType === 'PHOTOGRAPHY_PACKAGE' || Boolean(item.photographyPackageId);
        const itemName =
          item.name ||
          prodObj?.name ||
          pkgObj?.name ||
          item.packageSnapshot?.name ||
          (isPhoto ? 'Gói chụp ảnh nghệ thuật' : 'Áo dài thuê');
        const itemImage =
          getFirstMediaUrl(
            prodObj?.images?.[0],
            pkgObj?.coverImage,
            pkgObj?.images?.[0],
            item.images?.[0],
            item.image,
          ) || '';

        list.push({
          id: `${booking._id}-${itemId}`,
          bookingId: String(booking._id),
          bookingCode,
          bookingItemId: itemId,
          itemName,
          itemType: isPhoto ? 'PHOTOGRAPHY_PACKAGE' : 'PRODUCT',
          itemImage,
          providerName: provObj?.businessName || provObj?.brandName || 'Đối tác TàGo',
          completedDate: dateLabel,
          rawItem: {
            ...item,
            bookingId: booking._id,
            bookingItemId: item._id,
          },
        });
      });
    });
    return list;
  }, [bookings, reviewedItemIds]);

  const [selectedSection, setSelectedSection] = useState<'pending' | 'written' | null>(null);
  const section: 'pending' | 'written' =
    selectedSection ?? (reviews.length > 0 ? 'written' : pendingItems.length > 0 ? 'pending' : 'written');

  return (
    <div className="lume-subtab-card">
      <div className="lume-subtab-header">
        <div>
          <h3 className="lume-subtab-title">Đánh giá của tôi</h3>
          <p className="lume-subtab-subtitle">
            Gửi nhận xét cho các dịch vụ đã hoàn tất và xem lại phản hồi từ cửa hàng / studio.
          </p>
        </div>

        <div className="lume-subtab-pills" role="tablist" aria-label="Nhóm đánh giá">
          <button
            type="button"
            role="tab"
            aria-selected={section === 'pending'}
            className={`lume-subtab-pill ${section === 'pending' ? 'active' : ''}`}
            onClick={() => setSelectedSection('pending')}
          >
            <Star size={13} />
            <span>Chờ đánh giá ({pendingItems.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'written'}
            className={`lume-subtab-pill ${section === 'written' ? 'active' : ''}`}
            onClick={() => setSelectedSection('written')}
          >
            <MessageSquareText size={13} />
            <span>Đã đánh giá ({reviews.length})</span>
          </button>
        </div>
      </div>

      {loading ? (
        <ListingSkeletonGrid count={3} variant="combo" label="Đang tải danh sách đánh giá..." />
      ) : error ? (
        <ListingEmptyState
          variant="error"
          eyebrow="KHÔNG THỂ TẢI DỮ LIỆU"
          title="Không thể tải danh sách đánh giá của bạn"
          description={error}
          primaryAction={{
            label: 'Thử lại',
            onClick: onRetry,
            icon: <RotateCcw size={14} />,
          }}
        />
      ) : section === 'pending' ? (
        pendingItems.length === 0 ? (
          <ListingEmptyState
            icon={<Star size={26} />}
            eyebrow="CHỜ ĐÁNH GIÁ"
            title="Không có đơn hàng nào đang chờ đánh giá"
            description="Sau khi hoàn tất thuê áo dài hoặc nhận ảnh từ buổi chụp, dịch vụ đủ điều kiện đánh giá sẽ xuất hiện ngay tại đây."
            primaryAction={
              reviews.length > 0
                ? {
                    label: `Xem ${reviews.length} đánh giá đã gửi`,
                    onClick: () => setSelectedSection('written'),
                    icon: <MessageSquareText size={14} />,
                  }
                : {
                    label: 'Khám phá Áo dài',
                    onClick: () => navigate(ROUTES.RENTALS),
                    icon: <Scissors size={14} />,
                  }
            }
          />
        ) : (
          <div className="lume-review-list">
            {pendingItems.map((item) => (
              <div key={item.id} className="lume-photo-history-item">
                <div className="lume-review-thumb">
                  {item.itemImage ? (
                    <img src={item.itemImage} alt={item.itemName} loading="lazy" />
                  ) : item.itemType === 'PHOTOGRAPHY_PACKAGE' ? (
                    <Camera size={22} />
                  ) : (
                    <Scissors size={22} />
                  )}
                </div>

                <div className="lume-photo-history-info">
                  <div className="lume-photo-history-top">
                    <span className="lume-photo-history-code">#{item.bookingCode}</span>
                    <span
                      className={`lume-schedule-type-badge ${
                        item.itemType === 'PHOTOGRAPHY_PACKAGE' ? 'photo' : 'rental'
                      }`}
                    >
                      {item.itemType === 'PHOTOGRAPHY_PACKAGE' ? 'Chụp ảnh' : 'Thuê áo dài'}
                    </span>
                  </div>
                  <h4 className="lume-photo-history-name">{item.itemName}</h4>
                  <div className="lume-photo-history-meta">
                    <span>
                      <Store size={13} color="#8C827A" />
                      {item.providerName}
                    </span>
                    <span>Hoàn tất: {item.completedDate}</span>
                  </div>
                </div>

                <div className="lume-photo-history-right">
                  <button
                    type="button"
                    className="lume-schedule-action-btn primary"
                    onClick={() => onOpenReview(item.rawItem)}
                  >
                    <Star size={14} />
                    <span>Viết đánh giá</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : reviews.length === 0 ? (
        <ListingEmptyState
          icon={<MessageSquareText size={26} />}
          eyebrow="ĐÁNH GIÁ CỦA TÔI"
          title="Bạn chưa gửi đánh giá nào"
          description="Chia sẻ trải nghiệm thực tế của bạn để giúp cộng đồng TàGo lựa chọn áo dài và nhiếp ảnh gia ưng ý hơn."
          primaryAction={
            pendingItems.length > 0
              ? {
                  label: `Đánh giá ngay (${pendingItems.length} đơn đang chờ)`,
                  onClick: () => setSelectedSection('pending'),
                  icon: <Star size={14} />,
                }
              : {
                  label: 'Khám phá dịch vụ',
                  onClick: () => navigate(ROUTES.PHOTOGRAPHERS),
                  icon: <Camera size={14} />,
                }
          }
        />
      ) : (
        <div className="lume-review-list">
          {reviews.map((review) => {
            const thumb = review.itemImage ? getFirstMediaUrl(review.itemImage) : '';
            const createdLabel = review.createdAt
              ? new Date(review.createdAt).toLocaleDateString('vi-VN')
              : 'Gần đây';
            const isCombo = review.itemType === 'COMBO';
            const isPhoto = review.itemType === 'PHOTOGRAPHY_PACKAGE';

            return (
              <article key={review._id} className="lume-review-card">
                <div className="lume-review-card-top">
                  <div className="lume-review-item-meta">
                    <div className="lume-review-thumb">
                      {thumb ? (
                        <img src={thumb} alt={review.itemName} loading="lazy" />
                      ) : isPhoto || isCombo ? (
                        <Camera size={22} />
                      ) : (
                        <Scissors size={22} />
                      )}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="lume-photo-history-top" style={{ marginBottom: '4px' }}>
                        <span className="lume-photo-history-code">#{review.bookingCode}</span>
                        <span
                          className={`lume-schedule-type-badge ${isCombo ? 'combo' : isPhoto ? 'photo' : 'rental'}`}
                        >
                          {isCombo ? 'Combo trọn gói' : isPhoto ? 'Chụp ảnh' : 'Thuê áo dài'}
                        </span>
                      </div>
                      <h4 className="lume-photo-history-name" style={{ fontSize: '14.5px' }}>
                        {review.itemName}
                      </h4>
                      <div style={{ fontSize: '12px', color: '#8C827A', marginTop: '2px' }}>
                        {review.providerName} · {createdLabel}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                    <div className="lume-review-stars" aria-label={`Đánh giá ${review.rating} trên 5 sao`}>
                      {Array.from({ length: 5 }, (_, idx) => (
                        <Star
                          key={idx}
                          size={15}
                          fill={idx < review.rating ? '#F59E0B' : 'none'}
                          color={idx < review.rating ? '#F59E0B' : '#D6CFC7'}
                        />
                      ))}
                    </div>
                    {review.isHidden && (
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          color: '#B45309',
                          backgroundColor: '#FEF3C7',
                          padding: '2px 8px',
                          borderRadius: '6px',
                        }}
                      >
                        Đang ẩn bởi quản trị viên
                      </span>
                    )}
                  </div>
                </div>

                {review.comment && <p className="lume-review-comment">{review.comment}</p>}

                {review.images.length > 0 && (
                  <div className="lume-review-images">
                    {review.images.map((img, i) => (
                      <img
                        key={`${review._id}-img-${i}`}
                        src={getFirstMediaUrl(img)}
                        alt={`Ảnh đánh giá ${i + 1}`}
                        loading="lazy"
                      />
                    ))}
                  </div>
                )}

                {review.reply && (
                  <div className="lume-review-reply-box">
                    <span className="lume-review-reply-label">
                      Phản hồi từ {review.providerName}
                      {review.repliedAt
                        ? ` · ${new Date(review.repliedAt).toLocaleDateString('vi-VN')}`
                        : ''}
                    </span>
                    <p className="lume-review-reply-text">{review.reply}</p>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
