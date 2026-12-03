import React, { useState } from 'react';
import { Check, ChevronRight, Crown, Sparkles, X } from 'lucide-react';
import type { QuickStatsData } from '../../types/profile.types';

interface MembershipTierCardProps {
  stats?: QuickStatsData;
}

interface TierPolicyItem {
  key: 'SILVER' | 'GOLD' | 'DIAMOND';
  name: string;
  threshold: string;
  badgeClass: string;
  crownColor: string;
  benefits: string[];
}

const TIER_POLICIES: TierPolicyItem[] = [
  {
    key: 'SILVER',
    name: 'SILVER MEMBER',
    threshold: 'Chi tiêu dưới 1.000.000đ',
    badgeClass: 'lume-membership-tier-badge--silver',
    crownColor: '#CBD5E1',
    benefits: [
      'Tích lũy tự động theo tổng chi tiêu đơn hoàn tất',
      'Nhận mã ưu đãi theo mùa từ TàGo',
      'Hỗ trợ đổi lịch hẹn linh hoạt trước giờ chụp',
    ],
  },
  {
    key: 'GOLD',
    name: 'GOLD MEMBER',
    threshold: 'Từ 1.000.000đ – dưới 5.000.000đ',
    badgeClass: 'lume-membership-tier-badge--gold',
    crownColor: '#FCD34D',
    benefits: [
      'Ưu tiên duyệt lịch đặt chụp và giữ mẫu áo dài',
      'Voucher giảm giá định kỳ dành riêng cho hạng Gold',
      'Ưu đãi thêm khi đặt Combo Áo dài & Chụp ảnh',
    ],
  },
  {
    key: 'DIAMOND',
    name: 'DIAMOND MEMBER',
    threshold: 'Từ 5.000.000đ trở lên',
    badgeClass: 'lume-membership-tier-badge--diamond',
    crownColor: '#93C5FD',
    benefits: [
      'Đặc quyền voucher VIP mức giảm cao nhất trên sàn',
      'Ưu tiên xử lý hỗ trợ 1-1 và hỗ trợ thay mẫu nhanh',
      'Nhận sớm quyền đặt lịch các bộ sưu tập giới hạn',
    ],
  },
];

