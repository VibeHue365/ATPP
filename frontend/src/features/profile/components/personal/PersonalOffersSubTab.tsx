import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Camera,
  Check,
  Copy,
  Crown,
  Gift,
  Percent,
  Scissors,
  Sparkles,
  Store,
} from 'lucide-react';
import { ROUTES } from '../../../../config/routes';
import { MEMBERSHIP_TIER_ENABLED } from '../../../../config/features';
import { useToast } from '../../../../components/feedback/Toast';
import { ListingEmptyState } from '../../../../components/common/ListingEmptyState';
import type { QuickStatsData, SpecialOfferItem } from '../../types/profile.types';

interface PersonalOffersSubTabProps {
  stats: QuickStatsData;
  offers: SpecialOfferItem[];
}

const BOOKING_TYPE_LABEL: Record<string, string> = {
  AODAI_RENTAL: 'Áo dài',
  PHOTOGRAPHY: 'Chụp ảnh',
  COMBO: 'Combo',
};

export const PersonalOffersSubTab: React.FC<PersonalOffersSubTabProps> = ({
  stats,
  offers,
}) => {
  const navigate = useNavigate();
  const toast = useToast();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [scopeFilter, setScopeFilter] = useState<'ALL' | 'PLATFORM' | 'SHOP'>('ALL');

  const platformOffersCount = useMemo(
    () => offers.filter((o) => (o.scope || 'PLATFORM') === 'PLATFORM').length,
    [offers],
  );
  const shopOffersCount = useMemo(
    () => offers.filter((o) => o.scope === 'SHOP').length,
    [offers],
  );

  const visibleOffers = useMemo(() => {
    if (scopeFilter === 'ALL') return offers;
    return offers.filter((o) => (o.scope || 'PLATFORM') === scopeFilter);
  }, [offers, scopeFilter]);

  const handleCopy = (offer: SpecialOfferItem) => {
    if (offer.ineligibleReason) return;
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(offer.code);
    }
    setCopiedId(offer.id);
    toast.success(`Đã sao chép mã ưu đãi: ${offer.code}`);
    window.setTimeout(() => setCopiedId(null), 2500);
  };

  return (
    <div className="lume-subtab-card">
      <div className="lume-subtab-header">
        <div>
          <h3 className="lume-subtab-title">Ưu đãi của tôi</h3>
          <p className="lume-subtab-subtitle">
            Các mã giảm giá toàn sàn TàGo và từ các cửa hàng đối tác khả dụng cho bạn.
          </p>
        </div>
      </div>

      {/* Tier summary banner (hidden when MEMBERSHIP_TIER_ENABLED is false; replaced with clean offers summary) */}
      <div className="lume-offers-wallet-banner">
        {MEMBERSHIP_TIER_ENABLED ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '44px',
                height: '44px',
                borderRadius: '12px',
                backgroundColor: '#231F20',
                color: '#FCD34D',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Crown size={20} />
            </div>
            <div>
              <div style={{ fontSize: '14.5px', fontWeight: 800, color: '#231F20' }}>
                Hạng hiện tại: {stats.membershipTier || 'Silver Member'}
              </div>
              <div style={{ fontSize: '12.5px', color: '#6E5D55', marginTop: '2px' }}>
                Hiệu lực đến {stats.membershipExpiry || `31/12/${new Date().getFullYear()}`} · Tổng chi tiêu:{' '}
                <strong>{(stats.totalSpent || 0).toLocaleString('vi-VN')}đ</strong>
              </div>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '44px',
                height: '44px',
                borderRadius: '12px',
                backgroundColor: '#FDF2F4',
                color: '#8E1B2E',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Gift size={20} />
            </div>
            <div>
              <div style={{ fontSize: '14.5px', fontWeight: 800, color: '#231F20' }}>
                Ví ưu đãi TàGo ({offers.length} mã)
              </div>
              <div style={{ fontSize: '12.5px', color: '#6E5D55', marginTop: '2px' }}>
                Sao chép mã và áp dụng trực tiếp tại Giỏ hàng hoặc khi đặt gói chụp.
              </div>
            </div>
          </div>
        )}

        <button
          type="button"
          className="lume-schedule-action-btn primary"
          onClick={() => navigate(ROUTES.COMBOS)}
        >
          <Sparkles size={14} />
          <span>Khám phá Combo ưu đãi</span>
        </button>
      </div>

      {/* Scope quick filter when both Platform & Shop offers exist */}
      {platformOffersCount > 0 && shopOffersCount > 0 && (
        <div className="lume-offers-filter-bar" role="group" aria-label="Lọc loại voucher">
          <button
            type="button"
            className={`lume-offers-filter-pill ${scopeFilter === 'ALL' ? 'active' : ''}`}
            onClick={() => setScopeFilter('ALL')}
          >
            Tất cả ({offers.length})
          </button>
          <button
            type="button"
            className={`lume-offers-filter-pill ${scopeFilter === 'PLATFORM' ? 'active' : ''}`}
            onClick={() => setScopeFilter('PLATFORM')}
          >
            <Crown size={12} />
            Voucher TàGo ({platformOffersCount})
          </button>
          <button
            type="button"
            className={`lume-offers-filter-pill ${scopeFilter === 'SHOP' ? 'active' : ''}`}
            onClick={() => setScopeFilter('SHOP')}
          >
            <Store size={12} />
            Voucher Cửa hàng ({shopOffersCount})
          </button>
        </div>
      )}

      {visibleOffers.length === 0 ? (
        <ListingEmptyState
          icon={<Gift size={26} />}
          eyebrow="VÍ ƯU ĐÃI"
          title="Hiện chưa có mã ưu đãi riêng đang mở"
          description={
            MEMBERSHIP_TIER_ENABLED
              ? 'Khi TàGo hoặc các cửa hàng mở chương trình khuyến mãi mới dành cho hạng hội viên của bạn, mã giảm giá sẽ hiển thị ngay tại đây.'
              : 'Khi TàGo hoặc các cửa hàng mở chương trình khuyến mãi mới, mã giảm giá sẽ hiển thị ngay tại đây.'
          }
          primaryAction={{
            label: 'Xem Combo tiết kiệm',
            onClick: () => navigate(ROUTES.COMBOS),
            icon: <Gift size={14} />,
          }}
          secondaryActions={[
            {
              label: 'Khám phá Áo dài',
              onClick: () => navigate(ROUTES.RENTALS),
              icon: <Scissors size={14} />,
            },
            {
              label: 'Khám phá Chụp ảnh',
              onClick: () => navigate(ROUTES.PHOTOGRAPHERS),
              icon: <Camera size={14} />,
            },
          ]}
        />
      ) : (
        <div className="lume-offers-wallet-grid">
          {visibleOffers.map((offer) => {
            const isCopied = copiedId === offer.id;
            const isShop = offer.scope === 'SHOP';
            const isUnavailable = Boolean(offer.ineligibleReason);

            return (
              <article
                key={offer.id}
                className={`lume-voucher-ticket ${isUnavailable ? 'is-ineligible' : ''}`}
              >
                <div className="lume-voucher-scope-row">
                  {isShop ? (
                    offer.providerId ? (
                      <Link
                        to={`/store/${offer.providerId}`}
                        className="lume-voucher-scope-badge shop"
                      >
                        <Store size={11} />
                        <span>Shop: {offer.providerName || 'Cửa hàng đối tác'}</span>
                      </Link>
                    ) : (
                      <span className="lume-voucher-scope-badge shop">
                        <Store size={11} />
                        <span>Shop: {offer.providerName || 'Cửa hàng đối tác'}</span>
                      </span>
                    )
                  ) : (
                    <span className="lume-voucher-scope-badge platform">
                      <Crown size={11} />
                      <span>Toàn sàn TàGo</span>
                    </span>
                  )}

                  <span
                    style={{
                      fontSize: '12px',
                      fontWeight: 850,
                      color: '#8E1B2E',
                      backgroundColor: '#FDF2F4',
                      padding: '2px 8px',
                      borderRadius: '6px',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    Giảm {offer.discountValue}
                  </span>
                </div>

                <div className="lume-offer-top">
                  <div className="lume-offer-icon-box">
                    {offer.type === 'DISCOUNT_PERCENT' ? (
                      <Percent size={20} />
                    ) : offer.type === 'DISCOUNT_FIXED' ? (
                      <Gift size={20} />
                    ) : (
                      <Crown size={20} />
                    )}
                  </div>
                  <div className="lume-offer-details" style={{ flex: 1 }}>
                    <h4 className="lume-offer-card-title">{offer.title}</h4>
                    <p className="lume-offer-card-desc">{offer.description}</p>

                    {/* Structured condition chips */}
                    <div className="lume-voucher-conditions">
                      {Number(offer.minOrderValue || 0) > 0 && (
                        <span className="lume-voucher-condition-chip">
                          Đơn từ {Number(offer.minOrderValue).toLocaleString('vi-VN')}đ
                        </span>
                      )}
                      {offer.type === 'DISCOUNT_PERCENT' &&
                        offer.maxDiscountAmount &&
                        offer.maxDiscountAmount > 0 && (
                          <span className="lume-voucher-condition-chip">
                            Giảm tối đa {offer.maxDiscountAmount.toLocaleString('vi-VN')}đ
                          </span>
                        )}
                      {Array.isArray(offer.applicableBookingTypes) &&
                        offer.applicableBookingTypes.length > 0 && (
                          <span className="lume-voucher-condition-chip">
                            Áp dụng:{' '}
                            {offer.applicableBookingTypes
                              .map((t) => BOOKING_TYPE_LABEL[t] || t)
                              .join(', ')}
                          </span>
                        )}
                      {offer.audience === 'NEW_CUSTOMER' && (
                        <span className="lume-voucher-condition-chip new-user">
                          Đơn đầu tiên
                        </span>
                      )}
                      {offer.remainingUses !== null &&
                        offer.remainingUses !== undefined &&
                        offer.remainingUses > 0 && (
                          <span className="lume-voucher-condition-chip">
                            Còn {offer.remainingUses} lượt
                          </span>
                        )}
                      {isUnavailable && (
                        <span className="lume-voucher-condition-chip warn">
                          {offer.ineligibleReason}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="lume-offer-bottom" style={{ gap: '10px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span className="lume-voucher-code-pill">{offer.code}</span>
                    <span className="lume-offer-expiry">HSD: {offer.expiryDate}</span>
                  </div>
                  <button
                    type="button"
                    className={`lume-offer-action-btn ${isCopied ? 'copied' : ''}`}
                    disabled={isUnavailable}
                    onClick={() => handleCopy(offer)}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                      {isUnavailable ? (
                        <span>Không khả dụng</span>
                      ) : (
                        <>
                          {isCopied ? <Check size={13} /> : <Copy size={13} />}
                          <span>{isCopied ? 'Đã sao chép' : 'Sao chép mã'}</span>
                        </>
                      )}
                    </span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