export const MembershipTierCard: React.FC<MembershipTierCardProps> = ({ stats }) => {
  const [showPolicyModal, setShowPolicyModal] = useState(false);

  const totalSpent = stats?.totalSpent || 0;
  const currentYear = new Date().getFullYear();

  let currentTierKey: TierPolicyItem['key'];
  let progressPercent: number;
  let targetLabel: string;
  let subtextMessage: string;

  if (totalSpent >= 5000000) {
    currentTierKey = 'DIAMOND';
    progressPercent = 100;
    targetLabel = `${totalSpent.toLocaleString('vi-VN')}đ / 5.000.000đ`;
    subtextMessage = `Bạn đang sở hữu hạng Diamond VIP cao nhất đến hết 31/12/${currentYear}.`;
  } else if (totalSpent >= 1000000) {
    currentTierKey = 'GOLD';
    progressPercent = Math.min(100, Math.round(((totalSpent - 1000000) / 4000000) * 100));
    const remaining = 5000000 - totalSpent;
    targetLabel = `${totalSpent.toLocaleString('vi-VN')}đ / 5.000.000đ`;
    subtextMessage = `Còn ${remaining.toLocaleString('vi-VN')}đ chi tiêu trước 31/12/${currentYear} để thăng hạng Diamond.`;
  } else {
    currentTierKey = 'SILVER';
    progressPercent = Math.min(100, Math.round((totalSpent / 1000000) * 100));
    const remaining = 1000000 - totalSpent;
    targetLabel = `${totalSpent.toLocaleString('vi-VN')}đ / 1.000.000đ`;
    subtextMessage = `Còn ${remaining.toLocaleString('vi-VN')}đ chi tiêu để đạt hạng Gold Member.`;
  }

  const currentPolicy = TIER_POLICIES.find((t) => t.key === currentTierKey) || TIER_POLICIES[0];

  return (
    <>
      <div className="lume-membership-vip-card">
        {/* Header */}
        <div className="lume-membership-tier-header">
          <h3 className="lume-form-card-title" style={{ color: '#4A3F35' }}>
            Hạng thành viên
          </h3>
          <div className={`lume-membership-tier-badge ${currentPolicy.badgeClass}`}>
            <Crown size={13} fill={currentPolicy.crownColor} color={currentPolicy.crownColor} />
            <span>{currentPolicy.name}</span>
          </div>
        </div>

        {/* Progress Box */}
        <div className="lume-membership-progress-box">
          <div className="lume-membership-progress-labels">
            <span>Tiến trình hội viên</span>
            <span className="lume-membership-progress-amount">{targetLabel}</span>
          </div>

          <div className="lume-progress-bar-bg">
            <div
              className="lume-progress-bar-fill"
              style={{ width: `${Math.max(8, progressPercent)}%` }}
            />
          </div>

          <p style={{ margin: 0, fontSize: '12px', color: '#8C6D1F', fontWeight: 600, lineHeight: 1.45 }}>
            {subtextMessage}
          </p>
        </div>

        {/* Current Tier Benefits Summary */}
        <div className="lume-membership-benefits-list">
          {currentPolicy.benefits.map((benefit) => (
            <div key={benefit} className="lume-membership-benefit-item">
              <Check size={14} className="lume-membership-check-icon" />
              <span>{benefit}</span>
            </div>
          ))}
        </div>

        {/* Action button */}
        <button
          type="button"
          className="lume-membership-policy-btn"
          onClick={() => setShowPolicyModal(true)}
        >
          <span>Xem chính sách hội viên</span>
          <ChevronRight size={14} />
        </button>
      </div>

      {/* Membership Policy Modal */}
      {showPolicyModal && (
        <div
          className="lume-policy-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="membership-policy-modal-title"
          onClick={() => setShowPolicyModal(false)}
        >
          <div className="lume-policy-modal" onClick={(e) => e.stopPropagation()}>
            <div className="lume-policy-modal-header">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Sparkles size={16} color="#8E1B2E" />
                  <h3 id="membership-policy-modal-title" className="lume-form-card-title">
                    Chính sách Hội viên TàGo VIP
                  </h3>
                </div>
                <p className="lume-form-card-subtitle" style={{ marginTop: '4px' }}>
                  Hạng hội viên tự động xét theo tổng chi tiêu hợp lệ trong năm {currentYear} (hiện tại: {totalSpent.toLocaleString('vi-VN')}đ).
                </p>
              </div>
              <button
                type="button"
                className="lume-policy-modal-close"
                aria-label="Đóng chính sách hội viên"
                onClick={() => setShowPolicyModal(false)}
              >
                <X size={16} />
              </button>
            </div>

            <div className="lume-policy-tiers-grid">
              {TIER_POLICIES.map((tier) => {
                const isCurrent = tier.key === currentTierKey;
                return (
                  <div
                    key={tier.key}
                    className={`lume-policy-tier-col ${isCurrent ? 'is-current' : ''}`}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', flexWrap: 'wrap' }}>
                      <span className={`lume-membership-tier-badge ${tier.badgeClass}`}>
                        <Crown size={12} fill={tier.crownColor} color={tier.crownColor} />
                        <span>{tier.name.replace(' MEMBER', '')}</span>
                      </span>
                      {isCurrent && (
                        <span style={{ fontSize: '11px', fontWeight: 800, color: '#8E1B2E' }}>
                          Hạng hiện tại
                        </span>
                      )}
                    </div>

                    <div style={{ fontSize: '12px', fontWeight: 750, color: '#4A3F35' }}>
                      {tier.threshold}
                    </div>

                    <div className="lume-membership-benefits-list" style={{ marginTop: '4px' }}>
                      {tier.benefits.map((b) => (
                        <div key={b} className="lume-membership-benefit-item" style={{ alignItems: 'flex-start', fontSize: '12px', lineHeight: 1.4 }}>
                          <Check size={13} className="lume-membership-check-icon" style={{ marginTop: '2px' }} />
                          <span>{b}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            <div style={{ padding: '14px 24px 20px', borderTop: '1px solid #F0ECE4', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '12px', color: '#746568' }}>
                Hiệu lực hạng hội viên được duy trì đến hết ngày 31/12/{currentYear}.
              </span>
              <button
                type="button"
                className="lume-btn-save"
                onClick={() => setShowPolicyModal(false)}
              >
                Đã hiểu
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
